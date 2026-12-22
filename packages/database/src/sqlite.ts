import { Database } from "bun:sqlite";
import { basename } from "node:path";
import { systemClock } from "@sbp/core";
import type { SQL } from "drizzle-orm";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
import {
  type AppliedMigration,
  listMigrations,
  planMigrations,
  splitSqlStatements,
} from "./migrations";
import { createUnitOfWorkContext, type QuerySession } from "./repositories";
import { sqliteSchema } from "./schema/sqlite";
import type { DatabaseHandle, MigrationOptions, MigrationResult, UnitOfWorkContext } from "./types";

const SQLITE_JOURNAL_DDL = `
CREATE TABLE IF NOT EXISTS schema_journal (
  dialect text NOT NULL,
  migration_id text NOT NULL,
  ordinal integer NOT NULL,
  checksum text NOT NULL,
  app_min text NOT NULL,
  app_max text NOT NULL,
  started_at integer NOT NULL,
  completed_at integer NOT NULL,
  disposition text NOT NULL DEFAULT 'applied',
  PRIMARY KEY (dialect, migration_id),
  CONSTRAINT schema_journal_ordinal_check CHECK (ordinal >= 0),
  CONSTRAINT schema_journal_disposition_check CHECK (disposition = 'applied')
);
CREATE UNIQUE INDEX IF NOT EXISTS schema_journal_dialect_ordinal_uq
  ON schema_journal (dialect, ordinal);
`;

function applySqliteMigrations(raw: Database, options: MigrationOptions = {}): MigrationResult {
  const migrations = options.migrations ?? listMigrations("sqlite");
  const clock = options.clock ?? systemClock;

  raw.exec("BEGIN IMMEDIATE");
  try {
    raw.exec(SQLITE_JOURNAL_DDL);
    const appliedRows = raw
      .query<{ migration_id: string; checksum: string }>(
        "SELECT migration_id, checksum FROM schema_journal WHERE dialect = 'sqlite' ORDER BY ordinal",
      )
      .all();
    const applied: AppliedMigration[] = appliedRows.map((row) => ({
      migrationId: row.migration_id,
      checksum: row.checksum,
    }));
    const plan = planMigrations("sqlite", migrations, applied);

    const insertJournal = raw.query(
      `INSERT INTO schema_journal (
        dialect, migration_id, ordinal, checksum, app_min, app_max,
        started_at, completed_at, disposition
      ) VALUES ('sqlite', ?, ?, ?, ?, ?, ?, ?, 'applied')`,
    );

    for (const migration of plan.pending) {
      const startedAt = clock.nowMs();
      for (const statement of splitSqlStatements(migration.sql)) {
        raw.exec(statement);
      }
      const completedAt = clock.nowMs();
      insertJournal.run(
        migration.id,
        migration.ordinal,
        migration.checksum,
        migration.appMin,
        migration.appMax,
        startedAt,
        completedAt,
      );
    }

    const schemaLevel = Math.max(-1, ...migrations.map((migration) => migration.ordinal)) + 1;
    if (plan.pending.length > 0) {
      const installationTable = raw
        .query<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'installation'",
        )
        .get();
      if (installationTable) {
        raw
          .query(
            "UPDATE installation SET schema_level = ?, updated_at = ?, revision = revision + 1 WHERE schema_level <> ?",
          )
          .run(schemaLevel, clock.nowMs(), schemaLevel);
      }
    }

    raw.exec("COMMIT");
    return {
      dialect: "sqlite",
      applied: plan.pending.map((migration) => migration.id),
      alreadyApplied: plan.alreadyApplied,
      checksumVerified: plan.checksumVerified,
      schemaLevel,
    };
  } catch (error) {
    try {
      raw.exec("ROLLBACK");
    } catch {
      // The original failure is the actionable error.
    }
    throw error;
  }
}

export class SqliteDatabaseHandle implements DatabaseHandle {
  readonly dialect = "sqlite" as const;
  readonly databaseIdentity: string;
  private readonly raw: Database;
  readonly drizzle: BunSQLiteDatabase<typeof sqliteSchema>;
  private queue: Promise<void> = Promise.resolve();

  constructor(path: string) {
    this.databaseIdentity = `sqlite:${path === ":memory:" ? "memory" : basename(path)}`;
    this.raw = new Database(path, { create: true });
    this.raw.exec("PRAGMA foreign_keys = ON;");
    this.raw.exec("PRAGMA busy_timeout = 5000;");
    if (path !== ":memory:") {
      this.raw.exec("PRAGMA journal_mode = WAL;");
    }
    this.drizzle = drizzle(this.raw, { schema: sqliteSchema });
  }

  private exclusive<T>(work: () => Promise<T> | T): Promise<T> {
    const execute = (): Promise<T> => Promise.resolve().then(work);
    const result = this.queue.then(execute, execute);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  migrate(options: MigrationOptions = {}): Promise<MigrationResult> {
    return this.exclusive(() => applySqliteMigrations(this.raw, options));
  }

  transaction<T>(work: (context: UnitOfWorkContext) => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      this.raw.exec("BEGIN IMMEDIATE");
      try {
        const db = this.drizzle;
        const session: QuerySession = {
          all: async <TRow extends Record<string, unknown>>(query: SQL) => {
            return db.all(query) as TRow[];
          },
          run: async (query) => {
            db.run(query);
          },
        };
        const context = createUnitOfWorkContext("sqlite", session);
        const result = await work(context);
        this.raw.exec("COMMIT");
        return result;
      } catch (error) {
        try {
          this.raw.exec("ROLLBACK");
        } catch {
          // The original failure is the actionable error.
        }
        throw error;
      }
    });
  }

  async close(): Promise<void> {
    await this.queue;
    this.raw.close();
  }
}

export function openSqliteDatabase(path: string): SqliteDatabaseHandle {
  return new SqliteDatabaseHandle(path);
}
