import assert from "node:assert/strict";
import test from "node:test";
import { checkModulePage, verifyStorefront } from "./verify-marketplace-storefront.mjs";

const origin = "https://ph7builder.com";
const api = "https://marketplace-api.ph7builder.com";
const product = {
  id: "events", version: "1.0.0", purchasable: true, verification: { status: "verified" },
  pricing: { minimum: 9, suggested: 29 },
};
const page = `<div class="checkout-panel" data-marketplace-checkout="eligible" data-sandbox-allowed="false"
  data-product-id="events" data-product-version="1.0.0" data-minimum="9" data-suggested="29" data-api-origin="${api}">
  <form class="contribution-form"><input name="contribution" value="9"><input name="contribution" value="29" checked>
  <button type="submit" data-checkout-submit hidden disabled>PayPal</button></form>
  <button type="button" data-checkout-refresh hidden>Check again</button></div>`;
const config = { enabled: true, environment: "production", clientId: "public-demo-identifier" };
const recovery = `<form data-purchase-recovery data-api-origin="${api}"><input name="orderId"><input name="email"><button type="submit">Recover</button><a data-recovery-download></a></form>`;

function fixture({ checkout = config, allow = origin, recover = recovery, index = '<a href="/marketplace/events/">Events</a>' } = {}) {
  const pages = new Map([
    [origin + "/marketplace/", index],
    [origin + "/marketplace/recover/", recover],
    [origin + "/marketplace/events/", page],
    [origin + "/marketplace/preview/", "<h2>In release review</h2>"],
  ]);
  return async (url) => {
    if (url === api + "/v1/config") return Response.json(checkout, { headers: { "Access-Control-Allow-Origin": allow } });
    assert(pages.has(url), `Unexpected storefront request: ${url}`);
    return new Response(pages.get(url));
  };
}

test("a listed preview stays closed and a retired product needs no public page", async () => {
  const preview = { ...product, id: "preview", purchasable: false, verification: { status: "candidate" } };
  const retired = { ...preview, id: "old", verification: { status: "retired" } };
  const index = '<a href="/marketplace/events/">Events</a><a href="/marketplace/preview/">Preview</a>';
  await verifyStorefront([product, preview, retired], fixture({ index }));
  assert.throws(() => checkModulePage(preview, page), /Checkout present/);
  assert.throws(() => checkModulePage({ ...product, purchasable: false }, page), /Checkout present/);
});

test("a 200 page must still offer the exact reviewed release and amounts", () => {
  for (const [field, value] of Object.entries({
    "product-id": "polls", "product-version": "1.0.1", minimum: 19, suggested: 39,
    "sandbox-allowed": true, "api-origin": "https://example.org", "marketplace-checkout": "disabled",
  })) {
    const changed = page.replace(new RegExp(`data-${field}="[^"]+"`), `data-${field}="${value}"`);
    assert.throws(() => checkModulePage(product, changed), new RegExp("data-" + field));
  }
  assert.throws(() => checkModulePage(product, page.replace("data-checkout-refresh", "hidden")), /retry button/);
  assert.throws(() => checkModulePage(product, page.replace("checked", "")), /preselected/);
  assert.throws(() => checkModulePage(product, page.replace('value="9"', 'value="19"')), /USD 9 option/);
  for (const html of [
    "<h2>In release review</h2>", page + page, page.replace("data-checkout-submit", "hidden"),
    page.replace("contribution-form", "unrelated-form"),
  ]) {
    assert.throws(() => checkModulePage(product, html), /checkout panel/);
  }
});

test("a green Worker cannot mask an unlinked module or missing recovery form", async () => {
  await assert.rejects(verifyStorefront([product], fixture({ index: "Marketplace" })), /events.*Missing from/);
  for (const recover of ["<h1>Downloads</h1>", recovery.replace('name="email"', ""), recovery.replace(api, "https://example.org")]) {
    await assert.rejects(verifyStorefront([product], fixture({ recover })), /recovery/);
  }
});

test("production checkout has to be readable by the website and satisfy the buyer's readiness check", async () => {
  await assert.rejects(verifyStorefront([product], fixture({ allow: "https://example.org" })), /cannot read/);
  for (const change of [{ enabled: false }, { environment: "sandbox" }, { clientId: "tiny" }]) {
    await assert.rejects(verifyStorefront([product], fixture({ checkout: { ...config, ...change } })), /production PayPal/i);
  }
});
