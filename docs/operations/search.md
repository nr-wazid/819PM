# Search projections, ranking, metrics and rebuilds (M07.A)

`search.query` is an owner bootstrap ability (owner role now has 18 explicit rules; delegable at `installation` scope). Migration `0025_search` (schema level 26) adds `search_index_state` (seeded `public` and `staff` at generation 0), `search_row` keyed `(audience, subject, locale, generation)` with a JSON projection and `search_metric` keyed `(day, term_key, scope)`.

## Projections and indexing jobs

- Shared `@sbp/core` `search.ts` owns query tokenization, Studio tree text/title extraction, public page projection (`subject = pageKey`, localized path, title/body), staff destination catalog (`SEARCH_STAFF_DESTINATIONS`, 14 admin destinations with required abilities), scoring (phrase/title/body weights) and snippet generation.
- Public projections are built only from the active live M01 release manifest pages whose route is `kind=page` and whose access is `public`. Protected pages, redirects, drafts, unreleased revisions, non-live releases and staff destinations are never stored in public rows.
- Staff projections are built from the admin destination catalog for each configured locale with title/description/keywords/ability/path, plus current non-merged CRM contact rows (`subject = contact:<id>`) holding display, fields and channels (M51.C). Staff rows are never stored in public rows. Contact rows are rechecked at query time (`contacts.read` or `crm.manage`) and active `contact` field masks are applied to a copy before snippet/matched-term generation, so masked channel values such as email never appear in search results even though the index stores the full projection.
- Background jobs (`apps/worker/src/search-index.ts`):
  - `search.reindex` payload `{audience: public|staff|all, reason?}` builds a new generation `active_generation + 1` for each audience, inserts all source rows atomically, swaps `search_index_state.active_generation`, deletes older generation rows and emits `search.indexed` v1 events (`subject`, `generation`, `audience`, `locale`) plus audit `search.reindexed` summary counts.
  - `search.update` payload `{audience, subject, locale}` re-reads the current source (live manifest page or staff catalog) and upserts/removes a single row in the active generation (creating generation 1 if none); replaying it is idempotent on the row primary key and emits another sequenced `search.indexed` event with the current generation.
- M01 publication hooks enqueue `search.reindex` for the public audience after each active site release promotion/activation (dedupe key per release/generation), so edits/publications are indexed asynchronously and may be briefly delayed. Permission changes are enforced at query time rather than relying on index freshness.
- `POST /api/v1/search/reindex` body `{audience?}` (session + `search.query`) enqueues a full rebuild and returns `202 {jobId, audience, queued:true}` with audit `search.reindex.requested`. `POST /api/v1/search/refresh` body `{audience?, subject, locale}` enqueues a single-subject update (`contact:<id>` supported for staff) and returns `202 {jobId}` with audit `search.refresh.requested`.

## Query, permission recheck, stale-hit dropping and paging

- `GET /api/v1/search?q&locale&scope&cursor&limit` (optional `limit` 1–50, default 10):
  - `q` required trimmed 1–120 chars; invalid/missing → `400 INVALID_REQUEST`. `locale` defaults to the default locale and must be configured. `scope` is `public` (default) or `staff` (invalid → 400).
  - Public scope requires no session and only reads active public generation rows for the locale. Staff scope requires a session and current `search.query` ability at installation (`401 UNAUTHENTICATED` / `403 FORBIDDEN`).
  - Before matching or counting, every row is rechecked against current state inside one transaction: public rows must still match a public `kind=page` route/page in the active live release manifest; staff rows must match a current catalog destination and the caller's current policy must allow that destination's required ability at installation. Stale/unpermitted rows are dropped before scoring, sorting, paging, suggestions or alternatives, and the returned page is backfilled from remaining authorized matches.
  - Matching requires every query token to appear in title/body; deterministic ordering is score descending then subject, locale, path ascending. Items contain `{subject, audience, locale, path, title, snippet, matchedTerms}`. Response is `{items, next, suggestions, alternatives}`; zero-result suggestions/alternatives are derived only from authorized rows and never expose dropped titles. Cursors are opaque base64 offsets and invalid cursors return 400.
- `POST /api/v1/search/clicks` body `{termKey, scope}` records a click for a hashed term key (`t:<16 hex>`) and returns `{recorded:true}`.
- Metrics: every search updates `search_metric(day UTC YYYY-MM-DD, term_key = sha256(normalized lower query) truncated to 16 hex prefixed t:, scope)` with `results += returned items` and `clicks` via the click endpoint. Raw query strings are never stored or audited; audit rows contain counts/ids only.

## UI and limits

- `/search` (linked from `/` and `/account`) provides public/staff scope filters, locale input, clear action, accessible `<mark>` snippets, pagination with load more, zero-result suggestions/alternatives and a delayed-indexing notice. SSR 200 and HTML headings are verified, not browser interaction.
- M07.B (services, scoped contacts, document metadata, portal isolation) and M07.C (Meilisearch/Typesense comparison, opt-in zero-result counting) remain open; no external search provider is integrated. Playwright/browser automation, independent verifier/protected CI and remaining P1 B/C/P2–P8 increments remain open.
