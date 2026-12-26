import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/operator-review.ts", import.meta.url), "utf8");
const {outputText} = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { reviewTime, renewalsToBreakEven, interviewDraft, workflows, decisions, frequency, roles } =
  await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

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
  assert.equal(renewalsToBreakEven(20, sample), 1);
  assert.equal(renewalsToBreakEven(20, reviewTime(120, 40)), 3);
  assert.equal(renewalsToBreakEven(20, reviewTime(120, 40, 120)), 3);
  assert.equal(renewalsToBreakEven(20, reviewTime(120, 40, 180)), 5);
  assert.equal(renewalsToBreakEven(0, reviewTime(120, 40, 60)), null);
  assert.equal(renewalsToBreakEven(0, reviewTime(120, 40, 31)), 0);
  assert.equal(renewalsToBreakEven(20, reviewTime(120, 0, 0)), 3);
});

test("a fraction of a cent short still needs one real renewal", () => {
  const close = reviewTime(59, 61.03, 1);
  assert.equal(close.canCover, false);
  assert.equal(renewalsToBreakEven(0.01, close), 1);
  assert.equal(renewalsToBreakEven(0.01, reviewTime(59, 61.04, 1)), 0);
  assert.equal(renewalsToBreakEven(20, reviewTime(60, 59, 0)), 0);
});

test("only whole additional renewals can cover the fee", () => {
  assert.equal(renewalsToBreakEven(20), 3);
  assert.equal(renewalsToBreakEven(29.49), 3);
  assert.equal(renewalsToBreakEven(29.50), 2);
  assert.equal(renewalsToBreakEven(59), 1);
  assert.equal(renewalsToBreakEven(100000), 1);
  assert.equal(renewalsToBreakEven(0.01), 5900);
  assert.equal(renewalsToBreakEven(0), null);
  for (const value of [-1, NaN, Infinity, 100001, 1.001]) {
    assert.throws(() => renewalsToBreakEven(value), RangeError);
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

test("an unlisted priority or no problem never implies an offer or a buying decision", () => {
  for (const job of ["other", "none"]) {
    const draft = interviewDraft("owner", job, "weekly", "discuss");
    assert.ok(draft.includes(roles.owner));
    assert.doesNotMatch(draft, /59|trial|weeks affected|payment and access|keep paying/i);
    assert.equal(draft, interviewDraft("owner", job));
  }
  assert.throws(() => interviewDraft("owner", "access"));
});
