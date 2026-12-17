import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { productManifests } from "../marketplace/catalog/index.mjs";
import { validateProductCatalog } from "../src/lib/marketplace.mjs";

const isNewer = (next, previous) => {
  const current = next.split(".").map(Number);
  const old = previous.split(".").map(Number);
  const difference = current.findIndex((part, index) => part !== old[index]);
  return difference !== -1 && current[difference] > old[difference];
};

export const verifyReleaseTransition = (before, after) => {
  const oldProducts = new Map(before.map((product) => [product.id, product]));
  const newProducts = new Map(after.map((product) => [product.id, product]));
  for (const product of after) {
    const old = oldProducts.get(product.id);
    if (product.verification.status === "verified" && old?.verification.status !== "verified") {
      assert(product.releaseSource, `${product.id}: new verified releases require a successful private package run.`);
    }
  }
  for (const old of before) {
    if (old.verification.status === "candidate" && !(old.previousPackages?.length)) continue;
    const current = newProducts.get(old.id);
    assert(current, `${old.id}: keep purchased release metadata in the catalogue.`);
    const history = current.previousPackages ?? [];
    const retained = (release) => history.some((item) => item.version === release.version
      && item.package?.artifactKey === release.package.artifactKey
      && item.package?.sha256 === release.package.sha256 && item.package?.sizeBytes === release.package.sizeBytes);
    assert((old.previousPackages ?? []).every(retained), `${old.id}: previously purchased packages must be preserved.`);
    if (old.verification.status === "candidate") continue;
    assert(current.verification.status !== "candidate", `${old.id}: published packages cannot return to candidate status.`);
    if (current.version === old.version) {
      assert.deepEqual(current.package, old.package, `${old.id}: a published version is immutable.`);
      if (old.releaseSource) assert.deepEqual(current.releaseSource, old.releaseSource, `${old.id}: published release provenance is immutable.`);
      continue;
    }
    assert(current.verification.status === "verified" && current.releaseSource && isNewer(current.version, old.version), `${old.id}: a product update needs a higher verified version and private package run.`);
    assert(retained(old), `${old.id}: retain the last purchased version before publishing an update.`);
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const base = process.argv[2];
  if (!/^[a-f0-9]{40}$/.test(base ?? "")) throw new Error("Expected a release transition base commit.");
  const files = execFileSync("git", ["ls-tree", "-r", "--name-only", base, "marketplace/catalog"], { encoding: "utf8" }).trim().split("\n").filter((file) => file.endsWith(".json"));
  const before = files.map((file) => JSON.parse(execFileSync("git", ["show", `${base}:${file}`], { encoding: "utf8" })));
  verifyReleaseTransition(before, validateProductCatalog(productManifests));
}
