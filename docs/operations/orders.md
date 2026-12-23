# Service orders (M35.A + M35.B)

M35.A provides quote-accepted and staff-authorized direct orders with milestones, required-document gates, reopening history, private/public progress projection and `order.completed` outbox events. M35.B adds staff assignment, follow-ups linked to M39 tasks, and document readiness blockers.

## Staff assignment

- `POST /api/v1/orders/:id/assign` (session + `orders.advance`) body `{assigneeUserId,reason?}` locks the order, verifies the user exists, updates `assigned_user_id`, increments order version, appends an immutable `order_assignment` row and audits `order.assigned`. Re-assigning the same user is an idempotent no-op with no extra row/audit. Order responses expose `assignments` with from/to users, optional reason, actor and timestamp.

## Follow-ups and linked tasks

- `POST /api/v1/orders/:id/follow-ups` (session + `orders.advance`) body `{sourceKey,title,assigneeUserId,dueAt?,priority?,reason?}` rejects cancelled orders (`ORDER_FOLLOW_UP_STATE_INVALID`), replays an identical `sourceKey` without duplication, verifies the assignee exists, and creates both an `order_follow_up` row and a linked M39 task (`sourceKey order_follow_up:<followUpId>`, target the order contact) in one transaction. The M39 reminder job is scheduled, `task.assigned` is emitted, and both `task.created` and `order.follow_up_created` are audited. `sourceKey` conflicts fail `409 ORDER_FOLLOW_UP_SOURCE_CONFLICT`.
- `POST /api/v1/orders/:id/follow-ups/:followUpId/complete` marks the follow-up done, closes its linked task to `done` (auditing `task.state_changed` when changed) and audits `order.follow_up_completed`; repeated completion is a replay. Follow-ups remain internal staff data and are not included in the portal order projection.

## Document readiness

- Every order view includes `documentReadiness` `{ready,checklistState,requiredTotal,acceptedRequired,blockers}` computed from the order's live checklist items. Missing checklists keep readiness open; required items not in `accepted` appear as blockers with item label and current state (`requested`, `quarantined`, `ready_for_review`, `needs_changes`). When a required document is rejected (`needs_changes`) and a replacement version is accepted, the next order read removes that blocker and readiness updates; completed order transitions still enforce the same checklist gate.

## UI and limits

- `/admin/orders` displays document readiness and blockers, current assignee with assignment history/reassign controls, follow-up list with completion actions, and a follow-up form creating the linked task; all actions preserve order identity and show errors/status.
- Verification: `bun run verify:m35b` covers local production SQLite and PostgreSQL 19.0. Dedicated assignment notifications, bulk reassignment, follow-up cancellation/reassignment, document deadline escalation, browser automation and independent/protected CI evidence remain open.
