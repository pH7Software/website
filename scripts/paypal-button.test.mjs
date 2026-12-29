import assert from "node:assert/strict";
import test from "node:test";
import { preparePayPalSession } from "../src/scripts/paypal-button.ts";

test("the v6 button loads the selected PayPal environment and checks USD eligibility", async (t) => {
  const callbacks = { onApprove() {}, onError() {}, onCancel() {} };
  const session = { start() {} };
  let eligible = true;
  let loadFails = false;
  let loadedUrl;
  const instance = {
    async findEligibleMethods(options) {
      assert.deepEqual(options, { currencyCode: "USD" });
      return { isEligible(method) { assert.equal(method, "paypal"); return eligible; } };
    },
    createPayPalOneTimePaymentSession(options) {
      assert.equal(options, callbacks);
      return session;
    },
  };
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => {
    for (const [name, original] of [["document", originalDocument], ["window", originalWindow]]) {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    }
  });
  globalThis.document = {
    createElement(tag) { assert.equal(tag, "script"); return {}; },
    head: { append(script) { loadedUrl = script.src; loadFails ? script.onerror() : script.onload(); } },
  };
  globalThis.window = { paypal: { async createInstance(options) {
    assert.deepEqual(options, { clientId: "test-public-id", components: ["paypal-payments"], pageType: "checkout" });
    return instance;
  } } };
  assert.equal(await preparePayPalSession("test-public-id", true, callbacks), session);
  assert.equal(loadedUrl, "https://www.sandbox.paypal.com/web-sdk/v6/core");
  eligible = false;
  assert.equal(await preparePayPalSession("test-public-id", false, callbacks), null);
  assert.equal(loadedUrl, "https://www.paypal.com/web-sdk/v6/core");
  loadFails = true;
  await assert.rejects(preparePayPalSession("test-public-id", true, callbacks), /unavailable/);
});
