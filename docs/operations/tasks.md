# Tasks and follow-up reminders (M39.A)

`tasks.assign` is an owner bootstrap ability (the owner role now has 28 explicit rules; delegable at installation scope). Migration `0051_tasks` (schema level 52) adds `task` and immutable `task_change`.

## Records and state

- `task` stores `id`, `title`, `assignee_user_id`, `target` (currently a CRM contact ID), optional `due_at`, `priority` 1–5 (default 3), `state` (`open|in_progress|done|cancelled`), unique `source_key`, `reminder_generation` (starts at 1) and `revision`. `task_change` stores monotonic per-task `seq`, actor, kind, reason and a JSON change snapshot; history is never overwritten.
- Shared `@sbp/core` `tasks.ts` owns the allowed transitions: `open ↔ in_progress`, `open|in_progress → done|cancelled`, and `done|cancelled → open` (reopen). Repeating the same target state is an idempotent no-op; other transitions return `409 TASK_STATE_CONFLICT`.
- Completing a task writes one CRM activity (`kind:"task.completed"`, `sourceKey:"task.completed:<taskId>"`) onto the target contact inside the same transaction and recalculates lead scores if the activity was newly created. Replays and repeated completion calls never duplicate the timeline entry. Completed tasks and their change history remain readable if the target contact is later merged; the task row is not deleted.

## API and access

- All task routes require a session and `tasks.assign` at installation scope; missing ability → `403 FORBIDDEN`.
- A task target must be an existing non-merged CRM contact. The caller must be able to read the target contact under M16 CRM access rules (`installation` or assigned/restricted scope); otherwise creation returns `403 FORBIDDEN` or detail returns `404 TASK_NOT_FOUND` so inaccessible targets do not leak. Missing target → `404 TASK_TARGET_NOT_FOUND`.
- The assignee must be an existing user with `tasks.assign` **and** read access to the target contact. Assigning to a user outside that scope returns `403 TASK_ASSIGNEE_FORBIDDEN`.
- `POST /api/v1/tasks` body `{title, assigneeUserId, target, dueAt?, priority?, sourceKey, reason?}` returns `201 {task}`; replaying the same `sourceKey` returns `200` with the existing task and creates no duplicate change, job or event. Audits `task.created` (ids/counts only, never title or target display) and emits outbox `task.assigned` v1 `{taskId, version}` on aggregate `task:<taskId>`.
- `GET /api/v1/tasks?assignee=me|all|<userId>&state=&overdue=true|false&target=` returns visible tasks and server `now`; each task view includes derived `overdue` (state `open` or `in_progress` with `dueAt < now`). `GET /api/v1/tasks/:id` returns `{task, changes}` in sequence order.
- `PUT /api/v1/tasks/:id/assignment` body `{userId, dueAt?, reason?}` returns `{version, task}`. Reassignment/due changes increment `reminderGeneration` and `revision`, append a `task_change` row, audit `task.assigned` and emit outbox `task.assigned` with the new revision. Terminal tasks must be reopened before reassignment (`409 TASK_STATE_CONFLICT`).
- `POST /api/v1/tasks/:id/state` body `{state, reason?}` returns `{version, task}`. Entering `done`/`cancelled` and reopening invalidate previous reminders by incrementing `reminderGeneration`; reopening an active due task schedules a fresh reminder. Audits `task.state_changed` with ids/states/revision only.

## Reminders

- Due tasks enqueue durable `task.remind` jobs with dedupe key `task.remind:<taskId>:g<generation>` at `dueAt` and payload `{taskId, generation}`.
- Worker `finalizeTaskReminder` re-checks, at execution time: the task still exists, generation matches, state is `open`/`in_progress`, `dueAt <= now`, assignee exists, assignee still has `tasks.assign`, target contact is not merged and assignee can still access the target. Stale/reassigned/completed/cancelled jobs complete without sending anything.
- When still valid, the worker creates an in-app `task.reminder` notice for only the current assignee via `notifications.createForRecipient` (idempotent on `task.reminder:<taskId>:g<generation>`, target `/admin/tasks?task=<taskId>`), emits `notice.created` outbox and audits `task.reminder_sent` with task/assignee/generation/notice IDs only. Because old-generation jobs are skipped, a reassigned task's reminder never reaches the former assignee.

## UI

- `/admin/tasks` (linked from `/` and `/account`) shows My work vs Team filters, state and overdue filters, a board grouped by state, local due times, overdue markers, target links to `/admin/crm?contact=<target>` (the CRM page opens that contact), create/reassign forms with reason, state actions (start/complete/cancel/reopen) and task change history. SSR shell/API are verified locally; browser automation remains unavailable.
- **Open:** M39.B recurring follow-ups/escalations, M39.C workflow-step task creation, richer accessibility/browser interaction evidence, independent verifier/protected CI and remaining increments.
