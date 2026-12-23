# Brand management (M44.A)

`brand.edit` is an owner bootstrap ability (owner role now has 11 rules; delegable at `installation` scope). Migration `0018_brand` (schema level 19) adds `brand_revision`, `font_face` and `icon`; `font_face`/`icon` tables are placeholders for M44.B and no font/icon API is exposed yet.

## Token model and resolution

- `brand_revision.tokens` maps token names to typed values `{type, value?, ref?, fallback?}`:
  - `color`: `#rgb` or `#rrggbb` hex string;
  - `dimension`: number with `px`/`rem`/`em`/`%`;
  - `number`: finite number;
  - `font`: non-empty family string; optional `fallback` (default `sans-serif`); generic families (`system-ui`, `sans-serif`, `serif`, `monospace`) and reviewed `font_face` families are available;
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
- `GET /api/v1/public/brand` (no auth) returns the published revision preview `{revision, logo}` or `404 REVISION_NOT_FOUND` when nothing is published.
- `/admin/brand` (linked from `/account` and `/`) creates revisions from parent defaults, selects ready logo version IDs, displays token/contrast source issues with token anchors and previews headings, actions, body text and logo in context with publish controls. `/brand` renders the published brand preview.

## Limits

- M44.B (loading approved font families with weights, icons, unlicensed/disabled asset blocking) and M44.C (restore old brand with M01 releases/public pages) remain open; `font_face`/`icon` tables exist only as schema placeholders. Brand token values currently cover M44.A preview/components; page-level override resolution arrives with M01.
- Playwright browser interaction evidence, independent verifier and protected CI remain unavailable; remaining P1 B/C and P2–P8 increments remain open.
