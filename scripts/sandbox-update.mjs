import { validateProductManifest } from "../src/lib/marketplace.mjs";
import { verifyReleaseTransition } from "./verify-marketplace-transition.mjs";

// Only the isolated rehearsal checkout may see this temporary version. Keep
// the listed terms and price, even if the input contains extra properties.
export function sandboxUpdate(catalog, descriptor, run) {
  const current = catalog.find((product) => product.id === descriptor?.productId);
  if (current?.verification.status !== "verified" || !current.purchasable) {
    throw new Error("Choose a currently purchasable verified product for an update.");
  }
  if (descriptor.sourceCommit !== run.head_sha) throw new Error("The reviewed update belongs to a different package run.");
  const { version } = descriptor;
  if (typeof version !== "string" || !version.split(".").every((part) => Number.isSafeInteger(Number(part)))) {
    throw new Error("Expected a release version.");
  }
  const { filename, artifactKey, sha256, sizeBytes } = descriptor.package ?? {};
  if (typeof sha256 !== "string") throw new Error("Expected the reviewed ZIP checksum.");
  const update = validateProductManifest({
    ...current,
    version,
    package: { filename, artifactKey, sha256, sizeBytes },
    previousPackages: [...(current.previousPackages ?? []), { version: current.version, package: current.package }],
    changelog: [{ version, date: current.updatedAt, items: ["Private Sandbox rehearsal."] }, ...current.changelog],
    releaseSource: { commit: run.head_sha, runId: run.id, runAttempt: run.run_attempt },
  });
  verifyReleaseTransition([current], [update]);
  return update;
}
