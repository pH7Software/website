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
- Pending captures grant a download only after a verified completion webhook
  or a check of the original order confirms the same capture has completed.

## Required Cloudflare resources

Use separate resources and PayPal apps for each environment.

| Environment | Worker | API host |
| --- | --- | --- |
| Sandbox | `ph7builder-marketplace-api-sandbox` | `marketplace-sandbox-api.ph7builder.com` |
| Production | `ph7builder-marketplace-api` | `marketplace-api.ph7builder.com` |

1. Copy `wrangler.jsonc.example` to the untracked deployment configuration and
   set the Worker name and host for the target environment.
2. Create the D1 database and apply `migrations/0001_orders.sql`, followed
   by [the capture holds migration](migrations/0002_capture_holds.sql).
3. Create a private Workers KV namespace and bind it as `PACKAGES`. Upload only
   packages no larger than 25 MiB that match the public manifest key, byte size
   and SHA-256 checksum. Store this metadata with each value:
   `{"sha256":"…","sizeBytes":13950,"contentType":"application/zip"}`.
4. Set the target environment's PayPal merchant ID as `PAYPAL_MERCHANT_ID` in the
   Worker configuration. The Worker verifies it on captures and completion
   webhooks so another merchant cannot fulfil an order accidentally.
5. Deploy the Worker with purchases disabled and route its API host to it.
6. Register `/v1/webhooks/paypal` on that environment's API host in the matching
   PayPal app. Check the sandbox app's webhook destinations before test orders.
   Subscribe to
   `PAYMENT.CAPTURE.PENDING`, `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.REFUNDED`,
   `PAYMENT.CAPTURE.REVERSED`, `PAYMENT.CAPTURE.DECLINED`, `PAYMENT.CAPTURE.DENIED`,
   `CUSTOMER.DISPUTE.CREATED`, `CUSTOMER.DISPUTE.UPDATED`, and
   `CUSTOMER.DISPUTE.RESOLVED`.
7. Add the matching app's `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` and
   `PAYPAL_WEBHOOK_ID` as Worker secrets with `wrangler secret put`. Give each
   Worker its own `DOWNLOAD_SIGNING_SECRET`.

Secrets must be entered directly through Cloudflare tooling. Do not place them
in a file, command argument, GitHub variable or chat message.

If a sandbox request fails, inspect the Worker log for
`marketplace_request_failed`. A `401` with `upstreamOperation: oauth_token`
means PayPal rejected the token request. Check that the deployed client ID
and secret come from the same Sandbox app. A `create_order` failure happens
after authentication, so use its status and error code to investigate the
order request instead. Logs omit the PayPal response body and credentials.

## Upgrading an existing orders database

Apply `migrations/0002_capture_holds.sql` to the matching D1 database **before**
releasing this Worker. The release workflow leaves the database to the owner.
The migration adds an empty table. Running it again preserves existing data.
Verify it on an isolated database with the Worker tests from the repository root:

```sh
node --test scripts/marketplace-worker.test.mjs
```

A verified refund, reversal, denial or dispute can arrive before the checkout
response. The Worker stores only the PayPal capture ID, the reason to pause
delivery and the event ID. D1 commits the hold, order changes and receipt together.
Retries check the same capture, including when the buyer uses purchase recovery.
A later completion cannot clear a hold. A dispute resolution still requires a
human decision. A refund takes precedence over a dispute.

If the schema is missing, order creation and capture stop before those PayPal
calls. Apply the missing migration and check the original order before retrying.
A failed webhook transaction leaves no receipt so the provider can redeliver.
For `marketplace_webhook_unmatched`, look up the verified event ID in the
matching PayPal environment and check its capture link before reconciliation.
Keep raw events, buyer emails and download links out of logs and support tickets.

The migration cannot reconstruct an earlier unmatched event from a receipt alone.
Review historic refunds, reversals and disputes against existing deliveries before
approving a release. Pause purchases during a rollback and keep the hold table.
An older Worker cannot honour holds received before a capture was linked.

## Activation sequence

1. Run the root website tests and marketplace Worker tests.
2. Deploy the Worker with sandbox credentials and purchases disabled.
3. Upload the exact verified package to KV with its checksum, size and content
   type metadata. Use the immutable manifest artefact key and never overwrite a
   published key with different bytes.
4. On the sandbox Worker, set `SANDBOX_TEST_MODE=true`, add
   `SANDBOX_TEST_SECRET`, then set `PURCHASES_ENABLED=true`. Verify that public
   configuration still reports disabled. Send the secret in the
   `X-Marketplace-Sandbox-Token` header from the private test runner when
   creating or capturing sandbox orders. Test successful, cancelled, failed,
   duplicate, refunded, disputed and recovery paths with sandbox accounts.
5. Review D1 records, webhook retries, download expiry and the public terms.
6. Restore `PURCHASES_ENABLED=false` on the sandbox Worker after testing.
7. Obtain explicit owner approval before configuring production credentials,
   accepting a real payment, issuing a real refund or enabling live checkout.

## GitHub Actions deployment

Before uploading packages or deploying the Worker, the release workflow checks
the `ORDERS` binding in the generated configuration. It runs a read-only query
with `LIMIT 0` against that database. A missing table or column stops the release.
The check also runs before opening a private Sandbox rehearsal. Closing one
remains available if the check fails.

