# Brand management, fonts, icons and frozen release snapshots (M44.A/B/C)

`brand.edit` is an owner bootstrap ability (delegable at `installation` scope). Migration `0018_brand` adds `brand_revision`, `font_face` and `icon`; M44.B activates `font_face` (`family`, `weight`, source `asset_version_id`, `rights_ref`, `reviewed`) and `icon` (`key`, source `asset_version_id`) without a new schema migration. M44.C stores each published public brand projection (revision tokens/resolved tokens/components/issues, logo, available fonts/icons) as a frozen `brand` field inside each M01 site release manifest (current schema level 47).

## Token model and resolution

- `brand_revision.tokens` maps token names to typed values `{type, value?, ref?, fallback?}`:
  - `color`: `#rgb` or `#rrggbb` hex string;
  - `dimension`: number with `px`/`rem`/`em`/`%`;
  - `number`: finite number;
  - `font`: non-empty family string; optional `fallback` (default `sans-serif`); generic families (`system-ui`, `sans-serif`, `serif`, `monospace`) and approved `font_face` families are available. A registered family is **approved** only when at least one weight is reviewed, has a non-empty rights reference and points at a ready public file asset containing WOFF2/WOFF/TTF bytes. Registered but disabled/unlicensed families fall back safely and add an `error` issue `font_unavailable` that blocks publication; wholly unregistered families keep the M44.A warning fallback (`missing_font`).
  - `alias`: `{ref}` referencing another token in the same revision. Alias cycles are rejected before save with `409 TOKEN_CYCLE` and a message containing the complete chain (for example `color.a -> color.b -> color.c -> color.a`); unknown targets or invalid typed values return `400 INVALID_REQUEST` with no revision/audit/outbox written.
- Tokens under semantic groups (`color`, `font`, `space`, `size`, `radius`, `shadow`, `motion`) resolve first, followed by component override tokens (for example `button.background`, `card.background`). A child revision inherits all parent tokens and replaces only supplied token keys. Component aliases to semantic tokens therefore follow later semantic changes while explicit literal component overrides are preserved.
- Each revision stores the merged raw tokens, resolved token values, issues and derived components frozen at creation. Historical revisions keep their original resolved values.
- **Font fallback:** unavailable font families resolve to the token's `fallback` (or `sans-serif`) and add a `missing_font` warning issue with token/source/fallback.
- **Contrast:** button (`button.textColor`/`button.background` with semantic fallbacks `color.onAccent`/`color.accent`) and body (`color.text`/`color.background`) pairs are checked with WCAG relative-luminance contrast. Ratios below 4.5:1 add a `contrast_low` warning issue naming the token, related token, ratio and contributing source tokens. Issues are returned on revision creation and preview for review before release.

## API

- `POST /api/v1/brand/revisions` (session + `brand.edit`) body `{parent?: revisionId|null, tokens, logo?: assetVersionId|null}` returns `201 {revisionId, issues}`. `parent` must exist (`404 REVISION_NOT_FOUND`); omitted/null starts a root revision. `logo` must reference an existing ready `asset_version` (`404 ASSET_NOT_FOUND`, `409 ASSET_NOT_READY`); omitted `logo` inherits the parent's logo and `null` clears it. Writes audit `brand.revised` (ids/counts only, no token values) and outbox `brand.revised` v1 `{revisionId}` with the request trace.
- `GET /api/v1/brand` returns `{revisions, latest, published}` (each revision includes `tokens`, `resolvedTokens`, `issues`, `components`, `logoVersionId`, state/version timestamps).
- `GET /api/v1/brand/revisions/{id}/preview` returns `{revision, logo}` where `logo` is `{versionId, assetId, title, alt, recipe:"thumb:256:webp:80"}` for a ready referenced logo or null. Missing revision `404 REVISION_NOT_FOUND`.
- `POST /api/v1/brand/revisions/{id}/publish` marks that revision `published` and supersedes the previously published revision; idempotent repeat publishes emit no duplicate audit/outbox. Writes audit `brand.published` and outbox `brand.published` v1 `{revisionId}` with the request trace. Warnings remain attached to the revision (shown before/after release).
- Font publishing checks run when creating a revision and again before publish. A publish request for a revision containing a blocked registered font (or an already-attached `font_unavailable` error issue) returns `409 BRAND_FONT_UNAVAILABLE` and leaves the revision draft with no `brand.published` audit/outbox. Publishing a replacement revision after approval succeeds. Once a font family is used by the published revision, updating any of its faces to disabled/unlicensed or deleting those faces returns `409 BRAND_FONT_UNAVAILABLE` until a replacement brand is published; unreferenced pending fonts can be updated/deleted.

## Font families and weights (M44.B)

