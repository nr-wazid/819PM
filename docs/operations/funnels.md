# Funnel operations (M21.A)

Migration `0066_funnels` (schema level 67) adds `funnel_version`, `funnel_journey` and `funnel_step_fact` in SQLite and PostgreSQL. Required ability: `funnels.publish` (owner bootstrap + delegable). Admin UI: `/admin/funnels`.

## Version graph

`POST /api/v1/funnels/:key/versions` (session `funnels.publish`) body `{steps:[{key,label,kind,source,optional?,next?}], goal, inactivityMin}`:

- `key` uses lowercase letters/digits/underscores/hyphens; versions increment immutably per key.
- Step `kind`: `page` (source is a normalized site path), `form_submission` (source is a form key), `booking` or `confirmation` (source is a service ID or `*`).
- `next` defaults to the following step; edges must reference existing steps, contain no cycles, every step must be reachable from the first entry step, every step must have a path to `goal` (no dead ends), entry/goal cannot be optional, and the goal must be terminal. Invalid graphs return `400 FUNNEL_INVALID_GRAPH` with up to 8 failing reasons. Publishing appends audit `funnel.version_published`.

`GET /api/v1/funnels` lists versions grouped by key. `GET /api/v1/funnels/:key/report?versionId=&from=&to=` returns journey denominator in the creation window, completed/abandoned/active counts, per-step reached/drop-off/conversion basis points (optional steps do not reduce the required base for later drop-off), and privacy coverage fact counts. Missing version/key returns `404 FUNNEL_NOT_FOUND`.

## Verified facts and pinned journeys

`POST /api/v1/public/funnels/:key/facts` body `{correlation, stepKey, sourceKey, path?, submissionId?, bookingId?}` uses the latest version at first fact and pins `(version, correlation)` for the journey; existing journeys keep their pinned version.

- Correlations are explicit opaque tokens (8–120 characters); the service never joins journeys by email, phone or device.
- `page` requires `path` matching the step's normalized site path; `occurredAt` is server ingestion time.
- `form_submission` requires an existing processed submission for the step's form key AND matching `attribution.correlation` (saved from public form source `correlation`).
- `booking`/`confirmation` require an existing booking for the step's service (or `*`), status confirmed/completed, and matching `booking.policy.correlation` (saved from booking confirm request `correlation`). Reloading a confirmation page alone cannot submit a confirmation fact because it requires a verified booking ID.
- Unverified or mismatched facts return `409 FUNNEL_FACT_INVALID` with no journey/fact writes. Duplicate `(journey, sourceKey)` with the same step/entity returns `200 replayed:true` without new fact/audit/job; reusing a sourceKey for another step/entity is invalid.
- Verified facts insert `funnel_step_fact`, update `funnel_journey.last_at`, and append audit `funnel.fact_recorded`. Core traversal starts at the reached entry and may traverse optional steps without facts; completion requires the reached goal on that path. A late fact on an abandoned journey reactivates it or completes it (correcting abandonment). Active journeys enqueue `funnel.abandonment` job with dedupe key `funnel.abandonment:<journeyId>:<lastAt>` and due `lastAt + inactivityMin`.

## Abandonment worker

The worker claims `funnel.abandonment` jobs. It locks the journey; if the journey is completed/abandoned/missing it completes the job as skipped (so a late confirmation cancels pending abandonment follow-up); if a newer fact shifted `lastAt` so the timeout is not due, it reschedules the job to the new due time; otherwise it transitions the journey to `abandoned`, sets `abandoned_at`, append audit `funnel.abandoned`, emits outbox `funnel.abandoned` v1 payload `{journeyId, versionId}` in the same transaction, and completes the job. Late facts may still correct the journey to `completed`.

## Surfaces and open items

`/admin/funnels` publishes versions from step JSON, lists ordered/graph transitions, selects versions for reports and renders denominator/drop-off/conversion/privacy coverage. M21.B quiz branches/alternative landing paths and M21.C consented abandoned-booking recovery remain open. Browser/Playwright evidence, independent verification and protected CI remain open.
