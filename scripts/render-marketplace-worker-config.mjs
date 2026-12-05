import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const requiredValues = {
  MARKETPLACE_D1_DATABASE_ID: /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/u,
  MARKETPLACE_KV_NAMESPACE_ID: /^[a-f0-9]{32}$/u,
  MARKETPLACE_PAYPAL_MERCHANT_ID: /^[A-Za-z0-9_-]{8,64}$/u,
};

const replacements = {
  MARKETPLACE_D1_DATABASE_ID: "REPLACE_WITH_D1_DATABASE_ID",
  MARKETPLACE_KV_NAMESPACE_ID: "REPLACE_WITH_KV_NAMESPACE_ID",
  MARKETPLACE_PAYPAL_MERCHANT_ID: "REPLACE_WITH_PAYPAL_MERCHANT_ID",
};

export function renderMarketplaceWorkerConfig(template, values, target = "sandbox") {
  if (!["sandbox", "production"].includes(target)) throw new Error("Unknown Worker deployment target.");
  const config = JSON.parse(template);

  if (target === "production") {
    if (config.name !== "ph7builder-marketplace-api") throw new Error("Unexpected production Worker name.");
    // Production uses the existing Dashboard variables and secrets with --keep-vars.
    delete config.vars;
  } else {
    config.name = "ph7builder-marketplace-api-sandbox";
    if (config.vars?.PAYPAL_ENVIRONMENT !== "sandbox") throw new Error("Sandbox deployment must use PayPal sandbox mode.");
    if (config.vars.PURCHASES_ENABLED !== "false" || config.vars.ALLOW_PRODUCTION !== "false") {
      throw new Error("Sandbox deployment must keep purchases and production disabled.");
    }
    config.vars.API_ORIGIN = "https://marketplace-sandbox-api.ph7builder.com";
  }

  let rendered = JSON.stringify(config, null, 2);

  for (const [name, pattern] of Object.entries(requiredValues)) {
    if (target === "production" && name === "MARKETPLACE_PAYPAL_MERCHANT_ID") continue;
    const value = values[name];
    if (!pattern.test(value ?? "")) throw new Error(`${name} is missing or invalid.`);

    const placeholder = replacements[name];
    if (!rendered.includes(placeholder)) throw new Error(`Worker template is missing ${placeholder}.`);
    rendered = rendered.replaceAll(placeholder, value);
  }

  if (rendered.includes("REPLACE_WITH_")) throw new Error("Worker configuration still contains a placeholder.");

  return `${rendered}\n`;
}

export async function writeMarketplaceWorkerConfig({
  root = projectRoot,
  values = process.env,
  target = "sandbox",
} = {}) {
  const workerDirectory = path.join(root, "marketplace-worker");
  const template = await readFile(path.join(workerDirectory, "wrangler.jsonc.example"), "utf8");
  const output = renderMarketplaceWorkerConfig(template, values, target);
  const outputPath = path.join(workerDirectory, "wrangler.ci.jsonc");
  await writeFile(outputPath, output, { mode: 0o600 });
  return outputPath;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const target = process.argv[2] ?? "sandbox";
  await writeMarketplaceWorkerConfig({ target });
  console.log(`Marketplace Worker configuration prepared for ${target}.`);
}
