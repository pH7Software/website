import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { nextPatchRelease } from "./marketplace-update-fixture.mjs";
import { sandboxUpdate } from "./sandbox-update.mjs";

import { createMarketplaceWorker } from "../marketplace-worker/src/index.mjs";
import { createPayPalClient, paypalWebhookVerificationPayload } from "../marketplace-worker/src/paypal.mjs";
import { createDownloadToken } from "../marketplace-worker/src/security.mjs";
import { maximumKvPackageBytes } from "../marketplace-worker/src/storage.mjs";
import { productManifests } from "../marketplace/catalog/index.mjs";

const baseProduct = JSON.parse(await readFile(
  new URL("../marketplace/catalog/community-events-mini.json", import.meta.url),
  "utf8",
));
const product = {
  ...structuredClone(baseProduct),
  package: { ...baseProduct.package, sha256: "b".repeat(64), sizeBytes: 7 },
  verification: {
    status: "verified",
    verifiedAt: "2026-11-23",
    checks: ["php-lint", "package-structure", "core-compatibility"],
  },
  purchasable: true,
};
const catalog = new Map([[product.id, product]]);
const fixedNow = Date.parse("2026-11-23T00:00:00Z");
const approvalUrl = "https://www.sandbox.paypal.com/checkoutnow?token=ORDER123456789";
const approvalLinks = [{ rel: "payer-action", href: approvalUrl }];

// Use the actual migration and predicates. A string-matching mock cannot check state transitions.
const migrationDirectory = new URL("../marketplace-worker/migrations/", import.meta.url);
const migration = await readFile(new URL("0001_orders.sql", migrationDirectory), "utf8");
const captureHolds = await readFile(new URL("0002_capture_holds.sql", migrationDirectory), "utf8");

class TestD1 {
  db = new DatabaseSync(":memory:");

  constructor() {
    this.db.exec(migration);
    this.db.exec(captureHolds);
  }

  get orders() {
    return this.db.prepare("SELECT * FROM marketplace_orders ORDER BY id").all();
  }

  // D1 executes a batch in one transaction, including the event receipt.
  async batch(statements) {
    this.db.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  prepare(sql) {
    const statement = this.db.prepare(sql);
    return {
      bind: (...args) => ({
        first: async () => statement.get(...args) ?? null,
        run: () => ({ success: true, meta: statement.run(...args) }),
      }),
    };
  }
}

const paypal = ({ createStatus = "CREATED", links = approvalLinks, purchasedProduct = product, amount = "29.00" } = {}) => {
  const state = {
    createCalls: 0,
    captureCalls: 0,
    verifyCalls: 0,
    captureStatus: "COMPLETED",
    mismatchedCapture: false,
    mismatchedMerchant: false,
    remoteCaptureId: "CAPTURE123456",
    remoteCaptureStatus: "COMPLETED",
  };
  return {
    state,
    async createOrder(_env, payload) {
      state.createCalls += 1;
      state.lastPayload = payload;
      return { id: "ORDER123456789", status: createStatus, links };
    },
    async captureOrder(_env, _orderId, idempotencyKey) {
      state.captureCalls += 1;
      state.captureIdempotencyKey = idempotencyKey;
      return {
        status: "COMPLETED",
        purchase_units: [{
          custom_id: `${purchasedProduct.id}@${purchasedProduct.version}`,
          payee: { merchant_id: state.mismatchedMerchant ? "2WRNGMERCHANT" : "2BCDEFGHJKLMN" },
          payments: { captures: [{
            id: "CAPTURE123456",
            status: state.captureStatus,
            amount: { currency_code: "USD", value: state.mismatchedCapture ? "99.00" : amount },
          }] },
        }],
      };
    },
    async getOrder() {
      return {
        id: "ORDER123456789",
        status: "COMPLETED",
        links,
        payer: { email_address: "buyer@example.com" },
        purchase_units: [{
          custom_id: `${purchasedProduct.id}@${purchasedProduct.version}`,
          payee: { merchant_id: state.mismatchedMerchant ? "2WRNGMERCHANT" : "2BCDEFGHJKLMN" },
          payments: { captures: [{
            id: state.remoteCaptureId,
            status: state.remoteCaptureStatus,
            amount: { currency_code: "USD", value: state.mismatchedCapture ? "99.00" : amount },
          }] },
        }],
      };
    },
    async verifyWebhook(_env, _headers, rawEvent) {
      state.verifyCalls += 1;
      state.lastWebhookRaw = rawEvent;
      return { verification_status: "SUCCESS" };
    },
  };
};

const packageValue = new TextEncoder().encode("package").buffer;

const environment = (database = new TestD1()) => ({
  ORDERS: database,
  PACKAGES: {
    async getWithMetadata(key) {
      return key === product.package.artifactKey
        ? {
            value: packageValue,
            metadata: {
              sha256: product.package.sha256,
              sizeBytes: product.package.sizeBytes,
              contentType: "application/zip",
              etag: '"etag"',
            },
          }
        : null;
    },
  },
  PACKAGE_STORAGE_DRIVER: "kv",
  API_ORIGIN: "https://marketplace-api.ph7builder.com",
  MARKETPLACE_ORIGIN: "https://ph7builder.com",
  PAYPAL_ENVIRONMENT: "sandbox",
  PAYPAL_CLIENT_ID: "sandbox-client-id",
  PAYPAL_CLIENT_SECRET: ["sandbox", "client", "secret", "for", "tests"].join("-"),
  PAYPAL_WEBHOOK_ID: "sandbox-webhook",
  PAYPAL_MERCHANT_ID: "2BCDEFGHJKLMN",
  DOWNLOAD_SIGNING_SECRET: ["a", "test", "secret", "long", "enough", "for", "hmac"].join("-"),
  PURCHASES_ENABLED: "true",
  ALLOW_PRODUCTION: "false",
});

const request = (path, options = {}) => new Request(`https://marketplace-api.ph7builder.com${path}`, {
  ...options,
  headers: {
    Origin: "https://ph7builder.com",
    ...(options.headers ?? {}),
  },
});

const orderBody = (overrides = {}) => JSON.stringify({
  productId: product.id,
  productVersion: product.version,
  amount: "29.00",
  currency: "USD",
  ...overrides,
});

const newWorker = (client, options = {}) => createMarketplaceWorker({
  catalog: options.catalog ?? catalog,
  paypal: client,
  now: () => options.now ?? fixedNow,
  randomUUID: () => "reference-123456789",
});

const createOrder = (worker, env, key = "idempotency-key-1234", body = orderBody()) => worker.fetch(request("/v1/orders", {
  method: "POST",
  headers: { "Content-Type": "application/json", "Idempotency-Key": key },
  body,
}), env);

test("configuration keeps production disabled without the independent production gate", async () => {
  const env = environment();
  env.PAYPAL_ENVIRONMENT = "production";
  const response = await newWorker(paypal()).fetch(request("/v1/config"), env);
  assert.deepEqual(await response.json(), { enabled: false, environment: "production" });
});

test("configuration fails closed without its package storage binding", async () => {
  const env = environment();
  delete env.PACKAGES;
  const response = await newWorker(paypal()).fetch(request("/v1/config"), env);
  assert.deepEqual(await response.json(), { enabled: false, environment: "sandbox" });
});

test("sandbox maintenance gate remains private while allowing verified lifecycle tests", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  env.SANDBOX_TEST_MODE = "true";
  env.SANDBOX_TEST_SECRET = ["sandbox", "test", "secret", "long", "enough", "for", "hmac"].join("-");

  const config = await worker.fetch(request("/v1/config"), env);
  assert.deepEqual(await config.json(), { enabled: false, environment: "sandbox" });

  const denied = await createOrder(worker, env, "sandbox-denied-key-1");
  assert.equal(denied.status, 403);
  assert.equal(client.state.createCalls, 0);

  const allowed = await worker.fetch(request("/v1/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": "sandbox-allowed-key-1",
      "X-Marketplace-Sandbox-Token": env.SANDBOX_TEST_SECRET,
    },
    body: orderBody(),
  }), env);
  assert.equal(allowed.status, 201);
  assert.equal(client.state.createCalls, 1);
});

