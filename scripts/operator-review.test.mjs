import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/operator-review.ts", import.meta.url), "utf8");
const {outputText} = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { reviewAccess, hasRecurringWork, brandPalettes, scheduleChecks, describeWorkload, reviewTime, reviewRenewals, reviewExpiries, reviewSheet, compareActivation, interviewDraft, hasProposal, alternatives, workflows, outcomes, decisions, frequency, roles } =
  await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

test("the access queue keeps unverified payments separate from confirmed errors", () => {
  assert.deepEqual(reviewAccess(12, 3, 5, 2), { unresolved: 3, unverified: 3 });
  assert.deepEqual(reviewAccess(1, 1, 0, 0), { unresolved: 0, unverified: 1 });
  assert.deepEqual(reviewAccess(9, 0, 4, 4), { unresolved: 0, unverified: 0 });
  assert.deepEqual(reviewAccess(0, 0, 0, 0), { unresolved: 0, unverified: 0 });
  assert.throws(() => reviewAccess(5, 2, 4, 2), /each case once/);
  assert.throws(() => reviewAccess(5, 1, 2, 3), /Corrected/);
  for (const value of [-1, 0.5, NaN, Infinity, 1_000_001]) {
    assert.throws(() => reviewAccess(value, 0, 0, 0), RangeError);
    assert.throws(() => reviewAccess(10, value, 0, 0), RangeError);
    assert.throws(() => reviewAccess(10, 1, value, 0), RangeError);
    assert.throws(() => reviewAccess(10, 1, 1, value), RangeError);
  }
});

test("price feedback requires a repeat problem, while a free result always counts", () => {
  for (const weeks of [undefined, "none", "once", "unknown"]) {
    assert.equal(hasRecurringWork(weeks), false);
    assert.throws(() => interviewDraft("owner", "access", weeks, "budget", "done"));
    const free = interviewDraft("owner", "access", weeks, undefined, "done");
    assert.ok(free.includes(outcomes.done));
    if (weeks === "none") assert.doesNotMatch(free, /last time|verify before|still takes work/);
    assert.doesNotMatch(free, /US\$|trial|budget it|price/);
  }
  for (const weeks of ["repeat", "weekly"]) assert.equal(hasRecurringWork(weeks), true);
});

test("activation compares rates even when more members finish the step", () => {
  assert.deepEqual(compareActivation(50, 30, 70, 35), { previous: 60, recent: 50, change: -10, unfinished: 35, additional: 7 });
  assert.deepEqual(compareActivation(20, 5, 4, 4), { previous: 25, recent: 100, change: 75, unfinished: 0, additional: 0 });
  assert.deepEqual(compareActivation(10, 0, 2, 0), { previous: 0, recent: 0, change: 0, unfinished: 2, additional: 0 });
  assert.equal(compareActivation(3, 1, 9, 3).change, 0);
});

test("activation uses the unrounded rates and keeps small changes visible", () => {
  const { change } = compareActivation(3, 2, 6, 5);
  assert.ok(Math.abs(change - 100 / 6) < 1e-10);
  assert.ok(compareActivation(10000, 5010, 10000, 5009).change < 0);
});

test("the benchmark uses the fewest extra completions that would meet the earlier rate", () => {
  assert.equal(compareActivation(3, 2, 10, 5).additional, 2);
  assert.equal(compareActivation(100, 7, 100, 6).additional, 1);
  assert.equal(compareActivation(3, 1, 9, 3).additional, 0);
  assert.equal(compareActivation(1, 1, 10, 0).additional, 10);
  const n = Number.MAX_SAFE_INTEGER;
  const close = compareActivation(n, n - 1, n - 1, n - 2);
  assert.ok(close.change < 0);
  assert.equal(close.additional, 1);
});

