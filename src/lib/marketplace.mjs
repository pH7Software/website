const productIdPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const semanticVersionPattern = /^\d+\.\d+\.\d+$/;
const sha256Pattern = /^[a-f0-9]{64}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const allowedVerificationStatuses = new Set(["candidate", "verified", "retired"]);

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

export const maximumContribution = 999_999;
const maximumContributionCents = maximumContribution * 100;

export const parseUsdCents = (value) => {
  const normalized = typeof value === "number" ? String(value) : String(value).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(normalized)) return null;

  const [dollars, fraction = ""] = normalized.split(".");
  const cents = Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
};

export const normalizeUsdAmount = (value) => {
  const cents = parseUsdCents(value);
  return cents === null ? null : (cents / 100).toFixed(2);
};

// Only reviewed archive names and hex digests may become shell arguments.
export const moduleStageCommand = (filename, sha256) => {
  if (typeof filename !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*-\d+\.\d+\.\d+\.zip$/.test(filename)
    || typeof sha256 !== "string" || !sha256Pattern.test(sha256)) return null;

  return `php _tools/cli/ph7cms module:stage ~/${filename} ${sha256}`;
};

export const formatUsd = (value) => {
  const cents = parseUsdCents(value);
  if (cents === null) throw new Error("Cannot format an invalid USD amount.");

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
};

