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

export const phpCompatibilityLabel = (product: MarketplaceProduct): string => {
  const { php } = product.compatibility;
  const range = php.match(/^>=(\d+)\.(\d+) <(\d+)\.(\d+)$/);
  if (!range || range[1] !== range[3]) return php;
  const first = Number(range[2]);
  const last = Number(range[4]) - 1;
  if (first > last) return php;
  return first === last ? range[1] + "." + first : range[1] + "." + first + "–" + range[1] + "." + last;
};

// Editorial buying guidance describes real operator friction without forecasting revenue.
export const marketplaceTradeoffs: Readonly<Record<string, string>> = Object.freeze({
  "community-events-mini": "When RSVPs live in message threads, you can lose track of places, spend time chasing replies, and leave members unsure whether they can attend.",
  "community-polls": "Planning by guesswork can mean spending time on activities members have little interest in, making it harder to build participation.",
  "member-activation": "A new member who leaves their profile incomplete may miss opportunities to connect. One optional next action can help them get started while you track aggregate completion on your own site.",
  "membership-reconciliation": "Payment and membership records can diverge. An unresolved difference can leave a paying member without access or overlook a reversal, costing time and potentially revenue.",
  "moderation-casework": "Without clear ownership, moderators can duplicate work or leave reports unresolved. A visible queue and handovers help teams keep sensitive cases moving.",
  "release-rehearsal": "An upgrade can look successful while a required module or schema is missing. Finding those differences on staging gives you time to investigate before affecting members.",
});

// Practical examples use only the capabilities provided by each released module.
export const marketplaceProductExamples: Readonly<Record<string, { headline: string; example: string }>> = Object.freeze({
  "member-activation": {
    headline: "Help new members take their first step.",
    example: "A new member joins without a profile photo. Offer the optional next step from your welcome page, then review local 7-day and 30-day photo completion to see how many members have completed it.",
  },
  "membership-reconciliation": {
    headline: "Find payment and access gaps.",
    example: "A member says they paid but still have limited access. Upload the PayPal Activity CSV for that period to review unmatched payments, refunds and differences in membership access before acting.",
  },
  "moderation-casework": {
    headline: "Give every report a clear owner.",
    example: "Two moderators are covering different shifts. Start a case from an existing report, record a due time, hand it over when needed and retain a minimal decision history without duplicating private evidence.",
  },
  "release-rehearsal": {
    headline: "See what changed before going live.",
    example: "Before upgrading your customised dating site, record a baseline on staging. Compare it with the upgraded installation to find missing modules, schema discrepancies and aggregate changes worth reviewing.",
  },
});
