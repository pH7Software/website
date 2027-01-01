import { createPayPalClient, PayPalApiError, paypalOrderPayload } from "./paypal.mjs";
import { productsById } from "./catalog.mjs";
import { createDownloadToken, readDownloadToken, recoveryRateKey, signValue, verifySharedSecret, verifyValue } from "./security.mjs";
import { createPackageStorage, PackageStorageUnavailableError } from "./storage.mjs";
import { formatUsd, isContributionAllowed, isPayPalApprovalUrl, maximumContribution, parseUsdCents } from "../../src/lib/marketplace.mjs";

const jsonHeaders = { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" };
const idempotencyPattern = /^[A-Za-z0-9_-]{16,108}$/;
const paypalOrderPattern = /^[A-Za-z0-9-]{10,64}$/;
const paypalMerchantPattern = /^[2-9A-HJ-NP-Z]{13}$/;
const maximumBodyBytes = 8192;
const downloadLifetimeMs = 24 * 60 * 60 * 1000;
const safeLogPath = (pathname) => pathname.startsWith("/v1/download/")
  ? "/v1/download/[redacted]"
  : pathname;

class HttpError extends Error {
  constructor(status, publicMessage) {
    super(publicMessage);
    this.status = status;
    this.publicMessage = publicMessage;
  }
}

const corsHeaders = (request, env) => request.headers.get("Origin") === env.MARKETPLACE_ORIGIN
  ? { "Access-Control-Allow-Origin": env.MARKETPLACE_ORIGIN, Vary: "Origin" }
  : {};

const json = (request, env, body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...jsonHeaders, ...corsHeaders(request, env) },
});

const readBodyText = async (request) => {
  const declared = Number(request.headers.get("Content-Length") ?? "0");
  if (declared > maximumBodyBytes) throw new HttpError(413, "Request is too large.");
  const text = await request.text();
  if (text.length > maximumBodyBytes) throw new HttpError(413, "Request is too large.");
  return text;
};

const parseBody = (text) => {
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
};

const readBody = async (request) => parseBody(await readBodyText(request));

const requireOrigin = (request, env) => {
  if (request.headers.get("Origin") !== env.MARKETPLACE_ORIGIN) {
    throw new HttpError(403, "Request origin is not allowed.");
  }
};

const requireIdempotencyKey = (request) => {
  const key = request.headers.get("Idempotency-Key") ?? "";
  if (!idempotencyPattern.test(key)) throw new HttpError(400, "A valid idempotency key is required.");
  return key;
};

const isSecureOrigin = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value;
  } catch {
    return false;
  }
};

const purchasesEnabled = (env) => env.PURCHASES_ENABLED === "true"
  && ["sandbox", "production"].includes(env.PAYPAL_ENVIRONMENT)
  && (env.PAYPAL_ENVIRONMENT !== "production" || env.ALLOW_PRODUCTION === "true")
  && isSecureOrigin(env.API_ORIGIN)
  && isSecureOrigin(env.MARKETPLACE_ORIGIN)
  && typeof env.PAYPAL_CLIENT_ID === "string" && env.PAYPAL_CLIENT_ID.length >= 10
  && typeof env.PAYPAL_CLIENT_SECRET === "string" && env.PAYPAL_CLIENT_SECRET.length >= 20
  && typeof env.PAYPAL_WEBHOOK_ID === "string" && env.PAYPAL_WEBHOOK_ID.length >= 10
  && paypalMerchantPattern.test(env.PAYPAL_MERCHANT_ID ?? "")
  && ["kv", "r2"].includes(env.PACKAGE_STORAGE_DRIVER)
  && Boolean(env.PACKAGES)
  && typeof env.DOWNLOAD_SIGNING_SECRET === "string" && env.DOWNLOAD_SIGNING_SECRET.length >= 32;

const sandboxTestMode = (env) => env.PAYPAL_ENVIRONMENT === "sandbox" && env.SANDBOX_TEST_MODE === "true";
const publicPurchasesEnabled = (env) => purchasesEnabled(env) && !sandboxTestMode(env);