test("a quiet signup week has no rate and cannot create a trend or a target", () => {
  assert.deepEqual(compareActivation(0, 0, 5, 0), { previous: null, recent: 0, change: null, unfinished: 5, additional: null });
  assert.deepEqual(compareActivation(5, 2, 0, 0), { previous: 40, recent: null, change: null, unfinished: 0, additional: null });
  assert.deepEqual(compareActivation(0, 0, 0, 0), { previous: null, recent: null, change: null, unfinished: 0, additional: null });
});

test("impossible signup counts cannot become an activation trend", () => {
  for (const values of [
    [0, 1, 10, 2], [5, 1, 0, 1], [-1, 0, 0, 0], [10, 11, 15, 3], [1, 1, 2, 3], [8, -1, 5, 3],
    [5, 1, 6, 1.2], [NaN, 0, 9, 1], [1, 0, Infinity, 0], [Number.MAX_SAFE_INTEGER + 1, 0, 1, 1],
  ]) assert.throws(() => compareActivation(...values), RangeError);
});

test("the check distinguishes time cost from a possible saving", () => {
  assert.equal(reviewTime(120, 40).value, 80);
  assert.equal(reviewTime(120, 40).requiredMinutes, 89);
  assert.equal(reviewTime(120, 40).savedMinutes, null);
  assert.equal(reviewTime(120, 40).canCover, true);
  assert.equal(reviewTime(88, 40).canCover, false);
  assert.equal(reviewTime(60, 59).canCover, true);
  assert.equal(reviewTime(60, 58.99).canCover, false);
  assert.equal(reviewTime(30, 0).requiredMinutes, null);
  assert.equal(reviewTime(30, 0).canCover, false);
  assert.equal(reviewTime(0, 100).canCover, false);
  assert.equal(reviewTime(44640, 100000).value, 74400000);
});

test("unusable inputs cannot create a financial result", () => {
  for (const values of [[NaN, 1], [-1, 5], [1, -2], [0.5, 2], [44641, 3], [10, Infinity], [1, 100001],
    [1, 0.001], [60, 5, -1], [60, 5, NaN], [60, 5, 0.1], [60, 5, 44641]]) {
    assert.throws(() => reviewTime(...values), RangeError);
  }
});

test("review effort reduces the value of the proposal and can increase the work", () => {
  const sample = reviewTime(120, 40, 60);
  assert.equal(sample.savedMinutes, 60);
  assert.equal(sample.canCover, false);
  assert.equal(reviewRenewals(20, sample).needed, 1);
  assert.equal(reviewRenewals(20, reviewTime(120, 40)).needed, 3);
  assert.equal(reviewRenewals(20, reviewTime(120, 40, 120)).needed, 3);
  assert.equal(reviewRenewals(20, reviewTime(120, 40, 180)).needed, 5);
  assert.equal(reviewRenewals(0, reviewTime(120, 40, 60)).needed, null);
  assert.equal(reviewRenewals(0, reviewTime(120, 40, 31)).needed, 0);
  assert.equal(reviewRenewals(20, reviewTime(120, 0, 0)).needed, 3);
});

test("the later workload can take more time even though each review got faster", () => {
  const result = reviewTime(120, 40, 150, { earlier: 10, later: 20 });
  assert.equal(result.savedMinutes, 90);
  assert.equal(result.canCover, true);
  assert.equal(reviewRenewals(20, result).needed, 0);
  const slower = reviewTime(120, 40, 90, { earlier: 20, later: 10 });
  assert.equal(slower.savedMinutes, -30);
  assert.equal(slower.gapCentMinutes, 79 * 6000);
  assert.equal(reviewRenewals(20, slower, 3).shortfall, 1900);
});

test("a quiet month cannot masquerade as a saving and identical workloads use the same threshold", () => {
  const same = reviewTime(120, 40, 60, { earlier: 20, later: 10 });
  assert.equal(same.savedMinutes, 0);
  assert.equal(reviewRenewals(20, same).needed, 3);
  assert.deepEqual(reviewTime(201, 19.99, 63, { earlier: 11, later: 11 }), reviewTime(201, 19.99, 63));
});

