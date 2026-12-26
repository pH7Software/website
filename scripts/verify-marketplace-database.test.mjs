import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { verifyMarketplaceDatabase } from "./verify-marketplace-database.mjs";

const databaseId = "00000000-0000-0000-0000-000000000001";
const config = { d1_databases: [{ binding: "ORDERS", database_id: databaseId }] };
const credentials = { CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), CLOUDFLARE_API_TOKEN: "fixture" };
const migrations = new URL("../marketplace-worker/migrations/", import.meta.url);

test("the release check stops at the old schema and reads no orders after upgrading", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(await readFile(new URL("0001_orders.sql", migrations), "utf8"));
  db.exec("INSERT INTO marketplace_webhook_events VALUES ('local', 'test', 'today')");
  db.exec("INSERT INTO marketplace_recovery_limits VALUES ('local', 1, 'today')");
  db.exec(`INSERT INTO marketplace_orders
    (idempotency_key, paypal_order_id, paypal_capture_id, product_id, product_version,
     amount, currency, status, reference, created_at, updated_at)
    VALUES ('key', 'order', 'local-capture', 'module', '1.0.0', '9.00', 'USD', 'REFUNDED', 'ref', 'today', 'today')`);
  db.exec("PRAGMA query_only = ON");

  const check = () => verifyMarketplaceDatabase(config, credentials, async (url, options) => {
    assert.equal(url, `https://api.cloudflare.com/client/v4/accounts/${credentials.CLOUDFLARE_ACCOUNT_ID}/d1/database/${databaseId}/query`);
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer fixture");
    const { sql } = JSON.parse(options.body);
    assert.match(sql, /^SELECT .*LIMIT 0$/su);
    const results = db.prepare(sql).all();
    return Response.json({ success: true, result: [{ success: true, results }] });
  });
  await assert.rejects(check, /no such table: marketplace_capture_holds/u);

  db.exec("PRAGMA query_only = OFF");
  db.exec(await readFile(new URL("0002_capture_holds.sql", migrations), "utf8"));
  db.exec("INSERT INTO marketplace_capture_holds VALUES ('local-capture', 'REFUNDED', 'local')");
  const changes = db.prepare("SELECT total_changes() AS n").get().n;
  db.exec("PRAGMA query_only = ON");
  await check();
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n, changes);

  db.exec("PRAGMA query_only = OFF");
  db.exec("ALTER TABLE marketplace_capture_holds RENAME COLUMN event_id TO legacy_event");
  await assert.rejects(check, /no such column: h.event_id/u);
});

test("a missing binding or credential stops verification before the request", async () => {
  const unexpected = () => assert.fail("Unexpected D1 request");
  await assert.rejects(verifyMarketplaceDatabase({}, credentials, unexpected), /ORDERS/u);
  await assert.rejects(verifyMarketplaceDatabase(config, {}, unexpected), /ORDERS/u);
  const duplicate = { d1_databases: [...config.d1_databases, ...config.d1_databases] };
  await assert.rejects(verifyMarketplaceDatabase(duplicate, credentials, unexpected), /ORDERS/u);
});

test("a D1 failure stops the release without logging the provider response", async () => {
  for (const response of [
    new Response("untrusted details", { status: 403 }),
    new Response("invalid JSON"),
    Response.json({ success: false, result: [{ success: true, results: [] }] }),
    Response.json({ success: true, result: [] }),
    Response.json({ success: true, result: [{ success: true, results: [{}] }] }),
    Response.json({ success: true, result: [{ success: false, error: "untrusted details" }] }),
  ]) {
    await assert.rejects(verifyMarketplaceDatabase(config, credentials, async () => response), (error) => {
      assert.match(error.message, /D1 Read.*0002/u);
      assert.doesNotMatch(error.message, /untrusted details/u);
      return true;
    });
  }
});
