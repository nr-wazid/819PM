# Experimentation operations (M12.A/M12.B)

Migration `0067_experiments` (schema level 68) adds `experiment`, `experiment_assignment` (unique experiment+subject and unique exclusion_group+subject) and `experiment_conversion` in SQLite and PostgreSQL. Required ability: `experiments.launch` (owner bootstrap + delegable). Admin UI: `/admin/experiments`.

## Drafts, variants and activation

`POST /api/v1/experiments` (session `experiments.launch`) creates a draft with `name`, `target`, `kind` (`page|headline|form|offer`), `exclusionGroup`, `variants:[{key,label,content:{title,body?,ctaLabel?},formId?,offerId?,creativeId?,designRevisionId?}]` and optional `controlKey` (defaults first variant). Variant keys are unique lowercase identifiers; at least 2 and at most 10 variants.

`POST /api/v1/experiments/:id/start` body `{weights:[{key,weightBps}], goal, window:{start,end}, conversionWindowMs?}`:

- Weights must cover every configured variant exactly once, be integers 0–10000 and total exactly 10000 (`400 EXPERIMENT_INVALID_WEIGHTS`). Invalid weights leave the experiment in draft.
- `<goal>` is a predefined conversion (`form_submission|booking_confirmed|offer_redeemed|funnel_completed`); window end must be later than start and later than now; conversion window defaults to 7 days and accepts 1000–7776000000 ms.
- Published content is rechecked before activation (`409 EXPERIMENT_CONTENT_UNPUBLISHED` naming the variant and identifier): `headline` needs an active/scheduled M09 creative, `form` needs an M10 form with a live published version, `offer` needs an M20/M22 offer not archived/expired, and optional `designRevisionId` must reference a released M02 revision. Page variants use their inline published content.
- Start freezes weights/goal/window (`state=running`) and appends audit `experiment.started`; later start attempts return `409 EXPERIMENT_STATE_CONFLICT`.

`POST /api/v1/experiments/:id/preview {device}` returns every variant's content/ref allotment and frozen weights for desktop/mobile without assigning or exposing anyone. `POST /api/v1/experiments/:id/end {decision:"restore_control"|"release_variant", variantKey?}` ends a running test: `release_variant` requires an existing published variant, `restore_control` restores the control; replaying the same decision is idempotent, a conflicting decision returns `409 EXPERIMENT_STATE_CONFLICT`. End audit `experiment.ended`; ended experiments resolve to the released/control variant with `measured:false`.

## Consent, deterministic assignment, exposure and conversions

Public endpoints use the M52 signed preference cookie/session subject and the `analytics/web` consent decision:

- `POST /api/v1/public/experiments/:id/resolve` (`Cache-Control: no-store`) returns `{experimentId,target,variantKey,variant,assignmentId,assigned,measured,exposed,reason}`. Draft/ended/out-of-window or consent-denied requests default to the control (or released) variant with `assigned:false, measured:false` and a reason (`experiment_draft`, `experiment_ended`, `out_of_window`, `consent_denied`) without writes. With consent during the running window, bucket = first 16 hex chars of SHA-256(`experimentId|subject`) mod 10000; cumulative frozen weights select the variant (zero-weight variants skipped; control fallback). Assignment insertion uses `INSERT ... ON CONFLICT DO NOTHING` for both unique keys, so concurrent resolves across experiments sharing an exclusion group assign the subject to exactly one experiment; the loser receives control fallback `exclusion_group_conflict`. Re-resolving returns the same variant and assignment (`experiment.assigned` audit only on creation).
- `POST /api/v1/public/experiments/:id/expose` records actual exposure separately from assignment: requires consent, running window and an existing assignment (`409 EXPERIMENT_NOT_ASSIGNED`); first call sets `exposed_at`, audits `experiment.exposed` and emits outbox `experiment.exposed` v1 payload `{assignmentId,variant}` in the same transaction; replays return the same `exposedAt` with `replayed:true` and no duplicate event.
- `POST /api/v1/public/experiments/:id/conversions {factKey}` counts the experiment's predefined goal once per subject within the window after exposure: consent-denied returns `{counted:false,reason:"consent_denied"}` with no write; missing assignment `409 EXPERIMENT_NOT_ASSIGNED`; conversion before exposure `409 EXPERIMENT_NOT_EXPOSED`; elapsed `exposedAt + conversionWindowMs` `409 EXPERIMENT_CONVERSION_WINDOW_EXPIRED`. A goal conversion already recorded for the assignment replays the same conversion ID/discount without duplicate rows; first conversion audits `experiment.converted` with IDs/goal/variant only. Withdrawing consent stops all further measure while resolve still returns an accessible control variant.
- `GET /api/v1/experiments/:id/report` returns totals and per-variant assigned/exposed/converted counts, exposure/conversion rates in basis points and `insufficientData` when exposures < 30 (`minSample:30`), plus frozen weights and window metadata.

## Open

M12.C attribution-window comparison/statistical confidence with M41.A and later analytics remain open. Browser/Playwright interaction evidence, independent verification and protected CI remain open.
