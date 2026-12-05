# pH7Builder marketplace API

This Cloudflare Worker is the small server-side boundary required by the static
pH7Builder website. It creates and captures PayPal Orders v2 payments, verifies
PayPal webhooks, stores idempotent order state in D1 and serves verified private
packages from Workers KV through signed, expiring links.

It is intentionally not part of the pH7Builder application and is not a general
e-commerce backend.

## Hosting boundary

The Astro catalogue remains on GitHub Pages. This Worker, D1 and a private KV
namespace run on Cloudflare and are the complete server-side marketplace
boundary.
No request in the purchase, webhook, recovery or download flow should pass
through Krystal, cPanel or another shared host.

The initial design fits Cloudflare's free allowances at low volume. Recheck the
current [Workers](https://developers.cloudflare.com/workers/platform/pricing/),
[D1](https://developers.cloudflare.com/d1/platform/pricing/) and
[KV](https://developers.cloudflare.com/kv/platform/pricing/) limits before sandbox and
production activation. Do not enable a paid plan or recurring cost without
owner approval. Quota or binding failures must leave the purchase unfulfilled;
they must never fall back to browser assertions or public package storage.

KV is deliberately bounded to one immutable value per package release. The
Worker enforces Cloudflare's 25 MiB value limit and verifies the stored value's
size and release metadata before creating or capturing an order. On the free
plan, keep total package storage below 1 GB. Reconsider R2 only when a verified
package exceeds 25 MiB, stored packages approach 1 GB, or real sales justify
pay-as-you-go infrastructure.

`src/storage.mjs` is the only package-storage boundary. Checkout, recovery and
download routes use its `inspect` and `read` operations. The KV and dormant R2
adapters share that contract, so a later migration does not require rewriting
the payment or fulfilment flow.

## Safety defaults

- `PURCHASES_ENABLED` and `ALLOW_PRODUCTION` default to `false`.
- Sandbox lifecycle tests can use `SANDBOX_TEST_MODE=true` with a private
  `SANDBOX_TEST_SECRET`. The public configuration remains disabled and only
  requests carrying that secret header can create or capture sandbox orders.
- Production checkout requires both `PAYPAL_ENVIRONMENT=production` and
  `ALLOW_PRODUCTION=true`.
- The browser never chooses product metadata, compatibility or the minimum
  amount. The Worker reads those values from the validated catalogue.
- No PayPal secret, download signing secret, payer email or package is stored in
  the public website.
- Refund, reversal and dispute webhooks revoke future downloads. A resolved
  dispute remains suspended until the transaction is reconciled deliberately.
- Pending captures never grant a download. A verified completion webhook moves
  them forward without asking the customer to pay twice.

## Required Cloudflare resources

1. Copy `wrangler.jsonc.example` to the untracked deployment configuration and
   fill in the D1 database identifier.
2. Create the D1 database and apply `migrations/0001_orders.sql`.
3. Create a private Workers KV namespace and bind it as `PACKAGES`. Upload only
   packages no larger than 25 MiB that match the public manifest key, byte size
   and SHA-256 checksum. Store this metadata with each value:
   `{"sha256":"…","sizeBytes":13950,"contentType":"application/zip"}`.
4. Set the sandbox PayPal merchant ID as `PAYPAL_MERCHANT_ID` in the untracked
   Worker configuration. The Worker verifies it on captures and completion
   webhooks so another merchant cannot fulfil an order accidentally.
5. Add Worker secrets with `wrangler secret put`:
   `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, and
   `DOWNLOAD_SIGNING_SECRET`. Add `SANDBOX_TEST_SECRET` only while running a
   gated sandbox lifecycle test, then remove it before public activation.
6. Register `https://marketplace-api.ph7builder.com/v1/webhooks/paypal` for
   `PAYMENT.CAPTURE.PENDING`, `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.REFUNDED`,
   `PAYMENT.CAPTURE.REVERSED`, `PAYMENT.CAPTURE.DENIED`,
   `CUSTOMER.DISPUTE.CREATED`, `CUSTOMER.DISPUTE.UPDATED`, and
   `CUSTOMER.DISPUTE.RESOLVED`.
7. Keep purchases disabled while running PayPal sandbox tests.
8. Route `marketplace-api.ph7builder.com` to this Worker. Do not configure a
   Krystal or other shared-hosting origin for the API hostname.

Secrets must be entered directly through Cloudflare tooling. Do not place them
in a file, command argument, GitHub variable or chat message.

If a sandbox request fails, inspect the Worker log for
`marketplace_request_failed`. A `401` with `upstreamOperation: oauth_token`
means PayPal rejected the token request. Check that the deployed client ID
and secret come from the same Sandbox app. A `create_order` failure happens
after authentication, so use its status and error code to investigate the
order request instead. Logs omit the PayPal response body and credentials.

## Activation sequence

1. Run the root website tests and marketplace Worker tests.
2. Deploy the Worker with sandbox credentials and purchases disabled.
3. Upload the exact verified package to KV with its checksum, size and content
   type metadata. Use the immutable manifest artefact key and never overwrite a
   published key with different bytes.
4. Enable sandbox purchases and test successful, cancelled, failed, duplicate,
   refunded, disputed and recovery paths with PayPal sandbox accounts.
5. Review D1 records, webhook retries, download expiry and the public terms.
6. Obtain explicit owner approval before configuring production credentials,
   accepting a real payment, issuing a real refund or enabling live checkout.

## GitHub Actions deployment

`Deploy marketplace Worker` verifies source on relevant pushes. Deployments
are dispatched from `main` with an explicit target.

| Target | GitHub environment | Settings |
| --- | --- | --- |
| `production` | `marketplace-production` | Secrets `MARKETPLACE_PRODUCTION_CLOUDFLARE_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Variables `MARKETPLACE_D1_DATABASE_ID` and `MARKETPLACE_KV_NAMESPACE_ID` must identify the existing production bindings. |
| `sandbox` | `marketplace-sandbox` | Secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Variables `MARKETPLACE_D1_DATABASE_ID`, `MARKETPLACE_KV_NAMESPACE_ID` and `MARKETPLACE_PAYPAL_MERCHANT_ID` must match the sandbox resources. Set the repository variable `MARKETPLACE_WORKER_DEPLOY_ENABLED=true` before dispatch. |

For production, restrict the GitHub environment to `main` and use a dedicated
Cloudflare deployment token for the marketplace account. The workflow uploads
Worker code and bindings with `--keep-vars`, preserving Cloudflare-managed
payment credentials and gates. It checks that the public API reports the same
production checkout state before and after deployment. Pause checkout from
the Worker settings with `PURCHASES_ENABLED=false` if delivery fails.

For sandbox, connect `marketplace-sandbox-api.ph7builder.com` to the separate
`ph7builder-marketplace-api-sandbox` Worker. The sandbox deployment keeps
purchases disabled and verifies that status on the sandbox hostname.

GitHub Actions can run deterministic checks and prepare an artefact. It cannot
run Codex by itself. Ongoing Codex maintenance requires an explicitly scheduled
Codex task or a human-triggered review workflow.

## Free-tier failure behaviour

The Worker reads the package before it creates a PayPal order and again before
capture. Missing values, mismatched metadata, the 25 MiB limit, an unavailable
binding and KV quota or service errors all return `503` before capture. PayPal
is not called, the order is not marked complete and no download is granted.

After a completed historical payment, a temporary KV failure keeps the signed
download closed with `503`; it never redirects to public storage. Retrying after
the daily KV quota resets or the service recovers restores access without
altering the purchase record.
