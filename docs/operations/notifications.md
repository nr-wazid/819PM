# Notifications (M56.A)

In-app staff notices are persisted per recipient and survive reconnects/polling; no external channel is required.

- Open `/notices` (linked from `/` and `/account`). It shows the unread count, all/unread filter, ordered inbox (unread first then newest), source/kind/severity/timestamps, a "Mark read" button per unread notice and a permitted next-action link only when the recipient still has access. The page polls every 10 s so a second device sees read counts settle and missed notices recover.
- `GET /api/v1/notices?state=all|unread&kind=` requires a session and returns own notices + unread count. Each notice rechecks the recipient's current policy ability for its kind (`health.incident` → `health.inspect`, `job.exhausted` → `jobs.operate`); if permission was removed, `target` is `null` and `accessible:false` while history remains.
- `POST /api/v1/notices/{id}/read {}` marks only the caller's own notice read (idempotent; returns `{readAt}`). Another user's notice id returns `404 NOT_FOUND` and changes nothing.
- Fan-out: `worker` job kind `notice.event` calls idempotent `notifications.fanOut` by `sourceKey`: eligible recipients are users with a grant whose role explicitly has the notice kind's ability at `installation` scope; unique `(recipient, sourceKey)` ensures duplicate event delivery creates one notice per entitled recipient and emits `notice.created` outbox `{noticeId}` per created notice. Unknown/ineligible users receive none. Mandatory kinds (health incidents) are not mutable via preference; `notice_preference` table exists for future optional kinds.
- Targeted notices: `notifications.createForRecipient` inserts a single recipient notice idempotently on `(recipient, sourceKey)`, emits `notice.created` only when a row is created and is used by M39 task reminders (`kind:"task.reminder"`, required ability `tasks.assign`).
- Escalation notices: M39.B `task.escalate` jobs call `notifications.fanOut` with `kind:"task.escalation"` (required ability `tasks.assign`, severity `critical`, source key `task.escalation:<taskId>:g<generation>`) so every installation-scope `tasks.assign` user receives one escalation notice when an open task remains overdue past its threshold; `notice.created` outbox rows are emitted per created notice.
- Form submission notices: M10.A `notification` form actions enqueue `notice.event` jobs (`kind:"form.submission"`, required ability `forms.manage`, source key `form.submission:<submissionId>`, target `/admin/forms?submission=<submissionId>`); after commit the worker creates one notice per `forms.manage` user with `notice.created` outbox rows.
- M57 health detail enqueues `notice.event` jobs when a check has an open or recovered incident; M55 exhausted jobs emit `job.exhausted` outbox events (notice consumer wiring for `job.exhausted` remains open).

## Limits

M56.C digests/channel preferences, SSE invalidation hints, and Playwright browser automation remain open. UI verified via SSR/build/API.

## Business alerts (M56.B)

`business.new_lead` (`crm.manage`) and `business.appointment_changed` (`booking.confirm`) fan out directly through notice fan-out in the source transaction; `business.task_due` (`tasks.assign`) fans out from the task reminder worker only when the task is actually due, open/in-progress and its current reminder generation matches. Deterministic source keys are `business.new_lead:<leadId>`, `business.task_due:<taskId>:<dueAt>` and `business.appointment_changed:booking:<id>:<action/status>:<revision>`. Notice uniqueness `(recipient_user_id, source_key)` keeps replay/worker rerun counts stable; `notice.created` is emitted once per created notice; targets deep-link to CRM, tasks and bookings and `/notices` hides inaccessible targets. Creating or reassigning a task does not create a due alert before it is due.
