import marketplaceConfig from "../../marketplace/config.json";
import { productManifests } from "../../marketplace/catalog/index.mjs";
import { validateMarketplaceConfig, validateProductCatalog } from "../lib/marketplace.mjs";
import type { MarketplaceProduct as MarketplaceProductManifest } from "../lib/marketplace.mjs";

export const marketplace = validateMarketplaceConfig(marketplaceConfig);
export const marketplaceProducts = Object.freeze(
  [...validateProductCatalog(productManifests)]
    .sort((first, second) => first.name.localeCompare(second.name)),
);
export const marketplaceProductById = new Map(
  marketplaceProducts.map((product) => [product.id, product]),
);

const eventsProduct = marketplaceProductById.get("community-events-mini");
export const communityEventsPreviewProduct = eventsProduct?.verification.status === "verified" && eventsProduct.purchasable
  ? eventsProduct
  : undefined;

export type MarketplaceProduct = MarketplaceProductManifest;

export const coreCompatibilityLabel = (product: MarketplaceProduct): string => {
  const { min, maxExclusive } = product.compatibility.pH7Builder;
  const [major, minor, patch] = min.split(".");
  if (maxExclusive === `${major}.${minor}.${Number(patch) + 1}`) return min;
  const [maxMajor, maxMinor, maxPatch] = maxExclusive.split(".");
  return Number(maxPatch) > 0
    ? `${min}–${maxMajor}.${maxMinor}.${Number(maxPatch) - 1}`
    : `${min} or later, before ${maxExclusive}`;
};

export const phpCompatibilityLabel = (product: MarketplaceProduct): string =>
  product.compatibility.php === ">=8.3 <8.6" ? "8.3–8.5" : product.compatibility.php;

// Editorial buying guidance describes real operator friction without forecasting revenue.
export const marketplaceTradeoffs: Readonly<Record<string, string>> = Object.freeze({
  "community-events-mini": "When RSVPs live in message threads, you can lose track of places, spend time chasing replies, and leave members unsure whether they can attend.",
  "community-polls": "Planning by guesswork can mean spending time on activities members have little interest in, making it harder to build participation.",
  "member-activation": "A new member who leaves their profile incomplete may miss opportunities to connect. One optional next action can help them get started while you track aggregate completion on your own site.",
  "membership-reconciliation": "Payment and membership records can diverge. An unresolved difference can leave a paying member without access or overlook a reversal, costing time and potentially revenue.",
  "moderation-casework": "Without clear ownership, moderators can duplicate work or leave reports unresolved. A visible queue and handovers help teams keep sensitive cases moving.",
  "release-rehearsal": "An upgrade can look successful while a required module or schema is missing. Finding those differences on staging gives you time to investigate before affecting members.",
});
