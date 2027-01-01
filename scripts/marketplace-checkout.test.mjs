import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as marketplace from "../src/lib/marketplace.mjs";
import * as checkoutOrder from "../src/lib/checkout-order.ts";
import * as handoff from "../src/scripts/purchase-recovery-handoff.ts";

const source = await readFile(new URL("../src/scripts/marketplace-checkout.ts", import.meta.url), "utf8");
const script = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

const settle = () => new Promise(setImmediate);

async function openCheckout({ start, loadSession, sdkEnabled = true, environment = "sandbox", firstOrder, storage = new Map(), amount = "9" } = {}) {
  const status = { textContent: "" };
  const offer = { hidden: false };
  const button = new EventTarget();
  const submit = { focused: false, focus() { this.focused = true; } };
  const form = Object.assign(new EventTarget(), {
    querySelector(selector) {
      if (selector === "[data-checkout-submit]") return submit;
      if (selector.includes("contribution")) return { value: amount };
      return null;
    },
  });
  const panel = {
    dataset: {
      sandboxAllowed: String(environment === "sandbox"), marketplaceCheckout: "eligible", productId: "release-rehearsal", productVersion: "1.0.0",
      apiOrigin: "https://api.example.test", minimum: "9", suggested: "49",
    },
    querySelector(selector) {
      if (selector === ".contribution-form") return form;
      if (selector === "[data-checkout-status]") return status;
      if (selector === "[data-checkout-offer]") return offer;
      if (selector === "[data-paypal-v6]") return sdkEnabled ? button : null;
      return null;
    },
  };
  let sdkLoads = 0;
  const calls = [];
  const redirects = [];
  const location = {
    href: "https://example.test/marketplace/release-rehearsal/",
    assign(url) { redirects.push(url); },
  };
  const fetch = async (url) => {
    if (url.endsWith("/config")) {
      return Response.json({ enabled: true, clientId: "public-demo-identifier", environment });
    }
    calls.push(new URL(url).pathname);
    const orderId = "TESTORDER000" + calls.length;
    if (calls.length === 1 && firstOrder) await firstOrder;
    const host = environment === "sandbox" ? "www.sandbox.paypal.com" : "www.paypal.com";
    return Response.json({ orderId, approvalUrl: `https://${host}/checkoutnow?token=${orderId}` });
  };
  const sdk = { loadPayPalSessionFactory: loadSession ?? (async () => (callbacks) => ({
    start: (_options, order) => start(callbacks, order),
  })) };
  runInNewContext(script, {
    window: Object.assign(new EventTarget(), { location }), document: { querySelector: () => panel },
    sessionStorage: {
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); },
    },
    location, crypto, AbortSignal, URL, URLSearchParams, fetch, exports: {},
    require(id) {
      if (id === "../lib/checkout-order") return checkoutOrder;
      if (id === "./purchase-recovery-handoff") return handoff;
      if (id === "./marketplace-package") {
        return { showPurchasedPackage() { assert.fail("A payment attempt cannot display a purchased ZIP"); } };
      }
      if (id === "./paypal-button") {
        sdkLoads++;
        return sdk;
      }
      if (id === "../lib/marketplace.mjs") return marketplace;
      throw new Error(id);
    },
  });
  await settle();
  return { button, submit, form, calls, redirects, offer, sdkLoads, status };
}

async function checkout(start, { hideBeforeClick = false, storage } = {}) {
  const page = await openCheckout({ start, storage });
  const { button, submit, offer } = page;
  assert.equal(button.hidden, false);
  assert.equal(submit.hidden, true);
  offer.hidden = hideBeforeClick;
  button.dispatchEvent(new Event("click"));
  await settle();
  return page;
}