test("monthly hours and the estimate for the same work can move in opposite directions", () => {
  const summary = (before, after, earlier, later) => {
    const result = reviewTime(before, 40, after, { earlier, later });
    return describeWorkload(before, after, later, result.savedMinutes);
  };
  assert.equal(summary(120, 150, 10, 20),
    "You spent 30 minutes more than in the earlier month. At your earlier pace, 20 items would have taken 240 minutes. You used 150 minutes, 90 minutes less.");
  assert.equal(summary(120, 90, 20, 10),
    "You spent 30 minutes less than in the earlier month. At your earlier pace, 10 items would have taken 60 minutes. You used 90 minutes, 30 minutes more.");
  assert.match(summary(60, 60, 2, 2), /same time.*matched/i);
  assert.match(summary(1, 0, 100, 1), /1 minute less.*1 item would have taken less than 0.1 minutes/);
});

test("a fractional minute cannot turn a shortfall into a covered fee", () => {
  const exact = reviewTime(60, 88.5, 0, { earlier: 3, later: 2 });
  assert.equal(exact.canCover, true);
  const close = reviewTime(59, 60, 0, { earlier: 1_000_000, later: 999_999 });
  assert.equal(close.canCover, false);
  assert.equal(reviewRenewals(0.01, close, 0).shortfall, 1);
  assert.equal(reviewRenewals(0.01, close).needed, 1);
  const large = reviewTime(44640, 100000, 44640, { earlier: 999999, later: 1000000 });
  assert.equal(large.canCover, true);
});

test("missing months, zero counts and fractional workloads cannot yield a decision", () => {
  for (const count of [NaN, Infinity, 0, -1, 0.5, 1_000_001]) {
    assert.throws(() => reviewTime(60, 40, 10, { earlier: count, later: 1 }), RangeError);
    assert.throws(() => reviewTime(60, 40, 10, { earlier: 1, later: count }), RangeError);
  }
  assert.throws(() => reviewTime(60, 40, undefined, { earlier: 3, later: 1 }), RangeError);
});

test("a fraction of a cent short still needs one real renewal", () => {
  const close = reviewTime(59, 61.03, 1);
  assert.equal(close.canCover, false);
  assert.equal(reviewRenewals(0.01, close).needed, 1);
  assert.equal(reviewRenewals(0.01, reviewTime(59, 61.04, 1)).needed, 0);
  assert.equal(reviewRenewals(20, reviewTime(60, 59, 0)).needed, 0);
});

test("only whole additional renewals can cover the fee", () => {
  assert.equal(reviewRenewals(20).needed, 3);
  assert.equal(reviewRenewals(29.49).needed, 3);
  assert.equal(reviewRenewals(29.50).needed, 2);
  assert.equal(reviewRenewals(59).needed, 1);
  assert.equal(reviewRenewals(100000).needed, 1);
  assert.equal(reviewRenewals(0.01).needed, 5900);
  assert.equal(reviewRenewals(0).needed, null);
  for (const value of [-1, NaN, Infinity, 100001, 1.001]) {
    assert.throws(() => reviewRenewals(value), RangeError);
  }
});

test("a weekly review removes confirmed, excluded and unverified accounts before considering reminders", () => {
  assert.deepEqual(reviewExpiries(12, 6, 2, 3), { toReview: 1, unverified: 3 });
  assert.deepEqual(reviewExpiries(0, 0, 0, 0), { toReview: 0, unverified: 0 });
  assert.deepEqual(reviewExpiries(4, 0, 0, 4), { toReview: 0, unverified: 4 });
  assert.throws(() => reviewExpiries(4, 2, 1, 2), RangeError);
  for (const count of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => reviewExpiries(count, 0, 0, 0), RangeError);
    assert.throws(() => reviewExpiries(4, 0, 0, count), RangeError);
  }
  const log = reviewSheet("renewal", new Date(2026, 11, 28));
  assert.equal(log.split("Unverified: ___  Left to review: ___").length - 1, 2);
});

