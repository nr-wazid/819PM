# System health diagnostics (M57.A)

- **Public `/live`** reports `{status:"ok"}` only.
- **Public `/ready`** reports `{status:"ready"}` (200) only when installation storage is readable and the persisted schema level matches this build; otherwise `{status:"not_ready"}` with 503. It never exposes internal details and ignores optional providers/scheduled-work checks, so an email/provider outage does not make ordinary page delivery unready.
- **`GET /api/v1/health/detail`** requires `health.inspect` at `installation` scope (owner has it) and returns `{checks, observedAt}`:
  - `storage` and `schema` (essential): live DB/schema checks with latency, repair action, last success and incident.
  - `scheduled_work`: oldest due pending/expired-lease job with due age; older than 30 s → `failed` (`worker_backlog`) and repair action; otherwise `ok` with `oldestDueJob` details when nothing is due. A stopped worker with aged work opens/updates an incident for `scheduled_work`.
  - Persisted probe keys (`installation` from the health worker, optional provider probes such as `provider.email`): latest observation with age, latency, last successful check; older than 5 min reads `unknown` / `stale_probe` (`stale: true`); optional provider failures do not affect `/ready`.
  - Incidents persist one row per key (`incident`: key, opened, restored, worst). Continuous failures keep `opened` and escalate `worst` to `failed`; recovery sets `restored` and exposes `durationMs`; a new failure after recovery reopens with a fresh `opened`.
- Admin UI `/admin/health` shows checks, stale labels, ages, latency, oldest due job, repair actions and incident open/restored/duration. Linked from `/account` and `/`.

## Request/job/provider timing correlation and diagnostic export (M57.C)

The web/API middleware records one `timing_span` row per `/api/v1/*` request (`kind:"request"`, safe `method`/`statusCode` attributes, duration from Hono middleware, trace propagated from a valid `x-trace-id` request header or generated, and returned as `x-trace-id` when absent). Routes that create correlated work use the request trace for their audit/outbox/job/provider work (`POST /exports`, `POST /connections/{id}/test`, `POST /connections/{id}/deliveries`, `POST /connections/{id}/outbound-deliveries`).

- `kind:"job"` spans are recorded by the worker after each processed job (`name` = job kind, attributes `{jobId, attempt, mode}`, trace = job trace) with duration from claim to finish and outcome `success|failure|lost`.
- `kind:"provider"` spans are recorded for `POST /connections/{id}/test` (provider name, measured provider call latency, trace = request trace) and for signed outbound webhook delivery attempts (provider name, `eventType`, `attempt`, measured HTTP fetch duration, same trace as the request/job). Provider spans never store URLs, host names, redirect addresses, credentials or response bodies; job spans never store payloads.
- `GET /api/v1/health/diagnostics` (linked from `/admin/health` as **Download diagnostic export**) requires `health.inspect` at `installation` and returns an attachment JSON `diagnostic-export.json` matching `diagnosticsExportResponseSchema`: `{exportVersion:1, generatedAt, installation:{id,environmentClass,operatingState,schemaLevel,revision}|null, summary:{traceCount,spanCount,requestCount,jobCount,providerCount,failedCount}, traces:[{trace, spans:[{kind,name,startedAt,durationMs,outcome,attributes}]}]}`.
- Export is allowlist-only: request attributes limited to `{method,statusCode}`, job to `{jobId,attempt,mode}`, provider to `{provider,eventType,attempt}`; unsupported attributes are omitted. String values containing emails, URLs, IPv4 addresses, password/secret/token/bearer/authorization/api-key markers or non-identifier characters are replaced with `"[omitted]"` (defense in depth for raw/legacy rows). Installation domain mappings, connection configs/credentials, subscription URLs/secrets, payloads and user emails are never selected or returned. Staff without `health.inspect` get `403`; malformed `limit` returns `400`; up to 500 most recent spans are grouped by trace in chronological order.

## Limits

Probe caching/disk/object-usage/quota/backup-age/uptime checks and M57.B provider probes, notifications to M56, retention/pruning of old timing spans/probes/incidents and Playwright browser automation remain open. M57.C diagnostics cover API request middleware, worker jobs and provider calls instrumented above; future external providers should reuse the same timing span contract.
