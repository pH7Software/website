export {};

import { contributionMessage, isMarketplaceCheckoutReady, isPayPalApprovalUrl, normalizeUsdAmount, parseUsdCents } from "../lib/marketplace.mjs";

type MarketplaceApiConfig = {
  enabled: boolean;
  environment: "sandbox" | "production";
  clientId?: string;
};

type PendingCheckout = { orderId: string; idempotencyKey: string };

class CheckoutRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const panel = document.querySelector<HTMLElement>("[data-marketplace-checkout]");
const form = panel?.querySelector<HTMLFormElement>(".contribution-form");
const statusMessage = panel?.querySelector<HTMLElement>("[data-checkout-status]");
const result = panel?.querySelector<HTMLElement>("[data-checkout-result]");
const receiptOrder = result?.querySelector<HTMLElement>("[data-checkout-order-id]");
const download = result?.querySelector<HTMLAnchorElement>("[data-checkout-download]");
const retry = result?.querySelector<HTMLButtonElement>("[data-checkout-retry]");
const copyOrder = result?.querySelector<HTMLButtonElement>("[data-checkout-copy-order]");
const copyStatus = result?.querySelector<HTMLElement>("[data-checkout-copy-status]");
const finalAmount = panel?.querySelector<HTMLElement>("[data-final-amount]");
const contributionFeedback = panel?.querySelector<HTMLElement>("[data-contribution-message]");
const checkoutHeading = panel?.querySelector<HTMLElement>("[data-checkout-heading]");
const amountLabel = panel?.querySelector<HTMLElement>("[data-checkout-amount-label]");
const amountNote = panel?.querySelector<HTMLElement>("[data-checkout-amount-note]");
const checkoutPaused = panel?.querySelector<HTMLElement>("[data-checkout-paused]");
const checkoutAvailability = panel?.querySelector<HTMLElement>("[data-checkout-availability]");
const submit = form?.querySelector<HTMLButtonElement>("[data-checkout-submit]");
const apiOrigin = panel?.dataset.apiOrigin;
const checkoutEligible = panel?.dataset.marketplaceCheckout === "eligible";
const sandboxAllowed = panel?.dataset.sandboxAllowed === "true";
const productId = panel?.dataset.productId;
const productVersion = panel?.dataset.productVersion;
const checkoutStorageKey = `marketplace:${productId}:${productVersion}`;
const orderIdPattern = /^[A-Za-z0-9-]{10,64}$/u;
const checkoutKeyPattern = /^[a-f0-9-]{36}$/u;
const isPayPalReturn = new URLSearchParams(window.location.search).get("checkout") === "return";
let environment: MarketplaceApiConfig["environment"] | undefined;
let checkoutReady = false;
let returnedCheckout: PendingCheckout | null = null;
let verifyingPayment = false;
const minimum = Number(panel?.dataset.minimum ?? "0");
const suggested = Number(panel?.dataset.suggested ?? "0");
const minimumCents = parseUsdCents(minimum);

const selectedAmount = () => {
  const selected = form?.querySelector<HTMLInputElement>("input[name='contribution']:checked");
  if (!selected) return null;
  if (selected.value !== "custom") return normalizeUsdAmount(selected.value);

  const custom = form?.elements.namedItem("customAmount");
  return custom instanceof HTMLInputElement && custom.value !== ""
    ? normalizeUsdAmount(custom.value)
    : null;
};

const showStatus = (message: string) => {
  if (statusMessage) statusMessage.textContent = message;
};

const setCheckoutReady = (ready: boolean) => {
  checkoutReady = ready;
  if (submit) {
    submit.hidden = !ready || isPayPalReturn;
    submit.disabled = submit.hidden;
  }
  if (checkoutAvailability && !ready) checkoutAvailability.textContent = "Checkout is currently paused.";
  if (checkoutPaused) checkoutPaused.hidden = ready || isPayPalReturn;
  if (checkoutHeading) checkoutHeading.textContent = ready ? "Choose what the extension is worth to you." : "Preview your contribution.";
  if (amountLabel) amountLabel.textContent = ready ? "Final amount" : "Contribution preview";
  if (amountNote) amountNote.textContent = ready ? "Confirmed again by PayPal" : "No payment can start yet";
};

const updateAmount = () => {
  const amount = selectedAmount();
  if (finalAmount) finalAmount.textContent = amount ? `$${amount} USD` : "Choose an amount";
  if (contributionFeedback) {
    contributionFeedback.textContent = contributionMessage({ amount: amount ?? "", minimum, suggested });
  }
};

const requestJson = async (url: string, options?: RequestInit) => {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new CheckoutRequestError(response.status, typeof body.error === "string" ? body.error : "Checkout request failed.");
  }
  return body;
};

const clearCheckoutReturn = (url: URL) => {
  for (const key of ["checkout", "token", "PayerID"]) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", url);
};

copyOrder?.addEventListener("click", async () => {
  const orderId = receiptOrder?.textContent;
  if (!orderId || !copyStatus) return;
  try {
    await navigator.clipboard.writeText(orderId);
    copyStatus.textContent = "Order ID copied.";
  } catch {
    copyStatus.textContent = "You can select and copy the order ID above.";
  }
});

