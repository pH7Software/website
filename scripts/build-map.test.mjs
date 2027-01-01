import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCustomizationRecipe,
  buildMapAreaPath,
  buildMapCardFilename,
  buildMapAreas,
  buildMapInteractivePath,
  buildMapShareUrl,
  buildMapSourceUrl,
} from "../src/data/build-map.ts";
import { site } from "../src/data/site.ts";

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
  assert.match(recipe, /Source files:/);
  assert.match(recipe, /Verification:/);
  assert.match(recipe, /preserve authorization and privacy rules/);
});

test("every guide includes a complete example, setup and checks in the copied instructions", () => {
  for (const area of buildMapAreas) {
    const recipe = buildCustomizationRecipe(area);
    assert.ok(area.setup.length > 0 && area.example.rows.length > 0);
    for (const row of area.example.rows) {
      assert.equal(row.length, area.example.columns.length, area.label);
    }

    let position = recipe.indexOf(area.control);
    assert.ok(position >= 0);
    for (const step of [area.preparation, ...area.setup, area.developerNote, ...area.sourcePaths, ...area.checks]) {
      const next = recipe.indexOf(step);
      assert.ok(next > position, `Missing or misplaced instruction: ${step}`);
      position = next;
    }
  }
});

test("shared map links point to one public area page without carrying visitor inputs", () => {
  const shareUrl = buildMapShareUrl(
    "https://ph7builder.com/?utm_source=newsletter&project=private#build-map",
    "trust",
  );

  assert.equal(shareUrl, "https://ph7builder.com/build-map/trust/");
});

test("every map area produces a stable deep link", () => {
  for (const area of buildMapAreas) {
    const shareUrl = buildMapShareUrl("https://ph7builder.com/", area.id);
    assert.equal(new URL(shareUrl).pathname, buildMapAreaPath(area.id));
    assert.equal(buildMapInteractivePath(area.id), `/#build-map-tab-${area.id}`);
  }
});

test("source links stay pinned to the published release", () => {
  assert.equal(
    buildMapSourceUrl("_protected/app/system/modules/mail/forms/MailForm.php"),
    `${site.githubUrl}/blob/v${site.latestRelease}/_protected/app/system/modules/mail/forms/MailForm.php`,
  );
  assert.equal(
    buildMapSourceUrl("templates/themes/"),
    `${site.githubUrl}/tree/v${site.latestRelease}/templates/themes/`,
  );
});

test("visual map cards use portable filenames", () => {
  assert.equal(buildMapCardFilename("member trust"), "ph7builder-member-trust-build-map.png");
  assert.equal(buildMapCardFilename("***"), "ph7builder-area-build-map.png");
});
