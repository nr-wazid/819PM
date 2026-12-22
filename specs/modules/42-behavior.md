# M42 · Behavior analytics

**[P6 · Automation and analytics](../../ROADMAP.md)  /  Analytics**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M42.A

An authorized analyst can review consented scroll depth on a public article without collecting typed content.

Requires [M41.A](./41-analytics.md) · [M52.A](./52-privacy.md) · [M62.A](./62-site-admin.md). Shared logic uses [E08 Event](../engines/README.md#e08-event) · [E13 Permission](../engines/README.md#e13-permission) · [E05 Scheduling](../engines/README.md#e05-scheduling).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `CapturePolicy(routeKey:str, release:@Release, masks:json, sampleBps:int, retentionDays:int, enabled:bool)`
- `Interaction(visitKey:str, seq:int, nodeKey:str, kind:str, bucket:int, U(visitKey,seq))`
- `ReplayChunk(visitKey:str, seq:int, blob:@Blob, expires:ts, U(visitKey,seq))`

## Rules and state changes

Default off. Allowlist public routes and coarse geometry only. Block all privileged, health, intake, checkout, document and portal surfaces. Require separate replay consent. Mask before transport. Never capture input values, free text, query strings or private media. Stop on navigation or withdrawal. Fail closed if masking is uncertain.

## Interaction

Separate aggregate heatmaps by page version and viewport. Show sample size and withheld sparse data. Replay only an approved static shell plus allowlisted interactions. Require scoped, audited access and a deletion action.

## Boundary

- Required ability  `behavior.review`
- [Operation](../api/README.md)  `GET /behavior/{release}/heatmap?viewport → {cells,sampleSize}`
- [Event](../api/events.md)  `behavior.purged.v1(policyId,count)`
- M52 controls eligibility and deletion. Storage holds private expiring chunks. M41 shows coverage separately.

## Acceptance evidence

Also run [the M42 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M42-1** A permitted article scroll populates the correct release and viewport bucket.
- **M42-2** A form, customer portal or declined session emits zero interaction payloads.
- **M42-3** Revocation stops capture, clears pending batches and removes linked replay material.

## Further increments

- **M42.B** Add click maps and sample thresholds. Changing the page layout never overlays past clicks on new content.
- **M42.C** Validate opt-in session recording with synthetic sensitive markers. If any marker reaches storage, logs or network payloads, block release.