const checkReturnedPayment = async () => {
  if (!returnedCheckout || verifyingPayment) return;
  const { orderId, idempotencyKey } = returnedCheckout;
  verifyingPayment = true;
  if (retry) retry.disabled = true;
  showStatus("Verifying payment…");
  try {
    const capture = await requestJson(`${apiOrigin}/v1/orders/${encodeURIComponent(orderId)}/capture`, {
      method: "POST",
      headers: { "Idempotency-Key": `capture-${idempotencyKey}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (capture.status === "PENDING") {
      showStatus("PayPal is still processing this payment. Check this order again in a moment.");
      if (retry) retry.hidden = false;
      return;
    }
    if (capture.status !== "COMPLETED" || typeof capture.downloadUrl !== "string") {
      throw new Error("Payment could not be verified.");
    }

    if (download) {
      download.href = capture.downloadUrl;
      download.hidden = false;
    }
    if (retry) retry.hidden = true;
    sessionStorage.removeItem(checkoutStorageKey);
    clearCheckoutReturn(new URL(window.location.href));
    showStatus("Payment verified. Keep the order ID for purchase recovery.");
  } catch (error) {
    if (error instanceof CheckoutRequestError && error.status === 409) {
      showStatus("This order is no longer eligible for a download. Keep the order ID if you need support.");
      if (retry) retry.hidden = true;
      return;
    }
    showStatus("Payment could not be verified yet. Check this order again or use purchase recovery.");
    if (retry) retry.hidden = false;
  } finally {
    verifyingPayment = false;
    if (retry) retry.disabled = false;
  }
};

const handlePayPalReturn = async () => {
  const url = new URL(window.location.href);
  const outcome = url.searchParams.get("checkout");
  if (outcome !== "return" && outcome !== "cancelled") return;

  if (outcome === "cancelled") {
    sessionStorage.removeItem(checkoutStorageKey);
    clearCheckoutReturn(url);
    showStatus("Checkout cancelled. No payment was captured.");
    return;
  }

  const orderId = url.searchParams.get("token");
  if (checkoutPaused) checkoutPaused.hidden = true;
  if (orderId && orderIdPattern.test(orderId) && receiptOrder && result) {
    receiptOrder.textContent = orderId;
    result.hidden = false;
  }
  const stored = sessionStorage.getItem(checkoutStorageKey);
  const pending: PendingCheckout | null = stored ? JSON.parse(stored) : null;
  if (!orderId || !orderIdPattern.test(orderId) || pending?.orderId !== orderId
    || !checkoutKeyPattern.test(pending.idempotencyKey)) {
    showStatus("This browser could not match the returning PayPal order. Use purchase recovery for a completed payment.");
    return;
  }

  returnedCheckout = pending;
  await checkReturnedPayment();
};

retry?.addEventListener("click", checkReturnedPayment);

if (checkoutEligible && apiOrigin) {
  void (async () => {
    try {
      await handlePayPalReturn();
    } catch {
      showStatus("Checkout could not be restored in this browser. Use purchase recovery for a completed payment.");
    }
    const config: MarketplaceApiConfig = await requestJson(`${apiOrigin}/v1/config`, {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const ready = isMarketplaceCheckoutReady(config, sandboxAllowed);
    if (ready) environment = config.environment;
    setCheckoutReady(ready);
  })().catch(() => setCheckoutReady(false));
}

form?.addEventListener("change", updateAmount);
form?.addEventListener("input", (event) => {
  if (event.target instanceof HTMLInputElement && event.target.name === "customAmount") {
    const customOption = form.querySelector<HTMLInputElement>("input[name='contribution'][value='custom']");
    if (customOption) customOption.checked = true;
  }
  updateAmount();
});

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isPayPalReturn) return;
  if (!checkoutReady || !environment || !apiOrigin || !productId || !productVersion) {
    showStatus("Checkout is temporarily paused.");
    return;
  }
  const amount = selectedAmount();
  const amountCents = amount === null ? null : parseUsdCents(amount);
  if (amountCents === null || minimumCents === null || amountCents < minimumCents) {
    showStatus(`Choose at least $${minimum.toFixed(2)} USD.`);
    return;
  }

  if (submit) submit.disabled = true;
  showStatus("Preparing secure PayPal checkout…");

  try {
    const idempotencyKey = crypto.randomUUID();
    const order = await requestJson(`${apiOrigin}/v1/orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({ productId, productVersion, amount, currency: "USD" }),
    });
    if (typeof order.orderId !== "string" || !orderIdPattern.test(order.orderId)
      || !isPayPalApprovalUrl(order.approvalUrl, environment, order.orderId)) {
      throw new Error("PayPal checkout link is invalid.");
    }
    const pending: PendingCheckout = { orderId: order.orderId, idempotencyKey };
    sessionStorage.setItem(checkoutStorageKey, JSON.stringify(pending));
    window.location.assign(order.approvalUrl);
  } catch {
    showStatus("PayPal checkout could not be opened. Please try again.");
    if (submit) submit.disabled = !checkoutReady;
  }
});

updateAmount();