test("the available renewals bound what the operator could cover", () => {
  assert.deepEqual(reviewRenewals(20), {needed: 3, shortfall: 0});
  assert.deepEqual(reviewRenewals(20, undefined, 0), {needed: 3, shortfall: 5900});
  assert.deepEqual(reviewRenewals(20, undefined, 2), {needed: 3, shortfall: 1900});
  assert.deepEqual(reviewRenewals(29.50, undefined, 2), {needed: 2, shortfall: 0});
  assert.deepEqual(reviewRenewals(20, reviewTime(120, 40, 180), 4), {needed: 5, shortfall: 1900});
  assert.deepEqual(reviewRenewals(20, reviewTime(120, 40, 60), 0), {needed: 1, shortfall: 1900});
  assert.deepEqual(reviewRenewals(20, reviewTime(120, 40, 60), 1), {needed: 1, shortfall: 0});
  assert.deepEqual(reviewRenewals(0, reviewTime(120, 40, 31), 0), {needed: 0, shortfall: 0});
  assert.deepEqual(reviewRenewals(0.01, reviewTime(59, 61.03, 1), 0), {needed: 1, shortfall: 1});
  for (const value of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => reviewRenewals(20, undefined, value), RangeError);
  }
});

test("operator choices stay distinct and the draft excludes cost inputs", () => {
  assert.match(interviewDraft("owner", "renewal", "repeat", "declined"), /wouldn’t buy.*\n\n.*\nWhat led me/);
  for (const [key, task] of Object.entries(workflows)) {
    for (const [answer, description] of Object.entries(decisions)) {
      const draft = interviewDraft("owner", key, "repeat", answer);
      assert.ok(draft.includes(roles.owner));
      assert.ok(draft.includes(task.name));
      assert.ok(draft.includes(frequency.repeat));
      assert.ok(draft.includes(description));
      assert.match(draft, /US\$59/);
      assert.deepEqual(draft.match(/\$[0-9.]+/g), ["$59"]);
      assert.doesNotMatch(draft, /minutes|hourly|@/i);
    }
  }
});

test("owners can report a free result without answering the price question", () => {
  for (const job of Object.keys(workflows)) {
    for (const [key, answer] of Object.entries(outcomes)) {
      const note = interviewDraft("team", job, undefined, undefined, key);
      assert.ok(note.includes("Free check: " + answer));
      assert.ok(note.includes(workflows[job].name));
      assert.doesNotMatch(note, /US\$|trial|budget|price|monthly|weeks affected|led me to that choice|undefined/i);
    }
  }
  const weekly = interviewDraft("team", "signup", "weekly", undefined, "stuck");
  assert.ok(weekly.includes(frequency.weekly));
  assert.match(weekly, /Which step did I check/);
  assert.ok(!weekly.includes("US$"));
  assert.throws(() => interviewDraft("owner", "access", undefined, "budget", "done"));
});

test("the free outcome and price answer describe separate choices", () => {
  const buyer = interviewDraft("owner", "renewal", "repeat", "budget", "done");
  assert.ok(buyer.includes(outcomes.done));
  assert.ok(buyer.includes(decisions.budget));
  assert.ok(buyer.includes("US$59"));
  assert.ok(!interviewDraft("owner", "renewal", "repeat", "free").includes("Free check:"));
  assert.ok(!interviewDraft("owner", "setup", "repeat", "budget", "done").includes("Free check:"));
});

test("an operator can invite one research reply independently of a price answer", () => {
  const permission = "You may reply once by email with questions about my experience.";
  for (const job of [...Object.keys(workflows), ...Object.keys(alternatives)]) {
    const unpriced = interviewDraft("owner", job, undefined, undefined, "done");
    const invited = interviewDraft("owner", job, undefined, undefined, "done", true);
    assert.ok(invited.includes(permission));
    assert.equal(invited.replace(permission + "\n", ""), unpriced);
    assert.doesNotMatch(invited, /59|trial|@|hourly|minutes/i);
  }
  for (const answer of Object.keys(decisions)) {
    const priced = interviewDraft("owner", "access", "weekly", answer);
    assert.doesNotMatch(priced, /reply once/i);
    assert.equal(interviewDraft("owner", "access", "weekly", answer, undefined, "false"), priced);
    const invited = interviewDraft("owner", "access", "weekly", answer, "done", true);
    assert.equal(invited.split(permission).length, 2);
    assert.ok(invited.includes(decisions[answer]));
  }
});

