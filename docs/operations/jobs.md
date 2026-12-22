# Background jobs administration (M55.A)

The durable database queue from K03 is exposed to authorized operators at `/admin/jobs` (linked from `/` and `/account`) and via the API. Both require a session with `jobs.operate` at scope `installation` (owner has it).

- `GET /api/v1/jobs?state=` returns jobs ordered by most recently updated, with kind, dedupe key, due time, priority, state (`pending|leased|completed|failed|cancelled`), lease expiry, fence, attempt count, trace, timestamps, attempt rows (number/start/end/result) and `retryable` (`state === "failed"`). Payloads are omitted from the response; diagnostics are safe metadata only.
- `POST /api/v1/jobs/{id}/retry` body `{expectedAttempt}` retries the **same durable job/effect** (same id, dedupe key, payload and trace) after an operator has addressed the cause. It only accepts `failed` jobs and rejects stale attempt numbers (`409 STALE_ATTEMPT`), non-failed jobs (`409 JOB_NOT_RETRYABLE`) and unknown jobs (`404 JOB_NOT_FOUND`). The job returns to `pending`, due immediately, keeping attempt history; the next worker claim increments fence/attempt. Each operator retry appends audit `job.retry` with the trace id. It never creates a second job or new business operation.
- When a job fails permanently (failure path exhausted its automatic attempts, or an export job is denied at finalization after revocation), the worker marks it `failed` and enqueues outbox `job.exhausted` `{jobId, kind}` on that job stream. Retry of the failed job resumes the same effect; it does not auto-retry after an exhausted operator attempt without another operator decision.
- Worker lease expiry/fence behavior: an expired lease can be reclaimed with a higher fence; the old worker's finalization returns `lease_lost` and writes no probe/audit/outbox effect.

## Limits

- No cancel/timeout/cap controls yet (M55.B). Recurring `Schedule` records and catch-up policy are M55.B; M55.A covers one-shot durable jobs and operator retry.
- External queue adapters (BullMQ/Redis, Cloudflare Queues) are M55.C. Browser automation (Playwright) of `/admin/jobs` remains pending.
