export {};

import { contributionMessage, isMarketplaceCheckoutReady, normalizeUsdAmount, parseUsdCents } from "../lib/marketplace.mjs";

type MarketplaceApiConfig = {
  enabled: boolean;
  environment: "sandbox" | "production";
  clientId?: string;
};

type PayPalApproval = { orderId: string };

type PayPalSession = {
  start: (options: { presentationMode: "auto" }, order: Promise<{ orderId: string }>) => Promise<void>;
};

type PayPalSdk = {
  findEligibleMethods: (options: { currencyCode: "USD" }) => Promise<{ isEligible: (method: string) => boolean }>;
  createPayPalOneTimePaymentSession: (callbacks: {
    onApprove: (data: PayPalApproval) => Promise<void>;
    onCancel: () => void;
    onError: () => void;
  }) => PayPalSession;
};

declare global {
  interface Window {
    paypal?: {
      createInstance: (options: {
        clientId: string;
        components: string[];
        pageType: "product-details";
      }) => Promise<PayPalSdk>;
    };
  }
}

const panel = document.querySelector<HTMLElement>("[data-marketplace-checkout]");
const form = panel?.querySelector<HTMLFormElement>(".contribution-form");
const statusMessage = panel?.querySelector<HTMLElement>("[data-checkout-status]");
const result = panel?.querySelector<HTMLElement>("[data-checkout-result]");
const finalAmount = panel?.querySelector<HTMLElement>("[data-final-amount]");
const contributionFeedback = panel?.querySelector<HTMLElement>("[data-contribution-message]");
const checkoutHeading = panel?.querySelector<HTMLElement>("[data-checkout-heading]");
const amountLabel = panel?.querySelector<HTMLElement>("[data-checkout-amount-label]");
const amountNote = panel?.querySelector<HTMLElement>("[data-checkout-amount-note]");
const checkoutPaused = panel?.querySelector<HTMLElement>("[data-checkout-paused]");
const submit = form?.querySelector<HTMLButtonElement>("[data-checkout-submit]");
const apiOrigin = panel?.dataset.apiOrigin;
const checkoutEligible = panel?.dataset.marketplaceCheckout === "eligible";
const sandboxAllowed = panel?.dataset.sandboxAllowed === "true";
let checkoutReady = false;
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
    submit.hidden = !ready;
    submit.disabled = !ready;
  }
  if (checkoutPaused) checkoutPaused.hidden = ready;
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

const loadPayPal = async (environment: MarketplaceApiConfig["environment"]) => {
  if (window.paypal) return;
  const existing = document.querySelector<HTMLScriptElement>("script[data-paypal-sdk]");
  if (existing) {
    await new Promise<void>((resolve, reject) => {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("PayPal could not be loaded.")), { once: true });
    });
    return;
  }

  const script = document.createElement("script");
  script.dataset.paypalSdk = "v6";
  script.src = environment === "production"
    ? "https://www.paypal.com/web-sdk/v6/core"
    : "https://www.sandbox.paypal.com/web-sdk/v6/core";
  script.async = true;
  await new Promise<void>((resolve, reject) => {
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => {
      script.remove();
      reject(new Error("PayPal could not be loaded."));
    }, { once: true });
    document.head.append(script);
  });
};

const requestJson = async (url: string, options?: RequestInit) => {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Checkout request failed.");
  return body;
};

let paypalSdk: PayPalSdk | undefined;

if (checkoutEligible && apiOrigin) {
  void (async () => {
    const config: MarketplaceApiConfig = await requestJson(`${apiOrigin}/v1/config`, { cache: "no-store" });
    if (!isMarketplaceCheckoutReady(config, sandboxAllowed) || !config.clientId) return;

    await loadPayPal(config.environment);
    if (!window.paypal) throw new Error("PayPal did not load.");
    const sdk = await window.paypal.createInstance({
      clientId: config.clientId,
      components: ["paypal-payments"],
      pageType: "product-details",
    });
    const eligibility = await sdk.findEligibleMethods({ currencyCode: "USD" });
    if (!eligibility.isEligible("paypal")) throw new Error("PayPal is unavailable in this browser.");

    paypalSdk = sdk;
    setCheckoutReady(true);
  })().catch(() => {
    setCheckoutReady(false);
    showStatus("PayPal checkout did not load. Refresh the page to try again.");
  });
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
  if (!checkoutReady || !paypalSdk) {
    showStatus("Checkout is temporarily paused.");
    return;
  }
  const amount = selectedAmount();
  const amountCents = amount === null ? null : parseUsdCents(amount);
  if (amountCents === null || minimumCents === null || amountCents < minimumCents) {
    showStatus(`Choose at least $${minimum.toFixed(2)} USD.`);
    return;
  }

  const productId = panel?.dataset.productId;
  const productVersion = panel?.dataset.productVersion;
  if (!apiOrigin || !productId || !productVersion) {
    showStatus("Checkout is not configured.");
    return;
  }

  if (submit) submit.disabled = true;
  showStatus("Preparing secure PayPal checkout…");

  try {
    const idempotencyKey = crypto.randomUUID();
    const createOrder = async () => {
      const order = await requestJson(`${apiOrigin}/v1/orders`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ productId, productVersion, amount, currency: "USD" }),
      });
      return { orderId: order.orderId as string };
    };

    const session = paypalSdk.createPayPalOneTimePaymentSession({
      onApprove: async ({ orderId }) => {
        showStatus("Verifying payment…");
        const capture = await requestJson(`${apiOrigin}/v1/orders/${encodeURIComponent(orderId)}/capture`, {
          method: "POST",
          headers: { "Idempotency-Key": `capture-${idempotencyKey}` },
        });
        if (capture.status === "PENDING") {
          showStatus(`PayPal is still processing this payment. Keep order ${orderId} and recover the download once it completes.`);
          if (result) {
            result.hidden = false;
            result.replaceChildren();
            const link = document.createElement("a");
            link.href = "/marketplace/recover/";
            link.textContent = "Open purchase recovery";
            result.append(link);
          }
          return;
        }
        if (capture.status !== "COMPLETED" || typeof capture.downloadUrl !== "string") {
          throw new Error("PayPal has not completed this payment.");
        }
        if (result) {
          result.hidden = false;
          result.replaceChildren();
          const heading = document.createElement("strong");
          heading.textContent = "Payment verified.";
          const link = document.createElement("a");
          link.className = "button button-small";
          link.href = capture.downloadUrl as string;
          link.textContent = "Download verified package";
          result.append(heading, document.createElement("br"), link);
        }
        showStatus(`Payment verified. Keep PayPal order ${orderId} for purchase recovery.`);
      },
      onCancel: () => showStatus("Checkout cancelled. No payment was captured."),
      onError: () => showStatus("PayPal could not complete checkout. No download was granted."),
    });

    // Start the PayPal session in the same user gesture that submitted the form.
    // The Worker checks that purchases are still open before creating the order.
    await session.start({ presentationMode: "auto" }, createOrder());
  } catch {
    showStatus("PayPal checkout could not be opened. Please try again.");
  } finally {
    if (submit) submit.disabled = !checkoutReady;
  }
});

updateAmount();
