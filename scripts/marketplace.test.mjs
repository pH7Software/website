import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { checkModuleVersions } from "../src/lib/marketplace-compatibility.ts";
import { productManifests } from "../marketplace/catalog/index.mjs";

import {
  contributionLabel,
  contributionMessage,
  formatUsd,
  isContributionAllowed,
  isMarketplaceCheckoutReady,
  marketplaceAvailability,
  marketplaceCompatibility,
  compatibilityWarning,
  moduleStageCommand,
  normalizeUsdAmount,
  parseUsdCents,
  validateMarketplaceConfig,
  validateProductCatalog,
  validateProductManifest,
} from "../src/lib/marketplace.mjs";

const product = JSON.parse(await readFile(
  new URL("../marketplace/catalog/community-events-mini.json", import.meta.url),
  "utf8",
));

test("the staging command accepts only a release ZIP name and an exact SHA-256", () => {
  const { filename, sha256 } = product.package;
  assert.equal(moduleStageCommand(filename, sha256), `php _tools/cli/ph7cms module:stage ~/${filename} ${sha256}`);

  for (const name of [undefined, [filename], "../" + filename, "-" + filename, filename + "; echo", filename + "\n"]) {
    assert.equal(moduleStageCommand(name, sha256), null);
  }
  for (const digest of [undefined, [sha256], "x".repeat(64), sha256.slice(1), sha256 + "\n"]) {
    assert.equal(moduleStageCommand(filename, digest), null);
  }
});

const candidateProduct = () => ({
  ...structuredClone(product),
  verification: {
    status: "candidate",
    verifiedAt: null,
    checks: [],
  },
  purchasable: false,
});

const verifiedProduct = () => ({
  ...structuredClone(product),
  package: {
    ...product.package,
    sha256: "a".repeat(64),
    sizeBytes: 4096,
  },
  verification: {
    status: "verified",
    verifiedAt: "2026-11-23",
    checks: ["php-lint", "package-structure", "core-compatibility"],
  },
  purchasable: true,
});

test("catalogue accepts a complete candidate but prevents its purchase", () => {
  const candidate = candidateProduct();
  assert.equal(validateProductManifest(candidate).verification.status, "candidate");
  assert.equal(product.compatibility.php, ">=8.3 <8.6");
  assert.equal(candidate.purchasable, false);
  assert.throws(
    () => validateProductManifest({ ...candidate, purchasable: true }),
    /unverified products cannot be purchasable/,
  );
});

test("verified products require release evidence", () => {
  assert.equal(validateProductManifest(verifiedProduct()).purchasable, true);
  const missingChecksum = verifiedProduct();
  missingChecksum.package.sha256 = "missing";
  assert.throws(() => validateProductManifest(missingChecksum), /checksum/);
});

test("release gate rejects empty compatibility ranges and missing or repeated evidence", () => {
  for (const maxExclusive of ["20.0.1", "20.0.2"]) {
    const manifest = verifiedProduct();
    manifest.compatibility.pH7Builder.maxExclusive = maxExclusive;
    assert.throws(() => validateProductManifest(manifest), /lower bound/);
  }
  const manifest = verifiedProduct();
  manifest.compatibility.php = ">=8.5 <8.3";
  assert.throws(() => validateProductManifest(manifest), /lower bound/);
  for (const checks of [["lint", " smoke ", "smoke"], ["lint", "build", "  "], ["lint", "build", null]]) {
    const invalid = verifiedProduct();
    invalid.verification.checks = checks;
    assert.throws(() => validateProductManifest(invalid), /verification evidence/);
  }
});

test("catalogue validates previous purchased package metadata", () => {
  const current = verifiedProduct();
  const version = "0.9.0";
  const filename = `${current.id}-${version}.zip`;
  const previous = {
    version,
    package: { ...current.package, filename, artifactKey: `${current.id}/${version}/${filename}` },
  };
  assert.equal(validateProductManifest({ ...current, previousPackages: [previous] }).previousPackages.length, 1);
  assert.throws(() => validateProductManifest({ ...current, previousPackages: [previous, previous] }), /duplicated/);
  assert.throws(() => validateProductManifest({ ...current, previousPackages: [{ ...previous, package: { ...previous.package, sha256: "invalid" } }] }), /checksum/);
});

test("catalogue rejects duplicate identifiers and weak pricing", () => {
  assert.throws(() => validateProductCatalog([product, product]), /identifiers must be unique/);
  const weakPricing = structuredClone(product);
  weakPricing.pricing.minimum = 5;
  assert.throws(() => validateProductManifest(weakPricing), /at least US\$9/);
  const overLimit = structuredClone(product);
  overLimit.pricing.options[2] = 1_000_000;
  assert.throws(() => validateProductManifest(overLimit), /price options are invalid/);
});

