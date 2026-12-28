import { compatibilityWarning, marketplaceCompatibility, type MarketplaceProduct } from "./marketplace.mjs";

export function checkModuleVersions(
  requirements: readonly MarketplaceProduct["compatibility"][],
  core: string | null,
  php: string | null,
) {
  const statuses = requirements.map(range => marketplaceCompatibility(range, core ?? "", php ?? ""));
  const warnings = statuses.map(status => {
    if (!core) return "Enter your pH7Builder version.";
    if (status.core === "within" && status.php === "unchecked") {
      return php === null ? "Enter your PHP version." : "Find your PHP version under Tool → Info → PHP Configuration.";
    }
    return compatibilityWarning(status);
  });
  const needsUpgrade = statuses.some(status => status.core === "below");
  const matches = warnings.filter(warning => !warning).length;
  const total = warnings.length;
  const allMatch = total > 0 && matches === total;
  let summary = `${matches} of ${total} modules match.`;
  if (allMatch) {
    summary = total === 1 ? "Both versions match." : `All ${total} modules match.`;
  } else if (statuses.every(status => status.core === "below")) {
    summary = "Your pH7Builder version is below the minimum.";
  } else if (warnings[0] && warnings.every(message => message === warnings[0])) {
    summary = warnings[0];
  }
  return { warnings, allMatch, summary, needsUpgrade };
}
