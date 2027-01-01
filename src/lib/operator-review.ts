export const brandPalettes = [
  { name: "Midnight", background: "#18132d", ink: "#ffffff", hover: "#392e57" },
  { name: "Iris", background: "#5d4dff", ink: "#ffffff", hover: "#4834dc" },
  { name: "Coral", background: "#ff6d85", ink: "#18132d", hover: "#ff93a4" },
  { name: "Lime", background: "#c9f45b", ink: "#18132d", hover: "#b4e53a" },
] as const;

export const workflows = {
  access: {
    name: "Access after payment",
    question: "Did a paying member have to ask for access?",
    action: "Pick one membership purchase. Check its final status in your payment provider’s dashboard. Compare the plan and dates with the member’s record on your site. Keep all records private.",
    measure: "Count each payment once. Track unresolved cases and time spent. Record restored access separately from new sales.",
    proposal: "a weekly list of new payment and access discrepancies, with resolved cases kept out of the next review",
  },
  signup: {
    name: "New member activation",
    question: "Did new members get stuck after signing up?",
    action: "Sign up on a private test site with your phone. If approval is manual, approve the test account in admin. If you require email confirmation, open the link on the same phone. Can you reach the first profile step?",
    measure: "Check that both groups came from similar sources. A change in the rate alone can’t tell you what caused it.",
    proposal: "a weekly comparison of signup groups that highlights where new members stop and tracks the next change you try",
  },
  renewal: {
    name: "Membership renewals",
    question: "Did you have to chase a renewal?",
    action: "Check the plan expiry date against a verified renewal. Exclude cancellations and members who have already renewed before considering a reminder.",
    measure: "Record confirmed renewals against memberships due in the same period. Separate scheduled renewals from payments you helped recover.",
    proposal: "a weekly renewal report that compares the original expiry list with confirmed renewals and leaves you the cases that still need a decision",
  },
  operations: {
    name: "Site reliability",
    question: "Did the scheduled task finish?",
    action: "Pick one run and check the scheduler history on your server. A start time alone can’t tell you whether the work finished.",
    measure: "Record how long it took to spot the problem and confirm a fix. Count review time too.",
    proposal: "a weekly operations report with missed jobs, repeat alerts grouped together and a record of fixes",
  },
} as const;

export const scheduleChecks = {
  missing: {
    label: "I can’t find a start time",
    action: "Check the task’s time zone and last response in your hosting panel. Compare the schedule with the setup guide. Keep the full task URL and secret private.",
  },
  started: {
    label: "I see a start time only",
    action: "Match the start time to the end of the same run in the job log. Check the result, such as a new backup file. If you can’t confirm it, leave the run open.",
  },
  partial: {
    label: "Some emails went out",
    action: "Pause any manual resend. Compare the job log with your mail provider’s delivery history. Separate confirmed deliveries from unknown ones before retrying.",
  },
  backup: {
    label: "I found a backup file",
    action: "Check the archive date against the scheduled run. Restore a copy in an isolated test environment with outgoing mail and payments disabled. Verify the data before relying on it.",
  },
} as const;

// A pending checkout might never have reached the provider. Count reviewed cases, not checkout starts.
export function reviewAccess(checked: number, unverified: number, confirmed: number, fixed: number) {
  if (![checked, unverified, confirmed, fixed].every(count => Number.isSafeInteger(count) && count >= 0 && count <= maxItems)) {
    throw new RangeError("Use whole counts from zero to " + maxItems.toLocaleString("en-US") + ".");
  }
  if (unverified + confirmed > checked) {
    throw new RangeError("Count each case once. Unverified cases and confirmed errors cannot exceed cases checked.");
  }
  if (fixed > confirmed) {
    throw new RangeError("Corrected cases cannot exceed confirmed access errors.");
  }

  return { unresolved: confirmed - fixed, unverified };
}

