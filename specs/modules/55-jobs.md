# M55 · Background jobs

**[P1 · Foundation](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M55.A

A scheduled operation runs after a process restart even if no visitor returns.

Requires [M53.A](./53-security.md) · [M54.A](./54-modules.md). Shared logic uses [E05 Scheduling](../engines/README.md#e05-scheduling) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Job(kind:str, dedupeKey:str U, due:ts, priority:int, state:enum, leaseUntil?:ts, fence:int, attempt:int, payload:json, I(state,due))`
- `Attempt(job:@Job, number:int, start:ts, end?:ts, result:str, U(job,number))`
- `Schedule(rule:json, zone:zone, nextAt:ts, enabled:bool)`

## Rules and state changes

Persist work before acknowledgement. Claim a bounded batch in priority, due time and ID order. Increment the fence on lease acquisition. Only the current lease may finalize. Retry transient failures with bounded backoff. Preserve exhausted work for inspection. A schedule occurrence has one key.

## Interaction

Show queued, running, delayed, failed and cancelled jobs with attempt times and safe diagnostics. Separate retry of the same effect from an explicit new business operation.

## Boundary

- Required ability  `jobs.operate`
- [Operation](../api/README.md)  `POST /jobs/{id}/retry {expectedAttempt} → {jobId,state}`
- [Event](../api/events.md)  `job.exhausted.v1(jobId,kind)`
- The database is the source of due work. External queues can wake consumers using the job ID.

## Acceptance evidence

Also run [the M55 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M55-1** Stop a worker before a due time and restart after it. One persisted effect appears.
- **M55-2** An old lease cannot acknowledge over a newer attempt.
- **M55-3** A permanent failure stops retrying and an authorized operator can resolve it.

## Further increments

- **M55.B** Add recurring schedules, cancellation, timeouts and concurrency caps. A missed recurrence follows its recorded catch-up policy.
- **M55.C** Run the same crash and duplicate-delivery suite against BullMQ and Cloudflare Queues.