The deployment token needs [D1 Read](https://developers.cloudflare.com/api/d1/methods/query/)
on the matching account. On failure, check the target binding, read permission
and both migrations. Retry the release once the check passes. The check cannot
apply a migration or confirm that earlier payment notices were reconciled.

`Deploy marketplace Worker` verifies source on relevant pushes. Deployments
can be dispatched from `main` with an explicit target. The Pages workflow also
invokes the production deployment automatically for approved module updates.

| Target | GitHub environment | Settings |
| --- | --- | --- |
| `production` | `marketplace-production` | Secrets `MARKETPLACE_PRODUCTION_CLOUDFLARE_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Variables `MARKETPLACE_D1_DATABASE_ID` and `MARKETPLACE_KV_NAMESPACE_ID` must identify the existing production bindings. For release automation, configure the private GitHub App client ID as `MARKETPLACE_RELEASE_APP_CLIENT_ID`. A read-only `MARKETPLACE_RELEASE_ARTIFACT_TOKEN` is a fallback when the App is not configured. |
| `sandbox` | `marketplace-sandbox` | Secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Variables `MARKETPLACE_D1_DATABASE_ID`, `MARKETPLACE_KV_NAMESPACE_ID` and `MARKETPLACE_PAYPAL_MERCHANT_ID` must match the sandbox resources. Set the repository variable `MARKETPLACE_WORKER_DEPLOY_ENABLED=true` before dispatch. |

The `sandbox-open` and `sandbox-close` dispatch targets rehearse the current release
candidates using the existing protected account credential. Before any write,
the workflow checks that the Sandbox Worker uses its own D1 and KV bindings and
PayPal Sandbox mode. It obtains exact candidate archives from the latest
successful private verification run and enables only token-authenticated
Sandbox checkout. The public catalogue remains unchanged.

For a first release, leave `sandbox_update` blank to rehearse catalogue
candidates. For an update, select `sandbox-open` on `main` and paste just the
reviewed JSON descriptor from the latest successful private main artefact into
`sandbox_update`. Use `jq -c . module-id-1.0.1.json` on the descriptor. Workflow
inputs can be visible to other people. Supply only the product ID, version,
source commit and package metadata. Keep credentials and package contents out.

The rehearsal keeps the listed price and licence for this one update. It checks
the previous ZIPs in isolated storage before adding the new one. A missing
older ZIP stops the rehearsal. Restore that exact reviewed version to Sandbox KV
and try again. Confirm the new receipt downloads the reviewed checksum and an
earlier Sandbox purchase still recovers its original ZIP. Complete these checks
before closing the session. Run `sandbox-close` with the update field empty.
Production activation requires a separate reviewed catalogue change.

Set `MARKETPLACE_SANDBOX_REHEARSAL_TOKEN` to a fresh random 32-byte hex value in
the protected environment for an open/close session. Close the rehearsal after
the purchase and refund checks and remove the temporary GitHub secret.

For production, restrict the GitHub environment to `main` and use a dedicated
Cloudflare deployment token for the marketplace account. The workflow uploads
Worker code and bindings with `--keep-vars`, preserving Cloudflare-managed
payment credentials and gates. It checks that the public API reports the same
production checkout state before and after deployment. Pause checkout from
the Worker settings with `PURCHASES_ENABLED=false` if delivery fails.

### Automatic module updates

1. In the private product repository, merge improvements with the matching
   module version and changelog. Wait for the full verification workflow and
   download the release descriptor from its private package artefact.
2. Complete the remaining release checks against that exact version. Update
   the public manifest with the package descriptor, reviewed compatibility,
   verification evidence and changelog. Set `releaseSource` to the descriptor's
   `sourceCommit`, GitHub workflow run ID and run attempt, as `commit`, `runId`
   and `runAttempt` respectively. Add the previous verified version and its
   unchanged `package` object to `previousPackages`.
3. Configure the `marketplace-production` deployment environment
   once, restricting deployments to `main`. The organization-owned private GitHub App must
   have Actions read access only to `pH7Software/marketplace-products`.
   Configure workload federation for the main-branch maintenance and deployment
   workflows so they can mint short-lived installation tokens. Store the App
   client ID in the protected environment variable. The
   dedicated production Cloudflare token needs access to the existing Worker
   and its private KV namespace, including reading and writing package values.
   Keep tokens in environment secrets. Set the website repository variable
   `MARKETPLACE_AUTO_RELEASE_ENABLED=true` when the environment is ready.
4. Merge the reviewed catalogue update. The Pages workflow checks the deployed
   Worker version, then invokes production deployment if an update is needed.
   The deployment verifies existing package bytes, uploads missing versions
   only from the successful private run, checks the uploaded checksum and
   captures the existing checkout state before deploying. The Pages listing
   publishes only after the Worker reports the reviewed version, checksum,
   purchase status and minimum price for every verified extension.

A missing credential, stale source run, unavailable storage or checksum mismatch
blocks publication. Retry the failed Pages workflow after fixing the cause.
An already uploaded exact package can be reused. Previously published archives
and order version references remain immutable, so buyers can recover their
purchased package after an update. Paid ZIP files are never included in the
public website build. The automation preserves the payment gates and price or
licence changes remain separate owner decisions.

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
