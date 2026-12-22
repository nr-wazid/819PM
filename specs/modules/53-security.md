# M53 · Security

**[P1 · Foundation](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M53.A

An owner can reconstruct who changed access and when without reading anyone's private content.

Requires [M51.A](./51-authorization.md). Shared logic uses [E13 Permission](../engines/README.md#e13-permission) · [E08 Event](../engines/README.md#e08-event) · [E15 Storage](../engines/README.md#e15-storage).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Audit(actorKey:str, action:str, targetKey:str, outcome:enum, change:json, trace:str, at:ts, I(targetKey,at))`
- `Alert(rule:str, fingerprint:str U, severity:enum, state:enum, lastAt:ts)`

## Rules and state changes

Write an allowlisted change summary alongside sensitive mutations. Abort the change if that record fails. Record denied actions separately after rollback with bounded aggregation. Only retention processing can remove expired audit partitions. Keep contact bodies, credentials and tokens out.

## Interaction

Security center filters by actor, time and action. Link a trace to a redacted change and group repeated alerts. Acknowledge with a reason while preserving the trail.

## Boundary

- Required ability  `security.review`
- [Operation](../api/README.md)  `GET /audit?target&cursor → {items,next}`
- [Event](../api/events.md)  `security.alerted.v1(alertId,severity)`
- Collect M50 login signals. Route actionable alerts to M56 once available.

## Acceptance evidence

Also run [the M53 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M53-1** A role change shows actor, target, outcome and matching trace.
- **M53-2** A user without audit rights gets no rows or counts.
- **M53-3** Force audit persistence failure and observe unchanged grants.

## Further increments

- **M53.B** Add login throttles, session warnings and incident acknowledgement. Repeated failures yield one updatable alert.
- **M53.C** Enforce the upload policy at M04 and M38. Quarantined content has no public URL or preview.
