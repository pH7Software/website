// A new stable release is a reason to run the checks, never evidence of support.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { productManifests } from "../marketplace/catalog/index.mjs";
import { site } from "../src/data/site.ts";
import { marketplaceCompatibility, validateProductCatalog } from "../src/lib/marketplace.mjs";

const matrixPrefix = "The listed ZIP passed installation, first use and removal on pH7Builder ";
const supported = /^20\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const compare = new Intl.Collator("en", { numeric: true }).compare;

export function pendingProducts(products, latest) {
  assert(supported.test(latest), "Review the supported core major before extending compatibility.");
  return products.filter(product =>
    product.purchasable && product.verification.status === "verified" &&
    marketplaceCompatibility(product.compatibility, latest).core === "above");
}

export function planCompatibility(products, latest, releases, report, date) {
  const pending = pendingProducts(products, latest);
  if (!pending.length) return [];

  const stable = releases.filter(r => !r.draft && !r.prerelease && r.tag_name.startsWith("v"))
    .map(r => r.tag_name.slice(1)).filter(v => supported.test(v)).sort(compare);
  assert.equal(stable.at(-1), latest, "Wait for the website and published releases to agree.");
  const [major, minor, patch] = latest.split(".");
  const ceiling = `${major}.${minor}.${Number(patch) + 1}`;
  const tested = report.cores;
  assert(Array.isArray(tested) && tested.every(value => supported.test(value)), "Invalid core evidence.");
  return pending.map(product => {
    const range = product.compatibility.pH7Builder;
    const required = stable.filter(version => compare(version, range.min) >= 0);
    assert.equal(required[0], range.min, `${product.id}: missing first supported core.`);
    assert.deepEqual(tested.filter(version => compare(version, range.min) >= 0), required,
      `${product.id}: expected a passing installation on every stable release through ${latest}.`);
    const archive = report.packages[product.id];
    assert(archive && archive.filename === product.package.filename &&
      archive.sha256 === product.package.sha256 && archive.sizeBytes === product.package.sizeBytes,
      `${product.id}: the listed ZIP differs from the tested ZIP.`);
    assert(/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= product.verification.verifiedAt && date >= product.updatedAt,
      `${product.id}: stale verification date.`);

    const updated = structuredClone(product);
    updated.compatibility.pH7Builder.maxExclusive = ceiling;
    updated.updatedAt = updated.verification.verifiedAt = date;
    // Keep one current matrix result alongside the original, hand-reviewed evidence.
    updated.verification.checks = updated.verification.checks.filter(check => !check.startsWith(matrixPrefix));
    updated.verification.checks.unshift(
      `${matrixPrefix}${latest} and all supported stable releases back to ${range.min}.`,
    );
    return updated;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const products = validateProductCatalog(productManifests);
  if (process.argv[2] === "--pending") {
    console.log(pendingProducts(products, site.latestRelease).length > 0);
  } else {
    const releases = JSON.parse(await readFile(process.argv[2], "utf8")).flat();
    const report = JSON.parse(process.env.TESTED_COMPATIBILITY);
    const updates = planCompatibility(products, site.latestRelease, releases, report, report.date);
    for (const product of updates) {
      await writeFile(`marketplace/catalog/${product.id}.json`, JSON.stringify(product, null, 2) + "\n");
      console.log(`${product.id} ${product.version} verified through ${site.latestRelease}`);
    }
    if (updates.length) {
      const file = "marketplace/config.json";
      const config = JSON.parse(await readFile(file, "utf8"));
      config.catalogUpdatedAt = [config.catalogUpdatedAt, report.date].sort().at(-1);
      await writeFile(file, JSON.stringify(config, null, 2) + "\n");
    }
  }
}
