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

## Limits

M52.B (request identity verification, scoped export links), M52.C (retention/deletion/holds/restore replay), staff provenance/request status UI, and Playwright browser automation remain open. `data_request` table exists for later increments; no request workflow API yet. M16.A contact merges preserve explicit restrictive consent and emit `consent.changed` audit/outbox events (see `crm.md`); missing preferences stay default-denied without rewriting a grant.
