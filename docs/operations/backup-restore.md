# Backup and restore · single installation (K02)

**Scope:** the kernel schema introduced by K02: `installation`, `schema_journal`, `audit` and `outbox` on SQLite and PostgreSQL. Provider credentials, object storage backups and scheduled off-host copies arrive with their owning modules (M58 and deployment work); this guide is the operator baseline those modules build on. Local development credentials in `.env.example` and `infrastructure/compose.yaml` are not production credentials.

A backup is only proven when a clean restore is verified. Record the source revision, schema journal rows, installation ID, backup digest, restore target, check results and elapsed time. Restore into isolation first: disable public routing, mail, payment and callbacks, then reconcile later withdrawals/grants/erasure obligations (when those owners exist) before enabling traffic. Never overwrite a live target in place.

## SQLite

A live SQLite file copy is not a backup because WAL content and concurrent writers can be missed. Use SQLite's online `VACUUM INTO` mechanism (implemented in `backupSqliteDatabase`).

```sh
mkdir -p backups
bun -e 'import { backupSqliteDatabase } from "./packages/database/src/index.ts"; await backupSqliteDatabase("data/service_platform.sqlite", "backups/service_platform.sqlite")'
sha256sum backups/service_platform.sqlite
```

The backup target must not already exist. To restore, provision a new path (the helper refuses to overwrite):

```sh
bun -e 'import { restoreSqliteBackup } from "./packages/database/src/index.ts"; await restoreSqliteBackup("backups/service_platform.sqlite", "data/restored/service_platform.sqlite")'
```

`backupSqliteDatabase` and `restoreSqliteBackup` are async; `restoreSqliteBackup` checks `PRAGMA integrity_check` and verifies the backup exists before use. Afterward verify independently:

```sh
bun -e 'import { Database } from "bun:sqlite"; const db = new Database("data/restored/service_platform.sqlite", { readonly: true }); console.log(db.query("SELECT migration_id, checksum FROM schema_journal ORDER BY ordinal").all()); console.log(db.query("SELECT id, environment_class, operating_state, schema_level, revision FROM installation").all()); console.log(db.query("SELECT (SELECT count(*) FROM audit) AS audit_count, (SELECT count(*) FROM outbox) AS outbox_count").get()); db.close();'
```

Compare `schema_journal` rows, the single `installation` row, and audit/outbox counts with the source snapshot. Then point the application at the restored file only after isolation checks pass.

## PostgreSQL

Use `pg_dump` in custom format (consistent snapshot) from a client matching the server major version (19 here). With the local compose stack:

```sh
mkdir -p backups
docker exec 819pm-postgres pg_dump -U postgres -d service_platform -Fc > backups/service_platform.dump
sha256sum backups/service_platform.dump
docker exec 819pm-postgres pg_restore --list < backups/service_platform.dump > backups/service_platform.list
```

With native tools instead of Docker: `pg_dump "$DATABASE_URL" -Fc -f backups/service_platform.dump` and `pg_restore --list backups/service_platform.dump`.

Restore into a newly created clean database, never over the live database:

```sh
docker exec 819pm-postgres createdb -U postgres service_platform_restored
docker exec -i 819pm-postgres pg_restore -U postgres -d service_platform_restored --no-owner --exit-on-error < backups/service_platform.dump
```

Verify the restored database before cutover:

```sh
docker exec 819pm-postgres psql -U postgres -d service_platform_restored -c \
  "SELECT migration_id, checksum FROM schema_journal ORDER BY ordinal;" \
  -c "SELECT id, environment_class, operating_state, schema_level, revision FROM installation;" \
  -c "SELECT 'audit' AS table, count(*) FROM audit UNION ALL SELECT 'outbox', count(*) FROM outbox;"
```

Compare those rows and counts with the source database snapshot taken at backup time. A write made after the backup must not appear in the restored database; the K02 verification demonstrates this. After verification, run the normal recovery reconciliation from `specs/deployment/README.md`: resolve sessions/grants if present, apply later withdrawal/erasure records, park uncertain jobs and only then cut over routing.

## Recorded evidence

`specs/testing/evidence/K02.md` records the local V03 checks: empty/rerun migrations, failed rollback and successful upgrade, unique/singleton/FK constraints, concurrent writers, atomic audit/outbox, SQLite `VACUUM INTO` restore and PostgreSQL `pg_dump`/`pg_restore` restore into a clean database. Those are local, self-reviewed results; independent verification and scheduled backup automation remain open.

## Disaster backup and isolated restore (M58.A)

