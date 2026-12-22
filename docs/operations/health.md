# System health diagnostics (M57.A)

- **Public `/live`** reports `{status:"ok"}` only.
- **Public `/ready`** reports `{status:"ready"}` (200) only when installation storage is readable and the persisted schema level matches this build; otherwise `{status:"not_ready"}` with 503. It never exposes internal details and ignores optional providers/scheduled-work checks, so an email/provider outage does not make ordinary page delivery unready.
- **`GET /api/v1/health/detail`** requires `health.inspect` at `installation` scope (owner has it) and returns `{checks, observedAt}`:
  - `storage` and `schema` (essential): live DB/schema checks with latency, repair action, last success and incident.
  - `scheduled_work`: oldest due pending/expired-lease job with due age; older than 30 s → `failed` (`worker_backlog`) and repair action; otherwise `ok` with `oldestDueJob` details when nothing is due. A stopped worker with aged work opens/updates an incident for `scheduled_work`.
  - Persisted probe keys (`installation` from the health worker, optional provider probes such as `provider.email`): latest observation with age, latency, last successful check; older than 5 min reads `unknown` / `stale_probe` (`stale: true`); optional provider failures do not affect `/ready`.
  - Incidents persist one row per key (`incident`: key, opened, restored, worst). Continuous failures keep `opened` and escalate `worst` to `failed`; recovery sets `restored` and exposes `durationMs`; a new failure after recovery reopens with a fresh `opened`.
- Admin UI `/admin/health` shows checks, stale labels, ages, latency, oldest due job, repair actions and incident open/restored/duration. Linked from `/account` and `/`.

## Limits

Probe caching/disk/object-usage/quota checks, notifications to M56, retention of old probes/incidents and provider-specific probes (beyond recorded probe rows) remain later work (M57.B/C, M49). Browser automation remains pending.