// One snapshot of memberships due. A receipt for the current term is not a renewal.
export function reviewExpiries(due: number, renewed: number, excluded: number, unverified: number) {
  if (![due, renewed, excluded, unverified].every(count => Number.isSafeInteger(count) && count >= 0)
    || renewed + excluded + unverified > due) {
    throw new RangeError("Count each expiring membership once.");
  }
  return { toReview: due - renewed - excluded - unverified, unverified };
}

export function compareActivation(previousSignups: number, previousDone: number, recentSignups: number, recentDone: number) {
  const completionRate = (signups: number, completed: number) => {
    if (!Number.isSafeInteger(signups) || !Number.isSafeInteger(completed)
      || signups < 0 || completed < 0 || completed > signups) {
      throw new RangeError("Use whole counts from zero up to the number of signups.");
    }
    return signups === 0 ? null : completed / signups * 100;
  };
  const previous = completionRate(previousSignups, previousDone);
  const recent = completionRate(recentSignups, recentDone);
  const unfinished = recentSignups - recentDone;
  if (previous === null || recent === null) {
    return { previous, recent, change: null, unfinished, additional: null } as const;
  }
  // Compare counts before rounding. Even 7% of 100 can round up to 8 with Math.ceil().
  const difference = BigInt(recentDone) * BigInt(previousSignups) - BigInt(previousDone) * BigInt(recentSignups);
  const change = Number(difference) * 100 / (previousSignups * recentSignups);
  const additional = difference < 0n ? Number((-difference + BigInt(previousSignups) - 1n) / BigInt(previousSignups)) : 0;
  return { previous, recent, change, unfinished, additional } as const;
}

export const alternatives = {
  setup: "Installing or moving my site",
  membership: "Access before payment",
  brand: "Changing my site’s look",
  other: "Another task",
  none: "No recurring problem",
} as const;

export type Workflow = keyof typeof workflows;
export type Priority = Workflow | keyof typeof alternatives;
export const monthlyPrice = 59;

function validMinutes(value: number) {
  return Number.isInteger(value) && value >= 0 && value <= 44640;
}

type Workload = { earlier: number; later: number };
export const maxItems = 1_000_000;

export function reviewTime(minutes: number, hourlyValue: number, remaining?: number, workload?: Workload) {
  const hourlyCents = Math.round(hourlyValue * 100);
  if (!validMinutes(minutes) || (remaining !== undefined && !validMinutes(remaining))
    || !Number.isFinite(hourlyValue) || hourlyValue < 0 || hourlyValue > 100000 || hourlyCents / 100 !== hourlyValue) {
    throw new RangeError("Invalid time or hourly value");
  }
  const value = minutes * hourlyCents / 6000;
  const requiredMinutes = hourlyCents > 0 ? Math.ceil(monthlyPrice * 6000 / hourlyCents) : null;
  if (workload && (remaining === undefined || ![workload.earlier, workload.later].every(count =>
    Number.isInteger(count) && count > 0 && count <= maxItems))) {
    throw new RangeError("Use two non-empty workloads and both time totals");
  }

  // Price the later volume at the earlier pace. Keep the ratio exact for the fee and renewal checks.
  const earlier = BigInt(workload?.earlier ?? 1);
  const later = BigInt(workload?.later ?? 1);
  const delta = BigInt(minutes) * later - BigInt(remaining ?? minutes) * earlier;
  const savedMinutes = remaining === undefined ? null : Number(delta) / Number(earlier);
  const gap = BigInt(monthlyPrice * 6000) * earlier - delta * BigInt(hourlyCents);
  // Renewals are priced in whole cents. Round a positive gap up to the next sixtieth of a cent.
  const gapCentMinutes = gap > 0n ? Number((gap + earlier - 1n) / earlier) : 0;
  const canCover = savedMinutes === null ? requiredMinutes !== null && minutes >= requiredMinutes : gap <= 0n;
  return { value, requiredMinutes, savedMinutes, canCover, gapCentMinutes };
}

const minuteFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

export function duration(minutes: number) {
  if (minutes > 0 && minutes < 0.1) return "less than 0.1 minutes";
  const amount = minuteFormat.format(minutes);
  return amount + (amount === "1" ? " minute" : " minutes");
}

export function describeWorkload(before: number, after: number, count: number, saved: number) {
  const actual = before === after
    ? "You spent the same time both months."
    : `You spent ${duration(Math.abs(after - before))} ${after > before ? "more" : "less"} than in the earlier month.`;
  const items = count.toLocaleString("en-US") + (count === 1 ? " item" : " items");
  const estimate = after + saved;
  const comparison = saved === 0 ? "You matched that pace."
    : `You used ${duration(after)}, ${duration(Math.abs(saved))} ${saved > 0 ? "less" : "more"}.`;
  return `${actual} At your earlier pace, ${items} would have taken ${duration(estimate)}. ${comparison}`;
}

// Keep the gap in sixtieths of a cent so rounding time to cents cannot erase a shortfall.
export function reviewRenewals(contribution: number, time?: ReturnType<typeof reviewTime>, eligible?: number) {
  const cents = Math.round(contribution * 100);
  if (!Number.isFinite(contribution) || contribution < 0 || contribution > 100000
    || cents / 100 !== contribution) {
    throw new RangeError("Use a non-negative contribution in whole cents");
  }
  if (eligible !== undefined && (!Number.isSafeInteger(eligible) || eligible < 0)) {
    throw new RangeError("Use a whole number of eligible renewals");
  }
  const gap = time?.gapCentMinutes ?? monthlyPrice * 6000;
  const needed = gap === 0 ? 0 : cents > 0 ? Math.ceil(gap / (60 * cents)) : null;
  // Subtract only when the entire pool falls short, keeping the product within the original gap.
  const shortfall = eligible !== undefined && (needed === null || eligible < needed)
    ? Math.ceil((gap - eligible * cents * 60) / 60)
    : 0;
  return { needed, shortfall };
}

export const outcomes = {
  done: "I solved it on my own.",
  helped: "I needed help to finish.",
  repeat: "I still need to repeat the work.",
  stuck: "I couldn’t finish the check.",
  untried: "I haven’t tried it yet.",
} as const;

export const decisions = {
  budget: "I’d budget it if the trial works.",
  discuss: "I’d like to discuss a trial.",
  once: "I’d prefer a one-time fee.",
  free: "I’d do the work myself.",
  declined: "I wouldn’t buy this.",
  unsure: "I’d need more details.",
} as const;

export const frequency = {
  none: "No incidents",
  once: "One week",
  repeat: "Two or three weeks",
  weekly: "All four weeks",
  unknown: "Unsure",
} as const;

export const roles = {
  owner: "I set a live site’s budget.",
  team: "I help run a live site.",
  planned: "I’m planning a site.",
} as const;

export function hasRecurringWork(weeks?: keyof typeof frequency) {
  return weeks === "repeat" || weeks === "weekly";
}

export function hasProposal(priority: Priority): priority is Workflow {
  return Object.hasOwn(workflows, priority);
}

const weeklyMeasures = {
  access: "Cases checked: ___  Still unverified: ___\nAccess errors confirmed: ___  Corrected: ___  Still open: ___",
  signup: "Signups: ___  Finished the same step within seven days: ___  Step: ___\nFor replies, use senders as the base. Sent a message: ___  Heard back in the first seven days: ___",
  renewal: "Memberships due: ___  Renewed automatically: ___  Other confirmed renewals: ___\nExcluded: ___  Unverified: ___  Left to review: ___",
  operations: "Runs due: ___  Completions confirmed: ___  Missed runs: ___  Unknown: ___",
} satisfies Record<Workflow, string>;

