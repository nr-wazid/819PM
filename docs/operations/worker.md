# Health worker (K03)

The K03 worker processes durable database jobs for the installation. It is the first worker task; the detailed job administration UI and external queue adapters arrive with M55.

## Schedule a health check

Health check jobs require an installed database (`bun run db:setup` or K02/K03 migrations plus an installation row). A job is due immediately when `--due-at=0` or after a delay:

```sh
# SQLite
bun scripts/schedule-health-check.ts --dialect=sqlite --path=data/service_platform.sqlite --due-at=0 --dedupe-key=health:manual:sqlite-1

# PostgreSQL
DATABASE_URL=postgres://postgres:postgres@localhost:5432/service_platform \
  bun scripts/schedule-health-check.ts --dialect=postgres --due-at=0 --dedupe-key=health:manual:pg-1
```

Enqueue is idempotent by `dedupeKey`: repeating a key returns the existing job instead of creating another. A job has a durable `due_at`; workers never dispatch it early. A trace ID is stored on the job (pass `--trace=<id>` to choose one) and copied to the health audit record and structured logs.

## Run a worker

Separate process mode (default CLI mode) polls the database, claims due work with a lease, executes it, and finalizes under the fence:

```sh
# Once (useful for cron/operators and verification)
DATABASE_URL=postgres://postgres:postgres@localhost:5432/service_platform \
  bun apps/worker/src/cli.ts --dialect=postgres --worker-id=w-1 --once

bun apps/worker/src/cli.ts --dialect=sqlite --path=data/service_platform.sqlite --worker-id=w-1 --once

# Continuous polling (default; stop with SIGTERM/SIGINT)
DATABASE_URL=postgres://postgres:postgres@localhost:5432/service_platform \
  bun apps/worker/src/cli.ts --dialect=postgres --poll-ms=1000 --lease-ms=30000
```

Local (in-process) mode calls `runDueJobsOnce(database, { workerId, mode: "local", logger, ... })` inside the host process; it uses the same claim/lease/fence/finalize code and persists to the same tables. The web process does not start it automatically yet; M55 wiring will compose the mode selected by configuration. Options: `--lease-ms` (default 30000), `--batch-size` (default 10), `--poll-ms` (default 1000).

## What a successful health check writes

In one business transaction after the handler result is ready, the worker:

1. Locks/checks the job is still `leased` with the same `fence` and an unexpired `lease_until`. An expired or reclaimed lease returns `lease_lost` and writes nothing.
2. Inserts one `probe` row (`key`, `observed_at`, `latency_ms`, `state` ok/degraded/failed, `detail_code`).
3. Marks the job `completed` (clearing its lease), finishes the `job_attempt` row with `ok`, and appends an `audit` row (`action: health.check`, `trace` equal to the job trace, `change` containing `jobId`, `probeId`, `state`, `detailCode`, `latencyMs`, `mode`).

Structured JSON logs (pino) include `trace`, `jobId`, `probeId`, `workerId`, `mode`, and event names such as `job.claimed`, `job.completed`, `job.lease_lost`, `worker.poll`. Raw customer content and secrets are not logged.

Failed handlers finish the attempt with `error`, append a failure audit row, and reschedule the job with a bounded backoff while attempts remain; after the attempt cap the job remains `failed` for inspection. Retry/delivery semantics for external providers and the full M55 job UI are not implemented in K03.


## Webhook delivery worker requirements (M49.B / M55.B)

The worker also processes `integration.webhook` jobs (signed outbound subscriptions) and materializes recurring `job_schedule` records on each poll. Set `BETTER_AUTH_SECRET` in the worker environment to the same value as the web server so outbound subscription signing secrets can be decrypted; if the secret is missing/undecryptable, the delivery is recorded as `blocked` rather than sent. The worker never logs or stores provider response bodies or signing secrets.


## External queue wake adapters (M55.C)

`apps/worker/src/queue-adapters.ts` provides BullMQ (Redis) and Cloudflare Queues (Miniflare local emulator) wake adapters, and `queue-suite.ts` provides the shared duplicate-delivery/crashed-lease test suite. The DB job table stays authoritative: wake payloads carry only `{jobId, trace}` and consumers call the same `runDueJobsOnce`/finalization path with lease/fence checks. Set `M55C_REDIS_URL` (default `redis://127.0.0.1:6379`) for verification. Deployed Cloudflare Queues credentials/remote qualification remain open.

## Module-bound jobs and stale worker cutoff (M54.B)

Jobs may carry `requiredModule` (durable `job.module_key`/`job.module_generation`). Pending jobs whose module is not active are skipped by `claimNextDue` and keep their attempt count. A claimed job records the active module generation; before completing a module-owned handler (currently `export`), the worker rechecks the activation. If the module became inactive or its generation changed (for example after a disable/re-enable replacement), the worker releases the lease back to pending (`job_attempt.result = 'module_paused'`, fence advanced) and audits `job.module_paused` with IDs/generations only. The summary exposes a `paused` count. Re-enabled modules let a fresh worker claim and complete the job at the new generation; expired attempts and lease fences continue to enforce stale-lease rejection.

## Scheduled site jobs (M01.B)

`site.schedule` jobs carry `{scheduleId}` and run in `apps/worker/src/site-schedule.ts`. They activate a prepared `ready` release only when the live generation/release still matches the schedule base; otherwise they mark the schedule `missed` (`base_changed`), audit/outbox the miss and complete without changing live. Applied/failed outcomes update `site_schedule`, audit, outbox and attempt results atomically. `WorkerRunOptions.appUrl` (populated from `APP_URL` in the CLI) supports setup-completion checks during scheduled activation.


## Restored database isolation (M58.A)

Before scheduling or claiming jobs, `runDueJobsOnce` reads the singleton `recovery_gate`. A restored target DB is written with `isolated=true` and the verifying `restoreId`; while isolated the worker logs `worker.isolated` and returns `{isolated:true, scheduled:0, claimed:0, completed:0, ...}` without claiming pending/leased work or sending external deliveries. The explicit cutover checklist in `POST /api/v1/restores/:id/cutover` clears the gate; settled completed jobs remain completed so restored workers do not resend them. See `backup-restore.md`.