`backup.operate` is an owner bootstrap ability (the owner role now has 27 explicit rules; delegable at `installation` scope). Migration `0040_backup_restore` (schema level 41) adds `backup` (snapshot key, kind `disaster`, destination reference, schema version, cutoff, state `preparing|captured|verified|failed`, manifest reference, recovery-key **reference**, database digest/size, verified timestamp, revision), `backup_object` (pinned blob key, digest, size, file reference per backup), `restore` (backup, target reference, target storage bucket, state `verifying|verified|cutover|failed`, report JSON, verified/cutover timestamps) and `recovery_gate` (singleton `isolated`, restore/backup references, reason, revision).

### Configuration and secret separation

- `BACKUP_ROOT_DIR` (default `data/backups`) holds local backup directories; `RESTORE_ROOT_DIR` (default `data/restores`) holds isolated SQLite restore targets. `BACKUP_MANIFEST_PATH` (M57.B) receives a small verified-restore pointer `{backupId, schemaVersion, verifiedAt, restoreId, manifestRef}` only after a restore verifies. `ERASURE_LEDGER_PATH` (default `data/erasure-ledger.jsonl`) is the append-only privacy withdrawal/erasure ledger replayed onto restored targets (M52.C) before a restore reports verified; keep it on durable storage separate from database snapshots.
- `RECOVERY_KEY_REF` (default `env:BACKUP_RECOVERY_KEY`) must be `env:VARNAME`; the referenced variable (for example `BACKUP_RECOVERY_KEY`) must exist separately on the host for backup capture and restore verification. Only the reference is stored in records/manifests/audit; the key value is never copied into backups, logs, HTML or audit. M58.A does not encrypt artifacts (M58.B adds encrypted off-host copies), so protect the backup root accordingly.
- PostgreSQL uses configurable operator commands: `PG_DUMP_COMMAND` (default `pg_dump -Fc --dbname={url}`) and `PG_RESTORE_COMMAND` (default `pg_restore --no-owner --exit-on-error --dbname={url}`), supporting placeholders `{url}` and `{database}`. Local Docker verification sets `docker exec 819pm-postgres pg_dump ... -d {database}` / `docker exec -i 819pm-postgres pg_restore ... -d {database}`. SQLite uses online `VACUUM INTO` (`backupSqliteDatabase`) and clean-copy restore with integrity check (`restoreSqliteBackup`).

### APIs, artifact and verification flow

- `POST /api/v1/backups` (session + `backup.operate` at installation) body `{destinationRef, kind:"disaster"}` returns `201 {backupId, state:"captured"}`. `destinationRef` is a new directory name under the backup root (duplicate destinations return `409 BACKUP_DESTINATION_EXISTS`; missing recovery key fails capture).
  - Inserts the `backup` row as `preparing`, captures a consistent database snapshot (`database.sqlite` via `VACUUM INTO` or `database.dump` custom format), reads all referenced clean blobs/variants from source object storage and pins verified bytes under `objects/<digest>.bin`, records schema-journal checksums, key table counts and configuration versions (installation schema/revision, policy head revision, live site release/generation, locales, active modules), and writes `manifest.json` (`manifestRef = <destinationRef>/manifest.json`).
  - Updates the row to `captured` with database digest/size and `backup_object` rows, audits `backup.started`/`backup.captured` with IDs/counts/references only, and never marks the backup verified at capture time. A captured backup is unproven until a restore verifies it.
- `GET /api/v1/backups` returns `{backups, latestVerifiedRestore}` (age/destination/state/drill results are derived for `/admin/backups`); `GET /api/v1/backups/:id` returns `{backup, objects}`. `GET /api/v1/restores` and `GET /api/v1/restores/:id` return restore drill history/reports. Missing records return `404 BACKUP_NOT_FOUND` / `RESTORE_NOT_FOUND`.
- `POST /api/v1/backups/:id/restores` body `{targetRef, targetStorageBucket}` restores into a **clean** target on the same dialect:
  - Preflight verifies manifest/database/object checksums, recovery-key availability, that the target SQLite file or PostgreSQL database does not exist and differs from the live source, that the target bucket differs from the source bucket and contains none of the manifest keys. Missing objects/keys, digest mismatches, target conflicts and dirty buckets return `409 BACKUP_VERIFICATION_FAILED` without creating/changing the target or live data; a `restore` row is retained with `state:"failed"` and safe `report.errorCode`.
  - Restores pinned objects into the target bucket and verifies them, copies/restores the database (SQLite integrity check or PostgreSQL into a newly created clean database via `pg_restore`), sets `recovery_gate.isolated=true` for the restore, then verifies restored schema journal, all tracked table counts, configuration versions and every target object digest.
  - After target verification, restore reads `ERASURE_LEDGER_PATH` and replays recorded erasures/withdrawals onto the target inside a transaction, recording `privacy_erasure_event` `action:"replayed"` rows and `report.erasureReplay:{entries, applied, results}`; an invalid ledger fails closed (`restore_erasure_ledger_invalid`).
  - On success writes verified `backup`/`backup_object`/`restore` rows into both source and target databases, audits `restore.verified` and `backup.verified`, emits outbox `backup.verified` v1 `{backupId, restoreId}` on source, and marks `backup.state:"verified"` with `verifiedAt` and the M57 manifest pointer. Target remains isolated with `report.isolated:true`, `report.sendsDisabled:true` and a three-item cutover checklist; partial failures clean up the target database/uploaded objects best-effort.