const requirePurchasesEnabled = async (request, env) => {
  if (!purchasesEnabled(env)) throw new HttpError(503, "Purchases are temporarily paused.");
  if (sandboxTestMode(env)
    && !await verifySharedSecret(request.headers.get("X-Marketplace-Sandbox-Token"), env.SANDBOX_TEST_SECRET)) {
    throw new HttpError(403, "Sandbox checkout is not available.");
  }
};

const readVerifiedProduct = (catalog, productId, productVersion) => {
  const product = catalog.get(productId);
  if (!product
    || product.version !== productVersion
    || product.verification.status !== "verified"
    || !product.purchasable) {
    throw new HttpError(404, "Product is not available for purchase.");
  }
  return product;
};

// Historical packages can be delivered only after the matching order has been
// authenticated. New checkouts always use the current purchasable manifest.
const readPurchasedRelease = (catalog, productId, productVersion) => {
  const product = catalog.get(productId);
  if (product?.version === productVersion && ["verified", "retired"].includes(product.verification.status)) return product;
  const previous = product?.previousPackages?.find((release) => release.version === productVersion);
  if (previous) return previous;
  throw new HttpError(404, "Package is unavailable.");
};

const normalizedAmount = (amount) => {
  const cents = parseUsdCents(amount);
  if (cents === null) throw new HttpError(400, "Contribution amount is invalid.");
  return (cents / 100).toFixed(2);
};

const downloadDetails = async (order, product, env, now) => {
  const token = await createDownloadToken({
    orderId: order.paypal_order_id,
    productId: order.product_id,
    productVersion: order.product_version,
    exp: now() + downloadLifetimeMs,
  }, env.DOWNLOAD_SIGNING_SECRET);
  return {
    downloadUrl: `${env.API_ORIGIN}/v1/download/${token}`,
    filename: product.package.filename,
    sha256: product.package.sha256,
  };
};

const orderCapture = (response) => response.purchase_units?.[0]?.payments?.captures?.[0];

const verifiedCapture = async (order, response, env, paypal) => {
  const capture = orderCapture(response);
  if (response.status !== "COMPLETED"
    || (response.id !== undefined && response.id !== order.paypal_order_id)
    || !paypalOrderPattern.test(capture?.id ?? "")
    || (order.paypal_capture_id && capture.id !== order.paypal_capture_id)
    || capture.amount?.currency_code !== order.currency
    || capture.amount?.value !== order.amount) {
    return null;
  }

  const unit = response.purchase_units[0];
  let productReference = unit.custom_id;
  let merchantId = unit.payee?.merchant_id;
  if (productReference === undefined || merchantId === undefined) {
    // PayPal's capture response can omit these order-level fields.
    const details = await paypal?.getOrder(env, order.paypal_order_id);
    if (details?.id !== order.paypal_order_id || orderCapture(details)?.id !== capture.id) return null;
    productReference ??= details.purchase_units?.[0]?.custom_id;
    merchantId ??= details.purchase_units?.[0]?.payee?.merchant_id;
  }

  return productReference === `${order.product_id}@${order.product_version}`
    && merchantId === env.PAYPAL_MERCHANT_ID
    ? capture
    : null;
};

// Read the hold before calling PayPal as well as when serving an existing link.
// A site missing migration 0002 must fail before a buyer can be charged.
const orderWithHold = `SELECT o.*, h.status AS hold_status FROM marketplace_orders o
  LEFT JOIN marketplace_capture_holds h ON h.paypal_capture_id = o.paypal_capture_id`;

const findOrder = async (env, orderId) => {
  const order = await env.ORDERS.prepare(
    `${orderWithHold} WHERE o.paypal_order_id = ? LIMIT 1`,
  ).bind(orderId).first();
  return order?.hold_status ? { ...order, status: order.hold_status } : order;
};

