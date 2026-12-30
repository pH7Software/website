# Official marketplace architecture

The marketplace keeps pH7Builder's MIT-licensed core complete. It sells only
small official extensions that are independently useful and use the existing
module system.

## Boundaries

- GitHub Pages serves the Astro catalogue and product pages.
- `marketplace/catalog/*.json` is the public source of truth for product copy,
  compatibility, pay-what-you-wish pricing and release state.
- The public repository contains no paid packages or buyer records.
- A small Cloudflare Worker creates and captures PayPal Orders v2 payments,
  verifies webhook signatures, records idempotent state in D1 and serves exact
  private Workers KV values through 24-hour HMAC-signed links.
- The private `pH7Software/marketplace-products` repository owns product source,
  tests and deterministic packaging.

This boundary is required because a static GitHub Pages site cannot safely
verify payments, keep packages private or issue revocable download access.

## Hosting and cost boundary

The public marketplace stays with the rest of `ph7builder.com` on GitHub Pages.
It is already deployed from the reviewed `main` branch by the repository's
Pages workflow. Moving only the catalogue to Cloudflare Pages would create a
second static deployment without removing any required server-side component.

The private commerce boundary uses Cloudflare Workers, D1 and private KV
storage. This is compatible with Cloudflare's free allowances for an initial,
low-volume launch. As reviewed on 27 November 2026, the official limits include
100,000 Worker requests per day, 5 million D1 rows read and 100,000 rows written
per day with 5 GB total D1 storage, and 100,000 KV reads per day, 1,000 daily
writes, 1 GB total KV storage and 25 MiB per value. Current limits must be
rechecked before activation:

- <https://developers.cloudflare.com/workers/platform/pricing/>
- <https://developers.cloudflare.com/d1/platform/pricing/>
- <https://developers.cloudflare.com/kv/platform/pricing/>
- <https://developers.cloudflare.com/kv/platform/limits/>

The marketplace has no runtime dependency on Krystal, cPanel or FTP. Exceeding
a free allowance must not silently enable a paid plan. Review actual usage and
obtain owner approval before accepting a recurring Cloudflare cost. If the
Worker, D1 or KV is unavailable or at quota, checkout and fulfilment must fail
closed rather than trusting browser state or issuing an unverified download.
Package storage remains behind `marketplace-worker/src/storage.mjs`; R2 is
reconsidered only when a package exceeds 25 MiB, stored packages approach 1 GB,
or real sales justify pay-as-you-go infrastructure.

## Release states

`candidate` is public for review but cannot be purchased. `verified` requires
an exact semantic version, non-placeholder SHA-256 checksum, package size and
at least three distinct, nonblank recorded checks. Both declared compatibility
ranges must include their own minimum version. `retired` is excluded from catalogue routes.
The validator rejects a purchasable product unless it is verified.

The catalogue manifests provide the reviewed compatibility and release evidence.
Verified, purchasable extensions use the same checkout and private package
delivery mechanism. The public catalogue and Worker derive current availability
from these manifests. Future release previews remain non-purchasable until their
exact packages and payment evidence pass the release gate.

## Adding an official product

The catalogue is deliberately easy to extend without adding a CMS or copying
product data between the website and Worker:

1. Add one reviewed JSON manifest to `marketplace/catalog/`. Its filename must
   match the stable product identifier.
2. Register that manifest once in `marketplace/catalog/index.mjs`. The Astro
   catalogue and payment Worker both consume this shared registry.
3. Keep the product source, tests, documentation and deterministic package in
   the private marketplace-products repository.
4. Run `npm run verify:marketplace` and `npm run build:ci`. Validation rejects
   missing buying guidance, invalid pricing, duplicate identifiers, omitted
   registry entries and unverified purchase states.
5. Leave the product as a non-purchasable candidate until the exact private
   artefact, checksum, compatibility evidence and complete sandbox fulfilment
   pass.

Public pages are generated from the manifest. Adding a product must not require
a hand-written catalogue card, product route or duplicate Worker metadata.

## Product communication

Every extension must make the decision easier before it makes the sale. Its
manifest identifies the buyer, practical outcome, best-fit situations, honest
limits and shortest path to value. The page then shows the exact package,
compatibility, installation impact, support boundary and final contribution.

Use persuasion through specificity, reduced risk and a clear cost of leaving
the operator problem unsolved. Do not use fake stock, invented demand, false
discounts or countdowns. Digital packages do not become scarce merely because
a timer says so. If a future offer has a genuine availability window, it needs
an explicit reason, exact dates and matching server-side enforcement before it
can be displayed.