- `POST /api/v1/restores/:id/cutover` body `{confirmTarget, deletionsReconciled, externalEffectsReconciled, permissionsReconciled}`:
  - Unverified restores `409 RESTORE_NOT_VERIFIED`, any false checklist item `400 RESTORE_CHECKLIST_REQUIRED`, wrong target name `409 RESTORE_TARGET_MISMATCH`.
  - On approval clears `recovery_gate.isolated` in the target DB, updates the target/source restore rows to `state:"cutover"` with `cutoverAt` and audit `restore.cutover`, keeping the target explicit. Previously settled completed jobs remain completed so restored workers cannot resend them; pending restored jobs start only after cutover.

### Isolation gate, operator CLI and UI

- Worker `runDueJobsOnce` checks `recovery_gate` before materializing/claiming jobs; when isolated it logs `worker.isolated` and returns `{isolated:true, scheduled:0, claimed:0}` without touching pending, leased, notification, export or external-delivery work. Public read endpoints remain available for drill verification on a fresh host pointing at the restored DB/bucket.
- `bun scripts/backup-recovery.ts backup --destination=<ref>` / `restore --backup-id=<id> --target=<ref> --bucket=<bucket>` / `cutover --restore-id=<id> --confirm-target=<ref> --deletions-reconciled --external-effects-reconciled --permissions-reconciled` / `list` uses the same durable helpers and environment (`DB_DIALECT`, `DATABASE_URL` or `SQLITE_PATH`, backup/restore roots, recovery-key reference/key, S3 settings, PG command overrides) without any web login or session. It is the separate operator recovery path when the web UI is unavailable.
- `/admin/backups` (linked from `/` and `/account`) shows the latest proven recovery point with age/destination/drill state, differentiates disaster recovery from M58.C portable business export (not yet available), captures backups, inspects manifest objects, starts isolated restores, shows explicit failed/unverified states and presents the named-target cutover checklist. Retention rotation/off-host scheduling are marked as M58.B (manual in M58.A).

**Verification (`verify:m58a`):** SQLite and PostgreSQL scenarios capture a saved public page, restricted private media file (original blob + variant), settled signed webhook delivery, pending durable `search.reindex` job and demo/module configuration; verify pinned object/DB/manifest integrity; fail missing object and missing key restores without changing live data or creating targets; restore to a clean isolated target using a clean target bucket; open saved public page and restricted private file on a fresh restored server (public access stays 404); confirm restored worker stays isolated with pending job paused; enforce cutover checklist/target; clear gate and confirm settled webhook fires still once while pending job completes; verify restart persistence and the no-login CLI restore path; and assert lifecycle counts/redaction/schema level 41.

**Limits:** M17 booking and M38 documents are not yet implemented, so the booking/document-specific reading of M58-1 is not independently proven; the local proof uses a saved M01 public page, a restricted M04 private file with its original version/variant references, and a pending durable M55 job as the pending-work predecessor. M58.B is covered below; M58.C SQLite→PostgreSQL migration and portable business export, Playwright browser interaction, independent verifier and protected CI remain open.

## Encrypted off-host copies, rotation and retention (M58.B)

Migration `0054_backup_offsite` (schema level 55) adds `backup_copy` (encrypted archive metadata, digest/size/key reference/nonce/state `stored|verified|pruned`, verification/prune timestamps) and singleton `backup_copy_policy` (enabled, interval minutes, keep count, schedule ID).

### Configuration

