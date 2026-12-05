const paypalBaseUrl = (environment) => environment === "production"
  ? "https://api-m.paypal.com"
  : "https://api-m.sandbox.paypal.com";

export class PayPalApiError extends Error {
  constructor(operation, status, code, alreadyCaptured = false) {
    super("PayPal request failed.");
    this.name = "PayPalApiError";
    this.operation = operation;
    this.status = status;
    this.code = code;
    this.alreadyCaptured = alreadyCaptured;
  }
}

const readJson = async (response, operation) => {
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const code = data?.name ?? data?.error;
    const safeCode = typeof code === "string" && /^[A-Za-z][A-Za-z0-9_]{1,63}$/u.test(code) ? code : undefined;
    const alreadyCaptured = operation === "capture_order" && response.status === 422
      && Array.isArray(data?.details) && data.details.some((detail) => detail?.issue === "ORDER_ALREADY_CAPTURED");
    throw new PayPalApiError(operation, response.status, safeCode, alreadyCaptured);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : {};
};

export const paypalWebhookVerificationPayload = (headers, rawEvent, webhookId) => {
  const fields = {
    auth_algo: headers.get("paypal-auth-algo"),
    cert_url: headers.get("paypal-cert-url"),
    transmission_id: headers.get("paypal-transmission-id"),
    transmission_sig: headers.get("paypal-transmission-sig"),
    transmission_time: headers.get("paypal-transmission-time"),
    webhook_id: webhookId,
  };
  const prefix = JSON.stringify(fields).slice(0, -1);
  return `${prefix},"webhook_event":${rawEvent}}`;
};

export const createPayPalClient = ({ fetchImpl = fetch } = {}) => {
  const accessToken = async (env) => {
    const response = await fetchImpl(`${paypalBaseUrl(env.PAYPAL_ENVIRONMENT)}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    const data = await readJson(response, "oauth_token");
    if (typeof data.access_token !== "string") throw new Error("PayPal did not return an access token.");
    return data.access_token;
  };

  const request = async (env, operation, path, options = {}) => {
    const token = await accessToken(env);
    return readJson(await fetchImpl(`${paypalBaseUrl(env.PAYPAL_ENVIRONMENT)}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(options.headers ?? {}),
      },
    }), operation);
  };

  return {
    createOrder: (env, payload, requestId) => request(env, "create_order", "/v2/checkout/orders", {
      method: "POST",
      headers: { "PayPal-Request-Id": requestId },
      body: JSON.stringify(payload),
    }),
    captureOrder: (env, orderId, requestId) => request(env, "capture_order", `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
      method: "POST",
      headers: { "PayPal-Request-Id": requestId, Prefer: "return=representation" },
    }),
    getOrder: (env, orderId) => request(env, "read_order", `/v2/checkout/orders/${encodeURIComponent(orderId)}`),
    verifyWebhook: (env, headers, rawEvent) => request(env, "verify_webhook", "/v1/notifications/verify-webhook-signature", {
      method: "POST",
      body: paypalWebhookVerificationPayload(headers, rawEvent, env.PAYPAL_WEBHOOK_ID),
    }),
  };
};

export const paypalOrderPayload = ({ product, amount, reference, merchantId, marketplaceOrigin }) => ({
  intent: "CAPTURE",
  purchase_units: [{
    reference_id: reference,
    custom_id: `${product.id}@${product.version}`,
    description: product.name,
    payee: { merchant_id: merchantId },
    amount: { currency_code: "USD", value: amount },
  }],
  payment_source: {
    paypal: {
      experience_context: {
        shipping_preference: "NO_SHIPPING",
        user_action: "PAY_NOW",
        return_url: `${marketplaceOrigin}/marketplace/${product.id}/?checkout=return`,
        cancel_url: `${marketplaceOrigin}/marketplace/${product.id}/?checkout=cancelled`,
      },
    },
  },
});