export function reviewSheet(task: Workflow, start: Date) {
  const item = workflows[task];
  // Count local calendar dates, including weeks when the clocks change.
  const date = (offset: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset, 12)
    .toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
  // Every signup needs seven full days after the last signup date in the group.
  const wait = task === "signup" ? 7 : 0;
  const week = (offset: number) => [
    task === "renewal"
      ? `On ${date(offset)}, count memberships due in the next 7 days. Check that same group on ${date(offset + 7)}.`
      : date(offset) + " to " + date(offset + 6) + " · check on " + date(offset + 7 + wait),
    weeklyMeasures[task],
    "Minutes spent checking and fixing: ___  False alarms: ___",
    "What did I change? ___  How did I confirm it worked? ___",
  ].join("\n");

  return [
    "pH7Builder | " + item.name,
    "Private notes. Use totals only. Leave out names, payment IDs and logs.",
    ...(task === "renewal" ? ["Plan: ___  Site time: ___  Repeat at the same hour. Count each term once."] : []),
    week(0),
    week(7),
    "How to check",
    item.action,
    item.measure,
    "Review on " + date(14 + wait),
    "Did the problem recur? ___  Did fixing it once solve it? ___",
    "Which step could a weekly report replace? ___  What would still need my judgement? ___",
    "Monthly decision",
    "Use a full month of comparable work. Include time spent reading the report and following up.",
    "Minutes saved: ___ ÷ 60 × US$___ per hour = US$___",
    "Extra sales you can verify, after fees and costs: US$___",
    "Value of time saved + extra net sales − other costs = US$___ per month",
    "Exclude sales that would have happened anyway. Count each benefit once.",
    "Which step is worth changing? ___  What can stay as it is? ___",
  ].join("\n\n") + "\n";
}

const followUp = {
  setup: "Where did setup stop? What did I try next? ",
  membership: "What did I expect a new member to be able to do? What happened instead? ",
  brand: "What did I want to change? What still needed work after trying the settings? ",
  other: "What took the most time last month? ",
  none: "What already works well for me? ",
} satisfies Record<keyof typeof alternatives, string>;

// Only predefined answers belong in the optional draft. Never include calculator inputs.
export function interviewDraft(role: keyof typeof roles, workflow: Priority,
  weeks?: keyof typeof frequency, decision?: keyof typeof decisions, outcome?: keyof typeof outcomes,
  allowReply = false) {
  const lines = ["pH7Builder operator review", roles[role]];
  if (allowReply === true) lines.push("You may reply once by email with questions about my experience.");

  if (!hasProposal(workflow)) {
    return [...lines, alternatives[workflow], "", followUp[workflow]].join("\n");
  }
  if (!outcome && !decision) throw new Error("Choose a result or a price response.");
  if (decision && !hasRecurringWork(weeks)) throw new Error("Confirm repeated work before answering the monthly price question.");
  lines.push("Priority: " + workflows[workflow].name);
  if (outcome) lines.push("Free check: " + outcomes[outcome]);
  if (weeks) lines.push("Weeks affected in the last four: " + frequency[weeks]);
  if (weeks === "none") return [...lines, "", "What helped me check that things were working? "].join("\n");
  if (decision) lines.push("At US$" + monthlyPrice + " per month for one production site: " + decisions[decision]);
  lines.push("", "What happened last time and how did I handle it? ");
  if (workflow === "access") {
    lines.push("What did I verify before deciding what to do? Leave out member details and payment references.");
  }
  if (workflow === "signup") {
    lines.push("Which step did I check and what did I decide to do next? ");
  }
  if (!decision) {
    lines.push("What, if anything, still takes work? ");
  } else if (decision === "budget") {
    lines.push("What would I need to measure before paying? ", "When would I review the result? ");
  } else {
    lines.push(decision === "discuss" ? "What result would justify paying each month? " : "What led me to that choice? ");
  }
  return lines.join("\n");
}