export const validateMarketplaceConfig = (config) => {
  assert(config && typeof config === "object", "Marketplace config must be an object.");
  assert(datePattern.test(config.catalogUpdatedAt), "Marketplace config needs a valid catalogue update date.");
  assert(config.checkout && typeof config.checkout === "object", "Marketplace checkout config is missing.");
  assert(typeof config.checkout.enabled === "boolean", "Marketplace checkout enabled flag must be boolean.");
  assert(["sandbox", "production"].includes(config.checkout.environment), "Marketplace checkout environment is invalid.");
  assert(/^https:\/\//.test(config.checkout.apiOrigin), "Marketplace API origin must use HTTPS.");
  if (config.checkout.environment === "production") {
    assert(config.checkout.enabled === false, "Production checkout cannot be enabled from the public catalogue config.");
  }

  return Object.freeze(config);
};

const validatePackage = (productId, version, archive) => {
  assert(archive?.filename === `${productId}-${version}.zip`, `${productId}: package filename is invalid.`);
  assert(archive.artifactKey === `${productId}/${version}/${archive.filename}`, `${productId}: artifact key is invalid.`);
};

const validateVerifiedPackage = (productId, archive) => {
  assert(sha256Pattern.test(archive.sha256), `${productId}: verified package checksum is invalid.`);
  assert(isPositiveInteger(archive.sizeBytes), `${productId}: verified package size is invalid.`);
};

export const validateProductManifest = (product) => {
  assert(product && typeof product === "object", "Product manifest must be an object.");
  assert(productIdPattern.test(product.id), `Invalid product identifier: ${product.id ?? "missing"}`);
  assert(typeof product.name === "string" && product.name.length >= 4, `${product.id}: product name is missing.`);
  assert(typeof product.summary === "string" && product.summary.length >= 30, `${product.id}: product summary is too short.`);
  assert(Array.isArray(product.description) && product.description.length >= 1, `${product.id}: product description is missing.`);
  assert(Array.isArray(product.outcomes) && product.outcomes.length >= 2, `${product.id}: product outcomes are missing.`);
  assert(typeof product.decision?.buyer === "string" && product.decision.buyer.length >= 40, `${product.id}: target buyer is missing.`);
  assert(Array.isArray(product.decision?.bestFor) && product.decision.bestFor.length >= 2, `${product.id}: buying guidance is incomplete.`);
  assert(product.decision.bestFor.every((item) => typeof item === "string" && item.length >= 25), `${product.id}: buying guidance is too vague.`);
  assert(typeof product.decision?.notFor === "string" && product.decision.notFor.length >= 30, `${product.id}: product limits are missing.`);
  assert(typeof product.decision?.timeToValue === "string" && product.decision.timeToValue.length >= 40, `${product.id}: time-to-value guidance is missing.`);
  assert(semanticVersionPattern.test(product.version), `${product.id}: product version must be semantic.`);
  assert(datePattern.test(product.releasedAt) && datePattern.test(product.updatedAt), `${product.id}: release dates are invalid.`);
  assert(semanticVersionPattern.test(product.compatibility?.pH7Builder?.min), `${product.id}: minimum pH7Builder version is invalid.`);
  assert(semanticVersionPattern.test(product.compatibility?.pH7Builder?.maxExclusive), `${product.id}: maximum pH7Builder version is invalid.`);
  assert(/^(?:\^\d+\.\d+|>=\d+\.\d+ <\d+\.\d+)$/.test(product.compatibility?.php), `${product.id}: PHP compatibility is invalid.`);
  const minimumPhp = product.compatibility.php.match(/\d+\.\d+/)[0];
  const lowerBounds = marketplaceCompatibility(product.compatibility, product.compatibility.pH7Builder.min, minimumPhp);
  assert(lowerBounds.core === "within" && lowerBounds.php === "within", `${product.id}: compatibility range must include its lower bound.`);
  assert(Array.isArray(product.dependencies), `${product.id}: dependencies must be an array.`);
  assert(Array.isArray(product.contents) && product.contents.length >= 3, `${product.id}: package contents are incomplete.`);
  assert(product.installation?.target === `_repository/module/${product.id}/`, `${product.id}: installation target is invalid.`);
  assert(Array.isArray(product.installation?.steps) && product.installation.steps.length >= 3, `${product.id}: installation steps are incomplete.`);
  assert(typeof product.installation?.uninstall === "string" && product.installation.uninstall.length >= 30, `${product.id}: uninstall policy is missing.`);

  const pricing = product.pricing;
  assert(pricing?.currency === "USD", `${product.id}: only USD pricing is supported.`);
  assert(isPositiveInteger(pricing.minimum) && pricing.minimum >= 9, `${product.id}: minimum price must be at least US$9.`);
  assert(isPositiveInteger(pricing.suggested) && pricing.suggested >= pricing.minimum, `${product.id}: suggested price is invalid.`);
  assert(Array.isArray(pricing.options) && pricing.options.length === 3, `${product.id}: exactly three price options are required.`);
  assert(pricing.options.every((amount) => isPositiveInteger(amount) && amount >= pricing.minimum && amount <= maximumContribution), `${product.id}: price options are invalid.`);
  assert(new Set(pricing.options).size === pricing.options.length, `${product.id}: price options must be unique.`);
  assert(pricing.options.every((amount, index) => index === 0 || amount > pricing.options[index - 1]), `${product.id}: price options must be ascending.`);
  assert(pricing.options.includes(pricing.suggested), `${product.id}: suggested price must be one of the options.`);

  assert(product.licence?.url === "/marketplace/terms/", `${product.id}: marketplace licence URL is invalid.`);
  assert(isPositiveInteger(product.support?.periodDays), `${product.id}: support period is invalid.`);
  assert(Array.isArray(product.changelog) && product.changelog[0]?.version === product.version, `${product.id}: current changelog entry is missing.`);
  validatePackage(product.id, product.version, product.package);
  assert(allowedVerificationStatuses.has(product.verification?.status), `${product.id}: verification status is invalid.`);
  assert(typeof product.purchasable === "boolean", `${product.id}: purchasable flag must be boolean.`);

  if (product.verification.status !== "candidate") {
    assert(datePattern.test(product.verification.verifiedAt), `${product.id}: verification date is invalid.`);
    assert(Array.isArray(product.verification.checks) && product.verification.checks.every((check) => typeof check === "string" && check.trim())
      && new Set(product.verification.checks.map((check) => check.trim())).size >= 3, `${product.id}: verification evidence is incomplete.`);
    validateVerifiedPackage(product.id, product.package);
  }
  if (product.verification.status !== "verified") {
    assert(product.purchasable === false, `${product.id}: unverified products cannot be purchasable.`);
  }

  if (product.releaseSource !== undefined) {
    const source = product.releaseSource;
    assert(product.verification.status !== "candidate" && /^[a-f0-9]{40}$/.test(source?.commit)
      && isPositiveInteger(source.runId) && isPositiveInteger(source.runAttempt), `${product.id}: release source is invalid.`);
  }

  const previousPackages = product.previousPackages ?? [];
  assert(Array.isArray(previousPackages), `${product.id}: previous packages must be a list.`);
  const versions = new Set([product.version]);
  for (const release of previousPackages) {
    assert(semanticVersionPattern.test(release?.version) && !versions.has(release.version), `${product.id}: previous package version is invalid or duplicated.`);
    validatePackage(product.id, release.version, release.package);
    validateVerifiedPackage(product.id, release.package);
    versions.add(release.version);
  }

  return Object.freeze(product);
};

export const validateProductCatalog = (products) => {
  assert(Array.isArray(products), "Product catalogue must be an array.");
  const validated = products.map(validateProductManifest);
  const ids = validated.map((product) => product.id);
  assert(new Set(ids).size === ids.length, "Product identifiers must be unique.");
  return Object.freeze(validated);
};

export const isContributionAllowed = (product, amount, currency = "USD") => {
  const cents = parseUsdCents(amount);
  return currency === product.pricing.currency
    && cents !== null
    && cents >= product.pricing.minimum * 100
    && cents <= maximumContributionCents;
};

export const contributionLabel = (product, amount) => {
  if (amount === product.pricing.suggested) return "Recommended";
  if (amount === product.pricing.options[0]) return "Accessible";
  return "Back future updates";
};

export const contributionMessage = ({ amount, minimum, suggested }) => {
  const amountCents = parseUsdCents(amount);
  const minimumCents = parseUsdCents(minimum);
  const suggestedCents = parseUsdCents(suggested);

  if (amountCents === null || minimumCents === null || suggestedCents === null) {
    return "Enter a valid contribution in US dollars.";
  }
  if (amountCents < minimumCents) {
    return `The minimum contribution is ${formatUsd(minimum)} USD.`;
  }
  if (amountCents > maximumContributionCents) {
    return `The maximum contribution is ${formatUsd(maximumContribution)} USD.`;
  }
  if (amountCents === suggestedCents) {
    return "Recommended: helps cover release testing, compatibility work and maintenance.";
  }
  if (amountCents < suggestedCents) {
    return "You receive the complete extension at this accessible contribution.";
  }
  return "You receive the same complete extension; the extra supports future maintenance.";
};

export const isPayPalApprovalUrl = (value, environment, orderId) => {
  if (typeof value !== "string" || !["production", "sandbox"].includes(environment)) return false;
  const origin = environment === "production" ? "https://www.paypal.com" : "https://www.sandbox.paypal.com";
  try {
    const url = new URL(value);
    const tokens = url.searchParams.getAll("token");
    return url.origin === origin && url.pathname === "/checkoutnow" && !url.username && !url.password
      && tokens.length === 1 && tokens[0] === orderId;
  } catch {
    return false;
  }
};

export const isMarketplaceCheckoutReady = (config, sandboxAllowed = false) => (
  config?.enabled === true
  && typeof config.clientId === "string" && config.clientId.trim().length >= 10
  && (config.environment === "production" || (sandboxAllowed && config.environment === "sandbox"))
);

export const marketplaceAvailability = (product, checkoutEnabled = null) => {
  if (product.verification.status === "candidate") {
    return Object.freeze({
      label: "In release review",
      message: "Checkout opens only after the package, compatibility and delivery checks pass.",
      available: false,
    });
  }
  if (product.verification.status === "retired") {
    return Object.freeze({
      label: "Retired",
      message: "This release is no longer offered for new purchases.",
      available: false,
    });
  }
  if (!product.purchasable || checkoutEnabled === false) {
    return Object.freeze({
      label: "Checkout paused",
      message: "No payment can start while delivery or compatibility is under review.",
      available: false,
    });
  }
  if (checkoutEnabled === null) {
    return Object.freeze({
      label: "Verified package",
      message: "View compatibility, package contents and current checkout availability on the product page.",
      available: false,
    });
  }
  return Object.freeze({
    label: "Available now",
    message: "The verified package is ready for protected delivery after payment.",
    available: true,
  });
};

// Compare declared release ranges locally. Pre-release and malformed versions
// remain unknown rather than being treated as supported.
export const marketplaceCompatibility = (compatibility, coreVersion, phpVersion = "") => {
  const parse = (value, requirePatch) => {
    const match = String(value).trim().match(/^v?(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?$/i);
    if (!match || (requirePatch && !match[3])) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
  };
  const compare = (first, second) => first[0] - second[0] || first[1] - second[1] || first[2] - second[2];
  const core = parse(coreVersion, true);
  const minimum = parse(compatibility.pH7Builder.min, true);
  const maximum = parse(compatibility.pH7Builder.maxExclusive, true);
  const coreStatus = !core || !minimum || !maximum ? "invalid"
    : compare(core, minimum) < 0 ? "below"
    : compare(core, maximum) >= 0 ? "above" : "within";

  if (!String(phpVersion).trim()) return { core: coreStatus, php: "unchecked" };
  const php = parse(phpVersion, false);
  const range = compatibility.php.match(/^>=(\d+\.\d+) <(\d+\.\d+)$/);
  const caret = compatibility.php.match(/^\^(\d+)\.(\d+)$/);
  const phpMin = range ? parse(range[1], false) : caret ? [Number(caret[1]), Number(caret[2]), 0] : null;
  const phpMax = range ? parse(range[2], false) : caret ? [Number(caret[1]) + 1, 0, 0] : null;
  const phpStatus = !php || !phpMin || !phpMax ? "invalid"
    : compare(php, phpMin) >= 0 && compare(php, phpMax) < 0 ? "within" : "outside";
  return { core: coreStatus, php: phpStatus };
};

export function compatibilityWarning({ core, php }) {
  if (core === "invalid") return "Enter the complete pH7Builder version, such as 20.2.0.";
  if (core === "below") return "Your pH7Builder version is below the minimum. Review the upgrade guide first.";
  if (core === "above") return "Your pH7Builder version is newer than the tested range.";
  if (php === "invalid") return "Enter a stable PHP version, such as 8.5.1.";
  if (php === "outside") return "Your PHP version is outside the tested range.";
  if (php === "unchecked") return "Check PHP compatibility before purchasing.";
  return null;
}
