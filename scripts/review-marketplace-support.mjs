import { pathToFileURL } from "node:url";
import { productManifests } from "../marketplace/catalog/index.mjs";
import { marketplaceCompatibility, validateProductCatalog } from "../src/lib/marketplace.mjs";

// Use the buyer-facing range check, including for paused modules with existing buyers.
export function supportGaps(products, core, php = "") {
  const gaps = [];
  for (const product of products) {
    if (product.verification.status !== "verified") continue;
    const { min, maxExclusive } = product.compatibility.pH7Builder;
    const status = marketplaceCompatibility(product.compatibility, core, php);
    if (status.core === "invalid" || status.php === "invalid") {
      throw new Error("Use a full stable pH7Builder version and, optionally, a stable PHP version.");
    }

    const outside = [];
    if (status.core !== "within") outside.push(`pH7Builder ${core} (requires >=${min} <${maxExclusive})`);
    if (status.php === "outside") outside.push(`PHP ${php} (requires ${product.compatibility.php})`);
    if (outside.length) gaps.push(`${product.id}@${product.version} needs review for ${outside.join(" and ")}.`);
  }
  return gaps;
}

function main(args) {
  const [core, php] = args.map(value => value.trim());
  if (!core || php === "" || args.length > 2) {
    throw new Error("Usage: node scripts/review-marketplace-support.mjs CORE [PHP]");
  }
  const products = validateProductCatalog(productManifests);
  const gaps = supportGaps(products, core, php);
  if (gaps.length) {
    console.error(gaps.join("\n"));
    process.exitCode = 1;
    return;
  }
  console.log(`No declared range gaps for pH7Builder ${core}${php ? " and PHP " + php : ""}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