All pay-what-you-wish amounts receive the same complete package. Higher
contributions support maintenance; they never unlock hidden product behaviour.

## PayPal button rehearsal

Production uses hosted approval even if the preview flag is set. To test PayPal’s official
JavaScript SDK v6 button, set `PUBLIC_MARKETPLACE_PAYPAL_V6=true` at build time
in the isolated preview. In that preview’s marketplace/config.json, set
checkout.enabled to true, checkout.environment to sandbox and checkout.apiOrigin
to the isolated proxy. A Sandbox preview rejects production checkout configuration. A private
test proxy must supply the sandbox rehearsal header server-side for
configuration, order creation and capture. Never put the rehearsal credential
in a public build or browser. Public sandbox configuration stays disabled.

The SDK loads only for eligible checkout pages after the Worker confirms
availability. Buyers whose browser cannot load the SDK or whose PayPal method
is ineligible can use hosted checkout. When the button fails to open or reports
an error, the standard button returns. A buyer must choose it to retry. Cancelling
keeps the SDK button available. Both flows use the same Worker order,
session match, capture, receipt and recovery. Before proposing production support,
verify a sandbox buyer can cancel, approve, return to the correct product
and download the exact ZIP on desktop and mobile. Treat that as a separate
check from Worker simulations.

## Payment and delivery flow

1. The browser requests safe checkout configuration from the Worker.
2. The Worker validates the product, version, currency and contribution range
   against its own catalogue and confirms the exact package is readable before
   creating a PayPal order.
3. The browser opens the hosted approval URL returned by PayPal Orders v2 for
   that order. After PayPal returns the buyer to the product page, the browser
   matches the order against its current checkout session. The Worker captures
   it with a server-derived idempotency key and verifies amount, currency,
   product and merchant before recording completion. A pending order becomes
   available after a verified completion webhook or when a check of the
   original order confirms the same capture has completed. The confirmation
   screen lets buyers check that order without attempting another capture.
