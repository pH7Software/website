import { showPurchasedPackage } from "./marketplace-package";
import { orderIdPattern, recoveryOrderStorageKey } from "./purchase-recovery-handoff";
export {};

import { contributionMessage, isContributionAllowed, isMarketplaceCheckoutReady, isPayPalApprovalUrl, maximumContribution, normalizeUsdAmount } from "../lib/marketplace.mjs";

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
const contributionFields = form?.querySelector<HTMLFieldSetElement>("fieldset");
const customAmount = form?.querySelector<HTMLInputElement>("[name='customAmount']");
const customAmountLabel = form?.querySelector<HTMLElement>("[data-custom-amount]");
const statusMessage = panel?.querySelector<HTMLElement>("[data-checkout-status]");
const offer = panel?.querySelector<HTMLElement>("[data-checkout-offer]");
const result = panel?.querySelector<HTMLElement>("[data-checkout-result]");
const receiptTitle = result?.querySelector<HTMLElement>("[data-checkout-receipt-title]");
const receiptStatus = result?.querySelector<HTMLElement>("[data-checkout-receipt-status]");
const orderTools = result?.querySelector<HTMLElement>("[data-checkout-order-tools]");
const receiptOrder = result?.querySelector<HTMLElement>("[data-checkout-order-id]");
const delivery = result?.querySelector<HTMLElement>("[data-checkout-delivery]");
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
const refreshAvailability = panel?.querySelector<HTMLButtonElement>("[data-checkout-refresh]");
const submit = form?.querySelector<HTMLButtonElement>("[data-checkout-submit]");
const apiOrigin = panel?.dataset.apiOrigin;
const checkoutEligible = panel?.dataset.marketplaceCheckout === "eligible";
const sandboxAllowed = panel?.dataset.sandboxAllowed === "true";
const productId = panel?.dataset.productId;
const productVersion = panel?.dataset.productVersion;
const checkoutStorageKey = `marketplace:${productId}:${productVersion}`;

// Keep only a recovery hint per module, even when the listing changes version.
const receiptKey = `marketplace-receipt:${productId}`;
const checkoutKeyPattern = /^[a-f0-9-]{36}$/u;
const checkoutOutcome = new URLSearchParams(window.location.search).get("checkout");
const isPayPalReturn = checkoutOutcome === "return";
let environment: MarketplaceApiConfig["environment"] | undefined;
let checkoutReady = false;
let checkingAvailability = false;
let preparingCheckout = false;
let returnedCheckout: PendingCheckout | null = null;
let returnedStorageKey = checkoutStorageKey;
let verifyingPayment = false;
const minimum = Number(panel?.dataset.minimum ?? "0");
const suggested = Number(panel?.dataset.suggested ?? "0");
const contributionProduct = { pricing: { minimum, currency: "USD" } } as const;
const customAmountPattern = new RegExp(String.raw`^\d{0,${String(maximumContribution).length}}(?:[.,]\d{0,2})?$`);
const formatTotal = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
let lastCustomAmount = "";

const selectedContribution = () =>
  form?.querySelector<HTMLInputElement>("input[name='contribution']:checked")?.value;

const selectedAmount = () => {
  const contribution = selectedContribution();
  const amount = contribution === "custom"
    ? customAmount?.value.replace(",", ".").replace(/\.$/u, "")
    : contribution;
  return amount ? normalizeUsdAmount(amount) : null;
};

const isPayableAmount = (amount: string | null): amount is string =>
  amount !== null && isContributionAllowed(contributionProduct, amount);

const showStatus = (message: string) => {
  const target = isPayPalReturn ? receiptStatus : statusMessage;
  if (target) target.textContent = message;
};

const updateAmount = () => {
  const isCustom = selectedContribution() === "custom";
  const amount = selectedAmount();
  const isPayable = isPayableAmount(amount);
  if (customAmount) {
    customAmount.disabled = !isCustom;
    customAmount.setAttribute("aria-invalid", String(isCustom && !isPayable && customAmount.value !== ""));
  }
  if (customAmountLabel) customAmountLabel.hidden = !isCustom;
  if (finalAmount) finalAmount.textContent = isPayable ? `${formatTotal.format(Number(amount))} USD` : "—";
  if (contributionFeedback) {
    contributionFeedback.textContent = contributionMessage({ amount: amount ?? "", minimum, suggested });
  }
  if (contributionFields) contributionFields.disabled = preparingCheckout;
  if (submit) submit.disabled = submit.hidden || !isPayable || preparingCheckout;
};

