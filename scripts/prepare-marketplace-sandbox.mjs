import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { productManifests } from "../marketplace/catalog/index.mjs";
import { writeMarketplaceWorkerConfig } from "./render-marketplace-worker-config.mjs";
import { sandboxUpdate } from "./sandbox-update.mjs";
import { createKvClient, syncPackage } from "./sync-marketplace-packages.mjs";

const sandboxName = "ph7builder-marketplace-api-sandbox";
const sandboxOrigin = "https://marketplace-sandbox-api.ph7builder.com";
const repository = "pH7Software/marketplace-products";
const mode = process.argv[2];
if (!["open", "close"].includes(mode)) throw new Error("Expected open or close for the isolated Sandbox.");

const { CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, PRODUCTION_D1_ID, PRODUCTION_KV_ID, SANDBOX_REHEARSAL_TOKEN } = process.env;
if (!CLOUDFLARE_API_TOKEN || !/^[a-f0-9]{32}$/i.test(CLOUDFLARE_ACCOUNT_ID ?? "")) throw new Error("Cloudflare credentials are missing.");
if (!PRODUCTION_D1_ID || !PRODUCTION_KV_ID) throw new Error("Production identifiers are needed to verify isolation.");
if (mode === "open" && !/^[a-f0-9]{64}$/u.test(SANDBOX_REHEARSAL_TOKEN ?? "")) throw new Error("Sandbox rehearsal credential is missing.");

