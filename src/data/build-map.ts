import { site } from "./site.ts";

export type BuildMapArea = {
  id: string;
  number: string;
  label: string;
  title: string;
  outcome: string;
  control: string;
  setup?: readonly string[];
  developerNote?: string;
  sourcePaths: readonly string[];
  checks: readonly string[];
  tone: "coral" | "lime" | "blue" | "yellow";
};

export const buildMapToneColours = {
  coral: "#ff8a75",
  lime: "#c8ef5a",
  blue: "#a9cdf5",
  yellow: "#f7d96f",
} as const;

export const buildMapAreas: readonly BuildMapArea[] = [
  {
    id: "brand",
    number: "01",
    label: "Brand",
    title: "Make the product recognisably yours.",
    outcome: "Set the site name, theme, logo and focused CSS without losing the upgrade boundary.",
    control: "Admin → Settings → General or Custom CSS",
    sourcePaths: [
      "templates/themes/",
      "_protected/app/system/modules/admin123/forms/SettingForm.php",
    ],
    checks: [
      "Clear application and browser caches.",
      "Check the guest homepage and signed-in navigation.",
      "Verify narrow mobile and keyboard focus states.",
    ],
    tone: "coral",
  },
  {
    id: "registration",
    number: "02",
    label: "Signup",
    title: "Ask only what the first useful connection needs.",
    outcome: "Shape activation, age limits, profile-photo requirements and the signup journey.",
    control: "Admin → Settings → General → Registration",
    sourcePaths: [
      "_protected/app/system/modules/admin123/forms/SettingForm.php",
      "_protected/app/system/modules/user/forms/JoinForm.php",
    ],
    checks: [
      "Test every activation path you enable.",
      "Resume an interrupted multi-step signup.",
      "Confirm validation errors preserve safe input.",
    ],
    tone: "yellow",
  },
  {
    id: "discovery",
    number: "03",
    label: "Discovery",
    title: "Make relevant people easier to find.",
    outcome: "Adjust search inputs, eligibility, ordering and privacy without exposing hidden profiles.",
    control: "Member search, profile preferences and privacy settings",
    sourcePaths: [
      "_protected/app/system/core/models/UserCoreModel.php",
      "_protected/app/system/modules/user/forms/PrivacyForm.php",
    ],
    checks: [
      "Cover a new account and a sparse member pool.",
      "Exclude members who opted out of discovery.",
      "Explain empty results with a useful next step.",
    ],
    tone: "lime",
  },
  {
    id: "messaging",
    number: "04",
    label: "Messaging",
    title: "Carry a connection into a safe conversation.",
    outcome: "Adapt compose, inbox and notification behaviour while retaining ownership checks.",
    control: "Member messages and Admin → Mail Manager",
    sourcePaths: [
      "_protected/app/system/modules/mail/forms/MailForm.php",
      "_protected/app/system/modules/mail/config/Permission.php",
    ],
    checks: [
      "Test sender and recipient authorization.",
      "Verify unread counts, sent items and trash.",
      "Confirm a member can report a message.",
    ],
    tone: "blue",
  },
  {
    id: "trust",
    number: "05",
    label: "Trust",
    title: "Make reports actionable, not decorative.",
    outcome: "Connect member reporting to a clear moderation queue and an owned response process.",
    control: "Admin → Reports and moderation settings",
    sourcePaths: [
      "_protected/app/system/modules/report/controllers/AdminController.php",
      "_protected/app/system/modules/admin123/forms/SettingForm.php",
    ],
    checks: [
      "Submit and review each supported report type.",
      "Verify moderator permissions and evidence visibility.",
      "Document response priority and escalation.",
    ],
    tone: "coral",
  },
  {
    id: "membership",
    number: "06",
    label: "Membership",
    title: "Set up paid memberships",
    outcome: "Free members can read messages. With a 30-day Plus plan, they can send them too. Set up this example in the admin panel and test it before launch.",
    control: "Admin → Billing → Memberships List",
    developerNote: "Calculate prices on the server, verify payment notifications and keep gateway secrets out of source control.",
    setup: [
      "On a private test site, open Billing → Default Membership Group. Choose a free plan for new members.",
      "Under Memberships List, edit the free plan. Set Price and Duration to 0 (free, no expiry). Choose Yes for Read Mails and No for Send Mails.",
      "Under Billing → Add Membership, create Plus. Choose Yes for both mail permissions, enter a price above 0 and set Duration to 30 days.",
    ],
    sourcePaths: [
      "_protected/app/system/modules/payment/forms/MembershipForm.php",
      "_protected/app/system/modules/mail/config/Permission.php",
    ],
    checks: [
      "Sign in as a free member. Messages → Inbox should open. Messages → Compose should ask you to upgrade.",
      "Try a failed test payment. The account should stay on the free plan.",
      "Upgrade to Plus with a successful test payment. Send a message and confirm it arrives in the second account.",
      "If your provider supports it, resend the same test payment notification. The expiry date should stay the same.",
    ],
    tone: "yellow",
  },
] as const;

export const buildCustomizationRecipe = (area: BuildMapArea): string => [
  `pH7Builder ${site.latestRelease} customization recipe: ${area.label}`,
  "",
  `Outcome: ${area.outcome}`,
  `Start in: ${area.control}`,
  ...(area.setup ?? []).map((step) => `- ${step}`),
  "",
  ...(area.developerNote ? [area.developerNote, ""] : []),
  "Inspect these source boundaries:",
  ...area.sourcePaths.map((path) => `- ${path}`),
  "",
  "Verification:",
  ...area.checks.map((check) => `- ${check}`),
  "",
  "Keep the change small, preserve authorization and privacy rules, and add tests for changed behaviour.",
].join("\n");

export const buildMapShareUrl = (baseUrl: string, areaId: string): string => {
  return new URL(buildMapAreaPath(areaId), baseUrl).toString();
};

export const buildMapAreaPath = (areaId: string): string => `/build-map/${encodeURIComponent(areaId)}/`;

export const buildMapInteractivePath = (areaId: string): string => `/#build-map-tab-${encodeURIComponent(areaId)}`;

export const buildMapSourceUrl = (sourcePath: string): string => {
  const isDirectory = sourcePath.endsWith("/");
  const encodedPath = sourcePath
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const route = isDirectory ? "tree" : "blob";
  return `${site.githubUrl}/${route}/v${site.latestRelease}/${encodedPath}${isDirectory ? "/" : ""}`;
};

export const buildMapCardFilename = (areaId: string): string => {
  const portableAreaId = areaId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `ph7builder-${portableAreaId || "area"}-build-map.png`;
};