test("USD parsing is exact to cents", () => {
  assert.equal(parseUsdCents("9"), 900);
  assert.equal(parseUsdCents("19.95"), 1995);
  assert.equal(parseUsdCents("1.999"), null);
  assert.equal(parseUsdCents(9.001), null);
  assert.equal(parseUsdCents(19.95), 1995);
  assert.equal(parseUsdCents("-9"), null);
  assert.equal(normalizeUsdAmount("19.9"), "19.90");
  assert.equal(formatUsd("19.95"), "$19.95");
  assert.equal(isContributionAllowed(verifiedProduct(), "9.00"), true);
  assert.equal(isContributionAllowed(verifiedProduct(), "8.99"), false);
  assert.equal(isContributionAllowed(verifiedProduct(), "999998.99"), true);
  assert.equal(isContributionAllowed(verifiedProduct(), "999999.00"), true);
  assert.equal(isContributionAllowed(verifiedProduct(), "999999.01"), false);
  assert.equal(isContributionAllowed(verifiedProduct(), "1000000"), false);
  assert.equal(isContributionAllowed(verifiedProduct(), "29.00", "EUR"), false);
});

test("contribution labels frame value without changing the product", () => {
  assert.equal(contributionLabel(product, 19), "Accessible");
  assert.equal(contributionLabel(product, 29), "Recommended");
  assert.equal(contributionLabel(product, 49), "Back future updates");
});

test("contribution feedback explains value without inventing scarcity", () => {
  const pricing = { minimum: 9, suggested: 29 };
  assert.match(contributionMessage({ amount: "8.99", ...pricing }), /minimum contribution/);
  assert.match(contributionMessage({ amount: "999999.01", ...pricing }), /maximum contribution is \$999,999 USD/);
  assert.match(contributionMessage({ amount: "19.00", ...pricing }), /complete extension/);
  assert.match(contributionMessage({ amount: "29.00", ...pricing }), /Recommended/);
  assert.match(contributionMessage({ amount: "49.00", ...pricing }), /same complete extension/);
  assert.doesNotMatch(contributionMessage({ amount: "49.00", ...pricing }), /limited|expires|hurry/i);
});

test("availability reflects verification and checkout state", () => {
  assert.deepEqual(marketplaceAvailability(candidateProduct(), false), {
    label: "In release review",
    message: "Checkout opens only after the package, compatibility and delivery checks pass.",
    available: false,
  });
  assert.equal(marketplaceAvailability(verifiedProduct(), false).available, false);
  assert.equal(marketplaceAvailability(verifiedProduct(), true).available, true);
  assert.equal(marketplaceAvailability(verifiedProduct()).label, "Verified package");
  assert.equal(marketplaceAvailability(verifiedProduct()).available, false);
});

test("public checkout requires an enabled Worker and a usable PayPal client ID", () => {
  const production = { enabled: true, environment: "production", clientId: "test-client-id" };
  assert.equal(isMarketplaceCheckoutReady(production), true);
  assert.equal(isMarketplaceCheckoutReady(production, true), false);
  assert.equal(isMarketplaceCheckoutReady({ ...production, enabled: false }), false);
  assert.equal(isMarketplaceCheckoutReady({ ...production, clientId: "" }), false);
  assert.equal(isMarketplaceCheckoutReady({ ...production, environment: "unknown" }), false);
  assert.equal(isMarketplaceCheckoutReady(undefined), false);
  const sandbox = { ...production, environment: "sandbox" };
  assert.equal(isMarketplaceCheckoutReady(sandbox), false);
  assert.equal(isMarketplaceCheckoutReady(sandbox, true), true);
});

test("public config cannot enable production checkout", () => {
  assert.throws(() => validateMarketplaceConfig({
    catalogUpdatedAt: "2026-11-23",
    checkout: { enabled: true, environment: "production", apiOrigin: "https://example.com" },
  }), /Production checkout cannot be enabled/);
});


test("version checks match declared ranges and reject unknown or newer core versions", () => {
  const compatibility = product.compatibility;
  assert.deepEqual(marketplaceCompatibility(compatibility, "20.0.2", "8.3"), { core: "within", php: "within" });
  assert.deepEqual(marketplaceCompatibility(compatibility, "v20.1.0", "8.5.14"), { core: "within", php: "within" });
  assert.equal(marketplaceCompatibility(compatibility, "20.0.1").core, "below");
  for (const module of productManifests.filter((item) => item.purchasable)) {
    assert.equal(marketplaceCompatibility(module.compatibility, "20.2.0").core, "within", module.id);
    assert.equal(marketplaceCompatibility(module.compatibility, "20.3.0").core, "within", module.id);
    assert.equal(marketplaceCompatibility(module.compatibility, module.compatibility.pH7Builder.maxExclusive).core, "above", module.id);
  }
  assert.equal(marketplaceCompatibility(compatibility, "20.1.0-rc1").core, "invalid");
  assert.equal(marketplaceCompatibility(compatibility, "20.1").core, "invalid");
  assert.equal(marketplaceCompatibility(compatibility, "20.1.0", "8.6").php, "outside");
  assert.equal(marketplaceCompatibility(compatibility, "20.1.0", "8.2.29").php, "outside");
  assert.equal(marketplaceCompatibility(compatibility, "20.1.0").php, "unchecked");
  assert.equal(marketplaceCompatibility(compatibility, "20.1.0", "8.5-dev").php, "invalid");
  assert.equal(marketplaceCompatibility({ ...compatibility, php: "^8.3" }, "20.1.0", "9.0").php, "outside");
});