test("order creation rejects browser price tampering and incorrect currency", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  const low = await createOrder(worker, env, "idempotency-low-123", orderBody({ amount: "8.99" }));
  assert.equal(low.status, 400);
  for (const [index, amount] of ["999999.01", "1000000.00"].entries()) {
    const high = await createOrder(worker, env, `idempotency-high-123-${index}`, orderBody({ amount }));
    assert.equal(high.status, 400);
    assert.match((await high.json()).error, /\$999,999 USD/);
  }
  const currency = await createOrder(worker, env, "idempotency-eur-123", orderBody({ currency: "EUR" }));
  assert.equal(currency.status, 400);
  assert.equal(client.state.createCalls, 0);
  const max = await createOrder(worker, env, "idempotency-max-123", orderBody({ amount: "999999.00" }));
  assert.equal(max.status, 201);
  assert.equal(client.state.lastPayload.purchase_units[0].amount.value, "999999.00");
});

test("order creation uses verified manifest data and is idempotent", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  const first = await createOrder(worker, env);
  assert.equal(first.status, 201);
  assert.deepEqual(await first.json(), { orderId: "ORDER123456789", status: "CREATED", approvalUrl });
  assert.equal(client.state.lastPayload.purchase_units[0].custom_id, `${product.id}@${product.version}`);
  assert.equal(client.state.lastPayload.purchase_units[0].payee.merchant_id, "2BCDEFGHJKLMN");
  assert.equal(client.state.lastPayload.purchase_units[0].amount.value, "29.00");
  assert.equal(
    client.state.lastPayload.payment_source.paypal.experience_context.return_url,
    "https://ph7builder.com/marketplace/community-events-mini/?checkout=return",
  );
  assert.equal(client.state.lastPayload.payment_source.paypal.experience_context.cancel_url,
    "https://ph7builder.com/marketplace/community-events-mini/?checkout=cancelled");
  const duplicate = await createOrder(worker, env);
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).approvalUrl, approvalUrl);
  assert.equal(client.state.createCalls, 1);
});

test("a PayPal Wallet order awaiting buyer approval stays unpaid", async () => {
  const client = paypal({ createStatus: "PAYER_ACTION_REQUIRED" });
  const env = environment();
  const order = await createOrder(newWorker(client), env);

  assert.equal(order.status, 201);
  assert.deepEqual(await order.json(), { orderId: "ORDER123456789", status: "CREATED", approvalUrl });
  assert.equal(env.ORDERS.orders[0].status, "CREATED");
  assert.equal(client.state.captureCalls, 0);
});

test("an order can redirect only to the matching PayPal environment and order", async () => {
  for (const href of [
    "https://www.paypal.com/checkoutnow?token=ORDER123456789",
    "https://www.sandbox.paypal.com/checkoutnow?token=OTHER123456789",
    "https://example.net/checkoutnow?token=ORDER123456789",
    "https://www.sandbox.paypal.com/checkoutnow?token=ORDER123456789&token=OTHER123456789",
  ]) {
    const client = paypal({ links: [{ rel: "payer-action", href }] });
    const env = environment();
    assert.equal((await createOrder(newWorker(client), env)).status, 502);
    assert.equal(env.ORDERS.orders.length, 0);
    assert.equal(client.state.captureCalls, 0);
  }
});

test("KV quota failures pause ordering before PayPal is called", async () => {
  const client = paypal();
  const env = environment();
  env.PACKAGES.getWithMetadata = async () => {
    throw new Error("KV read quota exceeded");
  };
  const response = await createOrder(newWorker(client), env);
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /No payment was captured/);
  assert.equal(client.state.createCalls, 0);
  assert.equal(env.ORDERS.orders.length, 0);
});

test("KV package limit is enforced before PayPal is called", async () => {
  const client = paypal();
  const oversizedProduct = structuredClone(product);
  oversizedProduct.package.sizeBytes = maximumKvPackageBytes + 1;
  const oversizedCatalog = new Map([[oversizedProduct.id, oversizedProduct]]);
  const worker = createMarketplaceWorker({
    catalog: oversizedCatalog,
    paypal: client,
    now: () => fixedNow,
    randomUUID: () => "reference-123456789",
  });
  const response = await createOrder(worker, environment());
  assert.equal(response.status, 503);
  assert.equal(client.state.createCalls, 0);
});

