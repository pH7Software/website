import { pathToFileURL } from "node:url";
import marketplace from "../marketplace/config.json" with { type: "json" };
import { productManifests } from "../marketplace/catalog/index.mjs";
import { isMarketplaceCheckoutReady, validateProductCatalog } from "../src/lib/marketplace.mjs";

const origin = "https://ph7builder.com";
const api = marketplace.checkout.apiOrigin;
const root = "/marketplace/";

// Match the static Astro attributes consumed by marketplace-checkout.ts.
// The payment Worker still checks the product, version and amount independently.
export function checkModulePage(product, html, sandboxAllowed = false) {
  const panels = html.match(/<div\b[^>]*\bdata-marketplace-checkout="[^"]*"[^>]*>/g) ?? [];
  const forms = html.match(/<form\b[^>]*class="contribution-form"[^>]*>[\s\S]*?<\/form>/g) ?? [];
  const submit = html.match(/<button\b[^>]*\sdata-checkout-submit(?:\s|>)/g) ?? [];
  const refresh = html.match(/<button\b[^>]*type="button"[^>]*data-checkout-refresh\b[^>]*hidden/g) ?? [];
  const eligible = product.verification.status === "verified" && product.purchasable;
  if (!eligible) {
    if (panels.length || forms.length || submit.length || refresh.length) throw new Error("Checkout present for a preview or paused module.");
    return;
  }

  if (panels.length !== 1 || forms.length !== 1 || submit.length !== 1 || !forms[0].includes(submit[0])) {
    throw new Error("Expected one checkout panel with a contribution form and PayPal submit button.");
  }
  if (refresh.length !== 1) throw new Error("Expected the retry button for a temporary checkout outage.");
  const expected = {
    "marketplace-checkout": "eligible",
    "product-id": product.id,
    "product-version": product.version,
    minimum: product.pricing.minimum,
    suggested: product.pricing.suggested,
    "api-origin": api,
    "sandbox-allowed": sandboxAllowed,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (!panels[0].includes(` data-${key}="${value}"`)) throw new Error(`Check data-${key} against the reviewed listing.`);
  }
  const presets = forms[0].match(/<input\b[^>]*\sname="contribution"[^>]*>/g) ?? [];
  for (const amount of [product.pricing.minimum, product.pricing.suggested]) {
    if (!presets.some((input) => input.includes(` value="${amount}"`))) throw new Error(`Missing USD ${amount} option.`);
  }
  const selected = presets.filter((input) => /\schecked(?:\s|>)/.test(input));
  if (selected.length !== 1 || !selected[0].includes(` value="${product.pricing.suggested}"`)) {
    throw new Error("The preselected contribution differs from the suggested price.");
  }
}

// Only public GETs. Never follow a redirect into a payment flow.
async function readPublic(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { Origin: origin },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) return response;
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      if (attempt === 3) throw new Error(`Unable to read ${url}: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
}

export async function verifyStorefront(products, read = readPublic) {
  const config = await read(`${api}/v1/config`);
  if (![origin, "*"].includes(config.headers.get("access-control-allow-origin"))) {
    throw new Error("The website cannot read the checkout configuration.");
  }
  if (!isMarketplaceCheckoutReady(await config.json())) throw new Error("Production PayPal checkout is unavailable.");

  const readPage = async (path) => {
    const page = await read(origin + path);
    return page.text();
  };
  const [index, recovery] = await Promise.all([readPage(root), readPage(root + "recover/")]);
  const form = recovery.match(/<form\b[^>]*\sdata-purchase-recovery\b[^>]*>[\s\S]*?<\/form>/)?.[0];
  if (!form?.includes(`data-api-origin="${api}"`) || !form.includes('name="orderId"') || !form.includes('name="email"')
    || !form.includes('type="submit"') || !form.includes('data-recovery-download')) {
    throw new Error("Purchase recovery is missing or points to the wrong API.");
  }

  const listed = products.filter((product) => product.verification.status !== "retired");
  const results = await Promise.all(listed.map(async (product) => {
    const route = `${root}${product.id}/`;
    try {
      if (!index.includes(`href="${route}"`)) throw new Error("Missing from the Marketplace catalogue.");
      checkModulePage(product, await readPage(route));
    } catch (error) {
      return `${route} ${error.message}`;
    }
  }));
  const failures = results.filter(Boolean);
  if (failures.length) throw new Error(failures.join("\n"));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await verifyStorefront(validateProductCatalog(productManifests));
  console.log("Public checkout configuration, module listings and recovery form match the reviewed catalogue.");
}
