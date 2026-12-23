# Background jobs administration (M55.A)

The durable database queue from K03 is exposed to authorized operators at `/admin/jobs` (linked from `/` and `/account`) and via the API. Both require a session with `jobs.operate` at scope `installation` (owner has it).

- `GET /api/v1/jobs?state=` returns jobs ordered by most recently updated, with kind, dedupe key, due time, priority, state (`pending|leased|completed|failed|cancelled`), lease expiry, fence, attempt count, trace, timestamps, attempt rows (number/start/end/result) and `retryable` (`state === "failed"`). Payloads are omitted from the response; diagnostics are safe metadata only.
- `POST /api/v1/jobs/{id}/retry` body `{expectedAttempt}` retries the **same durable job/effect** (same id, dedupe key, payload and trace) after an operator has addressed the cause. It only accepts `failed` jobs and rejects stale attempt numbers (`409 STALE_ATTEMPT`), non-failed jobs (`409 JOB_NOT_RETRYABLE`) and unknown jobs (`404 JOB_NOT_FOUND`). The job returns to `pending`, due immediately, keeping attempt history; the next worker claim increments fence/attempt. Each operator retry appends audit `job.retry` with the trace id. It never creates a second job or new business operation.
- When a job fails permanently (failure path exhausted its automatic attempts, or an export job is denied at finalization after revocation), the worker marks it `failed` and enqueues outbox `job.exhausted` `{jobId, kind}` on that job stream. Retry of the failed job resumes the same effect; it does not auto-retry after an exhausted operator attempt without another operator decision.
- Worker lease expiry/fence behavior: an expired lease can be reclaimed with a higher fence; the old worker's finalization returns `lease_lost` and writes no probe/audit/outbox effect.

## Cancellation, timeouts and concurrency caps (M55.B)

- `POST /api/v1/jobs/{id}/cancel` body `{}` or `{expectedAttempt?}` requires `jobs.operate` at `installation`. Pending, leased or permanently failed jobs become `cancelled`; completed/cancelled jobs return `409 JOB_NOT_CANCELLABLE`, mismatched `expectedAttempt` returns `409 STALE_ATTEMPT`, unknown ids `404 JOB_NOT_FOUND`. Cancelling a leased job closes its open attempt as `cancelled`; the worker's later finalization sees the lease is gone (`lease_lost`) and writes no business effect. Every cancellation appends `job.cancelled` audit and is visible in `GET /api/v1/jobs`.
- `timeoutMs` (optional positive integer on a job or schedule) bounds work from claim time (`updatedAt` at claim). Every job finalizer checks the timeout inside the locked transaction before writing effects; an expired attempt is marked `timeout`, retried with bounded backoff while attempts remain, or marked `failed` with `job.exhausted` when exhausted, and appends `job.timeout` audit without business effect.
- `concurrencyKey` + `concurrencyLimit` (both-or-neither positive settings) cap simultaneous leased jobs sharing the key. `claimNextDue` counts only active leases (`lease_until > now`, excluding the candidate) and leaves excess due jobs `pending`; PostgreSQL serializes claims per concurrency key with transaction advisory locks. Completed, failed, cancelled or expired leases free capacity; `/admin/jobs` shows timeouts/caps and offers Cancel controls for cancellable jobs.
- `GET /api/v1/jobs` exposes `timeoutMs`, `concurrencyKey`, `concurrencyLimit` and `cancellable`; attempts include `timeout`/`cancelled` results. `POST /api/v1/jobs/{id}/retry` remains only for failed non-cancelled jobs and resumes the same effect.

## Recurring schedules (M55.B)

`Schedule` records (table `job_schedule`) are owned by the worker/queue and require `jobs.operate` at `installation` for management:

- `POST /api/v1/schedules` body `{name, kind, rule, zone, payload?, priority?, catchUpPolicy, enabled?, timeoutMs?, concurrencyKey?, concurrencyLimit?}`. `rule` is `{type:"interval", everyMs}` or `{type:"daily", hour, minute}`; `zone` must be an IANA time zone; `catchUpPolicy` is `skip` or `run_once`. The server computes the first `nextAt` strictly after now (interval cadence or local wall-clock time in the zone), stores the schedule, and appends `schedule.created` audit. Duplicate names return `409 SCHEDULE_EXISTS`; invalid rules/zones return `400 INVALID_REQUEST`.
- `GET /api/v1/schedules` returns schedules with rule, zone, payload, nextAt, enabled, timeout/cap settings, last tick/job and revision. `POST /api/v1/schedules/{id}/cancel` disables the schedule idempotently, appends `schedule.cancelled` audit on change, returns `404 SCHEDULE_NOT_FOUND` for unknown ids, and prevents any future materialization.
- Each worker poll (`runDueJobsOnce` / CLI) materializes due enabled schedules transactionally before claiming jobs. A due schedule locks its row, computes the next occurrence after the current time, and:
  - `skip`: creates **no** job for missed occurrences, advances `nextAt` to the next future occurrence, clears `lastJobId`, and audits `schedule.tick {policy:"skip", enqueued:false, occurrenceAt, nextAt}`.
  - `run_once`: creates exactly one job for the missed occurrence keyed by `dedupeKey = "schedule:{scheduleId}:{occurrenceAt}"`, copies priority/payload/timeout/concurrency settings, sets `dueAt = occurrenceAt`, advances `nextAt`, records `lastJobId`, and audits `schedule.tick {policy:"run_once", enqueued:true, occurrenceAt, nextAt, jobId}`. Multiple missed occurrences collapse into this one occurrence job per the recorded catch-up policy.
- `/admin/jobs` lists recurring schedules with their next occurrence and offers Cancel schedule; schedule and job cancellation state survives worker restarts.

## Limits

- External queue adapters (BullMQ/Redis, Cloudflare Queues) are M55.C. Browser automation (Playwright) of `/admin/jobs` and live schedule push remain pending; schedules materialize on worker polls rather than an external clock trigger.