test("capture requests the PayPal details required to verify fulfilment", async () => {
  const fixture = paypal();
  const details = await fixture.captureOrder();
  let lookups = 0;
  const client = createPayPalClient({
    fetchImpl: async (url, options) => {
      const pathname = new URL(url).pathname;
      if (pathname === "/v1/oauth2/token") return Response.json({ access_token: "example-token" });
      if (pathname === "/v2/checkout/orders") {
        return Response.json({ id: "ORDER123456789", status: "PAYER_ACTION_REQUIRED", links: approvalLinks }, { status: 201 });
      }
      if (pathname === "/v2/checkout/orders/ORDER123456789") {
        assert.equal(options.method, undefined);
        lookups += 1;
        return Response.json({ id: "ORDER123456789", ...details });
      }
      assert.equal(pathname, "/v2/checkout/orders/ORDER123456789/capture");
      const headers = new Headers(options.headers);
      const capture = headers.get("Prefer") === "return=representation"
        ? { status: "COMPLETED", purchase_units: [{ payments: details.purchase_units[0].payments }] }
        : { id: "ORDER123456789", status: "COMPLETED" };
      return Response.json(capture, { status: 201 });
    },
  });
  const worker = newWorker(client);
  const env = environment();
  assert.equal((await createOrder(worker, env)).status, 201);
  const capture = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);

  assert.equal(capture.status, 200);
  assert.equal((await capture.json()).status, "COMPLETED");
  assert.equal(env.ORDERS.orders[0].paypal_capture_id, "CAPTURE123456");
  assert.equal(lookups, 1);
});

test("capture rejects a PayPal amount that does not match the stored order", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  client.state.mismatchedCapture = true;
  const response = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  assert.equal(response.status, 502);
  assert.equal(env.ORDERS.orders[0].status, "CREATED");
});

test("KV quota failures stop capture before PayPal charges the buyer", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  env.PACKAGES.getWithMetadata = async () => {
    throw new Error("KV read quota exceeded");
  };
  const response = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  assert.equal(response.status, 503);
  assert.equal(client.state.captureCalls, 0);
  assert.equal(env.ORDERS.orders[0].status, "CREATED");
});

test("capture rejects a payment routed to another merchant", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  client.state.mismatchedMerchant = true;
  const response = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  assert.equal(response.status, 502);
  assert.equal(env.ORDERS.orders[0].status, "CREATED");
});

test("a verified completion webhook can settle a pending capture", async () => {
  const client = paypal();
  client.state.captureStatus = "PENDING";
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  const pending = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  assert.equal(pending.status, 202);
  assert.deepEqual(await pending.json(), {
    status: "PENDING",
    orderId: "ORDER123456789",
    message: "PayPal is still processing this payment.",
  });
  assert.equal(env.ORDERS.orders[0].status, "PENDING");

  const event = {
    id: "WH-COMPLETE-123",
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: {
      id: "CAPTURE123456",
      amount: { currency_code: "USD", value: "29.00" },
      payee: { merchant_id: "2BCDEFGHJKLMN" },
      supplementary_data: { related_ids: { order_id: "ORDER123456789" } },
    },
  };
  const rawEvent = JSON.stringify(event, null, 2);
  const webhook = await worker.fetch(new Request("https://marketplace-api.ph7builder.com/v1/webhooks/paypal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: rawEvent,
  }), env);
  assert.equal(webhook.status, 200);
  assert.equal(client.state.lastWebhookRaw, rawEvent);
  assert.equal(env.ORDERS.orders[0].status, "COMPLETED");
});

test("retry verifies a pending PayPal capture and delivers it even without a webhook", async () => {
  const client = paypal();
  client.state.captureStatus = "PENDING";
  client.state.remoteCaptureStatus = "PENDING";
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  const checkPayment = () => worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);

  assert.equal((await checkPayment()).status, 202);
  assert.equal((await checkPayment()).status, 202);

  client.state.remoteCaptureStatus = "COMPLETED";
  client.state.remoteCaptureId = "UNRELATED123456";
  const mismatch = await checkPayment();
  assert.equal(mismatch.status, 202);
  const pending = await mismatch.json();
  assert.equal(pending.downloadUrl, undefined);
  assert.equal(pending.filename, undefined);
  assert.equal(pending.sha256, undefined);
  assert.equal(env.ORDERS.orders[0].status, "PENDING");

  client.state.remoteCaptureId = "CAPTURE123456";
  const completed = await checkPayment();
  assert.equal(completed.status, 200);
  const { downloadUrl } = await completed.json();
  assert.equal(env.ORDERS.orders[0].status, "COMPLETED");
  assert.equal(client.state.captureCalls, 1);
  assert.equal(client.state.verifyCalls, 0);
  const download = await worker.fetch(new Request(downloadUrl), env);
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "package");
});

test("retry stops a pending order when PayPal confirms its capture failed", async () => {
  const client = paypal();
  client.state.captureStatus = "PENDING";
  client.state.remoteCaptureStatus = "DECLINED";
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  const checkPayment = () => worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);

  assert.equal((await checkPayment()).status, 202);
  const declined = await checkPayment();
  assert.equal(declined.status, 409);
  assert.deepEqual(await declined.json(), { error: "PayPal did not complete this payment." });
  assert.equal(env.ORDERS.orders[0].status, "DENIED");
  assert.equal((await checkPayment()).status, 409);
  assert.equal(client.state.captureCalls, 1);
});

test("completed capture grants an expiring link to the manifest package only", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  const capture = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  assert.equal(capture.status, 200);
  const { downloadUrl } = await capture.json();
  assert.equal(client.state.captureIdempotencyKey, "capture-reference-123456789");
  const retry = (key) => worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": key },
  }), env);
  const unrelatedCheckout = await retry("capture-idempotency-key-9999");
  assert.equal(unrelatedCheckout.status, 404);
  const receipt = await retry("capture-idempotency-key-1234");
  assert.equal(receipt.status, 200);
  const retried = await receipt.json();
  assert.equal(retried.filename, product.package.filename);
  assert.equal(retried.sha256, product.package.sha256);
  assert.equal(client.state.captureCalls, 1);
  const download = await worker.fetch(new Request(downloadUrl), env);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("X-Package-SHA256"), product.package.sha256);
  assert.equal(download.headers.get("ETag"), '"etag"');
  assert.equal(await download.text(), "package");
  assert.equal(env.ORDERS.orders[0].download_count, 1);

  const expiredWorker = newWorker(client, { now: fixedNow + 24 * 60 * 60 * 1000 + 1 });
  const expired = await expiredWorker.fetch(new Request(downloadUrl), env);
  assert.equal(expired.status, 404);
});