- Font sources are ready `public` file assets uploaded as `font/woff2`, `font/woff` or `font/ttf`; the worker verifies magic (`wOF2`, `wOFF`, TTF header) and stores content-addressed originals without creating image variants.
- `GET /api/v1/brand/fonts`, `POST /api/v1/brand/fonts`, `PUT/DELETE /api/v1/brand/fonts/{id}` require session + `brand.edit`. Create body `{family, weight, assetVersionId, rightsRef?, reviewed?}` (`weight` 1–1000, family trimmed 1–80 simple family characters, `rightsRef` max 200 optional default unlicensed, `reviewed` default false) returns `201 {font}` where `available = reviewed && rightsRef non-empty && ready public font source`. Duplicate case-insensitive family+weight returns `409 BRAND_FONT_CONFLICT`; missing source `404 ASSET_NOT_FOUND`; non-ready/restricted source `409 ASSET_NOT_READY`; non-font asset `400 INVALID_REQUEST`. Update body `{rightsRef?, reviewed?}` returns the updated view or `404 BRAND_FONT_NOT_FOUND`; no-op/validation/in-use rules apply. Delete removes an unreferenced face (`200 {deleted:true}`, otherwise `404 BRAND_FONT_NOT_FOUND`).
- `GET /api/v1/brand/fonts/{id}/content` requires `brand.edit`; `GET /api/v1/public/brand/fonts/{id}/content` is public only for an available (reviewed/licensed ready public) font and returns `404 BRAND_FONT_NOT_FOUND` otherwise. Both verify the stored SHA-256 digest before serving the font content type (`Cache-Control: private, max-age=0` admin; `public, max-age=60` public).
- Audits `brand.font_registered`/`brand.font_updated`/`brand.font_deleted` record ids, weight, source version ids, reviewed/license presence booleans, changed field names and counts only—never family names or rights strings.

## Icons (M44.B)

- `GET /api/v1/brand/icons`, `PUT /api/v1/brand/icons/{key}` body `{assetVersionId}`, `DELETE /api/v1/brand/icons/{key}` require session + `brand.edit`. Keys match `[a-z][a-z0-9_-]{0,63}`; source must be a ready `public` image asset version (`PNG/JPEG/WebP`), otherwise `404 ASSET_NOT_FOUND`, `409 ASSET_NOT_READY` or `400 INVALID_REQUEST`. Upsert returns `200 {icon}` with id, asset id/version, title, alt, content type and dimensions; delete returns `200 {deleted:true}` or `404 BRAND_ICON_NOT_FOUND`.
- `GET /api/v1/brand/icons/{key}/content` requires `brand.edit`; `GET /api/v1/public/brand/icons/{key}/content` serves only registered icons whose source asset remains ready and public; removed/disabled icons return `404 BRAND_ICON_NOT_FOUND` and immediately disappear from the public brand projection. Both verify stored digest before serving bytes.
- Audits `brand.icon_registered` (`iconKey`, source version id, replaced bool) and `brand.icon_deleted` (`iconKey`, source version id); no titles/alt text.

## Public projection and UI

- `GET /api/v1/public/brand` (no auth) returns the published revision preview `{revision, logo, fonts, icons}` or `404 REVISION_NOT_FOUND` when nothing is published. `fonts` lists approved/licensed/ready public font faces (`id, family, weight, assetVersionId, assetId`); `icons` lists registered ready public icon assets (`key, assetVersionId, assetId, title, alt`). Admin revision preview also includes those active arrays.
- `/admin/brand` (linked from `/account` and `/`) creates revisions from parent defaults, selects ready logo version IDs, manages font faces (register weight/family/source/rights/review, approve, revoke license, disable/delete), manages icons (key + ready image version, remove), displays font/icon content links, shows blocking/warning issues with token anchors and previews fonts/icons alongside headings, actions, body text and logo with publish controls. `/brand` renders the published brand preview and links approved font/icon content.

## Frozen brand snapshots with site releases (M44.C)

- **Site release snapshot:** `buildSiteCandidate` captures the current published brand revision through the shared `apps/web/src/brand-public.ts` projection when preparing a release. Every new site manifest stores `brand: {revision, logo, fonts, icons} | null` plus dependency `brand_revision:{revisionId} -> brand` when a brand is published. The snapshot is immutable in the release manifest: publishing a later brand revision does not change an existing live release. CMS/scheduled manifest transforms preserve the live manifest's frozen `brand` snapshot.
- **Public page/brand behavior:** `GET /api/v1/public/site/page` now returns the manifest's frozen `brand` snapshot alongside page tree/assets/menus. `GET /api/v1/public/brand` serves the live release's frozen brand snapshot when a live release exists (including `brand:null` when that release was published without a brand, yielding `404 REVISION_NOT_FOUND`); when no live release exists it falls back to the current published brand revision for standalone M44.A/B workflows. Logo/asset identity in the snapshot resolves to public asset bytes through `/api/v1/public/assets/{id}/content`.
- **Restore/rollback:** Activating or rolling back to an older immutable M01 release restores both its pages and its frozen brand revision/logo/tokens/components together; the current admin `GET /api/v1/brand` latest/published revisions remain the newer published brand, unchanged by site rollback. Re-activating a newer release restores its newer frozen brand/page pair.
- **UI:** `/admin/site` displays the frozen brand revision, logo version, font count and icon count in the release manifest summary; `/brand` continues rendering the live frozen brand via `/api/v1/public/brand`.

## Limits

- Page-level override resolution in M01, browser download/font-face layout rendering and remaining P1 B/C/P2–P8 increments remain open. Brand token values cover preview/components and public page brand snapshots.
- Playwright browser interaction evidence, independent verifier and protected CI remain unavailable.

**Verification:** `bun run verify:m44a`, `bun run verify:m44b` and `bun run verify:m44c` run local production-build SQLite + PostgreSQL 19.0 checks (M44.B/C also use RustFS and the media worker); see `specs/testing/evidence/M44A.md`, `specs/testing/evidence/M44B.md` and `specs/testing/evidence/M44C.md`.