test("a version warning clears only once both published requirements match", () => {
  const check = (core, php) => compatibilityWarning(marketplaceCompatibility(product.compatibility, core, php));
  assert.equal(check("20.2.0", "8.5.1"), null);
  assert.match(check("20.2.0", ""), /Check PHP/);
  assert.match(check("20.2.0", "8.6.1"), /PHP version is outside/);
  assert.match(check("20.2.0", "8.5-dev"), /stable PHP/);
  assert.equal(check("20.3.0", "8.5"), null);
  assert.match(check(product.compatibility.pH7Builder.maxExclusive, "8.5"), /newer/);
  assert.match(check("20.0.1", "8.5"), /upgrade/);
  assert.match(check("20.2", "8.5"), /complete pH7Builder/);
});

test("the instant check keeps a newly published release separate from each module’s tested range", () => {
  const current = { pH7Builder: { min: "20.0.2", maxExclusive: "20.2.1" }, php: ">=8.3 <8.6" };
  const next = { pH7Builder: { min: "20.2.0", maxExclusive: "21.1.0" }, php: ">=8.4 <8.7" };
  const all = checkModuleVersions([current, next], "20.2.0", "8.5");
  assert.equal(all.allMatch, true);
  assert.equal(all.needsUpgrade, false);
  assert.equal(all.summary, "All 2 modules support these versions.");
  const partial = checkModuleVersions([current, next], "21.0.0", "8.6");
  assert.equal(partial.allMatch, false);
  assert.equal(partial.summary, "1 of 2 modules match these versions.");
  assert.equal(partial.needsUpgrade, false);
  assert.match(partial.warnings[0], /newer/);
  assert.equal(partial.warnings[1], null);
  const old = checkModuleVersions([current], "20.0.1", "8.5");
  assert.equal(old.needsUpgrade, true);
  assert.match(old.summary, /below/);
  assert.match(checkModuleVersions([current], "20.2.0", "").summary, /PHP Configuration/);
  assert.match(checkModuleVersions([current], "20.2.0", "8.6.1").summary, /outside/);
  assert.equal(checkModuleVersions([current], "20.2.0-rc1", "8.5").allMatch, false);
});

test("the catalogue and checkout flag both unsupported versions in one result", () => {
  const range = { pH7Builder: { min: "20.0.2", maxExclusive: "20.3.1" }, php: ">=8.3 <8.6" };
  const check = (core, php) => checkModuleVersions([range, range], core, php);
  for (const [version, hint, upgrade] of [
    ["20.0.1", /below/, true],
    ["20.3.1", /newer/, false],
  ]) {
    const result = check(version, "8.2.11");
    assert.equal(result.allMatch, false);
    assert.equal(result.needsUpgrade, upgrade);
    assert.match(result.summary, hint);
    assert.match(result.summary, /PHP.*outside/);
    assert.deepEqual(result.warnings, [result.summary, result.summary]);
    assert.equal(checkModuleVersions([range], version, "8.2.11").summary, result.summary);
    assert.doesNotMatch(check(version, "8.5").summary, /PHP/);
  }
  assert.doesNotMatch(check("20.2.0", "8.2.11").summary, /pH7Builder/);
});

test("hosting guidance only appears when PHP is outside every module’s tested range", () => {
  const current = { pH7Builder: { min: "20.0.2", maxExclusive: "20.3.1" }, php: ">=8.3 <8.6" };
  const next = { ...current, php: ">=8.4 <8.7" };
  const check = (php, core = "20.3.0") => checkModuleVersions([current, next], core, php);
  assert.equal(check("8.2.11").needsPhpChange, true);
  assert.equal(check("8.7").needsPhpChange, true);
  assert.equal(check("8.2", "20.0.1").needsUpgrade, true);
  assert.equal(check("8.2", "20.0.1").needsPhpChange, true);
  for (const php of ["8.3", "8.4", "8.6", "8.5-dev", "", null]) {
    assert.equal(check(php).needsPhpChange, false);
  }
});

test("an unfinished version check keeps upgrade warnings and distinguishes unknown PHP from a blank entry", () => {
  const ranges = [product.compatibility];
  const check = (core, php) => checkModuleVersions(ranges, core, php);
  const old = check("20.0.1", null);
  assert.equal(old.needsUpgrade, true);
  assert.match(old.summary, /below/);
  assert.match(old.warnings[0], /below/);
  for (const [core, php, hint] of [
    ["", "8.4", /Tool → Info → Software/],
    ["", "", /Find both versions/],
    ["", "8.6", /outside the tested range/],
    [null, "8.4", /Enter your pH7Builder version/],
    ["20.2.0", null, /Enter your PHP version/],
    ["20.2.0", "", /PHP Configuration/],
  ]) {
    const result = check(core, php);
    assert.equal(result.allMatch, false);
    assert.match(result.summary, hint);
    assert.equal(result.summary, result.warnings[0]);
  }
});
