import { orderIdPattern, recoveryOrderStorageKey } from "./purchase-recovery-handoff";

type RecoveryResponse = { downloadUrl?: string; filename?: string; error?: string };

const form = document.querySelector<HTMLFormElement>("[data-purchase-recovery]");
const statusMessage = form?.querySelector<HTMLElement>("[data-recovery-status]");
const result = form?.querySelector<HTMLElement>("[data-recovery-result]");
const download = result?.querySelector<HTMLAnchorElement>("[data-recovery-download]");
const submit = form?.querySelector<HTMLButtonElement>("button[type='submit']");

const showStatus = (message: string) => {
  if (statusMessage) statusMessage.textContent = message;
};

let verification: AbortController | undefined;

form?.addEventListener("input", () => {
  verification?.abort();
  if (result) result.hidden = true;
  download?.removeAttribute("href");
  showStatus("");
});

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit?.disabled || !form.reportValidity()) return;

  const apiOrigin = form.dataset.apiOrigin;
  const orderId = form.elements.namedItem("orderId");
  const email = form.elements.namedItem("email");
  if (!apiOrigin || !(orderId instanceof HTMLInputElement) || !(email instanceof HTMLInputElement)) {
    showStatus("Purchase recovery is not configured.");
    return;
  }

  const controller = new AbortController();
  verification = controller;
  if (submit) submit.disabled = true;
  showStatus("Checking the completed purchase with PayPal…");
  if (result) result.hidden = true;

  try {
    const response = await fetch(`${apiOrigin}/v1/recover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: orderId.value.trim(), email: email.value.trim() }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
    });
    const body = await response.json().catch(() => ({})) as RecoveryResponse;
    if (controller.signal.aborted) return;
    if (!response.ok || typeof body.downloadUrl !== "string") {
      throw new Error(typeof body.error === "string" ? body.error : "Purchase could not be verified.");
    }

    if (result && download) {
      const filename = result.querySelector<HTMLElement>("[data-package-filename]");
      if (filename) filename.textContent = body.filename ?? "";
      download.href = body.downloadUrl;
      result.hidden = false;
    }
    showStatus("Purchase verified. This download link expires after 24 hours.");
  } catch (error) {
    if (controller.signal.aborted) return;
    showStatus(error instanceof Error ? error.message : "Purchase could not be verified.");
  } finally {
    verification = undefined;
    if (submit) submit.disabled = false;
  }
});

const orderIdField = form?.querySelector<HTMLInputElement>("[name='orderId']");
if (orderIdField) {
  try {
    const orderFromReceipt = sessionStorage.getItem(recoveryOrderStorageKey);
    sessionStorage.removeItem(recoveryOrderStorageKey);
    if (!orderIdField.value && orderFromReceipt && orderIdPattern.test(orderFromReceipt)) {
      orderIdField.value = orderFromReceipt;
    }
  } catch {
    // Manual recovery also works when browser storage is disabled.
  }
}

if (submit) {
  showStatus("");
  submit.disabled = false;
}
