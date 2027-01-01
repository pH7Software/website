import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

// Resolve the columns required by checkout, webhook delivery and recovery.
// LIMIT 0 keeps buyer records out of the result even on a busy database.
const schemaCheck = `SELECT o.id, o.idempotency_key, o.paypal_order_id, o.paypal_capture_id, o.product_id, o.product_version,
    o.amount, o.currency, o.status, o.reference, o.download_count, o.last_downloaded_at, o.created_at,
    o.updated_at, h.paypal_capture_id, h.status, h.event_id, e.event_id, e.event_type, e.processed_at,
    r.rate_key, r.attempts, r.expires_at
  FROM marketplace_orders o, marketplace_capture_holds h, marketplace_webhook_events e, marketplace_recovery_limits r
  LIMIT 0`;

export async function verifyMarketplaceDatabase(config, environment = process.env, request = fetch) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = environment;
  const databases = config.d1_databases?.filter(({ binding }) => binding === "ORDERS") ?? [];
  const database = databases[0]?.database_id;
  if (!token || !/^[a-f0-9]{32}$/iu.test(account ?? "") || databases.length !== 1
    || !/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/iu.test(database ?? "")) {
    throw new Error("Check the Cloudflare account, deployment token and ORDERS binding.");
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`;
  const response = await request(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ sql: schemaCheck }),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  const data = response.ok ? await response.json().catch(() => null) : null;
  const statement = data?.result?.[0];
  if (data?.success !== true || !Array.isArray(data.result) || data.result.length !== 1
    || statement?.success !== true || !Array.isArray(statement.results) || statement.results.length !== 0) {
    throw new Error(`Marketplace D1 check failed (HTTP ${response.status}). Check D1 Read and migrations 0001 and 0002 before deploying.`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const config = JSON.parse(await readFile(new URL("../marketplace-worker/wrangler.ci.jsonc", import.meta.url), "utf8"));
  await verifyMarketplaceDatabase(config);
  console.log("Marketplace orders database has the required columns.");
}
