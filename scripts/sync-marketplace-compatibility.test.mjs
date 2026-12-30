import assert from "node:assert/strict";
import test from "node:test";
import { productManifests } from "../marketplace/catalog/index.mjs";
import { marketplaceCompatibility, validateProductCatalog } from "../src/lib/marketplace.mjs";
import { pendingProducts, planCompatibility } from "./sync-marketplace-compatibility.mjs";

const listed = productManifests.filter(item => item.purchasable);
// Keep this hypothetical release independent of the live website version.
const modules = structuredClone(listed);
for (const item of modules) item.compatibility.pH7Builder.maxExclusive = "20.3.1";
const cores = ["20.0.2", "20.1.0", "20.2.0", "20.3.0", "20.3.1", "20.4.0"];
const releases = cores.map(version => ({ tag_name: "v" + version })).reverse();
const date = "2099-01-01";
const evidence = {
  cores,
  packages: Object.fromEntries(modules.map(item => [item.id, structuredClone(item.package)])),
};

test("only the reviewed ZIPs gain tested patch and minor compatibility", () => {
  const updated = planCompatibility(modules, "20.4.0", [
    ...releases, { tag_name: "v20.5.0-rc1" }, { tag_name: "v20.5.0", prerelease: true },
    { tag_name: "v20.6.0", draft: true }, { tag_name: "v21.0.0" },
  ], evidence, date);
  assert.ok(updated.length > 0);
  assert.equal(updated.length, modules.length);
  validateProductCatalog(updated);
  for (const [i, next] of updated.entries()) {
    const original = modules[i];
    assert.deepEqual(next.package, original.package);
    assert.deepEqual(next.pricing, original.pricing);
    assert.equal(next.compatibility.php, original.compatibility.php);
    assert.equal(next.compatibility.pH7Builder.min, original.compatibility.pH7Builder.min);
    assert.equal(next.compatibility.pH7Builder.maxExclusive, "20.4.1");
    assert.equal(marketplaceCompatibility(next.compatibility, "20.4.0").core, "within");
    assert.equal(marketplaceCompatibility(next.compatibility, "20.4.1").core, "above");
    assert.equal(next.verification.verifiedAt, date);
    assert.match(next.verification.checks[0], /20\.4\.0/);
    assert.deepEqual(next.verification.checks.slice(1), original.verification.checks.filter(
      check => !check.startsWith("The listed ZIP passed installation, first use and removal on pH7Builder "),
    ));
  }
  assert.deepEqual(planCompatibility(updated, "20.4.0", releases, evidence, date), []);
  assert.deepEqual(pendingProducts(modules, "20.3.0"), []);
  assert.deepEqual(pendingProducts(updated, "20.4.1"), updated);
  const next = planCompatibility(updated, "20.4.1", [...releases, { tag_name: "v20.4.1" }],
    { ...evidence, cores: [...cores, "20.4.1"] }, date);
  assert.equal(next[0].verification.checks.length, updated[0].verification.checks.length);
  assert.match(next[0].verification.checks[0], /20\.4\.1/);
  assert.deepEqual(pendingProducts([{ ...modules[0], purchasable: false }], "20.4.0"), []);
});

test("block missing patches, stale results, new majors and mismatched packages before writing", () => {
  const check = (report, latest = "20.4.0", when = date) => planCompatibility(modules, latest, releases, report, when);
  for (const missing of cores) {
    assert.throws(() => check({ ...evidence, cores: cores.filter(version => version !== missing) }), /every stable/);
  }
  assert.throws(() => check(evidence, "21.0.0"), /major/);
  assert.throws(() => check(evidence, "20.4.0-rc1"), /major/);
  assert.throws(() => check(evidence, "20.3.1"), /agree/);
  assert.throws(() => check(evidence, "20.4.0", "2000-01-01"), /date/);
  assert.throws(() => check({ ...evidence, cores: [...cores, "20.5.0-rc1"] }), /Invalid core evidence/);
  const id = modules.at(-1).id;
  for (const field of ["filename", "sha256", "sizeBytes"]) {
    const changed = structuredClone(evidence);
    changed.packages[id][field] = "candidate";
    assert.throws(() => check(changed), /listed ZIP/);
  }
  assert.throws(() => check({ cores, packages: {} }), /listed ZIP/);
  assert.equal(modules[0].compatibility.pH7Builder.maxExclusive, "20.3.1");
});