const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${sandboxName}/settings`, {
  headers: { Authorization: `Bearer ${CLOUDFLARE_API_TOKEN}` }, signal: AbortSignal.timeout(30_000),
});
if (!response.ok) throw new Error(`Sandbox Worker settings unavailable (${response.status}).`);
const settings = await response.json();
if (!settings.success || !Array.isArray(settings.result?.bindings)) throw new Error("Sandbox Worker bindings unavailable.");
const bindings = new Map(settings.result.bindings.map((binding) => [binding.name, binding]));
const value = (name) => bindings.get(name)?.text;
const d1 = bindings.get("ORDERS");
const kv = bindings.get("PACKAGES");
const isolationChecks = {
  sandboxPayPal: value("PAYPAL_ENVIRONMENT") === "sandbox",
  productionDisabled: value("ALLOW_PRODUCTION") === "false",
  sandboxOrigin: value("API_ORIGIN") === sandboxOrigin,
  kvStorage: value("PACKAGE_STORAGE_DRIVER") === "kv",
  sandboxDatabase: d1?.type === "d1" && Boolean(d1.id) && d1.id.replaceAll("-", "") !== PRODUCTION_D1_ID.replaceAll("-", ""),
  sandboxNamespace: kv?.type === "kv_namespace" && Boolean(kv.namespace_id) && kv.namespace_id !== PRODUCTION_KV_ID,
};
const failedChecks = Object.entries(isolationChecks).filter(([, passed]) => !passed).map(([name]) => name);
if (failedChecks.length) throw new Error(`Sandbox Worker isolation check failed: ${failedChecks.join(", ")}.`);
if (mode === "open" && value("PURCHASES_ENABLED") !== "false") throw new Error("A Sandbox rehearsal is already enabled. Close it before opening another.");

const configPath = await writeMarketplaceWorkerConfig({ values: {
  MARKETPLACE_D1_DATABASE_ID: d1.id,
  MARKETPLACE_KV_NAMESPACE_ID: kv.namespace_id,
  MARKETPLACE_PAYPAL_MERCHANT_ID: value("PAYPAL_MERCHANT_ID"),
} });
const config = JSON.parse(await readFile(configPath, "utf8"));
// The isolated Worker may still have a previous local test origin. Reset it
// to the reviewed template before enabling the token-protected rehearsal.
config.d1_databases[0].database_name = "ph7builder-marketplace-sandbox";
config.vars.SANDBOX_TEST_MODE = "true";
const writeConfig = async (enabled) => {
  config.vars.PURCHASES_ENABLED = String(enabled);
  await writeFile(configPath, JSON.stringify(config, null, 2) + "\n");
};
const wrangler = (args, input) => execFileSync("npm", ["exec", "--yes", "--package=wrangler@4.169.0", "--", "wrangler", ...args, "--config", configPath], {
  cwd: new URL("../marketplace-worker/", import.meta.url), input, stdio: input === undefined ? "inherit" : ["pipe", "inherit", "inherit"],
});
const deploy = () => wrangler(["deploy", "--keep-vars"]);
const verifyGate = async (enabled) => {
  const expected = enabled ? 403 : 503;
  let lastStatus;
  // Edge locations may serve the preceding deployment briefly. Only retry an expected closed state.
  const attempts = 20;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const probe = randomUUID();
    const check = await fetch(`${sandboxOrigin}/v1/config?probe=${probe}`, { cache: "no-store", headers: { Origin: "https://ph7builder.com" }, signal: AbortSignal.timeout(30_000) });
    const publicConfig = await check.json();
    if (publicConfig.enabled === true || publicConfig.environment !== "sandbox") throw new Error("Unexpected public Sandbox configuration.");
    const denied = await fetch(`${sandboxOrigin}/v1/orders?probe=${probe}`, { cache: "no-store", method: "POST", headers: { Origin: "https://ph7builder.com", "Content-Type": "application/json" }, body: "{}", signal: AbortSignal.timeout(30_000) });
    lastStatus = denied.status;
    if (check.ok && publicConfig.enabled === false && lastStatus === expected) return;
    if (![403, 503].includes(lastStatus)) throw new Error(`Unexpected public Sandbox order response (${lastStatus}).`);
    if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  throw new Error(`Sandbox checkout gate did not settle to ${expected} (received ${lastStatus}).`);
};

await writeConfig(false);
if (mode === "open") {
  const run = JSON.parse(execFileSync("gh", ["api", `repos/${repository}/actions/workflows/verify-products.yml/runs?branch=main&status=success&per_page=1`, "--jq", ".workflow_runs[0]"], { encoding: "utf8" }));
  if (run.head_branch !== "main" || run.conclusion !== "success" || !/^[a-f0-9]{40}$/u.test(run.head_sha)) throw new Error("No successful private main release run.");
  const candidates = process.env.SANDBOX_UPDATE
    ? [sandboxUpdate(productManifests, JSON.parse(process.env.SANDBOX_UPDATE), run)]
    : productManifests.filter((product) => product.verification.status === "candidate");
  if (!candidates.length) throw new Error("Select a reviewed update or a new candidate package for the Sandbox.");
  const directory = await mkdtemp(join(tmpdir(), "sandbox-marketplace-"));
  try {
    execFileSync("gh", ["run", "download", String(run.id), "--repo", repository, "--name", `marketplace-packages-${run.head_sha}-${run.run_attempt}`, "--dir", directory], { stdio: "pipe" });
    const storage = createKvClient({ CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, MARKETPLACE_KV_NAMESPACE_ID: kv.namespace_id });
    for (const product of candidates) {
      const archive = product.package;
      const descriptor = JSON.parse(await readFile(join(directory, archive.filename.replace(/\.zip$/, ".json")), "utf8"));
      const bytes = await readFile(join(directory, archive.filename));
      if (descriptor.productId !== product.id || descriptor.version !== product.version || descriptor.sourceCommit !== run.head_sha
        || descriptor.package.filename !== archive.filename || descriptor.package.artifactKey !== archive.artifactKey
        || descriptor.package.sha256 !== archive.sha256
        || descriptor.package.sizeBytes !== archive.sizeBytes || bytes.length !== archive.sizeBytes
        || createHash("sha256").update(bytes).digest("hex") !== archive.sha256) throw new Error(`Private archive does not match ${product.id}.`);
      for (const previous of product.previousPackages ?? []) {
        // A buyer's original ZIP must already be recoverable in the isolated namespace.
        await syncPackage({ ...storage, archive: previous.package });
      }
      await syncPackage({ ...storage, archive, load: async () => bytes });
      const sandboxProduct = { ...product, purchasable: true, verification: { ...product.verification, status: "verified", verifiedAt: new Date().toISOString().slice(0, 10) } };
      await writeFile(new URL(`../marketplace/catalog/${product.id}.json`, import.meta.url), JSON.stringify(sandboxProduct, null, 2) + "\n");
      console.log(`Prepared exact private Sandbox package ${archive.filename}.`);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  deploy();
  wrangler(["secret", "put", "SANDBOX_TEST_SECRET"], SANDBOX_REHEARSAL_TOKEN);
  try {
    await writeConfig(true);
    deploy();
    await verifyGate(true);
    console.log("Sandbox candidate checkout is privately enabled; public checkout is disabled.");
  } catch (error) {
    await writeConfig(false);
    deploy();
    throw error;
  }
} else {
  deploy();
  await verifyGate(false);
  console.log("Sandbox checkout is disabled.");
}
