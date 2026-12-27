import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as marketplace from "../src/lib/marketplace.mjs";
import * as checkoutOrder from "../src/lib/checkout-order.ts";
import * as handoff from "../src/scripts/purchase-recovery-handoff.ts";
import * as purchasedPackage from "../src/scripts/marketplace-package.ts";

const source = await readFile(new URL("../src/scripts/marketplace-checkout.ts", import.meta.url), "utf8");
const script = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const orderId = "SAMPLE12345678";
const pending = "marketplace:community-polls:1.0.0";
const pendingOrder = JSON.stringify({ orderId, idempotencyKey: "a".repeat(36) });

// Run the actual checkout controller with a minimal receipt and a fake payment response.
async function openPage(storage, query = "", capture = {}, productId = "community-polls") {
  const calls = [];
  const controls = new Map();
  function control(name) {
    if (!controls.has(name)) {
      const element = new EventTarget();
      Object.assign(element, {
        hidden: name !== "offer", dataset: {}, querySelector,
        setAttribute() {}, removeAttribute() {}, focus() {}, scrollIntoView() {},
      });
      controls.set(name, element);
    }
    return controls.get(name);
  }
  function querySelector(selector) {
    if (selector === "[data-package-filename]") return control("package-name");
    const match = selector.match(/^\[data-checkout-([\w-]+)\]$/u);
    return match ? control(match[1]) : null;
  }
  const panel = { querySelector, dataset: {
    productId, productVersion: "1.1.0", marketplaceCheckout: "eligible", apiOrigin: "https://api.example.test",
  } };
  const location = new URL("https://example.test/marketplace/" + productId + "/" + query);
  const window = Object.assign(new EventTarget(), {
    location, history: { replaceState(_state, _title, url) { location.href = url; } },
  });
  const document = { querySelector: () => panel };
  const sessionStorage = {
    get length() { return storage.size; },
    key: (i) => [...storage.keys()][i],
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const fetch = async (url) => {
    calls.push(new URL(url).pathname);
    return Response.json(url.endsWith("/config") ? { enabled: false } : capture);
  };
  runInNewContext(script, {
    window, document, sessionStorage, URL, URLSearchParams, AbortSignal, fetch, exports: {},
    require(id) {
      if (id === "../lib/checkout-order") return checkoutOrder;
      if (id === "./purchase-recovery-handoff") return handoff;
      if (id === "./marketplace-package") return purchasedPackage;
      if (id === "../lib/marketplace.mjs") return marketplace;
      throw new Error(id);
    },
  });
  await new Promise(setImmediate);
  return { control, calls, location };
}

test("refreshing a confirmed purchase offers recovery without a second payment or a saved download", async () => {
  const storage = new Map([[pending, pendingOrder]]);
  const paid = await openPage(storage, "?checkout=return&token=" + orderId, {
    filename: "community-polls-1.0.0.zip",
    status: "COMPLETED", downloadUrl: "https://api.example.test/download/private-example",
  });
  assert.equal(paid.control("delivery").hidden, false);
  assert.equal(paid.control("package-name").textContent, "community-polls-1.0.0.zip");
  assert.equal(paid.location.search, "");
  assert.deepEqual([...storage.values()], [orderId]);

  const refreshed = await openPage(storage);
  assert.deepEqual(refreshed.calls, []);
  assert.equal(refreshed.control("result").hidden, false);
  assert.equal(refreshed.control("order-tools").hidden, false);
  assert.equal(refreshed.control("forget-order").hidden, false);
  assert.equal(refreshed.control("offer").hidden, true);
  assert.equal(refreshed.control("order-id").textContent, orderId);
  assert.equal(refreshed.control("delivery").hidden, true);
  assert.equal(refreshed.control("download").href, undefined);
  refreshed.control("recovery").dispatchEvent(new Event("click"));
  assert.equal(storage.get(handoff.recoveryOrderStorageKey), orderId);

  const other = await openPage(storage, "", {}, "community-events-mini");
  assert.equal(other.control("offer").hidden, false);
  refreshed.control("forget-order").dispatchEvent(new Event("click"));
  assert.equal(refreshed.control("offer").hidden, false);
  assert.equal(refreshed.control("result").hidden, true);
  assert.deepEqual(refreshed.calls, ["/v1/config"]);
  assert.equal(storage.size, 0);
  assert.equal(refreshed.control("order-id").textContent, "");
  assert.equal((await openPage(storage)).control("offer").hidden, false);
});

test("a stale reminder cannot supply delivery or replace the normal price check", async () => {
  const storage = new Map([["marketplace-receipt:community-polls", "invalid"]]);
  const page = await openPage(storage);
  assert.equal(page.control("result").hidden, true);
  assert.equal(page.control("offer").hidden, false);
  assert.deepEqual(page.calls, ["/v1/config"]);
});

test("pending orders keep their original retry and never become saved receipts", async () => {
  const storage = new Map([[pending, pendingOrder]]);
  const returned = await openPage(storage, "?checkout=return&token=" + orderId, { status: "PENDING" });
  assert.equal(returned.control("retry").hidden, false);
  assert.deepEqual([...storage.entries()], [[pending, pendingOrder]]);
});

test("a new return or cancellation takes priority over a previous order", async () => {
  const storage = new Map([[pending, pendingOrder]]);
  await openPage(storage, "?checkout=return&token=" + orderId, {
    status: "COMPLETED", downloadUrl: "https://api.example.test/download/first",
  });
  const next = "ANOTHER123456";
  storage.set(pending, JSON.stringify({ orderId: next, idempotencyKey: "b".repeat(36) }));
  const returned = await openPage(storage, "?checkout=return&token=" + next, { status: "PENDING" });
  assert.equal(returned.control("order-id").textContent, next);
  assert.equal(returned.control("retry").hidden, false);
  assert.equal(returned.control("forget-order").hidden, true);

  const cancelled = await openPage(storage, "?checkout=cancelled");
  assert.equal(cancelled.control("result").hidden, true);
  assert.equal(cancelled.location.search, "");

  storage.delete = () => { throw new Error("Storage denied"); };
  const refreshed = await openPage(storage);
  refreshed.control("forget-order").dispatchEvent(new Event("click"));
  assert.equal(refreshed.control("result").hidden, false);
  assert.ok(refreshed.control("receipt-status").textContent.includes("Close this tab"));
});

test("a browser that cannot save a reminder still shows the confirmed download", async () => {
  const storage = new Map([[pending, pendingOrder]]);
  storage.set = () => { throw new Error("Storage denied"); };
  const paid = await openPage(storage, "?checkout=return&token=" + orderId, {
    status: "COMPLETED", downloadUrl: "https://api.example.test/download/example",
  });
  assert.equal(paid.control("delivery").hidden, false);
  assert.equal(paid.control("retry").hidden, true);
  assert.ok(paid.control("receipt-status").textContent.includes("verified"));
  assert.equal((await openPage(storage)).control("offer").hidden, false);
});
