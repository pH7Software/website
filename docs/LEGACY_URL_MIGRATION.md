# Legacy URL redirects

## Redirect map

The canonical redirect source is `src/data/redirects.ts`. Important intent changes include:

| Legacy route | Current destination | Reason |
| --- | --- | --- |
| `/blog/` | `/articles/` | Preserve the editorial archive |
| `/download/`, `/get/` | `/get-started/` | Current published release path |
| `/pricing/`, `/packages/`, `/order/` | `/services/` | Current free and professional paths |
| `/contact/` | `/services/` | Verified direct enquiry route |
| `/mission/` | `/about/` | Current project purpose and founder context |
| `/cookie-policy/` | `/privacy/` | Current static-site privacy position |
| `/startup-kit-social-business/` | `/tools/dating-site-launch-checklist/` | Closest useful replacement tool |

Other mappings remain in the typed redirect source and are checked as part of the production build.

## Hosting limitation

GitHub Pages cannot emit arbitrary HTTP 301 responses from repository files. The generated legacy pages therefore use a canonical target, `noindex` and immediate HTML refresh as a fallback.
