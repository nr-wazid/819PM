# Website engine and releases (M01.A)

`site.publish` is an owner bootstrap ability (owner role now has 15 rules; delegable at `installation` scope). Migration `0022_site` (schema level 23) adds `site_page`, `site_live` (seeded singleton generation 0), `site_release`, `site_route` and `site_dependency`.

## Immutable candidate manifests and release preparation

- `@sbp/core` `site.ts` owns layout/path/route rules: nested layout registry (`default`, `default/wide`, `default/wide/full`, `minimal`), `normalizeSitePath`, reserved prefixes (`/api`, `/admin`, `/live`, `/ready`, `/metrics`, `/setup`, `/sign-in`, `/sign-up`, `/account`), route conflict/redirect-loop validation and recursive `assetVersionId` collection from Studio trees.
- `apps/web/src/site-build.ts` builds a complete candidate manifest from the active live manifest plus selected `revisionIds`:
  - Studio design revisions must exist, be `released` (unless a private preview allows unreleased), resolve a page config (`access`, validated `layoutKey` chain), an M08 translation source + locale `local_path`, and every referenced `assetVersionId` must resolve to a ready asset, clean blob and at least one variant.
  - Published menu revisions can be merged similarly; unresolved/unpublished menus fail preparation.
  - Routes derive from final pages and are normalized/validated; loops, duplicate routes and reserved paths fail preparation.
  - Manifest freezes `{pages:[{pageKey,locale,path,designRevisionId,access,layoutKey,layouts,tree}], menus, routes, assets, dependencies}` with a SHA-256 digest.
- `POST /api/v1/site/releases` body `{baseGeneration, revisionIds, effectiveAt?, redirects?:[{locale,from,to}]}` requires `site.publish` (redirect routes are validated for reserved paths, duplicates and loops and are excluded from SEO sitemaps):
  - `baseGeneration` must equal `site_live.generation` (otherwise `409 STALE_GENERATION` naming current generation with no release/audit/outbox rows).
  - Preparation failure (missing/unreleased revision, unresolved layout/path, asset render failure, route conflict/reserved path, unpublished/unresolved menu) creates an immutable `failed` release row with `failureCode`/`failureDetail`, audit `site.release_failed`, and leaves live site untouched; returns `201 {releaseId, state:"failed"}`.
  - Valid preparation creates an `active` release at `generation = baseGeneration + 1`, inserts routes/dependencies, supersedes previous active release, updates `site_live` atomically (row locked on PostgreSQL), audits `site.published` (ids/counts/digest only, never tree content) and emits outbox `site.published` v1 `{releaseId,generation}` with stream sequence = generation and request trace; returns `201 {releaseId, state:"active"}`.
- `POST /api/v1/site/releases/{id}/activate` body `{baseGeneration}` rolls back/re-activates an existing immutable non-failed release at the next generation with the same atomic promotion/audit/outbox rules; failed/preparing releases return `409 RELEASE_NOT_READY`, missing `404 RELEASE_NOT_FOUND`. Studio drafts/source revisions are untouched.
- `GET /api/v1/site` returns current `{releaseId,generation,release}`; `GET /api/v1/site/releases` returns releases + live pointer; `GET /api/v1/site/releases/{id}` returns release plus frozen manifest (null for failed).
- `GET/PUT /api/v1/site/pages[/:key]` lists/updates page `{access,layoutKey}` (invalid layout `400 INVALID_REQUEST`; audit `site.page.updated`).

## Public serving and private previews

- `GET /api/v1/public/site/page?locale=&path=` (unauthenticated for public pages; locale defaults to default locale) reads live release + frozen manifest inside one transaction, resolves normalized path to the release page, and returns `{generation,releaseId,locale,path,pageKey,access,layoutKey,layouts,tree,assets,menus}`. Missing pages/live release return `404 SITE_PAGE_NOT_FOUND`.
- Protected pages check access before serving: no session → `401 UNAUTHENTICATED`; signed-in principal without `site.publish` at installation → `403 FORBIDDEN`; authorized owner receives the full frozen page. Parallel readers during promotion see either complete old generation/manifest or complete new one (atomic live pointer + immutable manifests).
- `POST /api/v1/site/preview` body `{revisionId}` requires `site.publish` (unauthenticated 401, staff 403); builds a candidate preview of a single Studio revision (draft or released) with resolved layout/assets/dependencies and returns `{valid,page,assets,dependencies,failureCode,message}` without creating releases or changing live generation.

## UI and limits

- `/admin/site` (linked from `/account` and `/`) shows live generation/release, page access/layout config, selectable released/draft Studio revisions, release creation with explicit base generation, failed release codes/details, release manifest/diff summaries (pages/paths/layout chains/routes/assets/dependencies) and activate/rollback buttons.
- Browser automation/Playwright remains unavailable; parallel-reader atomicity and persistence are verified through production API/DB checks, not a browser. M01.B (scheduled publish/unpublish/expiration) and M01.C (localized dynamic routes/redirects/password access/custom errors/dependency refresh) remain open, as do remaining P1 B/C and P2–P8 increments, independent verifier and protected CI.