const setCheckoutReady = (ready: boolean) => {
  checkoutReady = ready;
  if (submit) submit.hidden = !ready;
  if (checkoutAvailability && !ready) checkoutAvailability.textContent = "Checkout is currently paused.";
  if (checkoutPaused) checkoutPaused.hidden = ready;
  if (checkoutHeading) checkoutHeading.textContent = ready ? "Choose your contribution." : "Preview your contribution.";
  if (amountLabel) amountLabel.textContent = ready ? "Total" : "Contribution preview";
  if (amountNote) amountNote.textContent = ready ? "One-time payment" : "No payment can start yet";
  updateAmount();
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

    if (download && delivery) {
      showPurchasedPackage(delivery, capture);
      download.href = capture.downloadUrl;
      delivery.hidden = false;
    }
    if (retry) retry.hidden = true;
    try {
      sessionStorage.removeItem(returnedStorageKey);
      sessionStorage.setItem(receiptKey, orderId);
    } catch {
      // The payment was confirmed even if this tab cannot remember the order ID.
    }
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

result?.querySelector("[data-checkout-recovery]")?.addEventListener("click", () => {
  const orderId = receiptOrder?.textContent ?? "";
  if (!orderIdPattern.test(orderId)) return;
  try {
    // Keep the handoff out of URLs and referrers. The recovery API still verifies the payer.
    sessionStorage.setItem(recoveryOrderStorageKey, orderId);
  } catch {
    // Recovery remains usable by entering the order ID manually.
  }
});

function showOrderId(orderId: string) {
  if (receiptOrder && orderTools) {
    receiptOrder.textContent = orderId;
    orderTools.hidden = false;
  }
}

function restoreReceipt(): boolean {
  const forget = result?.querySelector<HTMLButtonElement>("[data-checkout-forget-order]");
  if (!productId || !offer || !result || !receiptStatus || !receiptOrder || !orderTools || !forget) return false;

  let orderId: string | null;
  try {
    orderId = sessionStorage.getItem(receiptKey);
  } catch {
    return false;
  }
  if (!orderId || !orderIdPattern.test(orderId)) return false;

  offer.hidden = true;
  result.hidden = false;
  showOrderId(orderId);
  receiptStatus.textContent = "Need the ZIP again? Recover your download with this order ID and your PayPal email. No second payment needed.";
  forget.hidden = false;
  forget.addEventListener("click", () => {
    try {
      sessionStorage.removeItem(receiptKey);
      if (sessionStorage.getItem(recoveryOrderStorageKey) === orderId) {
        sessionStorage.removeItem(recoveryOrderStorageKey);
      }
    } catch {
      receiptStatus.textContent = "Your browser couldn’t clear this order ID. Close this tab to end the session.";
      return;
    }
    receiptOrder.textContent = "";
    orderTools.hidden = true;
    result.hidden = true;
    offer.hidden = false;
    checkoutHeading?.focus();
    void checkAvailability();
  });
  return true;
}

const handlePayPalReturn = async () => {
  if (checkoutOutcome !== "return" && checkoutOutcome !== "cancelled") return;
  const url = new URL(window.location.href);
  if (checkoutOutcome === "cancelled") {
    sessionStorage.removeItem(checkoutStorageKey);
    clearCheckoutReturn(url);
    showStatus("Checkout cancelled. No payment was captured.");
    return;
  }

  const orderId = url.searchParams.get("token");
  // A new module version may have been published while the buyer was at PayPal.
  // Find the original order in this tab's storage, even on the updated page.
  const prefix = `marketplace:${productId}:`;
  if (orderId && orderIdPattern.test(orderId)) {
    showOrderId(orderId);
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const pending: PendingCheckout | null = JSON.parse(sessionStorage.getItem(key) ?? "null");
        if (pending?.orderId === orderId && checkoutKeyPattern.test(pending.idempotencyKey)) {
          returnedCheckout = pending;
          returnedStorageKey = key;
          break;
        }
      } catch {
        continue;
      }
    }
  }
  if (!returnedCheckout) {
    showStatus("This browser could not match the returning PayPal order. Use purchase recovery for a completed payment.");
    return;
  }

  await checkReturnedPayment();
};