test("release status reports only public version, checksum and purchase metadata", async () => {
  const response = await newWorker(paypal()).fetch(request("/v1/releases"), environment());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { releases: [{ id: product.id, version: product.version, sha256: product.package.sha256, purchasable: true, minimum: product.pricing.minimum, currency: "USD" }] });
});

test("a release update preserves existing checkout, download and purchase recovery", async () => {
  const client = paypal();
  const env = environment();
  await createOrder(newWorker(client), env);

  const patch = nextPatchRelease(product);
  const run = { head_sha: "a".repeat(40), id: 1, run_attempt: 1 };
  const updated = sandboxUpdate([product], {
    productId: product.id, version: patch.version, sourceCommit: run.head_sha,
    package: { ...patch.package, sha256: "c".repeat(64) },
  }, run);
  const worker = newWorker(client, { catalog: new Map([[updated.id, updated]]) });
  const olderCheckout = await createOrder(worker, env, "idempotency-older-checkout");
  assert.equal(olderCheckout.status, 404);
  assert.equal(client.state.createCalls, 1);

  const capture = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  assert.equal(capture.status, 200);
  const captured = await capture.json();
  assert.equal(captured.filename, product.package.filename);
  assert.equal(captured.sha256, product.package.sha256);
  const download = await worker.fetch(new Request(captured.downloadUrl), env);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get("X-Package-SHA256"), product.package.sha256);
  assert.ok(download.headers.get("Content-Disposition").includes(`"${product.package.filename}"`));

  const recovery = await worker.fetch(request("/v1/recover", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId: "ORDER123456789", email: "buyer@example.com" }),
  }), env);
  assert.equal(recovery.status, 200);
  const receipt = await recovery.json();
  assert.equal(receipt.filename, product.package.filename);
  assert.equal(receipt.sha256, product.package.sha256);
  const recovered = await worker.fetch(new Request(receipt.downloadUrl), env);
  assert.equal(recovered.status, 200);
  assert.equal(await recovered.text(), "package");
  assert.equal(client.state.captureCalls, 1);
});

test("retired products reject new orders but preserve paid download and recovery", async () => {
  const client = paypal();
  const env = environment();
  const original = newWorker(client);
  await createOrder(original, env);
  const capture = await original.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  assert.equal(capture.status, 200);
  const { downloadUrl } = await capture.json();
  const retired = { ...product, verification: { ...product.verification, status: "retired" }, purchasable: false };
  const worker = newWorker(client, { catalog: new Map([[retired.id, retired]]) });
  assert.equal((await createOrder(worker, env, "idempotency-retired-1234")).status, 404);
  assert.equal((await worker.fetch(new Request(downloadUrl), env)).status, 200);
  const recovery = await worker.fetch(request("/v1/recover", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId: "ORDER123456789", email: "buyer@example.com" }),
  }), env);
  assert.equal(recovery.status, 200);
  const recovered = await worker.fetch(new Request((await recovery.json()).downloadUrl), env);
  assert.equal(recovered.status, 200);
  assert.equal(recovered.headers.get("X-Package-SHA256"), product.package.sha256);
  assert.equal(client.state.captureCalls, 1);
});

test("KV failures keep completed purchases closed without consuming a download", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  const capture = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  const { downloadUrl } = await capture.json();
  env.PACKAGES.getWithMetadata = async () => {
    throw new Error("KV read quota exceeded");
  };

  const download = await worker.fetch(new Request(downloadUrl), env);
  assert.equal(download.status, 503);
  assert.match((await download.json()).error, /temporarily unavailable/);
  assert.equal(env.ORDERS.orders[0].download_count, 0);
});

const sendWebhook = (worker, env, event) => worker.fetch(request("/v1/webhooks/paypal", {
  method: "POST",
  body: JSON.stringify(event),
}), env);

const captureRequest = () => request("/v1/orders/ORDER123456789/capture", {
  method: "POST",
  headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
});

const recoverRequest = () => request("/v1/recover", {
  method: "POST",
  body: JSON.stringify({ orderId: "ORDER123456789", email: "buyer@example.com" }),
});

const captureNotice = (env, state, id = "CAPTURE123456") => ({
  id: "WH-" + state + "-" + id,
  event_type: "PAYMENT.CAPTURE." + state,
  resource: {
    id,
    amount: { currency_code: "USD", value: "29.00" },
    payee: { merchant_id: env.PAYPAL_MERCHANT_ID },
    supplementary_data: { related_ids: { order_id: "ORDER123456789" } },
  },
});

const disputeNotice = (state, ...ids) => ({
  id: "WH-DISPUTE-" + state,
  event_type: "CUSTOMER.DISPUTE." + state,
  resource: { disputed_transactions: ids.map((seller_transaction_id) => ({ seller_transaction_id })) },
});

const refundNotice = {
  id: "WH-REFUND-EARLY",
  event_type: "PAYMENT.CAPTURE.REFUNDED",
  resource: {
    id: "REFUND123456",
    links: [{ rel: "up", href: "https://api-m.sandbox.paypal.com/v2/payments/captures/CAPTURE123456" }],
  },
};

test("a refund before the capture response also blocks recovery and late confirmation", async () => {
  const env = environment();
  const client = paypal();
  const worker = newWorker(client);
  await createOrder(worker, env);

  // The API result has not reached the Worker when PayPal sends the refund.
  const capture = client.captureOrder;
  client.captureOrder = async (...args) => {
    const paid = await capture(...args);
    assert.equal((await sendWebhook(worker, env, refundNotice)).status, 200);
    return paid;
  };
  const response = await worker.fetch(captureRequest(), env);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).downloadUrl, undefined);
  assert.equal(env.ORDERS.orders[0].status, "REFUNDED");
  assert.equal((await sendWebhook(worker, env, captureNotice(env, "COMPLETED"))).status, 200);
  assert.equal((await worker.fetch(recoverRequest(), env)).status, 404);
  assert.equal((await worker.fetch(captureRequest(), env)).status, 409);
  assert.equal(client.state.captureCalls, 1);
});