4. The Worker checks package storage again before capture, then signs a
   short-lived token bound to the stored order, product and version. Downloads
   resolve only to the manifest-selected KV key. Both capture and recovery
   return the purchased ZIP’s filename and SHA-256. If the API predates these
   fields, the receipt still offers the download and the guide inside the ZIP.
   The optional SSH command uses only the purchased release. It prepares a
   first installation with `module:stage` in pH7Builder 20.2.0 and later.
   For an existing installation, point buyers to the [update check](https://ph7builder.com/marketplace/support/#existing-module).
   Recovery returns the purchased version. An update needs instructions for
   the exact installed and target versions. Removing a module can erase data.
5. A verified refund, reversal, denial or dispute webhook revokes future
   downloads. Dispute resolution does not automatically restore access because
   a verified financial outcome must be reconciled first.
6. Recovery requires the PayPal order ID and matching PayPal payer email. The
   confirmation screen has a copy button and a recovery link. The Worker
   checks the email and capture directly with PayPal without storing the email.
   If PayPal already captured the payment but the local order is unfinished,
   this check can record the verified capture without making another charge.

Webhook verification preserves the exact event JSON received from PayPal when
it calls PayPal's signature-verification endpoint. Parsing and serialising the
event first can invalidate verification even when its data appears unchanged.

The Worker logs event identifiers and state changes, never credentials or payer
details. A browser redirect alone cannot grant a package.

## Activation checklist

1. Verify the private product release and reproduce its ZIP checksum.
2. Install the package on every supported pH7Builder version and finish its
   product-specific browser, permission, data-integrity and uninstall checks.
3. Replace manifest package placeholders and record exact verification checks.
4. Create private KV and D1 resources, apply the reviewed schema, upload the
   exact package with its checksum and byte size as metadata, and add Worker
   secrets directly through Cloudflare tooling.
5. Deploy the isolated [sandbox Worker](../marketplace-worker/README.md) and
   route `marketplace-sandbox-api.ph7builder.com` directly to it. Register the
   Sandbox app's webhook on that same host.
6. Run private sandbox create, approve, cancel, failure, duplicate, recovery,
   expiry, refund, dispute and webhook-retry tests.
7. Review the visible licence, support and refund terms.
8. Request explicit owner authorisation before any production credential,
   payment, refund or purchase activation.

The static catalogue declares whether a product has a verified, purchasable
package. Its production pages only show the PayPal button after the Worker
reports an enabled production checkout. Sandbox checkout on the public site
requires a separate static opt-in. The Worker verifies eligibility, payment,
and delivery independently for each request.

## Maintenance

The compatibility checker opens on the latest stable pH7Builder release and
the highest PHP series it supports. The hourly release sync reads the PHP
range from the stable tag’s `composer.json`. Published release notes populate
the core menu. Each module’s reviewed manifest determines its own result,
so a new core release can appear before modules have caught up. Use **Other
version** for a patch or an installation outside the menus.

### Keeping core support current

Release sync announces a stable core independently of module support. The
hourly maintenance check waits for a successful main-branch package run.
It reads a separate compatibility report using the existing read-only
artifact access. The publishing job receives version and checksum metadata
only. A listed ZIP must match the filename, byte size and SHA-256 tested on
every supported stable release through the website version. Missing evidence,
a different candidate build or an untested release leaves the range unchanged.

The site validates the catalogue, runs the full build and checks the release
transition before updating compatibility metadata on main and dispatching Pages.
Only the 20.x range can advance this way. Review new majors, PHP requirements
and changes to the products themselves through the normal release process.
For a retry, run Marketplace maintenance on main after private checks pass.
Use `node scripts/sync-marketplace-compatibility.mjs --pending` to see if
the website is waiting for a tested release.

### Before a core or PHP upgrade

Check a proposed stable core version against the catalogue offline. Add a PHP
version to check both ranges. For example, to rehearse 21.0.0 with PHP 8.6, run

```console
node scripts/review-marketplace-support.mjs 21.0.0 8.6
```

Exit code 1 signals invalid input or a gap. Each finding names the exact module
version to retest. A match only confirms the declared range. Before extending it,
install the reviewed ZIP, exercise the main task, test upgrades and uninstall
on staging. If maintenance is no longer viable, propose retirement for owner
review and preserve downloads for existing buyers.

Release sync and weekly builds check the website’s recommended core version.
Warnings let the core update proceed while older sites keep their modules.

### Routine checks

The hourly storefront check runs `node scripts/verify-marketplace-storefront.mjs`.
It reads the public catalogue, each listed module page, purchase recovery form
and production PayPal configuration. An error names the module path and the
missing or outdated checkout details. Check the deployed Pages build against
the reviewed manifest first. Preview and paused modules must keep checkout closed.
Both the build and the hourly job check that each eligible module has a
receipt with the order ID, payment retry, download and recovery link. They check
the recovery form separately, including the fields and the download link
inside the result. The live job only reads public pages and configuration.
It cannot confirm a payment or download a buyer’s ZIP.

The hourly release-sync job compares the deployed Worker with the reviewed
version, checksum, purchase status and minimum price of every verified module.
This includes packages published before automated releases. Until the
production release environment is configured, unavailable release status or
drift generates a workflow warning. Once automatic releases are enabled it
fails the maintenance run. A production deployment must always pass the exact
catalogue comparison. A retired extension remains in the reviewed catalogue with
its immutable package and release evidence so existing buyers can still recover
their purchases. Run the sandbox purchase lifecycle separately to verify
payment and delivery.

The weekly and manually dispatched maintenance workflow also downloads and checks
the latest successful private release archives and verifies the existing production
packages through the protected marketplace environment. It does not publish or
modify storage. A credential or package failure fails this check. If the last
private run has aged out of artifact retention, the check reports that a new
private verification run is needed before the next release.

Normal pull requests run deterministic catalogue, Worker, safety and site
checks. The catalogue-wide Worker test exercises each listing with simulated
PayPal, including order isolation, checkout and delivery. It then simulates
a newer listing and checks that recovery still gives the buyer the original
filename, checksum and exact bytes. To repeat
it with exact private release ZIPs, place the reviewed archives in a temporary
private directory and run `MARKETPLACE_TEST_PACKAGE_DIRECTORY=/path/to/archives
node --test scripts/marketplace-worker.test.mjs`. The test verifies every
archive's size, SHA-256 and delivered bytes. The real PayPal Sandbox lifecycle
remains a separate release check. The scheduled workflow repeats those checks weekly to catch dependency,
link and build drift. It does not run Codex or publish packages. Product changes
remain normal reviewed pull requests; an external Codex schedule can propose
maintenance, but tests and owner-controlled release gates decide publication.

Changes to the Worker, catalogue or marketplace configuration run verification
in the `Deploy marketplace Worker` workflow. Dispatch that workflow from `main`
to deploy a specific target. Each target has its own GitHub environment. See
the [Worker deployment instructions](../marketplace-worker/README.md#github-actions-deployment)
for the environment settings. Production payment credentials and launch gates
are managed in Cloudflare.

To pause sales immediately, set Worker `PURCHASES_ENABLED=false`. To retire one
product, set `purchasable=false` before changing its verification status to
`retired`; existing completed orders remain in D1 for support and audit needs.
