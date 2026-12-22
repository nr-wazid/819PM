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