test("a dispute includes pending captures and every seller transaction in the notice", async () => {
  const env = environment();
  const client = paypal();
  client.state.captureStatus = "PENDING";
  const worker = newWorker(client);
  await createOrder(worker, env);
  assert.equal((await worker.fetch(captureRequest(), env)).status, 202);
  const disputed = disputeNotice("CREATED", "OTHER12345678", "CAPTURE123456");
  assert.equal((await sendWebhook(worker, env, disputed)).status, 200);
  assert.equal((await sendWebhook(worker, env, captureNotice(env, "COMPLETED"))).status, 200);
  assert.equal(env.ORDERS.orders[0].status, "DISPUTED");
  assert.equal((await worker.fetch(recoverRequest(), env)).status, 404);
});

test("a late confirmation keeps the capture ID already matched to a pending order", async () => {
  const env = environment();
  const worker = newWorker(paypal());
  await createOrder(worker, env);
  assert.equal((await sendWebhook(worker, env, captureNotice(env, "PENDING"))).status, 200);
  assert.equal((await sendWebhook(worker, env, captureNotice(env, "COMPLETED", "OTHER12345678"))).status, 200);
  assert.equal(env.ORDERS.orders[0].status, "PENDING");
  assert.equal(env.ORDERS.orders[0].paypal_capture_id, "CAPTURE123456");
  assert.equal((await sendWebhook(worker, env, captureNotice(env, "COMPLETED"))).status, 200);
  assert.equal(env.ORDERS.orders[0].status, "COMPLETED");
});

test("a denied or reversed capture stays closed when its completion arrives last", async () => {
  for (const [state, expected] of [["REVERSED", "REVERSED"], ["DENIED", "DENIED"], ["DECLINED", "DENIED"]]) {
    const env = environment();
    const worker = newWorker(paypal());
    await createOrder(worker, env);
    assert.equal((await sendWebhook(worker, env, captureNotice(env, state))).status, 200);
    assert.equal((await sendWebhook(worker, env, captureNotice(env, "COMPLETED"))).status, 200);
    assert.equal(env.ORDERS.orders[0].status, expected, state);
    assert.equal((await worker.fetch(captureRequest(), env)).status, 409);
    assert.equal((await worker.fetch(recoverRequest(), env)).status, 404);
  }
});

test("a resolved dispute before recovery survives restart and a later refund takes priority", async () => {
  const env = environment();
  const client = paypal();
  const worker = newWorker(client);
  await createOrder(worker, env);
  const dispute = disputeNotice("RESOLVED", "CAPTURE123456");
  assert.equal((await sendWebhook(worker, env, dispute)).status, 200);
  const fresh = newWorker(client);
  const response = await fresh.fetch(recoverRequest(), env);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).downloadUrl, undefined);
  assert.equal(client.state.captureCalls, 0);
  assert.equal(env.ORDERS.orders[0].status, "DISPUTED");
  assert.equal((await sendWebhook(fresh, env, refundNotice)).status, 200);
  assert.equal((await sendWebhook(fresh, env, disputeNotice("UPDATED", "CAPTURE123456"))).status, 200);
  assert.equal(env.ORDERS.orders[0].status, "REFUNDED");
});

test("a late refund replaces a pending capture before a retry can grant the ZIP", async () => {
  const env = environment();
  const client = paypal();
  client.state.captureStatus = "PENDING";
  const worker = newWorker(client);
  await createOrder(worker, env);
  assert.equal((await sendWebhook(worker, env, refundNotice)).status, 200);
  assert.equal((await worker.fetch(captureRequest(), env)).status, 409);
  assert.equal(env.ORDERS.orders[0].status, "REFUNDED");
  assert.equal((await worker.fetch(recoverRequest(), env)).status, 404);
});

test("an unrelated or unverified notice leaves the real capture eligible", async () => {
  const env = environment();
  const client = paypal();
  const worker = newWorker(client);
  await createOrder(worker, env);
  const verify = client.verifyWebhook;
  client.verifyWebhook = async () => ({ verification_status: "FAILURE" });
  assert.equal((await sendWebhook(worker, env, refundNotice)).status, 400);
  client.verifyWebhook = verify;
  assert.equal((await sendWebhook(worker, env, disputeNotice("UPDATED", "OTHER12345678"))).status, 200);
  const paid = await worker.fetch(captureRequest(), env);
  assert.equal(paid.status, 200);
  const download = await worker.fetch(new Request((await paid.json()).downloadUrl), env);
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "package");
});

test("a refund received while recovery checks PayPal blocks the replacement link", async () => {
  const env = environment();
  const client = paypal();
  const worker = newWorker(client);
  await createOrder(worker, env);
  assert.equal((await worker.fetch(captureRequest(), env)).status, 200);
  const getOrder = client.getOrder;
  client.getOrder = async (...args) => {
    const details = await getOrder(...args);
    assert.equal((await sendWebhook(worker, env, refundNotice)).status, 200);
    return details;
  };
  const response = await worker.fetch(recoverRequest(), env);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).downloadUrl, undefined);
  assert.equal(env.ORDERS.orders[0].status, "REFUNDED");
});

test("a reversal while retrying checkout prevents a replacement link", async () => {
  const env = environment();
  const worker = newWorker(paypal());
  await createOrder(worker, env);
  assert.equal((await worker.fetch(captureRequest(), env)).status, 200);
  const get = env.PACKAGES.getWithMetadata;
  env.PACKAGES.getWithMetadata = async function (...args) {
    const stored = await get.apply(this, args);
    assert.equal((await sendWebhook(worker, env, captureNotice(env, "REVERSED"))).status, 200);
    return stored;
  };
  const retry = await worker.fetch(captureRequest(), env);
  assert.equal(retry.status, 409);
  assert.equal((await retry.json()).downloadUrl, undefined);
  assert.equal(env.ORDERS.orders[0].status, "REVERSED");
});

