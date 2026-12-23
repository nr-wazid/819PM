# Tracking links and QR codes (M43.A)

`links.manage` is an owner bootstrap ability (the owner role now has 27 explicit rules; delegable at `installation` scope). Migration `0039_links` (schema level 40) adds `short_link` (`slug` unique, normalized `target`, validated JSON `utm`, optional `expires_at`, `enabled`, revision), `short_link_qr` (`link_id`, `format:"svg"`, `version`, unique per link/format) and `short_link_touch` (`link_id`, pseudonymous `visit_key`, `occurred_at`, unique `source_key`). Shared validation/URL rules live in `packages/core/src/links.ts`, durable operations in `packages/database/src/links-ops.ts`, QR/privacy handling in `apps/web/src/links.ts`, and shared preference-subject resolution in `apps/web/src/privacy-subject.ts`.

## Link definition, validation and editing

- `POST /api/v1/links` (session + `links.manage` at `installation`) body `{slug, target, utm?, expiresAt?}`:
  - `slug` is trimmed/lowercased and must match 1–64 lowercase letters, digits or internal hyphens. Duplicate slugs return `409 LINK_SLUG_CONFLICT`.
  - `target` must be a normalized same-site concrete path (no scheme/host, query, fragment, whitespace, dot segments, backslashes or control characters; dynamic `:params` rejected). Reserved platform prefixes (`/api`, `/admin`, `/live`, `/ready`, `/metrics`, `/setup`, `/sign-in`, `/sign-up`, `/account`, and `/r`) fail with `400 LINK_RESERVED_PATH`; any `/r` or `/r/...` destination returns `400 LINK_REDIRECT_LOOP`.
  - `utm` is optional and accepts only `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` with 1–80 char non-personal tokens (`[A-Za-z0-9._~-]`, no `@`, no 7+ digit runs). Other keys or personal-looking values fail `400 LINK_INVALID_UTM`.
  - `expiresAt` (epoch ms) must be in the future. Creates the link plus its `svg` QR row (version 1), audits `link.created` with ids/slug/target/UTM keys/expiry/revision only (never UTM values or subjects) and returns `201 {linkId, url, link, qr}` where `url` is `<APP_URL>/r/<slug>`.
- `GET /api/v1/links` and `GET /api/v1/links/:id` return link views `{link, qr, url, path, destination, finalUrl, status, plainText, printWarning, touchCount}`; `status` is `disabled`, `expired` (`expiresAt <= now`) or `active`. Missing links return `404 LINK_NOT_FOUND`.
- `PUT /api/v1/links/:id` body `{target?, utm?, expiresAt?, enabled?}` normalizes/validates changed fields, reports `changed`, returns `{link, changed, warning}` and audits `link.updated` when a field actually changes (no-op updates do not bump the revision). Editing `target`/`utm` changes only where **future** scans resolve; the slug, printed short URL and QR row/version remain intact. When the destination changes, the response and UI warn that existing printed QR codes keep working and now lead to the new destination.
- An existing print can be kept while the destination is changed any number of times. Expiry can be set/extended/cleared and the link enabled/disabled without regenerating the QR code.

## Printable QR, preview and scan test

- `GET /api/v1/links/:id/qr` returns `{qr, payload, svg}`; `GET /api/v1/links/:id/qr.svg` returns the same QR as `image/svg+xml; charset=utf-8` with `Cache-Control: no-store`. The QR payload is the stable absolute short URL `<APP_URL>/r/<slug>` (generated with the `qrcode` library, error correction M, SVG print output). Both require `links.manage`.
- `POST /api/v1/links/:id/scan-test` resolves the current status and final destination without recording a touch or event; expired/disabled links return `redirectable:false` with the explicit explanation.
- `/admin/links` (linked from `/` and `/account`) creates links (slug, destination, five approved UTM inputs, expiry), lists status/expiry/touch count/plain text URL, embeds the printable QR SVG, provides a print action, a scan test, enable/disable and an edit panel with the existing-print warning and explicit expired/disabled notices.

## Public redirect and consent-gated touches

- **`GET /r/{slug}`** (public, no session required, `Cache-Control: no-store`):
  - Active link → `302` with `Location` = normalized target plus approved UTM parameters in canonical key order, resolved at scan time. No analytics lookup can block the redirect; `expiresAt` and `enabled` are checked on every request so cached redirects never outlive expiry/disable.
  - Expired link → `410` HTML "This short link has expired" (explicit notice); disabled → `410` "This short link is disabled"; missing/invalid slug → `404` notice. Every public response is `no-store` and carries a trace ID.
- **Touch recording:** after resolving an active redirect, the route reads an existing preference subject (signed-in session `user:<id>` or the signed `pref_subject` cookie) **without creating a new cookie**. Only when the current `analytics`/`web` decision is `granted` does it store a touch: `visit_key` is a keyed HMAC prefix `vh_<32 hex>` of the subject (no raw subject stored) and `source_key = <linkId>:<visitKey>:<UTC day>` deduplicates same-day repeat scans by that visitor. A new touch atomically emits outbox `link.followed` v1 `{linkId, touchId}` (`aggregateType:"short_link"`, stream sequence = count) and audit `link.followed` `{linkId, touchId}` with the request trace. A declined decision, missing cookie/session, same-day replay or tracking/privacy failure stores no touch and emits no event while still redirecting. This touch stream is the only input intended for M41 analytics later.

## Limits

M43.B (branded domains, UTM presets, lossless QR export and viewport-size decoding checks), M43.C (M20 campaign association and validated conversion events), form/CRM auto-linking of UK-declined scans, Playwright/real-device browser interaction, independent verifier, protected CI and remaining P1 B/C/P2–P8 increments remain open. QR decoding is not performed by the local verifier; it verifies the SVG payload/structure and redirect behavior.
