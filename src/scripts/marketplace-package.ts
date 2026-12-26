import { moduleStageCommand } from "../lib/marketplace.mjs";

export const showPurchasedPackage = (panel: HTMLElement, receipt: { filename?: string; sha256?: string }) => {
  const filename = panel.querySelector<HTMLElement>("[data-package-filename]");
  const guide = panel.querySelector<HTMLAnchorElement>("[data-installation-for]");
  if (filename) filename.textContent = receipt.filename ?? "";
  if (guide) guide.hidden = !receipt.filename || guide.dataset.installationFor !== receipt.filename;

  const setup = panel.querySelector<HTMLDetailsElement>("[data-package-setup]");
  if (!setup) return;

  const command = moduleStageCommand(receipt.filename, receipt.sha256);
  const code = setup.querySelector<HTMLElement>("[data-stage-command]");
  const copy = setup.querySelector<HTMLElement>("[data-copy-control]");
  const status = setup.querySelector<HTMLElement>(".copy-text-status");

  setup.open = false;
  setup.hidden = !command;
  if (code) code.textContent = command ?? "";
  if (copy) copy.dataset.copyValue = command ?? "";
  if (status) status.textContent = "";
};