// PayPal may deliver a refund or dispute before we know which order owns this
// capture. Check the hold in the same write that links the capture to the order.
const recordCapture = (env, orderId, captureId, status, timestamp) => env.ORDERS.prepare(
  `UPDATE marketplace_orders
   SET status = COALESCE((SELECT status FROM marketplace_capture_holds WHERE paypal_capture_id = ?), ?),
       paypal_capture_id = ?, updated_at = ?
   WHERE paypal_order_id = ? AND (paypal_capture_id IS NULL OR paypal_capture_id = ?)
     AND (status IN ('CREATED', 'APPROVED', 'PENDING') OR (status = 'COMPLETED' AND ? = 'COMPLETED'))
   RETURNING *`,
).bind(captureId, status, captureId, timestamp, orderId, captureId, status);

const recordCompletedOrder = async (env, order, capture, now) => {
  const result = await recordCapture(env, order.paypal_order_id, capture.id, "COMPLETED", new Date(now()).toISOString()).first();
  return result?.status === "COMPLETED" ? result : null;
};

// PayPal and package lookups can take time. Recheck a previous completion
// after those calls without changing its payment timestamp on every recovery.
const confirmExistingOrder = async (env, order) => {
  const current = await findOrder(env, order.paypal_order_id);
  return current?.status === "COMPLETED" && current.paypal_capture_id === order.paypal_capture_id ? order : null;
};