retry?.addEventListener("click", checkReturnedPayment);

async function checkAvailability() {
  if (!apiOrigin || !checkoutEligible || isPayPalReturn || offer?.hidden || checkoutReady || checkingAvailability) return;
  checkingAvailability = true;
  refreshAvailability?.setAttribute("aria-disabled", "true");
  if (checkoutAvailability) checkoutAvailability.textContent = "Checking PayPal availability…";
  try {
    const config: MarketplaceApiConfig = await requestJson(`${apiOrigin}/v1/config`, {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const ready = isMarketplaceCheckoutReady(config, sandboxAllowed);
    if (ready) environment = config.environment;
    setCheckoutReady(ready);
  } catch {
    setCheckoutReady(false);
    if (checkoutAvailability) checkoutAvailability.textContent = "Couldn’t reach PayPal checkout. Check your connection and try again.";
  } finally {
    checkingAvailability = false;
    refreshAvailability?.removeAttribute("aria-disabled");
    if (refreshAvailability) {
      if (checkoutReady && document.activeElement === refreshAvailability) {
        (submit?.disabled ? customAmount : submit)?.focus();
      }
      refreshAvailability.hidden = checkoutReady;
    }
  }
}

if (isPayPalReturn) {
  if (offer) offer.hidden = true;
  if (result) result.hidden = false;
  receiptTitle?.focus({ preventScroll: true });
  receiptTitle?.scrollIntoView({ block: "start", behavior: "instant" });
  const recoveryMessage = "Checkout could not be restored in this browser. Use purchase recovery for a completed payment.";
  if (checkoutEligible && apiOrigin) {
    void handlePayPalReturn().catch(() => showStatus(recoveryMessage));
  } else {
    showStatus(recoveryMessage);
  }
} else if (checkoutEligible && apiOrigin) {
  void (async () => {
    try {
      if (!checkoutOutcome && restoreReceipt()) return;
      await handlePayPalReturn();
    } catch {
      showStatus("Checkout could not be restored in this browser. Use purchase recovery for a completed payment.");
    }
    await checkAvailability();
  })();
  refreshAvailability?.addEventListener("click", checkAvailability);
  window.addEventListener("online", checkAvailability);
}

form?.addEventListener("change", updateAmount);
customAmount?.addEventListener("beforeinput", (event) => {
  const { selectionStart, selectionEnd, value } = customAmount;
  if (!event.cancelable || event.data === null || selectionStart === null || selectionEnd === null) return;
  const nextValue = value.slice(0, selectionStart) + event.data + value.slice(selectionEnd);
  if (!customAmountPattern.test(nextValue)) event.preventDefault();
});
customAmount?.addEventListener("input", () => {
  // Paste and some mobile keyboards can insert text without a cancellable beforeinput event.
  if (customAmountPattern.test(customAmount.value)) lastCustomAmount = customAmount.value;
  else customAmount.value = lastCustomAmount;
  updateAmount();
});
window.addEventListener("pageshow", (event) => {
  if (!event.persisted || !preparingCheckout) return;
  preparingCheckout = false;
  showStatus("");
  updateAmount();
});

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isPayPalReturn || offer?.hidden || preparingCheckout) return;
  if (!checkoutReady || !environment || !apiOrigin || !productId || !productVersion) {
    showStatus("Checkout is temporarily paused.");
    return;
  }
  const amount = selectedAmount();
  if (!isPayableAmount(amount)) {
    showStatus(contributionMessage({ amount: amount ?? "", minimum, suggested }));
    return;
  }

  preparingCheckout = true;
  updateAmount();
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
    preparingCheckout = false;
    updateAmount();
  }
});

updateAmount();
