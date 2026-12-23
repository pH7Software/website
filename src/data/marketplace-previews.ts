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
      { label: "Missing payment", status: "Critical · no local payment", tone: "attention", facts: [{ label: "PayPal", value: "Completed · $25 USD" }, { label: "Local payment", value: "No matching record" }, { label: "Review", value: "Investigate the transaction" }], explanation: "Identify a completed provider payment without a matching local record before resolving a member’s access question." },
      { label: "Refund", status: "Critical · provider reversal", tone: "attention", facts: [{ label: "PayPal", value: "Refunded" }, { label: "Local payment", value: "Matching record" }, { label: "Member group", value: "Premium" }], explanation: "See a refunded payment alongside current access. The module leaves any membership decision to you." },
      { label: "Matching payment", status: "Matching record", tone: "positive", facts: [{ label: "PayPal", value: "Completed · $25 USD" }, { label: "Local payment", value: "Completed · $25 USD" }, { label: "Member group", value: "Expected group" }], explanation: "The sample record has matching amount, currency and membership access, so no discrepancy is flagged." },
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
