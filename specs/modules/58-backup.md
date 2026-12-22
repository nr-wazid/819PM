# M58 · Backup and recovery

**[P8 · Production readiness](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M58.A

An operator restores a business database and every referenced object onto a clean host.

Requires [M55.A](./55-jobs.md) · [M57.A](./57-health.md) · [M52.A](./52-privacy.md). Shared logic uses [E15 Storage](../engines/README.md#e15-storage) · [E05 Scheduling](../engines/README.md#e05-scheduling) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Backup(snapshotKey:str U, schemaVersion:str, cutoff:ts, state:enum, manifestRef:str, verifiedAt?:ts)`
- `BackupObject(backup:@Backup, blobKey:str, digest:str, size:int, U(backup,blobKey))`
- `Restore(backup:@Backup, target:str, state:enum, report:json)`

## Rules and state changes

Capture a consistent database point with pinned immutable objects, configuration versions and a recovery-key reference kept separately. Verify checksums and completeness. Restore into isolation with sends disabled. Reconcile post-snapshot deletions, external effects and permissions before cutover. A backup is unproven until restored.

## Interaction

Expose latest verified restore, age, retention, destination and drill results. Differentiate portable business export from disaster backup. Present a cutover checklist and name the target explicitly.

## Boundary

- Required ability  `backup.operate`
- [Operation](../api/README.md)  `POST /backups {destinationRef,kind} → {backupId,state}`
- [Event](../api/events.md)  `backup.verified.v1(backupId,restoreId)`
- M55 schedules, M57 reports staleness. A separate operator recovery path works when web login is unavailable.

## Acceptance evidence

Also run [the M58 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M58-1** On a fresh host, open the saved public page, private file and pending booking with original references.
- **M58-2** A missing object or key fails verification without changing live data.
- **M58-3** Restored jobs cannot resend an already settled external operation.

## Further increments

- **M58.B** Schedule encrypted off-host copies, rotation and retention. A failed copy cannot prune the last good restore.
- **M58.C** Migrate SQLite to PostgreSQL and export one managed business to standalone. Compare counts, balances, asset hashes and scoped reads.