for (const [label, options] of [
  ["disabled", { sdkEnabled: false }],
  ["present on a production page", { environment: "production" }],
  ["ineligible", { loadSession: async () => null }],
  ["blocked", { loadSession: async () => { throw new Error("SDK unavailable"); } }],
]) {
  test(`hosted checkout is usable when the SDK is ${label}`, async () => {
    const page = await openCheckout(options);
    assert.equal(page.sdkLoads, options.sdkEnabled === false || options.environment === "production" ? 0 : 1);
    assert.equal(page.submit.hidden, false);
    assert.equal(page.submit.disabled, false);
    page.form.dispatchEvent(new Event("submit"));
    await settle();
    assert.deepEqual(page.calls, ["/v1/orders"]);
    const host = options.environment === "production" ? "www.paypal.com" : "www.sandbox.paypal.com";
    assert.deepEqual(page.redirects, [`https://${host}/checkoutnow?token=TESTORDER0001`]);
  });
}

test("a slow SDK cannot replace a hosted checkout already in progress", async () => {
  const adapter = Promise.withResolvers();
  const page = await openCheckout({ loadSession: () => adapter.promise });
  page.form.dispatchEvent(new Event("submit"));
  adapter.resolve(() => ({ start() { assert.fail("Hosted checkout already started"); } }));
  await settle();
  assert.equal(page.button.hidden, true);
  assert.equal(page.submit.hidden, false);
  assert.deepEqual(page.calls, ["/v1/orders"]);
  assert.equal(page.redirects.length, 1);
});

test("a failed SDK session setup restores hosted checkout before requesting an order", async () => {
  const page = await openCheckout({
    loadSession: async () => () => { throw new Error("Session unavailable"); },
  });
  page.button.dispatchEvent(new Event("click"));
  await settle();
  assert.deepEqual(page.calls, []);
  assert.equal(page.button.hidden, true);
  assert.equal(page.submit.hidden, false);
  assert.equal(page.submit.disabled, false);
  assert.equal(page.submit.focused, true);
});

test("blocked tab storage stops the PayPal button before an order and permits a later retry", async () => {
  const storage = new Map();
  storage.set = () => { throw new Error("Browser storage denied"); };
  let starts = 0;
  const page = await checkout(async (callbacks, order) => {
    starts++;
    callbacks.onApprove(await order);
  }, { storage });
  assert.match(page.status.textContent, /storage/i);
  assert.equal(starts, 0);
  assert.deepEqual(page.calls, []);
  assert.deepEqual(page.redirects, []);

  storage.set = Map.prototype.set;
  page.button.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(starts, 1);
  assert.equal(storage.size, 1);
  assert.deepEqual(page.calls, ["/v1/orders"]);
  assert.equal(page.redirects.length, 1);
});

test("the form rejects a seventh dollar digit even if browser input filtering is skipped", async () => {
  const page = await openCheckout({ amount: "1000000", sdkEnabled: false });
  assert.equal(page.submit.disabled, true);
  page.form.dispatchEvent(new Event("submit"));
  await settle();
  assert.deepEqual(page.calls, []);
});

test("hosted checkout checks tab storage again before creating a new order", async () => {
  const storage = new Map();
  const page = await checkout(async () => { throw new Error("PayPal unavailable"); }, { storage });
  assert.equal(page.submit.hidden, false);
  storage.set = () => { throw new Error("Quota exceeded"); };
  page.form.dispatchEvent(new Event("submit"));
  await settle();
  assert.match(page.status.textContent, /storage/i);
  assert.deepEqual(page.calls, ["/v1/orders"]);
  assert.deepEqual(page.redirects, []);
  assert.equal(page.submit.disabled, false);
});

test("a hidden offer cannot restart either payment flow", async () => {
  let starts = 0;
  const page = await checkout(async () => { starts++; }, { hideBeforeClick: true });
  page.form.dispatchEvent(new Event("submit"));
  await settle();
  assert.equal(starts, 0);
  assert.deepEqual(page.calls, []);
  assert.deepEqual(page.redirects, []);
});