test("the activation follow-up asks for a decision and omits the operator's counts", () => {
  const draft = interviewDraft("owner", "signup", "weekly", "discuss");
  assert.match(draft, /Which step did I check and what did I decide/);
  assert.doesNotMatch(draft, /signups|completed|percentage|minutes|\d+%/);
  assert.doesNotMatch(interviewDraft("owner", "access", "weekly", "discuss"), /Which step did I check/);
});

test("a conditional monthly budget asks for a measurable result and review date", () => {
  const draft = interviewDraft("owner", "renewal", "weekly", "budget");
  assert.match(draft, /US\$59.*budget it if the trial works/);
  assert.match(draft, /measure before paying/);
  assert.match(draft, /When would I review/);
  for (const answer of Object.keys(decisions).filter(key => key !== "budget")) {
    assert.doesNotMatch(interviewDraft("owner", "renewal", "weekly", answer), /budget it|When would I review/);
  }
});

test("an unlisted priority or no problem never implies an offer or a buying decision", () => {
  for (const job of Object.keys(alternatives)) {
    assert.equal(hasProposal(job), false);
    const draft = interviewDraft("owner", job, "weekly", "discuss");
    assert.ok(draft.includes(roles.owner));
    assert.doesNotMatch(draft, /59|trial|weeks affected|payment and access|keep paying/i);
    assert.equal(draft, interviewDraft("owner", job));
  }
  assert.throws(() => interviewDraft("owner", "access"));
});

test("access reviews keep unconfirmed payments out of corrections and new revenue", () => {
  const log = reviewSheet("access", new Date(2026, 11, 28));
  assert.match(log, /Count each payment once/);
  assert.equal(log.split("Still unverified: ___").length - 1, 2);
  assert.match(log, /Access errors confirmed: ___  Corrected: ___/);
  assert.match(log, /separately from new sales/);
  assert.doesNotMatch(log, /PayPal ID|email address|order number/i);
});

test("access feedback asks about the decision without collecting a payment record", () => {
  const draft = interviewDraft("owner", "access", undefined, undefined, "done");
  assert.match(draft, /What did I verify before deciding/);
  assert.match(draft, /Leave out member details and payment references/);
  assert.doesNotMatch(draft, /US\$|pending|expired|refund|dispute|group ID|weekly list|Still unverified/i);
  assert.doesNotMatch(interviewDraft("owner", "renewal", "weekly", "budget"), /What did I verify before deciding/);
});

test("checking access at signup stays separate from reviewing a payment", () => {
  assert.equal(hasProposal("membership"), false);
  assert.equal(hasProposal("access"), true);
  const draft = interviewDraft("owner", "membership", "weekly", "budget");
  assert.equal(draft, interviewDraft("owner", "membership"));
  assert.match(draft, /What did I expect a new member to be able to do/);
  assert.doesNotMatch(draft, /US\$|trial|budget it|weeks affected|Send Mails|Read Mails/i);
});

test("branding asks which change remains after the free settings", () => {
  const draft = interviewDraft("owner", "brand");
  assert.match(draft, /Changing my site’s look/);
  assert.match(draft, /What did I want to change\?.*settings/);
  assert.equal(draft, interviewDraft("owner", "brand", "weekly", "budget"));
  assert.doesNotMatch(draft, /US\$|price|monthly|trial|budget it|@/);
});

test("setup feedback describes the failure without asking about a subscription", () => {
  const draft = interviewDraft("planned", "setup");
  assert.ok(draft.includes(roles.planned));
  assert.ok(draft.includes(alternatives.setup));
  assert.match(draft, /Where did setup stop/);
  for (const job of Object.keys(workflows)) {
    assert.equal(hasProposal(job), true);
    assert.throws(() => interviewDraft("owner", job, undefined, "budget"));
    assert.throws(() => interviewDraft("owner", job, "weekly"));
  }
});

