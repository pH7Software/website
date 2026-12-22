import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const verifier = path.join(import.meta.dirname, "verify-public-repo.mjs");

const fixture = (source) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ph7-public-repo-check-"));
  fs.mkdirSync(path.join(root, "scripts"));
  fs.mkdirSync(path.join(root, "src"));
  fs.copyFileSync(verifier, path.join(root, "scripts", "verify-public-repo.mjs"));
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