test("a reversal recorded during package retrieval prevents a download and its counter", async () => {
  const env = environment();
  const worker = newWorker(paypal());
  await createOrder(worker, env);
  const { downloadUrl } = await (await worker.fetch(captureRequest(), env)).json();
  const get = env.PACKAGES.getWithMetadata;
  env.PACKAGES.getWithMetadata = async function (...args) {
    const stored = await get.apply(this, args);
    assert.equal((await sendWebhook(worker, env, captureNotice(env, "REVERSED"))).status, 200);
    return stored;
  };
  const blocked = await worker.fetch(new Request(downloadUrl), env);
  assert.equal(blocked.status, 404);
  assert.equal(env.ORDERS.orders[0].status, "REVERSED");
  assert.equal(env.ORDERS.orders[0].download_count, 0);
});

test("a failed hold rolls back the event receipt and every affected order for retry", async () => {
  const env = environment();
  const worker = newWorker(paypal());
  await createOrder(worker, env);
  const { downloadUrl } = await (await worker.fetch(captureRequest(), env)).json();
  const dispute = disputeNotice("CREATED", "CAPTURE123456", "OTHER12345678");
  env.ORDERS.db.exec(`CREATE TRIGGER stop_second_hold BEFORE INSERT ON marketplace_capture_holds
    WHEN NEW.paypal_capture_id = 'OTHER12345678' BEGIN SELECT RAISE(ABORT, 'write failed'); END;`);
  assert.equal((await sendWebhook(worker, env, dispute)).status, 500);
  assert.equal(env.ORDERS.db.prepare("SELECT count(*) AS n FROM marketplace_webhook_events").get().n, 0);
  assert.equal(env.ORDERS.db.prepare("SELECT count(*) AS n FROM marketplace_capture_holds").get().n, 0);
  assert.equal(env.ORDERS.orders[0].status, "COMPLETED");
  env.ORDERS.db.exec("DROP TRIGGER stop_second_hold");
  assert.equal((await sendWebhook(worker, env, dispute)).status, 200);
  assert.deepEqual(await (await sendWebhook(worker, env, dispute)).json(), { received: true, duplicate: true });
  assert.equal((await worker.fetch(new Request(downloadUrl), env)).status, 404);
});

test("a verified refund missing the parent is retriable and its own ID never becomes a capture", async () => {
  const env = environment();
  const worker = newWorker(paypal());
  const withoutParent = { ...refundNotice, resource: { id: "CAPTURE123456" } };
  assert.equal((await sendWebhook(worker, env, withoutParent)).status, 422);
  assert.equal(env.ORDERS.db.prepare("SELECT count(*) AS n FROM marketplace_webhook_events").get().n, 0);
  assert.equal(env.ORDERS.db.prepare("SELECT count(*) AS n FROM marketplace_capture_holds").get().n, 0);
  assert.equal((await sendWebhook(worker, env, refundNotice)).status, 200);
  await createOrder(worker, env);
  assert.equal((await worker.fetch(recoverRequest(), env)).status, 404);
  assert.equal(env.ORDERS.orders[0].status, "REFUNDED");
});

test("upgrading keeps existing purchases and reapplying the migration preserves holds", async () => {
  const env = environment();
  const worker = newWorker(paypal());
  await createOrder(worker, env);
  const paid = await worker.fetch(captureRequest(), env);
  const { downloadUrl } = await paid.json();
  env.ORDERS.db.exec("DROP TABLE marketplace_capture_holds");
  const previous = env.ORDERS.orders;
  env.ORDERS.db.exec(captureHolds);
  assert.deepEqual(env.ORDERS.orders, previous);
  assert.equal((await worker.fetch(new Request(downloadUrl), env)).status, 200);
  assert.equal((await sendWebhook(worker, env, refundNotice)).status, 200);
  env.ORDERS.db.exec(captureHolds);
  assert.equal(env.ORDERS.db.prepare("SELECT status FROM marketplace_capture_holds").get().status, "REFUNDED");
  assert.equal((await worker.fetch(new Request(downloadUrl), env)).status, 404);
  assert.equal(env.ORDERS.orders[0].download_count, 1);
});

test("a missing hold migration stops checkout before requesting a PayPal capture", async () => {
  const env = environment();
  const client = paypal();
  const worker = newWorker(client);
  await createOrder(worker, env);
  env.ORDERS.db.exec("DROP TABLE marketplace_capture_holds");
  const unavailable = await worker.fetch(captureRequest(), env);
  assert.equal(client.state.captureCalls, 0);
  const before = environment();
  before.ORDERS.db.exec("DROP TABLE marketplace_capture_holds");
  assert.ok((await createOrder(worker, before, "migration-check-1234")).status >= 500);
  assert.equal(client.state.createCalls, 1);
  assert.ok(unavailable.status >= 500);
  assert.equal(env.ORDERS.orders[0].status, "CREATED");
  assert.equal((await unavailable.json()).downloadUrl, undefined);
});

test("verified refund webhook revokes downloads and duplicate delivery is harmless", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  const capture = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  const { downloadUrl } = await capture.json();
  const event = {
    id: "WH-REFUND-123",
    event_type: "PAYMENT.CAPTURE.REFUNDED",
    resource: {
      id: "REFUND123456",
      links: [
        { rel: "self", href: "https://api-m.sandbox.paypal.com/v2/payments/refunds/REFUND123456" },
        { rel: "up", href: "https://api-m.sandbox.paypal.com/v2/payments/captures/CAPTURE123456" },
      ],
    },
  };
  const webhookRequest = () => new Request("https://marketplace-api.ph7builder.com/v1/webhooks/paypal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  });
  const first = await worker.fetch(webhookRequest(), env);
  const duplicate = await worker.fetch(webhookRequest(), env);
  assert.equal(first.status, 200);
  assert.deepEqual(await duplicate.json(), { received: true, duplicate: true });
  assert.equal(env.ORDERS.orders[0].status, "REFUNDED");
  assert.equal((await worker.fetch(new Request(downloadUrl), env)).status, 404);
});