for (const [failure, start] of [
  ["reports an error", async (callbacks, order) => {
    const approval = await order;
    callbacks.onError();
    callbacks.onApprove(approval); // A late event must not redirect a buyer who is retrying.
  }],
  ["cannot start", async () => { throw new Error("PayPal unavailable"); }],
]) {
  test(`when the PayPal button ${failure}, buyers can still choose hosted checkout`, async () => {
    const page = await checkout(start);
    assert.equal(page.button.hidden, true);
    assert.equal(page.submit.hidden, false);
    assert.equal(page.submit.disabled, false);
    assert.equal(page.submit.focused, true);
    assert.deepEqual(page.calls, ["/v1/orders"]);
    assert.deepEqual(page.redirects, []);
    page.offer.hidden = true;
    page.form.dispatchEvent(new Event("submit"));
    await settle();
    assert.deepEqual(page.calls, ["/v1/orders"]);
    page.offer.hidden = false;
    page.form.dispatchEvent(new Event("submit"));
    await settle();
    assert.deepEqual(page.calls, ["/v1/orders", "/v1/orders"]);
    assert.deepEqual(page.redirects, ["https://www.sandbox.paypal.com/checkoutnow?token=TESTORDER0002"]);
  });
}

test("cancelling keeps the PayPal button available without starting another order", async () => {
  const page = await checkout((callbacks) => callbacks.onCancel());
  assert.equal(page.button.hidden, false);
  assert.equal(page.submit.hidden, true);
  assert.deepEqual(page.calls, ["/v1/orders"]);
  assert.deepEqual(page.redirects, []);
});

test("a cancelled order arriving after a retry cannot replace the new order", async () => {
  const first = Promise.withResolvers();
  const attempts = [];
  const page = await openCheckout({
    firstOrder: first.promise,
    start(callbacks, order) { attempts.push({ callbacks, order }); },
  });
  page.button.dispatchEvent(new Event("click"));
  attempts[0].callbacks.onCancel();
  page.button.dispatchEvent(new Event("click"));
  const current = await attempts[1].order;
  first.resolve();
  await attempts[0].order;
  attempts[1].callbacks.onApprove(current);
  assert.deepEqual(page.redirects, [
    "https://example.test/marketplace/release-rehearsal/?checkout=return&token=TESTORDER0002",
  ]);
});

for (const lateEvent of ["onApprove", "onCancel", "onError"]) {
  test(`a late ${lateEvent} from a cancelled session cannot interrupt the buyer’s retry`, async () => {
    const attempts = [];
    const page = await openCheckout({
      start(callbacks, order) { attempts.push({ callbacks, order }); },
    });
    page.button.dispatchEvent(new Event("click"));
    const cancelled = await attempts[0].order;
    attempts[0].callbacks.onCancel();
    page.button.dispatchEvent(new Event("click"));
    const current = await attempts[1].order;
    attempts[0].callbacks[lateEvent](cancelled);
    assert.deepEqual(page.redirects, []);
    attempts[1].callbacks.onApprove(current);
    assert.deepEqual(page.calls, ["/v1/orders", "/v1/orders"]);
    assert.deepEqual(page.redirects, [
      "https://example.test/marketplace/release-rehearsal/?checkout=return&token=TESTORDER0002",
    ]);
  });
}

test("only the matching approval can return to the receipt for verification", async () => {
  const unmatched = await checkout(async (callbacks, order) => {
    await order;
    callbacks.onApprove({ orderId: "UNRELATED0001" });
  });
  assert.deepEqual(unmatched.redirects, []);
  assert.deepEqual(unmatched.calls, ["/v1/orders"]);

  const approved = await checkout(async (callbacks, order) => callbacks.onApprove(await order));
  assert.deepEqual(approved.redirects, [
    "https://example.test/marketplace/release-rehearsal/?checkout=return&token=TESTORDER0001",
  ]);
  assert.deepEqual(approved.calls, ["/v1/orders"]);
});
