# M59 · Update management

**[P8 · Production readiness](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M59.A

An operator upgrades one installation with a verified recovery point and a compatibility report.

Requires [M58.A](./58-backup.md) · [M54.A](./54-modules.md) · [M57.A](./57-health.md). Shared logic uses [E05 Scheduling](../engines/README.md#e05-scheduling) · [E13 Permission](../engines/README.md#e13-permission) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `ReleaseInfo(version:str U, digest:str, requires:json, migrationPlan:json)`
- `Upgrade(target:@ReleaseInfo, fromVersion:str, recovery:@Backup, stage:enum, fence:int, report:json)`
- `MigrationStep(upgrade:@Upgrade, key:str, checksum:str, state:enum, U(upgrade,key))`

## Rules and state changes

Verify release provenance, module compatibility, space and restore point. Acquire a maintenance lease. Drain workers, migrate in recorded steps and run smoke checks before switching traffic. Only allow binary rollback when both schema and data remain compatible. Preserve a forward repair or restore path.

## Interaction

Show current and available versions, downtime, impact, last safe return, progress and safe retry. Allow manual offline packages. Losing central management never stops an installed site.

## Boundary

- Required ability  `updates.apply`
- [Operation](../api/README.md)  `POST /upgrades {targetVersion,backupId,planDigest} → {upgradeId,stage}`
- [Event](../api/events.md)  `upgrade.finished.v1(upgradeId,stage)`
- M58 provides recovery. Read M54 compatibility and M57 readiness before resuming scheduled work.

## Acceptance evidence

Also run [the M59 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M59-1** Upgrade a populated prior version and complete a booking and publish smoke test.
- **M59-2** Reject a mismatched package or incompatible extension before changing data.
- **M59-3** Restart midway through a migration. Completed steps are not repeated and failed readiness keeps traffic off the candidate.

## Further increments

- **M59.B** Add scheduled checks, offline import and controlled rollout per business. Central outage leaves local management working.
- **M59.C** Drill compatible rollback and incompatible restore separately. Reconcile later writes and provider effects before reopening.
