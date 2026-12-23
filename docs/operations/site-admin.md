# Website maintenance and administration (M62.A)

`site.configure` is an owner bootstrap ability (owner role now has 16 rules; delegable at `installation` scope). Migration `0023_site_admin` (schema level 24) adds `site_policy` (seeded revision 1 with maintenance off), plus placeholder `site_script`, `site_legal_page` and `site_finding` tables for M62.B/C.

## Maintenance policy and origin gating

- `GET /api/v1/site/maintenance` (session + `site.configure`) returns `{policy:{revision,maintenance,message,retryAt,updatedAt,updatedByUserId}}` for the latest immutable policy revision.
- `PUT /api/v1/site/maintenance` body `{active, message?, retryAt?}` appends a new policy revision (`version = previous + 1`) and returns `{version}`. When activating, a non-empty message is required (`400 INVALID_REQUEST`); disabling clears `retryAt` unless supplied. Audit `site.policy.changed` stores only version/maintenance/retryAt/message length (never the message text); outbox `site.policyChanged` v1 `{version, maintenance}` is written on aggregate `site_policy:global` with stream sequence = version and the request trace.
- `GET /api/v1/public/site/status` (no auth, `Cache-Control: no-store`) always remains available and returns `{maintenance, message, retryAt, releaseId, generation}` for maintenance pages/clients.
- `GET /api/v1/public/site/page` evaluates the latest maintenance policy at the origin inside the same transaction before reading the live release/manifest, before access checks and before any cacheable content. When active it returns `503` with `siteMaintenanceNoticeSchema` `{status:"maintenance",message,retryAt}`, `Cache-Control: no-store`, and `Retry-After` seconds when `retryAt` is in the future. Successful page responses also carry `Cache-Control: no-store` so a warm shared cache cannot bypass closure.
- While maintenance is active, authenticated administration and required policy/management paths remain available (`/api/auth/*`, `/api/v1/site*`, `/admin/*`, `/api/v1/preferences`, `/api/v1/public/locales`, `/api/v1/public/site/status`); the owner can turn maintenance off without the public site being available. Activating/deactivating maintenance never changes `site_live` release/generation, never publishes Studio drafts and preserves the previous live release on reopening.
- `/admin/site` shows the maintenance version, message/retry inputs, unmistakable preview banner, save and **Turn maintenance off** recovery controls even while maintenance is active. `/maintenance` is a public status page rendering the message and retry guidance from `/api/v1/public/site/status`.

## Limits

- M62.B (legal page versions, cookie categories, pixels/scripts approval/consent) and M62.C (contrast/alt/focus/performance diagnostics with manual keyboard checks) remain open; placeholder tables `site_script`, `site_legal_page`, `site_finding` are empty. Maintenance gating is applied to the M01 public website page endpoint; other future public module content endpoints should reuse the same policy check. Browser automation/Playwright, independent verifier and protected CI remain unavailable; remaining P1 B/C and P2–P8 increments remain open.