test("verified dispute lifecycle keeps package access suspended", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  const capture = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  const { downloadUrl } = await capture.json();
  const event = {
    id: "WH-DISPUTE-123",
    event_type: "CUSTOMER.DISPUTE.CREATED",
    resource: {
      dispute_id: "PP-R-NMW-100000",
      disputed_transactions: [{ seller_transaction_id: "CAPTURE123456" }],
    },
  };
  const response = await worker.fetch(new Request("https://marketplace-api.ph7builder.com/v1/webhooks/paypal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  }), env);
  assert.equal(response.status, 200);
  assert.equal(env.ORDERS.orders[0].status, "DISPUTED");
  assert.equal((await worker.fetch(new Request(downloadUrl), env)).status, 404);

  event.id = "WH-DISPUTE-RESOLVED-123";
  event.event_type = "CUSTOMER.DISPUTE.RESOLVED";
  event.resource.dispute_outcome = { outcome_code: "RESOLVED_SELLER_FAVOUR" };
  const resolved = await worker.fetch(new Request("https://marketplace-api.ph7builder.com/v1/webhooks/paypal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(event),
  }), env);
  assert.equal(resolved.status, 200);
  assert.equal(env.ORDERS.orders[0].status, "DISPUTED");
  assert.equal((await worker.fetch(new Request(downloadUrl), env)).status, 404);
});

test("unverified webhook cannot change an order", async () => {
  const client = paypal();
  client.verifyWebhook = async () => ({ verification_status: "FAILURE" });
  const worker = newWorker(client);
  const env = environment();
  const response = await worker.fetch(new Request("https://marketplace-api.ph7builder.com/v1/webhooks/paypal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "WH-FAKE-123", event_type: "PAYMENT.CAPTURE.REFUNDED", resource: {} }),
  }), env);
  assert.equal(response.status, 400);
  assert.equal(env.ORDERS.db.prepare("SELECT count(*) AS n FROM marketplace_webhook_events").get().n, 0);
});

test("purchase recovery validates PayPal payer email without storing it", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  const wrong = await worker.fetch(request("/v1/recover", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.1" },
    body: JSON.stringify({ orderId: "ORDER123456789", email: "wrong@example.com" }),
  }), env);
  assert.equal(wrong.status, 404);
  const recovered = await worker.fetch(request("/v1/recover", {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.1" },
    body: JSON.stringify({ orderId: "ORDER123456789", email: "buyer@example.com" }),
  }), env);
  assert.equal(recovered.status, 200);
  assert.match((await recovered.json()).downloadUrl, /\/v1\/download\//);
  assert.equal("email" in env.ORDERS.orders[0], false);
});

test("recovery reconciles a missing capture record without charging again or reopening a dispute", async () => {
  const client = paypal();
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  const recover = () => worker.fetch(request("/v1/recover", {
    method: "POST",
    body: JSON.stringify({ orderId: "ORDER123456789", email: "buyer@example.com" }),
  }), env);

  assert.equal(env.ORDERS.orders[0].status, "CREATED");
  client.state.remoteCaptureStatus = "PENDING";
  assert.equal((await recover()).status, 404);
  client.state.remoteCaptureStatus = "COMPLETED";
  client.state.mismatchedCapture = true;
  assert.equal((await recover()).status, 404);
  client.state.mismatchedCapture = false;
  const recovered = await recover();
  assert.equal(recovered.status, 200);
  const { downloadUrl } = await recovered.json();
  assert.equal((await worker.fetch(new Request(downloadUrl), env)).status, 200);
  assert.equal(env.ORDERS.orders[0].status, "COMPLETED");
  assert.equal(env.ORDERS.orders[0].paypal_capture_id, "CAPTURE123456");
  assert.equal(client.state.captureCalls, 0);

  env.ORDERS.db.exec("UPDATE marketplace_orders SET status = 'DISPUTED'");
  assert.equal((await recover()).status, 404);
  assert.equal((await worker.fetch(new Request(downloadUrl), env)).status, 404);
  assert.equal(env.ORDERS.orders[0].status, "DISPUTED");
});

test("a retry after PayPal already captured the order verifies it via an order lookup", async () => {
  const fixture = paypal();
  const client = createPayPalClient({ fetchImpl: async (url) => {
    switch (new URL(url).pathname) {
      case "/v1/oauth2/token": return Response.json({ access_token: "example-token" });
      case "/v2/checkout/orders": return Response.json({ id: "ORDER123456789", status: "CREATED", links: approvalLinks });
      case "/v2/checkout/orders/ORDER123456789/capture": return Response.json({
        name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_ALREADY_CAPTURED" }],
      }, { status: 422 });
      case "/v2/checkout/orders/ORDER123456789": return Response.json(await fixture.getOrder());
      default: assert.fail("Unexpected PayPal API path");
    }
  } });
  const worker = newWorker(client);
  const env = environment();
  await createOrder(worker, env);
  const result = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
    method: "POST",
    headers: { "Idempotency-Key": "capture-idempotency-key-1234" },
  }), env);
  assert.equal(result.status, 200);
  assert.equal(env.ORDERS.orders[0].status, "COMPLETED");
});

test("download tokens reject path-shaped product identifiers", async () => {
  const env = environment();
  const token = await createDownloadToken({
    orderId: "ORDER123456789",
    productId: "../../secret",
    productVersion: "1.0.0",
    exp: fixedNow + 1000,
  }, env.DOWNLOAD_SIGNING_SECRET);
  const response = await newWorker(paypal()).fetch(
    new Request(`https://marketplace-api.ph7builder.com/v1/download/${token}`),
    env,
  );
  assert.equal(response.status, 404);
});

test("PayPal webhook verification keeps the original event JSON", () => {
  const headers = new Headers({
    "paypal-auth-algo": "SHA256withRSA",
    "paypal-cert-url": "https://api.paypal.com/cert.pem",
    "paypal-transmission-id": "transmission-123",
    "paypal-transmission-sig": "signature-123",
    "paypal-transmission-time": "2026-11-27T00:00:00Z",
  });
  const rawEvent = '{\n  "id": "WH-RAW-123",\n  "event_type": "PAYMENT.CAPTURE.COMPLETED"\n}';
  const payload = paypalWebhookVerificationPayload(headers, rawEvent, "webhook-123");
  assert.ok(payload.endsWith(`"webhook_event":${rawEvent}}`));
  assert.equal(JSON.parse(payload).webhook_event.id, "WH-RAW-123");
});