test("each logo palette keeps the same readable button label at rest and on hover", () => {
  const luminance = (hex) => {
    assert.match(hex, /^#[0-9a-f]{6}$/i);
    const [r, g, b] = hex.slice(1).match(/../g).map((pair) => {
      const c = parseInt(pair, 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  assert.ok(brandPalettes.length > 0);
  for (const { name, background, ink, hover } of brandPalettes) {
    assert.notEqual(background, hover);
    for (const surface of [background, hover]) {
      const [dark, light] = [luminance(ink), luminance(surface)].sort((a, b) => a - b);
      assert.ok((light + .05) / (dark + .05) >= 4.5, name + " on " + surface);
    }
  }
});

test("a scheduled run needs separate evidence of completion, delivery and a usable backup", () => {
  assert.match(scheduleChecks.missing.action, /secret private/);
  assert.match(scheduleChecks.started.action, /same run/);
  assert.match(scheduleChecks.partial.action, /Pause any manual resend/);
  assert.match(scheduleChecks.backup.action, /isolated test environment/);
  const draft = interviewDraft("owner", "operations", "weekly", "discuss");
  for (const { label, action } of Object.values(scheduleChecks)) {
    assert.ok(!draft.includes(label) && !draft.includes(action));
  }
});

test("a private log measures each recurring task without carrying over calculator figures", () => {
  for (const [task, label] of Object.entries({
    access: "Access errors confirmed", signup: "Finished the same step",
    operations: "Completions confirmed", renewal: "Renewed automatically",
  })) {
    const sheet = reviewSheet(task, new Date(2026, 11, 28, 23, 30));
    assert.ok(sheet.includes(workflows[task].action));
    assert.ok(sheet.includes(workflows[task].measure));
    assert.equal(sheet.split(label).length - 1, 2);
    if (task === "renewal") {
      assert.match(sheet, /On Dec 28, 2026, count .*Check that same group on Jan 4, 2027/);
      assert.match(sheet, /On Jan 4, 2027, count .*Check that same group on Jan 11, 2027/);
      assert.match(sheet, /Plan: ___  Site time: ___/);
    } else {
      assert.match(sheet, /Dec 28, 2026 to Jan 3, 2027/);
      assert.match(sheet, /Jan 4, 2027 to Jan 10, 2027/);
      assert.doesNotMatch(sheet, /same group|Plan: ___/);
    }
    assert.ok(sheet.includes(task === "signup" ? "Review on Jan 18, 2027" : "Review on Jan 11, 2027"));
    assert.match(sheet, /full month of comparable work/);
    assert.doesNotMatch(sheet, /US\$59|proposed price/);
    assert.doesNotMatch(sheet, /mailto:|@|https?:|trial|subscribe/i);
  }
});

test("the log counts calendar days and gives new members the full activation window", () => {
  const start = new Date(2024, 1, 26);
  const report = reviewSheet("signup", start);
  assert.equal(report.split("For replies, use senders as the base").length - 1, 2);
  assert.ok(report.includes("Feb 26, 2024 to Mar 3, 2024 · check on Mar 11, 2024"));
  assert.ok(report.includes("Mar 4, 2024 to Mar 10, 2024 · check on Mar 18, 2024"));
  assert.match(report, /Review on Mar 18, 2024/);
  assert.equal(start.getDate(), 26);
});

test("a monthly renewal threshold rounds up to a whole member", () => {
  for (const [amount, needed] of [[0, null], [0.01, 5900], [19.66, 4], [19.67, 3], [20, 3], [58.99, 2], [59, 1], [100000, 1]]) {
    assert.equal(reviewRenewals(amount).needed, needed);
  }
  for (const invalid of [Number.NaN, -1, 20.001, 100000.01]) {
    assert.throws(() => reviewRenewals(invalid), RangeError);
  }
});
