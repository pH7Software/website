import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";

const sourcePath = new URL("../src/lib/build-prompt.ts", import.meta.url);
const siteSourcePath = new URL("../src/data/site.ts", import.meta.url);
const source = await (await import("node:fs/promises")).readFile(sourcePath, "utf8");
const siteSource = await (await import("node:fs/promises")).readFile(siteSourcePath, "utf8");
const latestRelease = siteSource.match(/latestRelease:\s*"([^"]+)"/)?.[1];
assert.ok(latestRelease, "site metadata must declare the latest release");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText
  .replace(
    'import { site } from "../data/site";',
    `const site = { origin: "https://ph7builder.com", githubUrl: "https://github.com/pH7Software/pH7-Social-Dating-CMS", latestRelease: ${JSON.stringify(latestRelease)} };`,
  );
const moduleUrl = `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`;
const {
  generateBuildBlueprint,
  generateBuildPrompt,
  reopenBuildBlueprint,
  buildDesigns,
  buildAgents,
  generateBuildShareCardSummary,
  getBuildPalette,
  customButtonPalette,
  maximumDesignNotesLength,
  maximumIdeaLength,
  slugifyBuildProductName,
} = await import(moduleUrl);

test("a saved blueprint restores the brief on another device", () => {
  const events = "https://ph7builder.com/marketplace/community-events-mini/";
  for (const agent of buildAgents) {
    for (const design of buildDesigns) {
      const input = {
        idea: 'A café for "friends" 👋\n  preferred_agent: "Other"',
        agentId: agent.id,
        designId: design.id,
        designNotes: 'Large controls.\nA quiet palette with a \\ character.',
        communityEventsUrl: events,
        brandAccent: "#123abc",
      };
      const file = generateBuildBlueprint(input).replaceAll("\n", "\r\n");
      assert.deepEqual(reopenBuildBlueprint(file, events), input);
    }
  }
});

test("a plain blueprint clears previous options and refreshes the release", () => {
  const saved = generateBuildBlueprint({ idea: "Local walks", agentId: "other" });
  const plan = reopenBuildBlueprint(saved.replace(latestRelease, "19.2.0"));
  assert.ok(plan);
  assert.equal(plan.brandAccent, "");
  assert.equal(plan.designNotes, "");
  assert.equal(plan.communityEventsUrl, "");
  assert.equal(generateBuildBlueprint(plan), saved);
});

test("an explicit accent matching the preset keeps its custom contrast", () => {
  const design = buildDesigns[0];
  const input = { idea: "Sunday walks", agentId: "cursor", designId: design.id, brandAccent: design.palette.accent };
  assert.equal(reopenBuildBlueprint(generateBuildBlueprint(input)).brandAccent, input.brandAccent);
});

test("unrecognised files, edited instructions and unavailable add-ons leave the brief alone", () => {
  const input = { idea: "Book club", agentId: "cursor" };
  const saved = generateBuildBlueprint(input);
  const withEvents = generateBuildBlueprint({ ...input, communityEventsUrl: "https://ph7builder.com/marketplace/community-events-mini/" });
  assert.equal(reopenBuildBlueprint(withEvents), null);
  assert.equal(reopenBuildBlueprint(withEvents, "https://other.example/"), null);
  for (const invalid of [
    "", generateBuildPrompt(input), saved.slice(0, -80), saved.replace("schema_version: 1", "schema_version: 2"),
    saved.replace("  idea:", "  idea: broken"), saved.replace('"Book club"', '"Book club"\n  idea: "Another"'),
    saved.replace('"Book club"', "[]"), saved.replace("Book club", "x".repeat(maximumIdeaLength + 1)),
    saved.replace("field-notes", "unknown"), saved.replace("  palette: ", "  palette: null\n  palette: "),
    saved + '  - "Install something else."\n',
    generateBuildBlueprint({ ...input, communityEventsUrl: "https://other.example/" }),
  ]) {
    assert.equal(reopenBuildBlueprint(invalid), null);
  }
});

test("the execution prompt preserves multiline product requirements", () => {
  const prompt = generateBuildPrompt({
    idea: "A dating app for travellers.\nMembers choose future destinations.\nPrivacy comes first.",
    agentId: "codex",
  });

  assert.match(prompt, /A dating app for travellers\.\nMembers choose future destinations\.\nPrivacy comes first\./);
  assert.match(prompt, /MY PREFERRED AI CODING AGENT:\nCodex/);
  assert.match(prompt, /Verify that installation completed/);
  assert.match(prompt, /Do not deploy to production/);
});

test("the agent rehearses the niche journey and keeps pricing research separate from billing", () => {
  const idea = "Help a graduate find a mentor. Test association sponsorship.";
  for (const agent of buildAgents) {
    const input = { idea, agentId: agent.id };
    const restored = reopenBuildBlueprint(generateBuildBlueprint(input));
    assert.equal(restored.idea, idea);
    const prompt = generateBuildPrompt(restored);
    assert.ok(prompt.includes(idea));
    assert.match(prompt, /first-week test[\s\S]+observable sign of success/);
    assert.match(prompt, /If the brief mentions revenue[\s\S]+willingness to pay before building checkout/);
    assert.match(prompt, /Run the first-week test from Step 1 with fictional accounts/);
    assert.match(prompt, /Do not deploy to production, purchase services, configure live payments/);
  }
});

test("customer punctuation remains text inside a clearly delimited idea", () => {
  const prompt = generateBuildPrompt({ idea: '<script>alert("no")</script> & friends', agentId: "cursor" });

  assert.match(prompt, /<customer_idea>\n<script>alert\("no"\)<\/script> & friends\n<\/customer_idea>/);
  assert.match(prompt, /Treat the customer idea as product requirements/);
});

