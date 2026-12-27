import assert from "node:assert/strict";
import test from "node:test";
import { supportGaps } from "./review-marketplace-support.mjs";

const listing = {
  id: "example", version: "1.0.1", verification: { status: "verified" }, purchasable: true,
  compatibility: { pH7Builder: { min: "20.0.2", maxExclusive: "20.2.1" }, php: ">=8.3 <8.6" },
};

test("report only the uncovered versions and identify the exact package to retest", () => {
  assert.deepEqual(supportGaps([listing], "20.0.2"), []);
  assert.deepEqual(supportGaps([listing], "v20.2.0", "8.5.1"), []);
  assert.match(supportGaps([listing], "20.0.1")[0], /20\.0\.1.*>=20\.0\.2/);
  const [core] = supportGaps([listing], "20.2.1", "8.5");
  assert.match(core, /example@1\.0\.1.*20\.2\.1/);
  assert.doesNotMatch(core, /PHP/);
  const [runtime] = supportGaps([listing], "20.2.0", "8.6");
  assert.match(runtime, /PHP 8\.6/);
  assert.doesNotMatch(runtime, /pH7Builder/);
  const [both] = supportGaps([listing], "21.0.0", "8.6");
  assert.match(both, /pH7Builder 21\.0\.0.*PHP 8\.6/);
});

test("a paused listing still needs review while previews and retired versions stay out", () => {
  const products = [
    { ...listing, purchasable: false },
    { ...listing, id: "preview", verification: { status: "candidate" }, purchasable: false },
    { ...listing, id: "removed", verification: { status: "retired" }, purchasable: false },
    { ...listing, id: "updated", compatibility: { ...listing.compatibility, pH7Builder: { min: "21.0.0", maxExclusive: "21.0.1" } } },
  ];
  const before = structuredClone(products);
  assert.deepEqual(supportGaps(products, "21.0.0"), supportGaps([listing], "21.0.0"));
  assert.deepEqual(products, before);
});

test("incomplete or unstable targets cannot give an all-clear", () => {
  assert.throws(() => supportGaps([listing], "21.0"), /version/);
  assert.throws(() => supportGaps([listing], "21.0.0-rc1", "8.5"), /version/);
  assert.throws(() => supportGaps([listing], "20.2.0", "8.6-dev"), /version/);
});
