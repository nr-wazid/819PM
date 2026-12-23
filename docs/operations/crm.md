# CRM contacts, stages, scoring and segments (M16.A/B)

`crm.manage` is an owner bootstrap ability (the owner role now has 27 explicit rules; delegable at `installation`, `assigned` or other policy scopes). Migration `0038_crm` adds `crm_contact`, `crm_channel`, `crm_stage` (seeded `default` / `New` at position 1), `crm_lead`, `crm_activity`, `crm_note`, `crm_review` and `crm_merge`; migration `0041_crm_extensions` (schema level 42) adds `crm_score_rule` and `crm_segment`. Shared channel normalization lives in `@sbp/core` (`packages/core/src/crm.ts`), durable CRM operations in `packages/database/src/crm-ops.ts` and intake/merge/reverse/scoring/segment/access behavior in `apps/web/src/crm.ts`.

## Enquiry intake and duplicate quarantine

- **Staff intake:** `POST /api/v1/contacts/intake` (session + `crm.manage` at `installation` scope) body `{display?, verifiedSubject?, channels?, source?, activity:{sourceKey,kind?,at?,summary?}}` normalizes email (trim/lowercase/validate), phone (strip formatting, keep leading `+`, require 5–20 digits) and subject values (trim/remove spaces, lowercase email subjects, preserve case for `user:<id>` subjects). At least one of `display`, `verifiedSubject` or `channels` is required. Intake and activity recording rescore the contact's leads against enabled scoring rules.
  - Verified subject links resolve first: a single canonical active/candidate match attaches the activity to that contact, adds deduplicated channels and returns `resolution:"verified"` (`200`). Unmatched contacts are created `active` with an initial lead in the default stage and outbox `crm.contact.created` (`201`, `resolution:"created"`).
  - Unverified channel matches create a **separate** `candidate` contact with its own channels, activity and lead and open a `crm_review` (`duplicate_candidate` for one candidate, `ambiguous_channel` for multiple or conflicting verified subjects); nothing is merged automatically. The response returns `resolution:"candidate"`, `reviewId` and `candidateCount`.
  - Activities are deduplicated globally by `sourceKey` (`crm_activity_source_key_unique`). Replaying a source key returns `resolution:"replayed"` and resolves the activity's current canonical contact after merges; no second activity, lead, review or consent change is created. Client-supplied activity times are clamped to the server clock.
- **Public enquiry:** `POST /api/v1/public/enquiries` (unauthenticated) accepts only optional `display`, `email`/`phone` channels (no subject or verified claims), optional `source` and `activity:{sourceKey,kind?,summary?}`. It runs the same intake path with public actor attribution, but responds only `{status:"recorded"|"candidate", replayed, reviewQueued}`; it never discloses an existing contact, channel value or candidate count. Duplicate submissions are replayed by `sourceKey`.

## Searching, timeline, notes and pipeline

- `GET /api/v1/contacts?q=` (session + `crm.manage`) lists non-merged contacts with their channels, scoped to the caller's accessible contacts; `q` (max 100 chars) searches display names and normalized channel values, so a merged alias's channel finds the canonical contact. Merged rows are hidden; opening a merged id resolves through `mergedIntoId` to the canonical contact.
- `GET /api/v1/contacts/{id}` returns `{contact, channels, leads, activities, notes}` in timeline order and `403 FORBIDDEN` when the caller cannot access that contact. Private notes (`visibility:"private"`) are returned only to their author; team notes are visible to staff with access to the contact.
- `POST /api/v1/contacts/{id}/notes` body `{body, visibility:"team"|"private"}` saves a note, requires contact access and audits `crm.note_created` with ids/visibility only (never note text).
- `GET /api/v1/crm/pipeline` returns stages ordered by pipeline/position with only the leads visible to the caller (default seeded stage `default`/`New`).
- `GET /api/v1/crm/reviews?status=open|resolved|dismissed` lists duplicate reviews. `POST /api/v1/crm/reviews/{id}/resolve` body `{status:"resolved"|"dismissed"}` closes an open review (same-status retry is idempotent; conflicting repeat returns `409 CRM_REVIEW_CONFLICT`; missing `404 CRM_REVIEW_NOT_FOUND`) and audits `crm.review_resolved`.

## Configurable stages and lead assignment