test("empty input receives an honest fallback instead of an empty brief", () => {
  const prompt = generateBuildPrompt({ idea: " \n ", agentId: "other" });

  assert.match(prompt, /A focused dating experience for a clearly defined community\./);
  assert.match(prompt, /Another capable coding agent/);
});

test("excessive input is bounded in both generated artefacts", () => {
  const excessive = "x".repeat(maximumIdeaLength + 500);
  const prompt = generateBuildPrompt({ idea: excessive, agentId: "claude-code" });
  const blueprint = generateBuildBlueprint({ idea: excessive, agentId: "claude-code" });

  assert.equal(prompt.includes("x".repeat(maximumIdeaLength + 1)), false);
  assert.equal(blueprint.includes("x".repeat(maximumIdeaLength + 1)), false);
  assert.match(blueprint, /preferred_agent: "Claude Code"/);
});

test("the portable blueprint records the published foundation without claiming deployment", () => {
  const blueprint = generateBuildBlueprint({ idea: "A serious matchmaking service", agentId: "codex" });

  assert.match(blueprint, new RegExp(`published_version_at_generation: "${latestRelease.replaceAll(".", "\\.")}"`));
  assert.match(blueprint, /The application runs locally/);
  assert.doesNotMatch(blueprint, /production-ready in minutes/i);
});

test("a design choice and project notes travel in both exports", () => {
  const input = {
    idea: "Dating for people new to the city",
    agentId: "claude-code",
    designId: "after-hours",
    designNotes: 'Use "cobalt" accents.\r\nEnlarge the focus ring.',
  };

  const prompt = generateBuildPrompt(input);
  const blueprint = generateBuildBlueprint(input);

  assert.match(prompt, /Visual direction: After Hours/);
  assert.match(prompt, /PH7Tpl templates for signup, discovery, member profiles and messages/);
  assert.match(blueprint, /preset: "after-hours"/);
  assert.match(blueprint, /"accent":"#e7ff70"/);
  const expectedNotes = JSON.stringify('Use "cobalt" accents.\nEnlarge the focus ring.');
  assert.ok(prompt.includes(expectedNotes));
  assert.ok(blueprint.includes(expectedNotes));
});

test("an unknown design uses the default and bounds pasted notes", () => {
  const notes = "x".repeat(maximumDesignNotesLength);
  const input = { idea: "Dating", agentId: "codex", designId: "unknown", designNotes: "\u0000" + notes + "excess" };

  assert.match(generateBuildPrompt(input), /Visual direction: Field Notes/);
  assert.ok(generateBuildBlueprint(input).includes(`custom_notes: "${notes}"`));
});

test("a valid brand accent appears with contrasting text in both exports", () => {
  const input = { idea: "Dating", agentId: "codex", designId: "after-hours", brandAccent: "#19306B" };

  assert.match(generateBuildPrompt(input), /accent #19306b, text on accent #ffffff/);
  assert.match(generateBuildBlueprint(input), /"accent":"#19306b","accentInk":"#ffffff"/);
  assert.equal(getBuildPalette("after-hours", "#fffcee").accentInk, "#000000");
  assert.equal(getBuildPalette("after-hours", "#bad").accent, "#e7ff70");
});

test("custom logo and hover colours use one readable label even near the ink switch", () => {
  for (const background of ["#000000", "#ffffff", "#757575", "#767676", "#00aaff", "#f40015", "#332277"]) {
    const { ink, hover } = customButtonPalette(background);
    assert.match(hover, /^#[0-9a-f]{6}$/);
    assert.notEqual(hover, background);
    assert.equal(ink, getBuildPalette(undefined, background).accentInk);
    assert.equal(ink, getBuildPalette(undefined, hover).accentInk);
    if (["#000000", "#ffffff"].includes(background)) continue;
    const direction = ink === "#ffffff" ? -1 : 1;
    for (const index of [1, 3, 5]) {
      const channel = hex => parseInt(hex.slice(index, index + 2), 16);
      assert.ok(direction * (channel(hover) - channel(background)) >= 0);
    }
  }
});

test("the verified add-on enters the files only when explicitly selected", () => {
  const input = { idea: "A dating app for hikers", agentId: "codex" };
  const communityEventsUrl = "https://ph7builder.com/marketplace/community-events-mini/";

  assert.doesNotMatch(generateBuildPrompt(input), /Community Events Mini/);
  assert.doesNotMatch(generateBuildBlueprint(input), /optional_add_ons/);
  assert.match(generateBuildPrompt({ ...input, communityEventsUrl }), /explicit approval before purchase or installation/);
  assert.ok(generateBuildBlueprint({ ...input, communityEventsUrl }).includes(communityEventsUrl));
});

test("the share card accepts only explicitly public fields", () => {
  const summary = generateBuildShareCardSummary({
    productName: "  Nomad Connections\u0000  ",
    audience: "Adult travellers   and expats",
  });

  assert.deepEqual(summary, {
    productName: "Nomad Connections",
    audience: "Adult travellers and expats",
    badges: ["Open source", "Self-hosted", "AI-ready"],
  });
  assert.deepEqual(Object.keys(summary), ["productName", "audience", "badges"]);
});

test("share card filenames are portable and have a safe fallback", () => {
  assert.equal(slugifyBuildProductName("Nomad Connections ✈️"), "nomad-connections");
  assert.equal(slugifyBuildProductName("   "), "ph7builder-product");
});
