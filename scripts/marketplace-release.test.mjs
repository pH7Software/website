import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { releaseNeeded, verifyDeployedReleases } from "./marketplace-release-plan.mjs";
import { syncPackage } from "./sync-marketplace-packages.mjs";
import { verifyReleaseTransition } from "./verify-marketplace-transition.mjs";
import { validateProductManifest } from "../src/lib/marketplace.mjs";

const product = JSON.parse(await readFile(new URL("../marketplace/catalog/community-events-mini.json", import.meta.url), "utf8"));
const bytes = Buffer.from("a verified release");
const archive = { ...product.package, sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.length };
const next = {
  ...product,
  version: "1.0.1",
  changelog: [{ version: "1.0.1", date: product.updatedAt, items: ["Test release."] }, ...product.changelog],
  package: { ...archive, filename: `${product.id}-1.0.1.zip`, artifactKey: `${product.id}/1.0.1/${product.id}-1.0.1.zip` },
  releaseSource: { commit: "a".repeat(40), runId: 1, runAttempt: 1 },
  previousPackages: [{ version: product.version, package: product.package }],
};

test("a reviewed release advances the catalogue while preserving purchased packages", () => {
  verifyReleaseTransition([product], [next]);
  assert.throws(() => verifyReleaseTransition([product], [{ ...next, previousPackages: [] }]), /retain/);
  assert.throws(() => verifyReleaseTransition([product], [{ ...product, package: archive }]), /immutable/);
  assert.throws(() => verifyReleaseTransition([product], [{ ...next, releaseSource: undefined }]), /private package run/);
});

test("release upload is verified and idempotent", async () => {
  let stored = null;
  let writes = 0;
  const storage = {
    get: async () => stored,
    put: async (_key, value, metadata) => { stored = { bytes: value, metadata }; writes += 1; },
  };
  await syncPackage({ ...storage, archive, load: async () => bytes });
  assert.equal(writes, 1);
  await syncPackage({ ...storage, archive, load: async () => { throw new Error("An existing release should not download again."); } });
  assert.equal(writes, 1);
  await assert.rejects(syncPackage({ ...storage, archive: { ...archive, sha256: "f".repeat(64) } }), /Immutable package/);
});

test("missing purchased packages and corrupt new archives fail before publication", async () => {
  const storage = {
    get: async () => null,
    put: async () => { throw new Error("No upload should occur."); },
  };
  await assert.rejects(syncPackage({ ...storage, archive }), /Previously published package/);
  await assert.rejects(syncPackage({ ...storage, archive, load: async () => Buffer.from("corrupt") }), /SHA-256/);
});

test("the storefront waits for the exact release on the payment Worker", () => {
  const deployed = [{ id: next.id, version: next.version, sha256: next.package.sha256, purchasable: next.purchasable, minimum: next.pricing.minimum, currency: next.pricing.currency }];
  assert.equal(releaseNeeded([next], deployed), false);
  assert.equal(releaseNeeded([next], []), true);
  assert.equal(releaseNeeded([next], [{ ...deployed[0], sha256: product.package.sha256 }]), true);
  assert.throws(() => releaseNeeded([next], {}), /Invalid Worker release status/);
});


test("production verification includes legacy verified packages and excludes candidates", () => {
  const deployed = { id: product.id, version: product.version, sha256: product.package.sha256, purchasable: product.purchasable, minimum: product.pricing.minimum, currency: product.pricing.currency };
  const candidate = { ...next, id: "candidate", verification: { status: "candidate" } };
  verifyDeployedReleases([product, candidate], [deployed]);
  assert.throws(() => verifyDeployedReleases([product, candidate], []), /does not match/);
  assert.throws(() => verifyDeployedReleases([product], [{ ...deployed, sha256: next.package.sha256 }]), /does not match/);
  assert.throws(() => verifyDeployedReleases([product, candidate], [deployed, { ...deployed, id: candidate.id }]), /does not match/);
  assert.throws(() => verifyDeployedReleases([product], [deployed, deployed]), /does not match/);
  assert.throws(() => verifyDeployedReleases([product], [{ ...deployed, purchasable: false }]), /does not match/);
  assert.throws(() => verifyDeployedReleases([product], [{ ...deployed, minimum: 19 }]), /does not match/);
  assert.throws(() => verifyDeployedReleases([product], null), /Invalid Worker release status/);
});


test("retirement retains the exact package and release evidence for existing buyers", () => {
  const retired = { ...next, verification: { ...next.verification, status: "retired" }, purchasable: false };
  validateProductManifest(retired);
  verifyReleaseTransition([next], [retired]);
  assert.throws(() => validateProductManifest({ ...retired, purchasable: true }), /cannot be purchasable/);
  assert.throws(() => verifyReleaseTransition([retired], []), /keep purchased release metadata/);
  assert.throws(() => verifyReleaseTransition([retired], [{ ...retired, package: { ...retired.package, sha256: "b".repeat(64) } }]), /immutable/);
  assert.throws(() => verifyReleaseTransition([retired], [{ ...retired, verification: { status: "candidate" } }]), /cannot return to candidate/);
});
