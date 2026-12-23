# Privacy preferences and consent (M52.A)

Purposes and current policy versions are seeded by migration `0004_privacy` (`analytics` v1, `marketing_email` v1, `appointment_updates` v1). Unknown optional purposes are always off.

## Public preferences API and page

- `GET /api/v1/preferences` resolves the subject from a signed-in session (`user:<id>`) or a signed `pref_subject` cookie for visitors (sets a new `HttpOnly; SameSite=Lax` cookie when absent). It returns current policies with default channels and effective choices per purpose/channel. Defaults are denied.
- `PUT /api/v1/preferences/{purpose}` body `{channel, choice: "granted"|"denied", policyVersion}` appends an immutable `consent` row, atomically replaces the `preference` pointer, appends audit `consent.changed` and outbox `consent.changed` `{decisionId, purpose}`, and returns `{effective, at}` with a trace header. Unknown purpose → `404 UNKNOWN_PURPOSE`; stale policy version → `409 STALE_POLICY` with no change. A consent for an older policy version is not effective after a newer policy version exists.
- `/preferences` UI offers equally accessible Accept and Reject buttons per purpose, channel selection, effective state, reload persistence and no analytics scripts. Linked from `/`.

## Downstream consumer recheck

The worker's `delivery` job kind takes `{subject, purpose, channel}` and re-reads the current preference pointer inside finalization: granted (matching current policy version) → outbox `delivery.delivered`; denied/unknown/stale → attempt `suppressed`, audit `delivery.suppressed`, and no delivery event. Withdrawal therefore suppresses a queued send for that purpose/channel only.

## Tracking-link consent

Public short-link scans (`GET /r/{slug}`, see `links.md`) always resolve and redirect without depending on analytics. They read only an existing preference subject (session or signed `pref_subject` cookie), never create a new tracking cookie, and store a pseudonymous `short_link_touch` only when the current `analytics`/`web` decision is granted. Declined or anonymous scans store no touch and emit no `link.followed` event.

## Verified requests, scoped exports and expiring links (M52.B)

- `POST /api/v1/privacy/requests` body `{kind:"export"|"erasure", scopeKey?, expiresInMs?}` verifies identity from the signed-in session (`user:<id>`) or signed `pref_subject` cookie (`visitor:<id>`); unverified callers receive `401 IDENTITY_REQUIRED` and arbitrary `subject` fields are rejected (`400 INVALID_REQUEST`). Requests create durable `data_request` rows with `verified_via`, `verified_at`, `requested_at`, `updated_at` and revision.
- Export requests compile a scoped export through registered contributors (`business`, `contacts`, `preferences`, `scope_records`) inside the same transaction. `scopeKey` defaults to `installation` and must be `installation`, `business` or an existing location (`404 SCOPE_NOT_FOUND` otherwise). `privacy_export` stores the contributors, payload, SHA-256 digest, expiry and a SHA-256 token hash; the `pexp_...` private link token is returned only in the compile response (`{request, export:{url, expiresAt, ...}}`). Active field masks are applied with omission, and masked keys are listed in `maskedFields`.
- `GET /api/v1/privacy/exports/{token}` is a no-store bearer link returning the compiled document with `content-disposition`; after `expiresAt` it returns `410 EXPORT_LINK_EXPIRED`, unknown/revoked links return `404 EXPORT_NOT_FOUND`. Access increments `access_count`/`last_accessed_at` atomically with audit `privacy.export.accessed`. Compile audits/events contain ids, scope, contributor keys, digest and expiry only—never payloads or tokens.
- `GET /api/v1/privacy/requests` and `GET /api/v1/privacy/requests/{id}` require session `installation.manage` at installation and return request status plus erasure results.

## Retention, deletion, holds and restore replay (M52.C)

- **Holds:** `GET/POST /api/v1/privacy/holds` and `POST /api/v1/privacy/holds/{id}/release` (session `installation.manage`) manage `privacy_hold` rows for a subject/dataClass with `active|released` state and release metadata. `dataClass:"all"` holds all classes; specific classes include `marketing_consent`, `crm_contact`, `scope_record`, `search_index` and `export_artifact`.
- **Erasure:** `POST /api/v1/privacy/requests` with `kind:"erasure"` creates a pending request; `POST /api/v1/privacy/requests/{id}/process` (session `installation.manage`) applies built-in contributors in one transaction: `marketing_consent` deletes preferences/consents, `crm_contact` replaces display with `Erased contact`, clears fields and removes non-subject channels, `scope_record` deletes records owned by the subject's user id unless held, and `search_index` purges staff contact rows. Active holds retain matching classes (`action:"retained"`, `holdReason`), setting the request `partially_completed`; otherwise `completed`. Results write `privacy_erasure_event` rows, audit `privacy.erasure.processed` and outbox `privacy.erasure.processed` with counts/classes only. The erasure ledger appends `{kind:"erasure", subject, requestId, actions, trace, at}` to `ERASURE_LEDGER_PATH` (default `data/erasure-ledger.jsonl`) without content values. Withdrawals (`choice:"denied"`) also append `consent_withdrawn` ledger entries.
- **Restore-time replay:** backup restore verifies the target database against the manifest and then replays all entries from `ERASURE_LEDGER_PATH` onto the restored target before reporting success. Erasure entries reapply non-retained classes (so a pre-erasure snapshot cannot revive deleted consent/contact data) while skipped retained classes keep preserved records such as held invoices; withdrawal entries remove restored preference pointers so consent stays default-denied. Replay records `privacy_erasure_event` rows (`request_id = replay:<restoreId>`, `action:"replayed"`) and includes `report.erasureReplay:{entries, applied, results}`. An invalid ledger fails restore closed (`restore_erasure_ledger_invalid`).
- **Retention:** `PUT /api/v1/privacy/retention/rules/{dataClass}` (`export_artifact` or `data_request`) and `GET /api/v1/privacy/retention/rules` configure `retentionDays` (0–3650, 0 means immediate), `action:delete|anonymize` and `enabled`. `POST /api/v1/privacy/retention/run` deletes expired `privacy_export` artifacts and completed `data_request` rows (cascading artifacts for deleted requests), skipping and counting rows protected by active subject holds; erasure history `privacy_erasure_event` and the external ledger are preserved. Runs audit/outbox `privacy.retention.applied` with counts only.

## Limits

Staff provenance/request status UI, Playwright browser automation and independent verification remain open. Erasure contributors are limited to the built-in CRM/consent/scope-record/search classes because invoice/billing modules arrive with M35–M37; M52.C verifies preservation with a held scope record titled `Invoice INV-1001`. M16.A contact merges preserve explicit restrictive consent and emit `consent.changed` audit/outbox events (see `crm.md`); missing preferences stay default-denied without rewriting a grant.

**Verification:** `bun run verify:m52b` (M51.C/M52.B) and `bun run verify:m52c` run local SQLite + PostgreSQL 19 checks; see `specs/testing/evidence/M51C.md`, `M52B.md` and `M52C.md`.
