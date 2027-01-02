import type { MarketplaceProduct } from "./marketplace";

export type PreviewState = {
  label: string;
  status: string;
  tone: "positive" | "attention" | "neutral";
  facts: readonly { label: string; value: string }[];
  explanation: string;
};

type ModulePreview = {
  title: string;
  instruction: string;
  states: readonly PreviewState[];
};

export const marketplacePreviews: Readonly<Record<string, ModulePreview>> = {
  "member-activation": {
    title: "Give a member the right next step",
    instruction: "Choose a sample member’s photo status.",
    states: [
      { label: "No photo", status: "Optional prompt shown", tone: "attention", facts: [{ label: "Joined", value: "2 days ago" }, { label: "Profile photo", value: "Missing" }, { label: "Next step", value: "Add a photo" }], explanation: "A recent member without a photo can take one optional action from your welcome link." },
      { label: "In review", status: "Prompt suppressed", tone: "neutral", facts: [{ label: "Joined", value: "2 days ago" }, { label: "Profile photo", value: "Awaiting review" }, { label: "Next step", value: "None" }], explanation: "The photo is pending review, so the member is not repeatedly prompted." },
      { label: "Approved", status: "Photo step completed", tone: "positive", facts: [{ label: "Joined", value: "2 days ago" }, { label: "Profile photo", value: "Approved" }, { label: "Next step", value: "None" }], explanation: "The completed photo step is included in local aggregate reporting." },
    ],
  },
  "membership-reconciliation": {
    title: "Find differences before you act",
    instruction: "Compare three fictional payment report entries.",
    states: [
      { label: "Missing payment", status: "Critical · no local payment", tone: "attention", facts: [{ label: "PayPal", value: "Completed · $25 USD" }, { label: "Local payment", value: "No matching record" }, { label: "Review", value: "Investigate the transaction" }], explanation: "Check the transaction ID and export dates in PayPal before deciding whether to change access." },
      { label: "Refund", status: "Critical · provider reversal", tone: "attention", facts: [{ label: "PayPal", value: "Refunded" }, { label: "Local payment", value: "Matching record" }, { label: "Member group", value: "Premium" }], explanation: "Check the original payment and any linked refunds in PayPal. The report leaves the membership decision to you." },
      { label: "Matching payment", status: "Matching record", tone: "positive", facts: [{ label: "PayPal", value: "Completed · $25 USD" }, { label: "Local payment", value: "Completed · $25 USD" }, { label: "Member group", value: "Expected group" }], explanation: "The amount, currency and group match in this example. Check the original PayPal transaction before changing access." },
    ],
  },
  "moderation-casework": {
    title: "Follow a report across shifts",
    instruction: "Explore the stages of a fictional moderation case.",
    states: [
      { label: "Open case", status: "Open · owner assigned", tone: "neutral", facts: [{ label: "Report", value: "Sample #42" }, { label: "Owner", value: "Alex" }, { label: "Due", value: "Today, 5 pm" }], explanation: "Start a case from an existing report and give it an accountable owner and due time." },
      { label: "Handover", status: "Open · handed over", tone: "attention", facts: [{ label: "Report", value: "Sample #42" }, { label: "Owner", value: "Morgan" }, { label: "History", value: "Shift handover recorded" }], explanation: "The current owner hands the case over, with the handover recorded for continuity." },
      { label: "Decision", status: "Decision recorded", tone: "positive", facts: [{ label: "Report", value: "Sample #42" }, { label: "Owner", value: "Morgan" }, { label: "History", value: "Decision recorded" }], explanation: "Record the moderator’s decision and keep a minimal history without copying the report’s private evidence." },
    ],
  },
  "release-rehearsal": {
    title: "Compare staging before and after",
    instruction: "Choose a fictional staging comparison result.",
    states: [
      { label: "Missing module", status: "Failed · blocking difference", tone: "attention", facts: [{ label: "Core and schema", value: "Expected versions" }, { label: "Messages module", value: "Missing after upgrade" }, { label: "Next action", value: "Investigate on staging" }], explanation: "A previously active module is absent. Review the blocking difference before deciding whether to promote staging." },
      { label: "Changed count", status: "Review · aggregate changed", tone: "attention", facts: [{ label: "Core and schema", value: "Expected versions" }, { label: "Members before", value: "1,240" }, { label: "Members after", value: "1,238" }], explanation: "An aggregate count changed. Investigate the difference using your staging evidence." },
      { label: "Matched checks", status: "Passed observed checks", tone: "positive", facts: [{ label: "Core and schema", value: "Expected versions" }, { label: "Baseline modules", value: "All present" }, { label: "Aggregate counts", value: "Unchanged" }], explanation: "The observed baseline checks match. Continue reviewing your other launch checks before proceeding." },
    ],
  },
};

// Use the same demo target in the catalogue and the product header.
const demoGuides: Record<string, { task: string; summary: string; action: string }> = {
  "community-events-mini": {
    task: "Plan a meetup",
    summary: "Set a limit for a free meetup. Members can reserve or cancel a spot. You can see how many places are left.",
    action: "Try an RSVP",
  },
  "community-polls": {
    task: "Run a poll",
    summary: "Let members vote on your next activity. Close the poll and post your decision on the same page.",
    action: "Try a sample vote",
  },
  "member-activation": {
    task: "Prompt for photos",
    summary: "Offer new members an optional photo prompt. See how many added a photo in the last 7 and 30 days.",
    action: "Try the photo prompt",
  },
  "membership-reconciliation": {
    task: "Review PayPal",
    summary: "Compare PayPal payments with site records. Flag refunds or missing payments without changing member access.",
    action: "Check a sample payment",
  },
  "moderation-casework": {
    task: "Assign reports",
    summary: "Give each report an owner and a due date. Hand it to the next moderator with a short decision history.",
    action: "Try a case handover",
  },
  "release-rehearsal": {
    task: "Test an upgrade",
    summary: "Check a staging copy before and after an upgrade for missing modules and database version differences.",
    action: "Compare sample results",
  },
};

export function demoFor(product: MarketplaceProduct) {
  const guide = demoGuides[product.id];
  if (!guide) return;
  if (product.id === "community-events-mini" && product.verification.status === "verified") {
    return { ...guide, target: "event-preview" };
  }
  if (product.id === "community-polls") return { ...guide, target: "poll-preview" };
  if (marketplacePreviews[product.id]) return { ...guide, target: "workflow-preview" };
}
