import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { nextPatchRelease } from "./marketplace-update-fixture.mjs";
import { releaseNeeded, verifyDeployedReleases } from "./marketplace-release-plan.mjs";
import { sandboxUpdate } from "./sandbox-update.mjs";
import { syncPackage } from "./sync-marketplace-packages.mjs";
import { verifyReleaseTransition } from "./verify-marketplace-transition.mjs";
import { validateProductManifest } from "../src/lib/marketplace.mjs";

const listing = JSON.parse(await readFile(new URL("../marketplace/catalog/community-events-mini.json", import.meta.url), "utf8"));
const product = {
  ...listing,
  verification: { ...listing.verification, status: "verified", verifiedAt: listing.updatedAt },
  purchasable: true,
};
const bytes = Buffer.from("a verified release");
const archive = { ...product.package, sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.length };
const next = nextPatchRelease(product);
next.changelog = [{ version: next.version, date: product.updatedAt, items: ["Test release."] }, ...product.changelog];
next.package.sha256 = archive.sha256;
next.package.sizeBytes = archive.sizeBytes;
next.releaseSource = { commit: "a".repeat(40), runId: 1, runAttempt: 1 };

test("a reviewed release advances the catalogue while preserving purchased packages", () => {
  verifyReleaseTransition([product], [next]);
  assert.throws(() => verifyReleaseTransition([product], [{ ...next, previousPackages: product.previousPackages ?? [] }]), /retain/);
  assert.throws(() => verifyReleaseTransition([product], [{ ...product, package: archive }]), /immutable/);
  assert.throws(() => verifyReleaseTransition([product], [{ ...next, releaseSource: undefined }]), /private package run/);
});

const run = { head_sha: next.releaseSource.commit, id: 1, run_attempt: 1 };
const descriptor = { productId: next.id, version: next.version, sourceCommit: run.head_sha, package: next.package };

test("Sandbox update keeps the public offer and every prior purchase intact", () => {
  const original = structuredClone(product);
  const rehearsal = sandboxUpdate([product], {
    ...descriptor, pricing: { minimum: 0 }, previousPackages: [], id: "wrong", purchasable: false,
  }, run);
  assert.deepEqual(product, original);
  assert.equal(rehearsal.version, next.version);
  assert.deepEqual(rehearsal.package, next.package);
  assert.deepEqual(rehearsal.previousPackages, next.previousPackages);
  assert.deepEqual(rehearsal.pricing, product.pricing);
  assert.deepEqual(rehearsal.releaseSource, next.releaseSource);
  assert.equal(rehearsal.purchasable, true);
  assert.equal(rehearsal.id, product.id);

  const future = nextPatchRelease(rehearsal);
  const later = sandboxUpdate([rehearsal], { ...descriptor, version: future.version, package: future.package }, run);
  assert.deepEqual(later.previousPackages, future.previousPackages);
});

test("Sandbox rejects unlisted, paused, retired, stale or mismatched release descriptors", () => {
  assert.throws(() => sandboxUpdate([product], descriptor, { ...run, run_attempt: 0 }), /release source/);
  assert.throws(() => sandboxUpdate([product], null, run), /currently purchasable/);
  const unrelated = { ...descriptor, productId: "other" };
  assert.throws(() => sandboxUpdate([product], unrelated, run), /currently purchasable/);
  for (const status of ["candidate", "retired", "verified"]) {
    const closed = { ...product, purchasable: false, verification: { ...product.verification, status } };
    assert.throws(() => sandboxUpdate([closed], descriptor, run), /currently purchasable/);
  }
  const olderFilename = `${product.id}-0.9.0.zip`;
  const olderPackage = { ...next.package, filename: olderFilename, artifactKey: `${product.id}/0.9.0/${olderFilename}` };
  for (const change of [
    { sourceCommit: "b".repeat(40) }, { version: product.version, package: product.package },
    { version: "0.9.0", package: olderPackage },
    { version: "../archive" }, { package: { ...next.package, sizeBytes: 0 } },
    { package: { ...next.package, filename: "../archive.zip" } },
    { package: { ...next.package, artifactKey: product.package.artifactKey } },
    { package: { ...next.package, sha256: "invalid" } },
  ]) assert.throws(() => sandboxUpdate([product], { ...descriptor, ...change }, run));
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
