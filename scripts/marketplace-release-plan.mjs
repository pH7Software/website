import { pathToFileURL } from "node:url";
import { productManifests } from "../marketplace/catalog/index.mjs";
import { validateProductCatalog } from "../src/lib/marketplace.mjs";

// A release is safe for the Pages site only once the Worker serves the same
// version and checksum. Old catalogue entries need no release automation.
export const releaseNeeded = (products, releases) => {
  if (!Array.isArray(releases)) throw new Error("Invalid Worker release status.");
  return products.some((product) => !releases.some((release) => release.id === product.id
    && release.version === product.version && release.sha256 === product.package.sha256
    && release.purchasable === product.purchasable && release.minimum === product.pricing.minimum
    && release.currency === product.pricing.currency));
};

// Deployment verification covers every verified listing, including older
// packages that predate releaseSource. Unexpected releases can also indicate
// that a removed or retired module is still served by the Worker.
export const verifyDeployedReleases = (products, releases) => {
  const verified = products.filter((product) => product.verification.status === "verified");
  if (releaseNeeded(verified, releases) || releases.length !== verified.length) {
    throw new Error("The deployed Worker release catalogue does not match the reviewed catalogue.");
  }
};

const main = async () => {
  const catalogue = validateProductCatalog(productManifests);
  if (process.argv.includes("--verify-deployed")) {
    const response = await fetch("https://marketplace-api.ph7builder.com/v1/releases", { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Worker release status unavailable (${response.status}).`);
    verifyDeployedReleases(catalogue, (await response.json()).releases);
    console.log("Deployed Worker release catalogue matches the reviewed catalogue.");
    return;
  }
  const automatic = process.env.MARKETPLACE_AUTO_RELEASE_ENABLED === "true";
  const verified = catalogue.filter((product) => product.verification.status === "verified");
  const products = automatic ? verified : verified.filter((product) => product.releaseSource);
  let required = false;
  if (automatic || products.length) {
    const response = await fetch("https://marketplace-api.ph7builder.com/v1/releases", { signal: AbortSignal.timeout(15_000) });
    // The production Worker may predate the release status endpoint.
    if (!response.ok && response.status !== 404) throw new Error(`Worker release status unavailable (${response.status}).`);
    const releases = response.ok ? (await response.json()).releases : [];
    required = releaseNeeded(products, releases) || (automatic && (!response.ok || releases.length !== verified.length));
  }
  console.log(`required=${required}`);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
