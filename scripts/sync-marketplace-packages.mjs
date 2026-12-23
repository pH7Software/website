import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { productManifests } from "../marketplace/catalog/index.mjs";
import { validateProductCatalog } from "../src/lib/marketplace.mjs";

const repository = "pH7Software/marketplace-products";
const packageMatches = (bytes, archive) => bytes.length === archive.sizeBytes
  && createHash("sha256").update(bytes).digest("hex") === archive.sha256;

const downloadPackage = async (product) => {
  const { commit, runId, runAttempt } = product.releaseSource;
  const env = { PATH: process.env.PATH, GH_TOKEN: process.env.GH_TOKEN };
  if (!env.GH_TOKEN) throw new Error("Private release artifact access is not configured.");
  const run = JSON.parse(execFileSync("gh", ["api", `repos/${repository}/actions/runs/${runId}`], { env, encoding: "utf8" }));
  if (run.head_sha !== commit || run.head_branch !== "main" || run.conclusion !== "success"
    || !/^\.github\/workflows\/verify-products\.yml(?:@(?:refs\/heads\/)?main)?$/.test(run.path) || run.run_attempt !== runAttempt) {
    throw new Error("Private package run does not match the verified main release.");
  }
  const directory = await mkdtemp(join(tmpdir(), "marketplace-release-"));
  try {
    execFileSync("gh", ["run", "download", String(runId), "--repo", repository,
      "--name", `marketplace-packages-${commit}-${runAttempt}`, "--dir", directory], { env, stdio: "pipe" });
    const descriptor = JSON.parse(await readFile(join(directory, product.package.filename.replace(/\.zip$/, ".json")), "utf8"));
    if (descriptor.productId !== product.id || descriptor.version !== product.version
      || descriptor.sourceCommit !== commit || descriptor.package?.artifactKey !== product.package.artifactKey
      || descriptor.package?.sha256 !== product.package.sha256 || descriptor.package?.sizeBytes !== product.package.sizeBytes) {
      throw new Error("Private package descriptor does not match the reviewed catalogue.");
    }
    return await readFile(join(directory, product.package.filename));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

export const syncPackage = async ({ archive, get, put, load }) => {
  const existing = await get(archive.artifactKey);
  if (existing) {
    if (!packageMatches(existing.bytes, archive) || existing.metadata?.sha256 !== archive.sha256
      || existing.metadata?.sizeBytes !== archive.sizeBytes) {
      throw new Error(`Immutable package ${archive.filename} differs from the catalogue.`);
    }
    return;
  }
  if (!load) throw new Error(`Previously published package ${archive.filename} is missing.`);
  const bytes = await load();
  if (!packageMatches(bytes, archive)) throw new Error(`Release package ${archive.filename} fails SHA-256 or size verification.`);
  await put(archive.artifactKey, bytes, { sha256: archive.sha256, sizeBytes: archive.sizeBytes, contentType: "application/zip" });
  const uploaded = await get(archive.artifactKey);
  if (!uploaded || !packageMatches(uploaded.bytes, archive) || uploaded.metadata?.sha256 !== archive.sha256
    || uploaded.metadata?.sizeBytes !== archive.sizeBytes) {
    throw new Error(`Uploaded package ${archive.filename} could not be verified.`);
  }
};

export const createKvClient = (environment = process.env) => {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, MARKETPLACE_KV_NAMESPACE_ID: namespace } = environment;
  if (!token || !/^[a-f0-9]{32}$/i.test(account ?? "") || !/^[a-f0-9]{32}$/i.test(namespace ?? "")) {
    throw new Error("Package storage credentials are not configured.");
  }
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${namespace}`;
  const request = (type, key, options = {}) => fetch(`${base}/${type}/${encodeURIComponent(key)}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(60_000),
  });
  return {
    async get(key) {
      const value = await request("values", key);
      if (value.status === 404) return null;
      if (!value.ok) throw new Error(`KV package lookup failed (${value.status}).`);
      const metadata = await request("metadata", key);
      if (!metadata.ok) throw new Error(`KV metadata lookup failed (${metadata.status}).`);
      const data = await metadata.json();
      if (!data.success) throw new Error("KV metadata lookup was unsuccessful.");
      return { bytes: Buffer.from(await value.arrayBuffer()), metadata: data.result };
    },
    async put(key, bytes, metadata) {
      const body = new FormData();
      body.append("value", new Blob([bytes], { type: "application/zip" }), "package.zip");
      body.append("metadata", JSON.stringify(metadata));
      const response = await request("values", key, { method: "PUT", body });
      if (!response.ok || !(await response.json()).success) throw new Error(`KV upload failed (${response.status}).`);
    },
  };
};

const main = async () => {
  const verifyStorage = process.argv.includes("--verify-storage");
  const products = validateProductCatalog(productManifests).filter((product) => product.verification.status !== "candidate");
  if (!products.length) return;
  const kv = createKvClient();
  for (const product of products) {
    for (const release of product.previousPackages ?? []) {
      await syncPackage({ ...kv, archive: release.package });
    }
    await syncPackage({ ...kv, archive: product.package, load: !verifyStorage && product.releaseSource ? () => downloadPackage(product) : undefined });
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