test("PayPal errors identify the failed step without retaining the response body", async () => {
  const env = environment();
  const oauthFailure = createPayPalClient({ fetchImpl: async (url) => {
    assert.equal(new URL(url).pathname, "/v1/oauth2/token");
    return Response.json({ error: "invalid_client", error_description: "Private provider diagnostic" }, { status: 401 });
  } });

  await assert.rejects(oauthFailure.createOrder(env, {}, "example-request"), (error) => {
    assert.equal(error.operation, "oauth_token");
    assert.equal(error.status, 401);
    assert.equal(error.code, "invalid_client");
    assert.equal("details" in error, false);
    return true;
  });

  const orderFailure = createPayPalClient({ fetchImpl: async (url) => {
    if (new URL(url).pathname === "/v1/oauth2/token") return Response.json({ access_token: "example-token" });
    return new Response("<html>Provider response</html>", { status: 503 });
  } });

  await assert.rejects(orderFailure.createOrder(env, {}, "example-request"), {
    name: "PayPalApiError",
    operation: "create_order",
    status: 503,
    code: undefined,
  });
});

// Exercise the same checkout and delivery path for every catalogue entry. The
// synthetic releases exist only in this test; public candidates stay closed.
test("every catalogue product supports isolated payment, exact delivery and recovery when released", async () => {
  const products = productManifests.filter((manifest) => manifest.verification.status !== "retired");
  const packageDirectory = process.env.MARKETPLACE_TEST_PACKAGE_DIRECTORY;
  const packageBytes = new Map();
  const releases = await Promise.all(products.map(async (manifest) => {
    const bytes = packageDirectory
      ? await readFile(join(packageDirectory, manifest.package.filename))
      : Buffer.from(`${manifest.id}@${manifest.version}`);
    const checksum = createHash("sha256").update(bytes).digest("hex");
    if (packageDirectory) {
      assert.equal(bytes.byteLength, manifest.package.sizeBytes, manifest.id);
      assert.equal(checksum, manifest.package.sha256, manifest.id);
    }
    packageBytes.set(manifest.id, bytes);
    return {
      ...manifest,
      package: { ...manifest.package, sizeBytes: bytes.byteLength, sha256: checksum },
      verification: { ...manifest.verification, status: "verified" },
      purchasable: true,
    };
  }));
  const simulatedCatalog = new Map(releases.map((release) => [release.id, release]));
  const actualCatalog = new Map(products.map((manifest) => [manifest.id, manifest]));
  for (const release of releases) {
    const amount = `${release.pricing.minimum}.00`;
    const client = paypal({ purchasedProduct: release, amount });
    const env = environment();
    env.PACKAGES.getWithMetadata = async (key) => {
      const stored = releases.find((item) => item.package.artifactKey === key);
      return stored ? {
        value: Uint8Array.from(packageBytes.get(stored.id)).buffer,
        metadata: { sha256: stored.package.sha256, sizeBytes: stored.package.sizeBytes, contentType: "application/zip" },
      } : null;
    };
    const body = orderBody({ productId: release.id, productVersion: release.version, amount });
    if (!actualCatalog.get(release.id).purchasable) {
      const closed = await createOrder(newWorker(client, { catalog: actualCatalog }), env, "candidate-closed-1234", body);
      assert.equal(closed.status, 404, release.id);
      assert.equal(client.state.createCalls, 0);
    }
    const worker = newWorker(client, { catalog: simulatedCatalog });
    assert.equal((await createOrder(worker, env, "catalogue-order-1234", body)).status, 201, release.id);
    assert.equal(client.state.lastPayload.purchase_units[0].custom_id, `${release.id}@${release.version}`);
    assert.equal(client.state.lastPayload.purchase_units[0].amount.value, amount);
    assert.equal(client.state.lastPayload.payment_source.paypal.experience_context.return_url,
      `https://ph7builder.com/marketplace/${release.id}/?checkout=return`);
    const other = releases.find((item) => item.id !== release.id);
    if (other) {
      const wrong = await createOrder(worker, env, "catalogue-order-1234", orderBody({
        productId: other.id, productVersion: other.version, amount: `${other.pricing.minimum}.00`,
      }));
      assert.equal(wrong.status, 409, "An existing order cannot be moved to another product");
    }
    const capture = await worker.fetch(request("/v1/orders/ORDER123456789/capture", {
      method: "POST", headers: { "Idempotency-Key": "capture-catalogue-order-1234" },
    }), env);
    assert.equal(capture.status, 200, release.id);
    const purchase = await capture.json();
    assert.equal(purchase.filename, release.package.filename);
    assert.equal(purchase.sha256, release.package.sha256);
    const download = await worker.fetch(new Request(purchase.downloadUrl), env);
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("Content-Disposition"), `attachment; filename="${release.package.filename}"`);
    assert.equal(download.headers.get("X-Package-SHA256"), release.package.sha256);
    assert.ok(Buffer.from(await download.arrayBuffer()).equals(packageBytes.get(release.id)), release.id);

    // A new release can go live before a buyer asks for a replacement link.
    const next = nextPatchRelease(release);
    next.package.sha256 = createHash("sha256").update(next.package.filename).digest("hex");
    const afterUpdate = newWorker(client, { catalog: new Map(simulatedCatalog).set(release.id, next) });
    const recovery = await afterUpdate.fetch(request("/v1/recover", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: "ORDER123456789", email: "buyer@example.com" }),
    }), env);
    assert.equal(recovery.status, 200, release.id);
    const receipt = await recovery.json();
    assert.equal(receipt.filename, purchase.filename);
    assert.equal(receipt.sha256, purchase.sha256);
    const recovered = await afterUpdate.fetch(new Request(receipt.downloadUrl), env);
    assert.equal(recovered.status, 200, release.id);
    assert.equal(recovered.headers.get("Content-Disposition"), `attachment; filename="${release.package.filename}"`);
    assert.equal(recovered.headers.get("X-Package-SHA256"), release.package.sha256);
    assert.ok(Buffer.from(await recovered.arrayBuffer()).equals(packageBytes.get(release.id)), release.id);
    assert.equal(client.state.captureCalls, 1);
  }
});
