import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { hasPrivateHeading, publicationIssue } from "./publication-policy.mjs";

const verifier = path.join(import.meta.dirname, "verify-public-repo.mjs");

const fixture = (source) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ph7-public-repo-check-"));
  fs.mkdirSync(path.join(root, "scripts"));
  fs.mkdirSync(path.join(root, "src"));
  fs.copyFileSync(verifier, path.join(root, "scripts", "verify-public-repo.mjs"));
  fs.copyFileSync(path.join(import.meta.dirname, "publication-policy.mjs"), path.join(root, "scripts", "publication-policy.mjs"));
  fs.writeFileSync(path.join(root, "src", "config.mjs"), source);
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });
  return root;
};

test("public repository check rejects prefixed secret variable names", () => {
  const name = ["PAYPAL", "CLIENT", "SECRET"].join("_");
  const root = fixture(`export const config = { ${name}: "not-a-real-credential" };\n`);
  const result = spawnSync(process.execPath, ["scripts/verify-public-repo.mjs"], { cwd: root, encoding: "utf8" });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /src\/config\.mjs: literal secret assignment/);
});

test("public repository check permits environment-backed secret references", () => {
  const root = fixture("export const config = { PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET };\n");
  const result = spawnSync(process.execPath, ["scripts/verify-public-repo.mjs"], { cwd: root, encoding: "utf8" });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Public-repository safety check passed/);
});

test("only reviewed docs and published articles can enter the repository", () => {
  for (const file of ["README.md", "docs/BRAND.md", "src/content/articles/0001-welcome.md"]) {
    assert.equal(publicationIssue(file), undefined, file);
  }
  for (const file of ["docs/notes.md", "public/runbook.md", "internal/index.html", "public/backup.zip", "src/data/internal-notes.json"]) {
    assert.ok(publicationIssue(file), file);
  }
});

test("generated reader pages stay available while working files are rejected", () => {
  for (const file of ["index.md", "agents.md", "travel-🎁/index.md", "robots.txt", "llms.txt"]) {
    assert.equal(publicationIssue(file, { generated: true }), undefined, file);
  }
  for (const file of ["AGENTS.md", "docs/README.md", "internal/index.md", "private/notes.html", "slides.pdf", "bundle.js.map"]) {
    assert.ok(publicationIssue(file, { generated: true }), file);
  }
  const marker = "For internal use only";
  assert.ok(hasPrivateHeading(`<h2>${marker}</h2>`));
  assert.ok(hasPrivateHeading("# Confidential draft"));
  assert.ok(hasPrivateHeading("Do not distribute"));
  assert.ok(hasPrivateHeading("title: Support workflow"));
  assert.ok(publicationIssue("src/data/response_templates.json"));
  assert.ok(publicationIssue("public/support-workflow.csv"));
  assert.equal(hasPrivateHeading("A guide to private messages"), false);
  assert.equal(hasPrivateHeading("This feature offers email templates."), false);
});

test("a forced addition is checked even if Git normally ignores it", (t) => {
  const root = fixture("export const example = true;");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, ".gitignore"), "*.md\n");
  fs.writeFileSync(path.join(root, "notes.md"), "Public check fixture");
  execFileSync("git", ["add", "-f", "notes.md"], { cwd: root });
  const result = spawnSync(process.execPath, ["scripts/verify-public-repo.mjs"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /notes\.md: unreviewed document/);
});
