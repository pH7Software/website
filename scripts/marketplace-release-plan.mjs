import { pathToFileURL } from "node:url";
import { productManifests } from "../marketplace/catalog/index.mjs";
import { validateProductCatalog } from "../src/lib/marketplace.mjs";

// A release is safe for the Pages site only once the Worker serves the same
// version and checksum. Old catalogue entries need no release automation.
export const releaseNeeded = (products, releases) => {
  if (!Array.isArray(releases)) throw new Error("Invalid Worker release status.");
  return products.some((product) => !releases.some((release) => release.id === product.id
    && release.version === product.version && release.sha256 === product.package.sha256));
};

const main = async () => {
  const products = validateProductCatalog(productManifests).filter((product) => product.releaseSource);
  let required = false;
  if (products.length) {
    const response = await fetch("https://marketplace-api.ph7builder.com/v1/releases", { signal: AbortSignal.timeout(15_000) });
    // The production Worker may predate the release status endpoint.
    if (!response.ok && response.status !== 404) throw new Error(`Worker release status unavailable (${response.status}).`);
    const releases = response.ok ? (await response.json()).releases : [];
    required = releaseNeeded(products, releases);
  }
  console.log(`required=${required}`);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