const issueDownload = async (env, catalog, storage, token, now) => {
  const claims = await readDownloadToken(token, env.DOWNLOAD_SIGNING_SECRET, now());
  if (!claims) throw new HttpError(404, "Download link is invalid or expired.");
  const order = await findOrder(env, claims.orderId);
  if (!order
    || order.status !== "COMPLETED"
    || order.product_id !== claims.productId
    || order.product_version !== claims.productVersion) {
    throw new HttpError(404, "Download is unavailable.");
  }

  const product = readPurchasedRelease(catalog, claims.productId, claims.productVersion);
  const storedPackage = await storage.read(product);
  const headers = new Headers({
    "Content-Type": storedPackage.contentType,
    "Content-Disposition": `attachment; filename="${product.package.filename}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Package-SHA256": product.package.sha256,
  });
  if (storedPackage.etag) headers.set("ETag", storedPackage.etag);
  // A verified notice may have arrived while the private package was loading.
  const download = await env.ORDERS.prepare(
    `UPDATE marketplace_orders SET download_count = download_count + 1, last_downloaded_at = ?
     WHERE paypal_order_id = ? AND status = 'COMPLETED' AND paypal_capture_id = ? RETURNING id`,
  ).bind(new Date(now()).toISOString(), claims.orderId, order.paypal_capture_id).first();
  if (!download) throw new HttpError(404, "Download is unavailable.");
  return new Response(storedPackage.body, { headers });
};

const payPalApprovalUrl = (order, env) => {
  if (!Array.isArray(order.links)) return undefined;
  return order.links.find((link) => ["payer-action", "approve"].includes(link?.rel)
    && isPayPalApprovalUrl(link.href, env.PAYPAL_ENVIRONMENT, order.id))?.href;
};

const createOrder = async (request, env, catalog, storage, paypal, now, randomUUID) => {
  requireOrigin(request, env);
  await requirePurchasesEnabled(request, env);
  const idempotencyKey = requireIdempotencyKey(request);
  const body = await readBody(request);
  const product = readVerifiedProduct(catalog, body.productId, body.productVersion);
  if (body.currency !== "USD") throw new HttpError(400, "Only USD contributions are supported.");
  const amount = normalizedAmount(body.amount);
  if (!isContributionAllowed(product, amount, body.currency)) {
    throw new HttpError(400, `Choose a contribution from ${formatUsd(product.pricing.minimum)} to ${formatUsd(maximumContribution)} USD.`);
  }

  await storage.inspect(product);

  const existing = await env.ORDERS.prepare(
    `${orderWithHold} WHERE o.idempotency_key = ? LIMIT 1`,
  ).bind(idempotencyKey).first();
  if (existing) {
    if (existing.product_id !== product.id || existing.product_version !== product.version || existing.amount !== amount) {
      throw new HttpError(409, "Idempotency key was already used for another order.");
    }
    const remote = existing.status === "CREATED" ? await paypal.getOrder(env, existing.paypal_order_id) : null;
    const approvalUrl = remote?.id === existing.paypal_order_id ? payPalApprovalUrl(remote, env) : undefined;
    return json(request, env, { orderId: existing.paypal_order_id, status: existing.status, approvalUrl }, 200);
  }

  const reference = randomUUID();
  const order = await paypal.createOrder(env, paypalOrderPayload({
    product,
    amount,
    reference,
    merchantId: env.PAYPAL_MERCHANT_ID,
    marketplaceOrigin: env.MARKETPLACE_ORIGIN,
  }), idempotencyKey);
  if (!paypalOrderPattern.test(order.id ?? "") || !["CREATED", "PAYER_ACTION_REQUIRED"].includes(order.status)) {
    throw new HttpError(502, "PayPal did not create a valid order.");
  }
  const approvalUrl = payPalApprovalUrl(order, env);
  if (!approvalUrl) throw new HttpError(502, "PayPal did not provide a valid checkout link.");
  await env.ORDERS.prepare(
    `INSERT INTO marketplace_orders
      (idempotency_key, paypal_order_id, product_id, product_version, amount, currency, status, reference, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'CREATED', ?, ?, ?)`,
  ).bind(
    idempotencyKey,
    order.id,
    product.id,
    product.version,
    amount,
    "USD",
    reference,
    new Date(now()).toISOString(),
    new Date(now()).toISOString(),
  ).run();
  console.info("marketplace_order_created", { productId: product.id, orderId: order.id });
  return json(request, env, { orderId: order.id, status: "CREATED", approvalUrl }, 201);
};

const readVerifiedCapture = async (env, paypal, order) => {
  const details = await paypal.getOrder(env, order.paypal_order_id);
  return details.id === order.paypal_order_id ? verifiedCapture(order, details, env) : null;
};

const capturePayment = async (env, paypal, order) => {
  try {
    const response = await paypal.captureOrder(env, order.paypal_order_id, `capture-${order.reference}`);
    return await verifiedCapture(order, response, env, paypal);
  } catch (error) {
    if (!(error instanceof PayPalApiError) || !error.alreadyCaptured) throw error;
    return readVerifiedCapture(env, paypal, order);
  }
};

const pendingPayment = (request, env, orderId) => json(request, env, {
  status: "PENDING",
  orderId,
  message: "PayPal is still processing this payment.",
}, 202);

const captureOrder = async (request, env, catalog, storage, paypal, orderId, now) => {
  requireOrigin(request, env);
  await requirePurchasesEnabled(request, env);
  if (!paypalOrderPattern.test(orderId)) throw new HttpError(404, "Order was not found.");
  const order = await findOrder(env, orderId);
  const captureKey = request.headers.get("Idempotency-Key") ?? "";
  if (!order || !captureKey.startsWith("capture-") || !idempotencyPattern.test(captureKey.slice("capture-".length))) {
    throw new HttpError(404, "Order was not found.");
  }
  const signingSecret = env.DOWNLOAD_SIGNING_SECRET;
  const signature = await signValue(captureKey, signingSecret);
  if (!await verifyValue(`capture-${order.idempotency_key}`, signature, signingSecret)) {
    throw new HttpError(404, "Order was not found.");
  }
  const product = readPurchasedRelease(catalog, order.product_id, order.product_version);
  await storage.inspect(product);
  if (order.status === "COMPLETED" && !(await confirmExistingOrder(env, order))) {
    throw new HttpError(409, "Order is no longer eligible for download.");
  }
  if (order.status === "COMPLETED") {
    return json(request, env, { status: "COMPLETED", ...await downloadDetails(order, product, env, now) });
  }
  const isPending = order.status === "PENDING";
  if (!isPending && order.status !== "CREATED" && order.status !== "APPROVED") {
    throw new HttpError(409, "Order cannot be captured.");
  }

  // A pending order already has a capture. Check PayPal directly if its webhook has not arrived.
  const capture = isPending
    ? order.paypal_capture_id && await readVerifiedCapture(env, paypal, order)
    : await capturePayment(env, paypal, order);
  if (isPending && (!capture || capture.status === "PENDING")) return pendingPayment(request, env, orderId);
  if (!capture) throw new HttpError(502, "Captured payment did not match the order.");
  if (capture.status === "PENDING") {
    const stored = await recordCapture(env, orderId, capture.id, "PENDING", new Date(now()).toISOString()).first();
    if (stored?.status !== "PENDING") throw new HttpError(409, "Order is no longer pending.");
    return pendingPayment(request, env, orderId);
  }
  if (["DECLINED", "FAILED"].includes(capture.status)) {
    await recordCapture(env, orderId, capture.id, "DENIED", new Date(now()).toISOString()).run();
    throw new HttpError(409, "PayPal did not complete this payment.");
  }
  if (isPending && ["REFUNDED", "PARTIALLY_REFUNDED"].includes(capture.status)) {
    throw new HttpError(409, "Order is no longer eligible for download.");
  }
  if (capture.status !== "COMPLETED") throw new HttpError(502, "PayPal returned an unsupported capture state.");
  const completedOrder = await recordCompletedOrder(env, order, capture, now);
  if (!completedOrder) throw new HttpError(409, "Order is no longer eligible for download.");
  const download = await downloadDetails(completedOrder, product, env, now);
  console.info("marketplace_order_completed", { productId: order.product_id, orderId });
  return json(request, env, { status: "COMPLETED", ...download });
};

const recoverPurchase = async (request, env, catalog, storage, paypal, now) => {
  requireOrigin(request, env);
  const body = await readBody(request);
  if (!paypalOrderPattern.test(body.orderId ?? "") || typeof body.email !== "string" || body.email.length > 254) {
    throw new HttpError(400, "Purchase details are invalid.");
  }
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const hour = Math.floor(now() / 3_600_000);
  const rateKey = await recoveryRateKey(ip, env.DOWNLOAD_SIGNING_SECRET, hour);
  const attempt = await env.ORDERS.prepare(
    `INSERT INTO marketplace_recovery_limits (rate_key, attempts, expires_at)
     VALUES (?, 1, ?) ON CONFLICT(rate_key) DO UPDATE SET attempts = attempts + 1
     RETURNING attempts`,
  ).bind(rateKey, new Date((hour + 2) * 3_600_000).toISOString()).first();
  if ((attempt?.attempts ?? 6) > 5) throw new HttpError(429, "Too many recovery attempts. Try again later.");

  const order = await findOrder(env, body.orderId);
  if (!order || !["CREATED", "APPROVED", "PENDING", "COMPLETED"].includes(order.status)) {
    throw new HttpError(404, "Purchase could not be verified.");
  }
  const remote = await paypal.getOrder(env, body.orderId);
  const email = remote.payer?.email_address ?? remote.payment_source?.paypal?.email_address;
  if (remote.id !== body.orderId || typeof email !== "string"
    || email.toLowerCase() !== body.email.trim().toLowerCase()) {
    throw new HttpError(404, "Purchase could not be verified.");
  }
  const capture = await verifiedCapture(order, remote, env);
  if (capture?.status !== "COMPLETED") throw new HttpError(404, "Purchase could not be verified.");
  const product = readPurchasedRelease(catalog, order.product_id, order.product_version);
  await storage.inspect(product);
  const completedOrder = order.status === "COMPLETED"
    ? await confirmExistingOrder(env, order)
    : await recordCompletedOrder(env, order, capture, now);
  if (!completedOrder) throw new HttpError(404, "Purchase could not be verified.");
  if (completedOrder !== order) console.info("marketplace_order_reconciled", { productId: order.product_id, orderId: body.orderId });
  return json(request, env, await downloadDetails(completedOrder, product, env, now));
};

const webhookOrderId = (event) => event.resource?.supplementary_data?.related_ids?.order_id;
const webhookCaptureId = (event) => {
  const resource = event.resource;
  const captureId = resource?.supplementary_data?.related_ids?.capture_id;
  if (paypalOrderPattern.test(captureId ?? "")) return captureId;
  if (event.event_type !== "PAYMENT.CAPTURE.REFUNDED") return resource?.id;

  // Payments v2 refunds have their own ID. The parent link identifies the capture.
  const parent = Array.isArray(resource?.links) ? resource.links.find((link) => link?.rel === "up") : null;
  if (typeof parent?.href !== "string") return undefined;
  return parent.href.match(/^https:\/\/api(?:-m)?(?:\.sandbox)?\.paypal\.com\/v2\/payments\/captures\/([A-Za-z0-9-]{10,64})\/?$/u)?.[1];
};

// A resolved dispute still needs manual reconciliation before access can resume.
const captureRestrictions = new Map([
  ["PAYMENT.CAPTURE.REFUNDED", "REFUNDED"],
  ["PAYMENT.CAPTURE.REVERSED", "REVERSED"],
  ["PAYMENT.CAPTURE.DENIED", "DENIED"],
  ["PAYMENT.CAPTURE.DECLINED", "DENIED"],
  ["CUSTOMER.DISPUTE.CREATED", "DISPUTED"],
  ["CUSTOMER.DISPUTE.UPDATED", "DISPUTED"],
  ["CUSTOMER.DISPUTE.RESOLVED", "DISPUTED"],
]);

const captureIdsForHold = (event, status) => {
  const transactions = event.resource?.disputed_transactions;
  const ids = status === "DISPUTED"
    ? (Array.isArray(transactions) ? transactions.map((item) => item?.seller_transaction_id) : [])
    : [webhookCaptureId(event)];
  return new Set(ids.filter((id) => typeof id === "string" && paypalOrderPattern.test(id)));
};

const holdCapture = (db, captureId, status, eventId, timestamp) => [
  db.prepare(
    `INSERT INTO marketplace_capture_holds (paypal_capture_id, status, event_id)
     VALUES (?, ?, ?)
     ON CONFLICT(paypal_capture_id) DO UPDATE SET status = excluded.status, event_id = excluded.event_id
     WHERE marketplace_capture_holds.status = 'DISPUTED' AND excluded.status <> 'DISPUTED'`,
  ).bind(captureId, status, eventId),
  db.prepare(
    `UPDATE marketplace_orders SET status = ?, updated_at = ? WHERE paypal_capture_id = ?
     AND status IN ('COMPLETED', 'PENDING', 'DISPUTED')`,
  ).bind(status, timestamp, captureId),
];

const processWebhook = async (request, env, paypal, now) => {
  const rawEvent = await readBodyText(request);
  const event = parseBody(rawEvent);
  if (typeof event.id !== "string" || !event.id || event.id.length > 127 || typeof event.event_type !== "string") {
    throw new HttpError(400, "Webhook event is invalid.");
  }
  const verification = await paypal.verifyWebhook(env, request.headers, rawEvent);
  if (verification.verification_status !== "SUCCESS") throw new HttpError(400, "Webhook signature is invalid.");

  const existing = await env.ORDERS.prepare(
    "SELECT event_id FROM marketplace_webhook_events WHERE event_id = ? LIMIT 1",
  ).bind(event.id).first();
  if (existing) return json(request, env, { received: true, duplicate: true });

  const timestamp = new Date(now()).toISOString();
  const writes = [
    env.ORDERS.prepare(
      "INSERT INTO marketplace_webhook_events (event_id, event_type, processed_at) VALUES (?, ?, ?) ON CONFLICT(event_id) DO NOTHING",
    ).bind(event.id, event.event_type, timestamp),
  ];
  if (["PAYMENT.CAPTURE.PENDING", "PAYMENT.CAPTURE.COMPLETED"].includes(event.event_type)) {
    const orderId = webhookOrderId(event);
    const order = paypalOrderPattern.test(orderId ?? "") ? await findOrder(env, orderId) : null;
    const amount = event.resource?.amount;
    if (order
      && typeof event.resource?.id === "string"
      && paypalOrderPattern.test(event.resource.id)
      && amount?.currency_code === order.currency
      && amount?.value === order.amount
      && event.resource?.payee?.merchant_id === env.PAYPAL_MERCHANT_ID
      && (!event.resource?.custom_id || event.resource.custom_id === `${order.product_id}@${order.product_version}`)) {
      const status = event.event_type === "PAYMENT.CAPTURE.COMPLETED" ? "COMPLETED" : "PENDING";
      writes.push(recordCapture(env, orderId, event.resource.id, status, timestamp));
    }
  } else {
    const status = captureRestrictions.get(event.event_type);
    if (status) {
      const captures = captureIdsForHold(event, status);
      if (!captures.size) {
        console.error("marketplace_webhook_unmatched", { eventId: event.id, eventType: event.event_type });
        throw new HttpError(422, "The payment notice has no matching capture reference.");
      }
      for (const captureId of captures) {
        writes.push(...holdCapture(env.ORDERS, captureId, status, event.id, timestamp));
      }
    }
  }

  // The delivery receipt and its effects must either all succeed or all be retried.
  await env.ORDERS.batch(writes);
  console.info("marketplace_webhook_processed", { eventId: event.id, eventType: event.event_type });
  return json(request, env, { received: true });
};

export const createMarketplaceWorker = ({
  catalog = productsById,
  paypal = createPayPalClient(),
  now = () => Date.now(),
  randomUUID = () => crypto.randomUUID(),
} = {}) => ({
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (request.method === "OPTIONS") {
        requireOrigin(request, env);
        return new Response(null, {
          status: 204,
          headers: {
            ...corsHeaders(request, env),
            "Access-Control-Allow-Headers": "Content-Type, Idempotency-Key",
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Max-Age": "600",
          },
        });
      }
      if (request.method === "GET" && url.pathname === "/v1/config") {
        requireOrigin(request, env);
        const enabled = publicPurchasesEnabled(env);
        return json(request, env, {
          enabled,
          environment: env.PAYPAL_ENVIRONMENT === "production" ? "production" : "sandbox",
          ...(enabled ? { clientId: env.PAYPAL_CLIENT_ID } : {}),
        });
      }
      if (request.method === "GET" && url.pathname === "/v1/releases") {
        const releases = [...catalog.values()]
          .filter((product) => product.verification.status === "verified")
          .map(({ id, version, package: archive, purchasable, pricing }) => ({
            id, version, sha256: archive.sha256, purchasable, minimum: pricing.minimum, currency: pricing.currency,
          }));
        return json(request, env, { releases });
      }
      if (request.method === "POST" && url.pathname === "/v1/orders") {
        return await createOrder(request, env, catalog, createPackageStorage(env), paypal, now, randomUUID);
      }
      const captureMatch = request.method === "POST" && url.pathname.match(/^\/v1\/orders\/([^/]+)\/capture$/);
      if (captureMatch) return await captureOrder(request, env, catalog, createPackageStorage(env), paypal, decodeURIComponent(captureMatch[1]), now);
      if (request.method === "POST" && url.pathname === "/v1/recover") {
        return await recoverPurchase(request, env, catalog, createPackageStorage(env), paypal, now);
      }
      if (request.method === "POST" && url.pathname === "/v1/webhooks/paypal") {
        return await processWebhook(request, env, paypal, now);
      }
      const downloadMatch = request.method === "GET" && url.pathname.match(/^\/v1\/download\/([^/]+)$/);
      if (downloadMatch) return await issueDownload(env, catalog, createPackageStorage(env), decodeURIComponent(downloadMatch[1]), now);
      return json(request, env, { error: "Not found." }, 404);
    } catch (error) {
      const storageUnavailable = error instanceof PackageStorageUnavailableError;
      const status = error instanceof HttpError ? error.status : storageUnavailable ? 503 : 500;
      if (status >= 500) console.error("marketplace_request_failed", {
        path: safeLogPath(url.pathname),
        status,
        cause: error?.name ?? "Error",
        ...(error instanceof PayPalApiError ? {
          upstreamOperation: error.operation,
          upstreamStatus: error.status,
          upstreamCode: error.code,
        } : {}),
      });
      const storageMessage = url.pathname.startsWith("/v1/download/") || url.pathname === "/v1/recover"
        ? "Package delivery is temporarily unavailable. Please try again later."
        : "Purchases are temporarily paused because package delivery is unavailable. No payment was captured.";
      const publicMessage = storageUnavailable
        ? storageMessage
        : error instanceof HttpError ? error.publicMessage : "Request could not be completed.";
      return json(request, env, { error: publicMessage }, status);
    }
  },
});

export default createMarketplaceWorker();
