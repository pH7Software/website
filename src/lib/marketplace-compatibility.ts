import { compatibilityWarning, marketplaceCompatibility, type MarketplaceProduct } from "./marketplace.mjs";

export function checkModuleVersions(
  requirements: readonly MarketplaceProduct["compatibility"][],
  core: string | null,
  php: string | null,
) {
  const statuses = requirements.map(range => marketplaceCompatibility(range, core ?? "", php ?? ""));
  const warnings = statuses.map(status => {
    if (core === null) return "Enter your pH7Builder version.";
    if (core === "") {
      if (status.php === "outside" || status.php === "invalid") {
        return compatibilityWarning({ core: "within", php: status.php });
      }
      return php === ""
        ? "Find both versions under Tool → Info in your admin panel."
        : "Find your pH7Builder version under Tool → Info → Software.";
    }
    if (status.core === "below") {
      return status.php === "outside"
        ? "pH7Builder is below the minimum and PHP is outside the tested range."
        : "Your pH7Builder version is below the minimum.";
    }
    if (status.core === "above" && status.php === "outside") {
      return "pH7Builder is newer than the tested range. PHP is also outside the range.";
    }
    if (status.core === "within" && status.php === "unchecked") {
      return php === null ? "Enter your PHP version." : "Find your PHP version under Tool → Info → PHP Configuration.";
    }
    return compatibilityWarning(status);
  });
  const needsUpgrade = statuses.some(status => status.core === "below");
  const needsPhpChange = statuses.length > 0 && statuses.every(status => status.php === "outside");
  const matches = warnings.filter(warning => !warning).length;
  const total = warnings.length;
  const allMatch = total > 0 && matches === total;
  let summary = `${matches} of ${total} modules match these versions.`;
  if (allMatch) {
    summary = total === 1 ? "This module supports these versions." : `All ${total} modules support these versions.`;
  } else if (warnings[0] && warnings.every(message => message === warnings[0])) {
    summary = warnings[0];
  }
  return { warnings, allMatch, summary, needsUpgrade, needsPhpChange };
}