- `BACKUP_OFFSITE_BUCKET` (default `service-platform-backups`) is the separate off-host object-storage bucket; `BACKUP_OFFSITE_PREFIX` (default `offsite-backups`) is the safe relative object prefix. Copies use fresh keys `<prefix>/<backupId>/<copyId>.sbpbackup.enc`.
- `BACKUP_RETENTION_KEEP` (default 3, 1–100) is the number of newest successful copies retained; `BACKUP_OFFSITE_SCHEDULE_MINUTES` (default 60, 1–10080) seeds the policy interval. The recovery key reference/value (`RECOVERY_KEY_REF` / `BACKUP_RECOVERY_KEY`) is reused for encryption but is **never** stored in copy rows, manifests, logs, audit, outbox or HTML; only `keyRef` appears.
- Off-host storage reuses S3 endpoint/region/access credentials with the configured off-host bucket; the bucket is ensured before upload.

### Encryption archive and APIs

- Shared `@sbp/core` `backup-offsite.ts` builds a gzip JSON `sbp.backup.archive` v1 containing manifest metadata, the database snapshot base64 and all pinned object bytes. `parseBackupArchive` verifies the archive backup ID, manifest database digest/size, and every object digest/size/fileRef against the manifest before use.
- `encryptBackupArchive` derives a 256-bit key with `scrypt(secret, "sbp-offsite:v1:<keyRef>:<backupId>")`, uses AES-256-GCM with a random 12-byte nonce and AAD binding `keyRef` + `backupId` + version; stored bytes are `magic("SBPOFF1") || nonce || 16-byte GCM tag || ciphertext` (35-byte overhead). `decryptBackupArchive` fails closed on tampering, wrong key, wrong keyRef or another backup ID. Unit tests cover round-trip, plaintext marker absence, tamper/wrong-key/context rejection and archive tamper detection.
- `POST /api/v1/backups/:id/copies` (session `backup.operate`; empty strict body `{}`) requires a captured/verified backup whose recovery key is available and whose local manifest/artifacts pass `verifyBackupArtifacts`. It archives, encrypts, ensures/uploads the off-host object, downloads it back to verify ciphertext digest/size, decrypts it to verify plaintext digest, parses the archive, then in one transaction inserts a verified `backup_copy`, audits `backup.copy_verified` (IDs/digests/bytes/keyRef only) and emits outbox `backup.copy_verified` v1 `{backupId,copyId,destinationRef}`. Any preparation/upload/verification failure deletes any partial object best-effort, audits `backup.copy_failed` with backup/destination/error code only, and throws without creating a copy or pruning.
- `GET /api/v1/backups/:id/copies` and `GET /api/v1/backups/copies` list safe copy metadata. `POST /api/v1/backups/:id/copies/:copyId/verify` downloads, checks ciphertext digest, decrypts with the current recovery key and parses the archive; tampering/wrong key returns `409 BACKUP_COPY_FAILED` with audit `backup.copy_verify_failed`, while a valid copy returns `200 {valid:true,copy}`.
- `GET/PUT /api/v1/backups/offsite-policy` requires `backup.operate`. PUT body `{enabled, intervalMinutes?, keep?}` updates the singleton policy, cancels any prior schedule and creates a durable `job_schedule` named `backup.offsite.<uuid>` of kind `backup.copy` with interval rule, UTC zone, `run_once` catch-up, and `nextAt = now + interval`; audit `backup.offsite_policy_updated` records IDs/counts only.

### Scheduled copies, rotation and last-good protection

- Worker job kind `backup.copy` (schedule tick materializes one due job per interval) locks the job lease, reads enabled policy, selects the newest captured/verified backup (or completes with audit `backup.copy_skipped` if none/policy disabled), then runs the same encrypted `performOffsiteCopy` path with the policy `keep` count. Job failure marks the job failed, writes audit `backup.copy_job_failed` (backup ID/error code), and never prunes.
- Rotation runs only **after** a new copy verifies: retained successful copies (`stored|verified`) sorted newest-first keep the policy/config `keep` count (minimum 1); older copies have their off-host object deleted first and only then are marked `pruned` with `prunedAt` and audit `backup.copy_pruned`. A failed object deletion leaves the row retained. Failed copies never trigger rotation, so the last good copy/restore point cannot be pruned; all local backups remain untouched.
- `/admin/backups` adds an **Encrypted off-host copies** panel showing policy status, schedule/keep/interval form, create-copy controls per backup, copy list with ciphertext/plaintext sizes/digests/state and per-copy verify. SSR/API/DB checks are local; browser automation remains open.

**M58.B verification (`verify:m58b`)** runs dual SQLite/PostgreSQL: manual copy encryption/verification/no plaintext markers/no secret leaks/audit/outbox; tamper detection then restored copy verifies; failed local-artifact copy audits failure and preserves good copy; rotation keep=2 prunes only oldest while retaining two newest; failed copy after retention prunes nothing; durable policy schedule worker tick copies latest backup, verifies, rotates, advances schedule tick, preserves local backups and records schema level 55.
