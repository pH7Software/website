import { site } from "./site.ts";

export type BuildMapArea = {
  id: string;
  number: string;
  label: string;
  title: string;
  outcome: string;
  control: string;
  setupTitle: string;
  setup: readonly string[];
  testTitle: string;
  preparation: string;
  example: {
    caption: string;
    columns: readonly string[];
    rows: readonly (readonly string[])[];
  };
  developerNote: string;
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
    title: "Name your community",
    outcome: "Change the name and logo in the admin panel without editing your theme. Try it with a walking club as an example.",
    control: "Admin → Setting → General",
    setupTitle: "Update your site identity",
    testTitle: "Check the header",
    preparation: "Use a private test site. Save a copy of your current logo and note the existing name before you begin.",
    developerNote: "Use the built-in settings for the site name and icon. Keep any custom theme changes separate from the bundled theme.",
    example: {
      caption: "Walking club example",
      columns: ["Setting", "Example"],
      rows: [
        ["Site Name", "Trail Club"],
        ["Logo", "Trail marker"],
        ["Default Theme", "Current theme"],
      ],
    },
    setup: [
      "Open General Settings. Enter your community’s name in Site Name, for example Trail Club.",
      "Keep the current Default Theme. Open the Logo tab and choose a small, square image that works as an icon.",
      "Select Save. Open the homepage in a private window to see what a new visitor sees.",
    ],
    sourcePaths: [
      "_protected/app/system/modules/admin123/forms/processing/SettingFormProcess.php",
      "_protected/app/system/modules/admin123/forms/SettingForm.php",
    ],
    checks: [
      "Check that the new name appears wherever your theme shows the site name.",
      "Sign in. Check that the new logo is visible and the navigation still works.",
      "On a phone, open the menu. The logo and menu button should stay separate. Use Tab on desktop to check the focus indicator.",
    ],
    tone: "coral",
  },
  {
    id: "registration",
    number: "02",
    label: "Sign-up",
    title: "Verify email at sign-up",
    outcome: "Ask new members to confirm their email address before signing in. Test the full journey from the sign-up form to the first sign-in.",
    control: "Admin → Setting → General → Registration",
    setupTitle: "Turn on email activation",
    testTitle: "Test a new sign-up",
    preparation: "Use a private test site with outgoing email configured and a test inbox you control.",
    developerNote: "Keep activation checks on the server. Never include activation links or member email addresses in shared test notes.",
    example: {
      caption: "Email activation",
      columns: ["Stage", "What happens"],
      rows: [
        ["Sign up", "Check email"],
        ["Open link", "Activate account"],
        ["Sign in", "Access the site"],
      ],
    },
    setup: [
      "Open Registration and find Account activation type for Members. Leave the affiliate setting as it is.",
      "Choose Self-activation via email and select Save.",
      "Sign out of the admin panel. Register through the public sign-up form with a fresh test address.",
    ],
    sourcePaths: [
      "_protected/app/system/modules/admin123/forms/SettingForm.php",
      "_protected/app/system/core/classes/RegistrationCore.php",
    ],
    checks: [
      "Before opening the email, try signing in. The new account should still need activation.",
      "Check that the email identifies your site and the activation link opens the correct domain.",
      "Follow the link and sign in. Confirm the account belongs to the username you registered.",
    ],
    tone: "yellow",
  },
  {
    id: "discovery",
    number: "03",
    label: "Privacy",
    title: "Control profile visibility",
    outcome: "Let members share a profile link with other signed-in members while keeping their profile out of site search results.",
    control: "Member → Settings → Privacy Settings",
    setupTitle: "Choose who can see you",
    testTitle: "Check search and direct links",
    preparation: "Use two test members. Save the first profile’s link before changing its settings. Start with a profile the second member can find.",
    developerNote: "Check access on the profile page as well as in search. External search engines can take time to refresh existing results.",
    example: {
      caption: "Privacy settings",
      columns: ["Setting", "Example choice"],
      rows: [
        ["View profile", "Members only"],
        ["List in search", "No"],
        ["Signed out", "Profile hidden"],
      ],
    },
    setup: [
      "Sign in as the first member. Open Settings → Privacy Settings.",
      "Under Profile, choose the option that limits viewing to signed-in members.",
      "Under Web search engine, choose No to exclude your profile from search results. Save the settings.",
    ],
    sourcePaths: [
      "_protected/app/system/core/models/UserCoreModel.php",
      "_protected/app/system/modules/user/forms/PrivacyForm.php",
    ],
    checks: [
      "Repeat the original search as the second member. The first profile should no longer appear.",
      "Open the saved link as the second member. The profile should still open.",
      "Open the link in a signed-out window. Check that guests cannot read the private profile details.",
    ],
    tone: "lime",
  },
  {
    id: "messaging",
    number: "04",
    label: "Messaging",
    title: "Test private messages",
    outcome: "Send a message between two test accounts, reply to it and check which members can open the conversation.",
    control: "Member → Messages → Compose",
    setupTitle: "Send a test message",
    testTitle: "Check delivery and privacy",
    preparation: "Use separate browser profiles for the two members. Keep a third test account outside the conversation for the privacy check.",
    developerNote: "Check message ownership on the server whenever a member opens a message. A plan’s mail permissions alone cannot establish ownership.",
    example: {
      caption: "A first conversation",
      columns: ["Account", "Where to look"],
      rows: [
        ["Alex sends", "Sent"],
        ["Sam receives", "Inbox"],
        ["Sam replies", "Alex’s inbox"],
      ],
    },
    setup: [
      "On a private site, use two test members. In Admin → Billing → Memberships List, check that both plans allow Read Mails and Send Mails.",
      "Sign in as the first member and open Messages → Compose. Enter the second member’s username in Recipient.",
      "Add a subject you can recognise, write a short test message and choose Send.",
    ],
    sourcePaths: [
      "_protected/app/system/modules/mail/forms/MailForm.php",
      "_protected/app/system/modules/mail/config/Permission.php",
    ],
    checks: [
      "Open Messages → Sent as the sender. Check the subject and recipient.",
      "Open Messages → Inbox as the recipient. Reply and check the sender’s inbox for the reply.",
      "Open the test message link as the third member. Neither the subject nor the message body should be visible.",
    ],
    tone: "blue",
  },
  {
    id: "trust",
    number: "05",
    label: "Reports",
    title: "Review a reported message",
    outcome: "Follow one test report from a member’s inbox to the admin panel. Check who sent the message, who reported it and what the reviewer can see.",
    control: "User/Admin → Users → Reports",
    setupTitle: "Report a test message",
    testTitle: "Review the report",
    preparation: "Use two test members and a separate administrator on a private site. Keep real conversations and contact details out of the test.",
    developerNote: "Check the reviewer’s permissions before displaying reported content. Keep the report linked to the original message and recipient.",
    example: {
      caption: "Who does what?",
      columns: ["Role", "Action"],
      rows: [
        ["Sender", "Send a test message"],
        ["Recipient", "Report message"],
        ["Admin", "View Report"],
      ],
    },
    setup: [
      "Send a message between two test members. Give it a distinctive subject such as Test report 01.",
      "As the recipient, open Messages → Inbox, open the message and choose Report message.",
      "Add a short comment that identifies this as a test. Select Submit report.",
    ],
    sourcePaths: [
      "_protected/app/system/modules/report/controllers/AdminController.php",
      "_protected/app/system/modules/report/forms/ReportForm.php",
    ],
    checks: [
      "In the admin panel, open User/Admin → Users → Reports. Choose View Report for the test entry.",
      "Check that Reporter is the recipient and Reported member is the sender. Compare the comment, subject and message with your test.",
      "Open the report link as an ordinary member. The admin review page should be inaccessible.",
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
    setupTitle: "Configure both plans",
    testTitle: "Test the upgrade",
    preparation: "Use two test accounts and your payment provider’s sandbox. Keep Plus disabled on your live site until you’ve tested checkout.",
    example: {
      caption: "Example plans",
      columns: ["Feature", "Free", "Plus"],
      rows: [
        ["Read messages", "Yes", "Yes"],
        ["Send messages", "No", "Yes"],
        ["Duration", "Unlimited", "30 days"],
      ],
    },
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
  `pH7Builder ${site.latestRelease} setup guide: ${area.label}`,
  "",
  `Outcome: ${area.outcome}`,
  `Start in: ${area.control}`,
  area.preparation,
  ...area.setup.map((step) => `- ${step}`),
  "",
  area.developerNote,
  "",
  "Source files:",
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
