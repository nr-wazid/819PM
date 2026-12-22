# M57 · System health

**[P1 · Foundation](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M57.A

An operator can tell whether requests and scheduled work are being served.

Requires [M55.A](./55-jobs.md). Shared logic uses [E08 Event](../engines/README.md#e08-event) · [E12 Integration](../engines/README.md#e12-integration).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Probe(key:str, observedAt:ts, latencyMs:int, state:enum, detailCode:str, I(key,observedAt))`
- `Incident(key:str, opened:ts, restored?:ts, worst:enum)`

## Rules and state changes

Separate process liveness from readiness. Bound each probe and cache observations briefly with an age label. Failed essential storage or schema checks close affected writes. A missing optional provider degrades only its own feature. Group continuous failures until recovery.

## Interaction

Public health replies contain a status only. Authorized diagnostics show last successful check, oldest due job, disk or object usage, database latency and a relevant repair action. Stale probes read unknown.

## Boundary

- Required ability  `health.inspect`
- [Operation](../api/README.md)  `GET /health/detail → {checks,observedAt}`
- [Event](../api/events.md)  `health.changed.v1(key,state)`
- Public GET /live and /ready are outside the versioned API. M56 consumes state changes.

## Acceptance evidence

Also run [the M57 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M57-1** Stop the worker. The oldest due job ages and an incident opens.
- **M57-2** An email outage leaves ordinary page delivery ready.
- **M57-3** Recovery closes the same incident with a duration.

## Further increments

- **M57.B** Add storage quota, backup age, uptime and provider probes. Simulate a timeout without hanging readiness.
- **M57.C** Correlate request, job and provider timings. A diagnostic export omits addresses and configuration secrets.