- `GET/POST /api/v1/crm/stages`, `PUT/DELETE /api/v1/crm/stages/{id}` require `crm.manage` at `installation` scope. Create takes `{pipeline?, label, position?}` (pipeline defaults to `default`, position appends after the pipeline's last stage); labels are unique case-insensitively and positions unique per pipeline (`409 CRM_STAGE_CONFLICT`). Update takes optional `{label?, position?}` with the same conflict checks; missing stages return `404 CRM_STAGE_NOT_FOUND`. `DELETE` refuses stages with leads (`409 CRM_STAGE_IN_USE`) and deletes empty stages. Audits `crm.stage_created`/`crm.stage_updated`/`crm.stage_deleted` with ids, pipeline, position, changed field names and revision only.
- `POST /api/v1/crm/leads/{id}/stage` body `{stageId}` moves a lead to a configured stage and audits `crm.lead_stage_changed`; missing lead/stage return `404 CRM_LEAD_NOT_FOUND`/`404 CRM_STAGE_NOT_FOUND`.
- `POST /api/v1/crm/leads/{id}/assign` body `{assignedUserId: string | null}` assigns or unassigns the lead and sets the contact's `ownerUserId` to the same value in one transaction, auditing `crm.lead_assigned` with ids and revisions only. User ids must reference an existing user (`400 INVALID_REQUEST`).

## Lead scoring rules

- `GET/POST /api/v1/crm/score-rules`, `PUT/DELETE /api/v1/crm/score-rules/{id}` require installation-scope `crm.manage`. Rules specify `label` (unique case-insensitively, `409 CRM_SCORE_RULE_CONFLICT`), `metric` (`activity_count`, `channel_count`, `source`, `activity_kind`), `comparator` (`gte`, `eq`, `contains`), `value`, `points` (0–1000) and default `enabled:true`.
  - Count metrics require non-negative integer values and only `gte`/`eq`; text metrics require non-empty values and only `eq`/`contains`. Invalid combinations return `400 INVALID_REQUEST`.
  - Enabled matching rules sum their points into each lead's `score`. Creating, updating or deleting a rule recalculates all lead scores in the same transaction and returns `rescoredLeadCount`; per-contact rescoring also runs after staff/public intake and activity recording. Missing rules return `404 CRM_SCORE_RULE_NOT_FOUND`. Audits record ids, metric/comparator/points/enabled, rescored counts and revisions only.

## Dynamic segments

- `GET/POST /api/v1/crm/segments`, `PUT/DELETE /api/v1/crm/segments/{id}` and `GET /api/v1/crm/segments/{id}/members` evaluate membership live from current contacts, channels, activities, leads and stage configuration; no member rows are stored. `POST`/`PUT`/`DELETE` require installation-scope `crm.manage` (labels unique, `409 CRM_SEGMENT_CONFLICT`; missing `404 CRM_SEGMENT_NOT_FOUND`), with validation that referenced `stageId` and `assignedUserId` exist.
- Rules accept at least one of `stageId`, `pipeline`, `minScore`, `maxScore`, `source`, `channelKind`, `activityKind` or `assignedUserId`; `minScore <= maxScore`. Segment list/member reads accept installation-scope or `assigned`-scope `crm.manage` and count/return only members the caller may access. Audits record ids, rule key names and revisions only.

## Restricted staff visibility

- Installation scope (`crm.manage` at `installation`) retains full CRM access. Delegated roles can grant `crm.manage` at `assigned` scope with grant `scopeKey:"assigned"`; resource checks treat the contact owner (`ownerUserId`) and lead `assignedUserId` as the assignment. Such staff only list, search, open, note, view pipeline and evaluate segment members for contacts/leads assigned to them; other detail/note calls return `403 FORBIDDEN`. Reassignment changes both lead and contact ownership atomically so the former restricted assignee immediately loses list, pipeline and detail visibility while the new assignee gains it. Private notes remain visible only to their author for all scopes.

## Merge, consent preservation and reversal

- `POST /api/v1/contacts/{id}/merge` body `{sourceId, sourceVersion, choices}` requires `crm.manage` and two non-merged contacts. Both contacts are locked in sorted id order; the source revision must match (`409 CRM_MERGE_CONFLICT` otherwise) and missing contacts return `404 CRM_CONTACT_NOT_FOUND`. The merge keeps aliases/source attribution: all source channels, activities, leads and notes move to the canonical contact, fields merge (`source` then `canonical`), display defaults to canonical unless `choices.display === "source"`, and the source becomes `state:"merged"` with `mergedIntoId` pointing at the canonical contact.
- Consent preservation (M52 integration): when either contact carries a verified `subject` channel whose explicit current privacy decision is `denied` for a purpose/channel and the canonical subject is currently `granted`, the canonical preference is rewritten to `denied` with source `crm.merge`, appending a `consent.changed` consent decision, audit and outbox event. A missing preference is default denied and does not rewrite a grant.
- The merge writes a `crm_merge` row with a reversible mapping (moved ids, previous contact state/display/fields/revisions, subjects and consent adjustment count), audits `crm.contact_merged` with ids/counts only and emits outbox `contact.merged` v1 `{sourceId, canonicalId, mergeId}` on the canonical `crm_contact` stream.
- `POST /api/v1/contacts/merges/{mergeId}/reverse` restores the previous canonical display/fields and source display/fields/state, moves mapped channels/activities/leads/notes back, marks the merge reversed, audits `crm.contact_merge_reversed` and emits `contact.merge_reversed`. Reversal is refused with `409 CRM_MERGE_CONFLICT` if either contact changed since the merge or the merge was already reversed (`404 CRM_MERGE_NOT_FOUND` if missing). Consent changes stay restrictive after reversal—withdrawn consent is never revived by undoing a merge.

## Follow-up task completion (M39 integration)

- Completing an M39 task targets a CRM contact and writes one `crm_activity` with `kind:"task.completed"` and `sourceKey:"task.completed:<taskId>"` inside the task transaction. Replays do not duplicate the activity; lead scores recalculate when the activity is new, and merging the target contact moves the activity to the canonical timeline while the completed task history stays preserved.

## UI and limits

- `/admin/crm` (linked from `/` and `/account`) provides contact search, enquiry recording with source key, contact timeline/channels/leads, team/private notes, merge/reverse controls, pipeline list, stage create/edit/delete, lead stage/assignment controls, scoring-rule management, dynamic segment create/delete/member preview and open duplicate review dismissal with explicit empty/error/status states.
- Audit changes record ids, counts, states and safe configuration keys only; names, channel values, note text, segment/rule labels and activity summaries never enter audit rows.
- **Open:** M16.C (multi-channel import/export, tags, custom fields, bulk preview and per-row outcomes), merge diff preview UI, tags/filters and form-module webhook triggers, rich browser/Playwright interaction evidence, independent verifier/protected CI and remaining P1 B/C/P2–P8 increments.

**Verification:** `bun run verify:m16a` and `bun run verify:m16b` run local production-build SQLite + PostgreSQL 19.0 checks; see `specs/testing/evidence/M16A.md` and `specs/testing/evidence/M16B.md`.
