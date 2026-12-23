# Service orders (M35.A)

`orders.advance` is an owner bootstrap ability (owner role now has 42 explicit rules; delegable at installation scope). Migration `0071_orders` (schema level 72) adds `service_order`, `service_order_milestone`, `order_progress_fact` and `order_history`, and adds nullable `quote.created_by_user_id` so quote-accepted orders are assigned to the quote author.

## Creation and frozen agreement

- `POST /api/v1/orders` body `{sourceKey, contactId, assignedUserId, agreement?, checklistId?, milestones?:[{title,dueAt?,customerVisible?,required?}]}` requires session + `orders.advance`. `sourceKey` is unique and replaying the same contact/assignee returns the existing order (`200`); reusing it for a different contact/assignee fails `409 ORDER_SOURCE_CONFLICT`. Contact, assignee and optional document checklist must belong to the contact (`ORDER_CHECKLIST_INVALID`). Created orders start `planned` with ordered milestones (default `Delivery` if omitted for direct orders), history entry `created`, and redacted audit `order.created`.
- Accepting an M34 quote in the same transaction creates exactly one order with `sourceKey:"quote:<quoteId>:<revisionId>"`, assigned to the quote creator (fallback to contact owner), with the frozen quote agreement snapshot (`quoteId`, `revisionId`, number, digest, currency, total, terms, lines), a default required customer-visible `Kickoff` milestone, history and audit. Quote decision replay cannot duplicate it.

## Delivery, milestones, notes and portal projection

- `GET /api/v1/orders?contactId=&state=` and `GET /api/v1/orders/:id` return agreement snapshots, milestones, progress facts (including private staff notes), history and a `portalPreview` customer projection.
- `POST /api/v1/orders/:id/milestones/:milestoneId/complete` marks a milestone complete once (replay idempotent), bumps order version, appends milestone history and audits `order.milestone_completed` redacted (ids/position only; titles stay out of audit).
- `POST /api/v1/orders/:id/progress` body `{summary, public?}` appends a sequenced progress fact, bumps version, appends history and audits `order.progress_recorded` with ids/seq/public only. Private (`public:false`) notes stay in staff views and never enter the portal projection.
- `POST /api/v1/orders/:id/transitions` body `{target,reason?}` enforces `planned→active|waiting|cancelled`, `active→waiting|completed|cancelled`, `waiting→active|completed|cancelled`, `completed→active` (reopen) and `cancelled→planned` (reopen). Reopening requires a non-empty reason (`400 ORDER_REASON_REQUIRED`) and preserves prior history/milestone completion while recording `reopened`. Completing checks every required milestone first (`409 ORDER_MILESTONE_INCOMPLETE` naming the incomplete milestone) and then the optional document checklist (`409 ORDER_DOCUMENTS_INCOMPLETE`). Successful transitions increment order version, append history and audit `order.transitioned` (ids/states/version/flags only); completing also emits outbox `order.completed` v1 `{orderId, version}` on aggregate `order:<id>`.
- `GET /api/v1/portal/orders` and `GET /api/v1/portal/orders/:id` require portal session + `portal.self` + verified link. They expose only linked-contact orders, customer-visible milestones and public progress facts; other customers and private notes/milestones are hidden (`404 ORDER_NOT_FOUND` / omitted).

## UI and limits

- `/admin/orders` (linked from `/` and `/account`) creates direct orders, completes milestones, transitions/reopens with reasons, displays history/private notes/customer preview. `/portal/orders` (linked from `/portal`) shows customer-visible milestones and public progress only.
- Verification: `bun run verify:m35a` runs SQLite + PostgreSQL 19.0 production scenarios. M35.B assignment/follow-ups/document blockers, M35.C invoices/refunds, browser automation, independent verification/protected CI and remaining increments remain open.
