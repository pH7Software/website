export type VerificationStatus = "candidate" | "verified" | "retired";

export type MarketplaceConfig = {
  catalogUpdatedAt: string;
  checkout: {
    enabled: boolean;
    environment: "sandbox" | "production";
    apiOrigin: string;
  };
};

export type MarketplaceProduct = {
  id: string;
  name: string;
  category: string;
  summary: string;
  description: string[];
  outcomes: string[];
  decision: {
    buyer: string;
    bestFor: string[];
    notFor: string;
    timeToValue: string;
  };
  version: string;
  releasedAt: string;
  updatedAt: string;
  compatibility: {
    pH7Builder: { min: string; maxExclusive: string };
    php: string;
  };
  dependencies: string[];
  contents: string[];
  installation: {
    target: string;
    steps: string[];
    uninstall: string;
  };
  pricing: {
    currency: "USD";
    minimum: number;
    suggested: number;
    options: number[];
  };
  licence: { name: string; url: string };
  support: { periodDays: number; policy: string };
  changelog: Array<{ version: string; date: string; items: string[] }>;
  package: {
    filename: string;
    artifactKey: string;
    sha256: string;
    sizeBytes: number;
  };
  releaseSource?: { commit: string; runId: number; runAttempt: number };
  previousPackages?: Array<{ version: string; package: MarketplaceProduct["package"] }>;
  verification: {
    status: VerificationStatus;
    verifiedAt: string | null;
    checks: string[];
  };
  purchasable: boolean;
};

export const maximumContribution: number;
export function parseUsdCents(value: string | number): number | null;
export function normalizeUsdAmount(value: string | number): string | null;
export function moduleStageCommand(filename: unknown, sha256: unknown): string | null;
export function formatUsd(value: string | number): string;
export function validateMarketplaceConfig(config: unknown): Readonly<MarketplaceConfig>;
export function validateProductManifest(product: unknown): Readonly<MarketplaceProduct>;
export function validateProductCatalog(products: readonly unknown[]): ReadonlyArray<Readonly<MarketplaceProduct>>;
export function isContributionAllowed(
  product: { pricing: Pick<MarketplaceProduct["pricing"], "minimum" | "currency"> },
  amount: string | number,
  currency?: string,
): boolean;
export function contributionLabel(product: MarketplaceProduct, amount: number): string;
export function contributionMessage(pricing: {
  amount: string | number;
  minimum: string | number;
  suggested: string | number;
}): string;
export function marketplaceAvailability(
  product: MarketplaceProduct,
  checkoutEnabled?: boolean | null,
): Readonly<{ label: string; message: string; available: boolean }>;
export function isMarketplaceCheckoutReady(config: unknown, sandboxAllowed?: boolean): boolean;
export function isPayPalApprovalUrl(value: unknown, environment: unknown, orderId: string): value is string;
export function marketplaceCompatibility(
  compatibility: MarketplaceProduct["compatibility"],
  coreVersion: string,
  phpVersion?: string,
): { core: "invalid" | "below" | "above" | "within"; php: "invalid" | "unchecked" | "outside" | "within" };
export function compatibilityWarning(status: ReturnType<typeof marketplaceCompatibility>): string | null;
