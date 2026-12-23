import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCustomizationRecipe,
  buildMapAreas,
  buildMapShareUrl,
} from "../src/data/build-map.ts";

test("the build map exposes unique stable areas", () => {
  const ids = buildMapAreas.map((area) => area.id);
  const numbers = buildMapAreas.map((area) => area.number);

  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(numbers).size, numbers.length);
  assert.ok(ids.every((id) => /^[a-z0-9-]+$/.test(id)));
});

test("every area maps a control to versioned source boundaries and checks", () => {
  for (const area of buildMapAreas) {
    assert.ok(area.control.length > 10);
    assert.ok(area.sourcePaths.length >= 2);
    assert.ok(area.sourcePaths.every((path) => path.startsWith("_protected/") || path.startsWith("templates/")));
    assert.ok(area.checks.length >= 3);
  }
});

test("copied recipes preserve the implementation and verification boundaries", () => {
  const recipe = buildCustomizationRecipe(buildMapAreas[0]);

  assert.match(recipe, /Outcome:/);
  assert.match(recipe, /Start in:/);
  assert.match(recipe, /Inspect these source boundaries:/);
  assert.match(recipe, /Verification:/);
  assert.match(recipe, /preserve authorization and privacy rules/);
});

test("shared map links point to one area without carrying visitor inputs", () => {
  const shareUrl = buildMapShareUrl(
    "https://ph7builder.com/?utm_source=newsletter&project=private#build-map",
    "trust",
  );

  assert.equal(shareUrl, "https://ph7builder.com/#build-map-tab-trust");
});

test("every map area produces a stable deep link", () => {
  for (const area of buildMapAreas) {
    const shareUrl = buildMapShareUrl("https://ph7builder.com/", area.id);
    assert.equal(new URL(shareUrl).hash, `#build-map-tab-${area.id}`);
  }
});
