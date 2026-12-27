import assert from "node:assert/strict";
import test from "node:test";
import { checkoutStorageKey, findCheckout } from "../src/lib/checkout-order.ts";
import { productManifests } from "../marketplace/catalog/index.mjs";
import { nextPatchRelease } from "./marketplace-update-fixture.mjs";

function tab() {
  const entries = new Map();
  return {
    get length() { return entries.size; },
    key: (index) => [...entries.keys()][index] ?? null,
    getItem: (key) => entries.get(key) ?? null,
    removeItem: (key) => entries.delete(key),
    setItem: (key, value) => entries.set(key, value),
  };
}

const order = { orderId: "ORDER123456789", idempotencyKey: "12345678-1234-4567-abcd-123456789012" };

test("in-flight purchases keep their original filename across catalogue updates", () => {
  for (const product of productManifests) {
    const updated = nextPatchRelease(product);
    const storage = tab();
    const legacyKey = `marketplace:${product.id}:${product.version}`;
    storage.setItem(legacyKey, JSON.stringify(order));
    const match = findCheckout(storage, updated.id, order.orderId);
    assert.equal(match.filename, product.package.filename);
    assert.notEqual(match.filename, updated.package.filename);
    assert.equal(match.key, legacyKey);
    assert.equal(match.idempotencyKey, order.idempotencyKey);
  }
});

test("returning or cancelling one order preserves another for the same version", () => {
  const storage = tab();
  const { id, version, package: archive } = productManifests[0];
  const other = { orderId: "ORDER987654321", idempotencyKey: "99999999-1234-4567-abcd-123456789012" };
  storage.setItem(`marketplace:${id}:0.9.0`, "{");
  for (const pending of [order, other]) {
    storage.setItem(checkoutStorageKey(id, version, pending.orderId), JSON.stringify(pending));
  }
  storage.removeItem(findCheckout(storage, id, other.orderId).key);
  assert.equal(findCheckout(storage, id, other.orderId), null);
  assert.equal(findCheckout(storage, id, order.orderId).filename, archive.filename);
  assert.equal(findCheckout(storage, productManifests[1].id, order.orderId), null);
});
