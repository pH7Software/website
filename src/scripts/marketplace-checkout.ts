import { showPurchasedPackage } from "./marketplace-package";
import { orderIdPattern, recoveryOrderStorageKey } from "./purchase-recovery-handoff";
import { checkoutStorageKey, findCheckout, type PendingCheckout } from "../lib/checkout-order";

import { contributionMessage, isContributionAllowed, isMarketplaceCheckoutReady, isPayPalApprovalUrl, maximumContribution, normalizeUsdAmount } from "../lib/marketplace.mjs";
import type { loadPayPalSessionFactory } from "./paypal-button";

type MarketplaceApiConfig = {
  enabled: boolean;
  environment: "sandbox" | "production";
  clientId?: string;
};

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
// Keep only a recovery hint per module, even when the listing changes version.
const receiptKey = `marketplace-receipt:${productId}`;
const checkoutOutcome = new URLSearchParams(window.location.search).get("checkout");
const isPayPalReturn = checkoutOutcome === "return";
let environment: MarketplaceApiConfig["environment"] | undefined;
let checkoutReady = false;
let checkingAvailability = false;
let preparingCheckout = false;
let returnedCheckout: ReturnType<typeof findCheckout> = null;
let verifyingPayment = false;
const paypalButton = panel?.querySelector<HTMLElement>("[data-paypal-v6]");
let createSession: Awaited<ReturnType<typeof loadPayPalSessionFactory>> = null;
let activeAttempt: { orderId?: string } | undefined;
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
  if (paypalButton) paypalButton.hidden = !createSession || !checkoutReady || !isPayable;
  if (submit) submit.hidden = !checkoutReady || Boolean(createSession && isPayable);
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
  const { orderId, idempotencyKey, key } = returnedCheckout;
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
      sessionStorage.removeItem(key);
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
  const orderId = url.searchParams.get("token");
  if (orderId && orderIdPattern.test(orderId) && productId) {
    try {
      returnedCheckout = findCheckout(sessionStorage, productId, orderId);
      if (checkoutOutcome === "cancelled" && returnedCheckout) sessionStorage.removeItem(returnedCheckout.key);
    } catch {
      // Keep manual recovery available when the browser blocks storage.
    }
  }
  if (checkoutOutcome === "cancelled") {
    clearCheckoutReturn(url);
    showStatus("Checkout cancelled. No payment was captured.");
    return;
  }

  if (orderId && orderIdPattern.test(orderId) && receiptOrder && orderTools) {
    showOrderId(orderId);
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
    if (ready && config.environment === "sandbox" && config.clientId && paypalButton) {
      void enableSdkButton(config.clientId);
    }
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
  activeAttempt = undefined;
  preparingCheckout = false;
  showStatus("");
  updateAmount();
});

function beginCheckout(): boolean {
  // The PayPal return needs this tab to remember the order, even with the SDK.
  const key = "marketplace:storage-check";
  try {
    sessionStorage.setItem(key, "1");
    sessionStorage.removeItem(key);
  } catch {
    showStatus("Allow site storage or try another browser so we can match your PayPal order. No new order was created.");
    return false;
  }

  preparingCheckout = true;
  updateAmount();
  showStatus("Preparing secure PayPal checkout…");
  return true;
}

async function createCheckoutOrder(amount: string) {
  if (!environment || !apiOrigin || !productId || !productVersion) throw new Error("Checkout is unavailable.");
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
  sessionStorage.setItem(checkoutStorageKey(productId, productVersion, order.orderId), JSON.stringify(pending));
  return { orderId: order.orderId as string, approvalUrl: order.approvalUrl as string };
}

async function enableSdkButton(clientId: string) {
  if (!paypalButton) return;
  const restore = (message: string) => {
    activeAttempt = undefined;
    preparingCheckout = false;
    showStatus(message);
    updateAmount();
  };
  const useHostedCheckout = (message: string) => {
    if (!createSession) return;
    createSession = null;
    restore(message);
    if (submit && !submit.hidden && !submit.disabled) submit.focus({ preventScroll: true });
  };
  try {
    const { loadPayPalSessionFactory } = await import("./paypal-button");
    const factory = await loadPayPalSessionFactory(clientId);
    // The buyer may already have used the hosted button while the SDK was loading.
    if (!factory || preparingCheckout || offer?.hidden || !checkoutReady) return;
    createSession = factory;
    paypalButton.addEventListener("click", async () => {
      const amount = selectedAmount();
      if (preparingCheckout || offer?.hidden || !createSession || !isPayableAmount(amount)) return;
      if (!beginCheckout()) return;
      // Bind callbacks to this click so late events cannot reset a newer checkout.
      const attempt: { orderId?: string } = {};
      activeAttempt = attempt;
      let order: Promise<{ orderId: string }> | undefined;
      try {
        const session = createSession({
          onApprove({ orderId }) {
            if (activeAttempt !== attempt) return;
            if (!attempt.orderId || attempt.orderId !== orderId) {
              restore("This approval could not be matched to your order. Use purchase recovery if needed.");
              return;
            }
            activeAttempt = undefined;
            const receiptUrl = new URL(location.href);
            receiptUrl.searchParams.set("checkout", "return");
            receiptUrl.searchParams.set("token", orderId);
            location.assign(receiptUrl.href);
          },
          onCancel() {
            if (activeAttempt === attempt) restore("Checkout cancelled.");
          },
          onError() {
            if (activeAttempt === attempt) useHostedCheckout("Check your PayPal activity before trying again with the standard button.");
          },
        });
        order = createCheckoutOrder(amount).then(({ orderId }) => {
          attempt.orderId = orderId;
          return { orderId };
        });
        await Promise.all([session.start({ presentationMode: "auto" }, order), order]);
      } catch {
        if (activeAttempt === attempt) useHostedCheckout("PayPal could not open. You can continue with the standard PayPal button.");
        // The SDK can fail before it starts waiting for the Worker response.
        await order?.catch(() => {});
      }
    });
    updateAmount();
  } catch {
    // The standard hosted checkout stays available if the SDK cannot load.
  }
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isPayPalReturn || offer?.hidden || preparingCheckout) return;
  if (!checkoutReady || !environment || !apiOrigin || !productId || !productVersion) {
    showStatus("Checkout is temporarily paused.");
    return;
  }
  if (createSession) return;
  const amount = selectedAmount();
  if (!isPayableAmount(amount)) {
    showStatus(contributionMessage({ amount: amount ?? "", minimum, suggested }));
    return;
  }

  if (!beginCheckout()) return;
  try {
    const order = await createCheckoutOrder(amount);
    window.location.assign(order.approvalUrl);
  } catch {
    showStatus("PayPal checkout could not be opened. Please try again.");
    preparingCheckout = false;
    updateAmount();
  }
});

updateAmount();
