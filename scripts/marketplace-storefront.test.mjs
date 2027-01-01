import assert from "node:assert/strict";
import test from "node:test";
import marketplace from "../marketplace/config.json" with { type: "json" };
import { checkModulePage, verifyStorefront } from "./verify-marketplace-storefront.mjs";

const origin = "https://ph7builder.com";
const api = marketplace.checkout.apiOrigin;
const product = {
  id: "events", version: "1.0.0", purchasable: true, verification: { status: "verified" },
  pricing: { minimum: 9, suggested: 29 },
};
const page = `<div class="checkout-panel" data-marketplace-checkout="eligible" data-sandbox-allowed="false"
  data-product-id="events" data-product-version="1.0.0" data-minimum="9" data-suggested="29" data-api-origin="${api}">
  <form class="contribution-form"><input name="contribution" value="9"><input name="contribution" value="29" checked>
  <button type="submit" data-checkout-submit hidden disabled>PayPal</button></form>
  <button type="button" data-checkout-refresh hidden>Check again</button>
  <section data-checkout-result hidden>
    <p data-checkout-receipt-status></p>
    <div data-checkout-delivery hidden><a data-checkout-download>Download</a></div>
    <div data-checkout-order-tools hidden><strong data-checkout-order-id></strong></div>
    <button type="button" data-checkout-retry hidden>Check again</button>
    <a href="/marketplace/recover/" data-checkout-recovery>Recover</a>
  </section></div>`;
const config = { enabled: true, environment: "production", clientId: "public-demo-identifier" };
const recovery = `<form method="post" data-purchase-recovery data-api-origin="${api}">
  <input name="orderId" required><input name="email" type="email" required>
  <button type="submit" disabled>Recover</button><p data-recovery-status></p>
  <div data-recovery-result hidden><a data-recovery-download>Download</a></div></form>`;

function fixture({ listing = page, checkout = config, allow = origin, recover = recovery, index = '<a href="/marketplace/events/">Events</a>' } = {}) {
  const pages = new Map([
    [origin + "/marketplace/", index],
    [origin + "/marketplace/recover/", recover],
    [origin + "/marketplace/events/", listing],
    [origin + "/marketplace/preview/", "<h2>In release review</h2>"],
  ]);
  return async (url) => {
    if (url === api + "/v1/config") return Response.json(checkout, { headers: { "Access-Control-Allow-Origin": allow } });
    assert(pages.has(url), `Unexpected storefront request: ${url}`);
    return new Response(pages.get(url));
  };
}

test("a production listing cannot expose the Sandbox PayPal button", () => {
  const preview = page.replace("</form>", "<paypal-button hidden data-paypal-v6></paypal-button></form>");
  assert.throws(() => checkModulePage(product, preview), /PayPal v6/);
  checkModulePage(product, preview.replace('data-sandbox-allowed="false"', 'data-sandbox-allowed="true"'), true);
});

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

test("a working offer still needs a receipt, order ID, retry and delivery path", async () => {
  for (const listing of [
    page.replace("data-checkout-receipt-status", ""),
    page.replace("data-checkout-order-tools", ""),
    page.replace("data-checkout-delivery", ""),
    page.replace("data-checkout-download", "") + "<a data-checkout-download>Download</a>",
    page.replace("data-checkout-download", "data-checkout-download-label"),
    page.replace("data-checkout-order-id", ""),
    page.replace("data-checkout-retry", ""),
    page.replace('href="/marketplace/recover/"', 'href="/marketplace/support/"'),
    page.replace("data-checkout-recovery", "") + '<a href="/marketplace/recover/" data-checkout-recovery>Help</a>',
  ]) {
    await assert.rejects(verifyStorefront([product], fixture({ listing })), /events.*receipt/i, listing);
  }
});

test("recovery needs the real input fields and a download link inside its result", async () => {
  for (const recover of [
    recovery.replace('method="post"', 'method="get"'),
    recovery.replace('name="orderId"', 'data-name="orderId"'),
    recovery.replace('name="orderId"', 'name="original"') + '<input name="orderId">',
    recovery.replace("data-api-origin=", "data-typo=").replace("<button", `<button data-api-origin="${api}"`),
    recovery.replace('name="email"', 'name="contact"') + '<input name="email">',
    recovery.replace('type="submit"', 'type="button"'),
    recovery.replace("data-recovery-status", ""),
    recovery.replace("data-recovery-result", "data-recovery-result-label"),
    recovery.replace("data-recovery-download", "data-recovery-download-label"),
    recovery.replace('<a data-recovery-download>Download</a></div>', '</div><a data-recovery-download>Download</a>'),
  ]) {
    await assert.rejects(verifyStorefront([product], fixture({ recover })), /recovery/i, recover);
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
