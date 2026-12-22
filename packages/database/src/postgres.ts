import { systemClock } from "@sbp/core";
import type { SQL } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import {
  type AppliedMigration,
  listMigrations,
  planMigrations,
  splitSqlStatements,
} from "./migrations";
import { createUnitOfWorkContext, type QuerySession } from "./repositories";
import { postgresSchema } from "./schema/postgres";
import type { DatabaseHandle, MigrationOptions, MigrationResult, UnitOfWorkContext } from "./types";

const POSTGRES_JOURNAL_DDL = `
CREATE TABLE IF NOT EXISTS schema_journal (
  dialect text NOT NULL,
  migration_id text NOT NULL,
  ordinal integer NOT NULL,
  checksum text NOT NULL,
  app_min text NOT NULL,
  app_max text NOT NULL,
  started_at bigint NOT NULL,
  completed_at bigint NOT NULL,
  disposition text NOT NULL DEFAULT 'applied',
  CONSTRAINT schema_journal_dialect_migration_id_pk PRIMARY KEY (dialect, migration_id),
  CONSTRAINT schema_journal_ordinal_check CHECK (ordinal >= 0),
  CONSTRAINT schema_journal_disposition_check CHECK (disposition = 'applied')
);
CREATE UNIQUE INDEX IF NOT EXISTS schema_journal_dialect_ordinal_uq
  ON schema_journal (dialect, ordinal);
`;

async function applyPostgresMigrations(
  pool: Pool,
  options: MigrationOptions = {},
): Promise<MigrationResult> {
  const migrations = options.migrations ?? listMigrations("postgres");
  const clock = options.clock ?? systemClock;
  const client: PoolClient = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('sbp.schema_migrations'))");
    await client.query(POSTGRES_JOURNAL_DDL);

    const appliedResult = await client.query<{ migration_id: string; checksum: string }>(
      "SELECT migration_id, checksum FROM schema_journal WHERE dialect = 'postgres' ORDER BY ordinal",
    );
    const applied: AppliedMigration[] = appliedResult.rows.map((row) => ({
      migrationId: row.migration_id,
      checksum: row.checksum,
    }));
    const plan = planMigrations("postgres", migrations, applied);

    for (const migration of plan.pending) {
      const startedAt = clock.nowMs();
      for (const statement of splitSqlStatements(migration.sql)) {
        await client.query(statement);
      }
      const completedAt = clock.nowMs();
      await client.query(
        `INSERT INTO schema_journal (
          dialect, migration_id, ordinal, checksum, app_min, app_max,
          started_at, completed_at, disposition
        ) VALUES ('postgres', $1, $2, $3, $4, $5, $6, $7, 'applied')`,
        [
          migration.id,
          migration.ordinal,
          migration.checksum,
          migration.appMin,
          migration.appMax,
          startedAt,
          completedAt,
        ],
      );
    }

    const schemaLevel = Math.max(-1, ...migrations.map((migration) => migration.ordinal)) + 1;
    if (plan.pending.length > 0) {
      const installationTable = await client.query<{ regclass: string | null }>(
        "SELECT to_regclass('public.installation')::text AS regclass",
      );
      if (installationTable.rows[0]?.regclass) {
        await client.query(
          "UPDATE installation SET schema_level = $1, updated_at = $2, revision = revision + 1 WHERE schema_level <> $1",
          [schemaLevel, clock.nowMs()],
        );
      }
    }

    await client.query("COMMIT");
    return {
      dialect: "postgres",
      applied: plan.pending.map((migration) => migration.id),
      alreadyApplied: plan.alreadyApplied,
      checksumVerified: plan.checksumVerified,
      schemaLevel,
    };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The original failure is the actionable error.
    }
    throw error;
  } finally {
    client.release();
  }
}

export class PostgresDatabaseHandle implements DatabaseHandle {
  readonly dialect = "postgres" as const;
  readonly databaseIdentity: string;
  private readonly pool: Pool;
  readonly drizzle: NodePgDatabase<typeof postgresSchema>;

  constructor(connectionString: string) {
    let databaseName = "postgres";
    try {
      const parsed = new URL(connectionString);
      databaseName = parsed.pathname.replace(/^\//, "") || "postgres";
    } catch {
      // Pool will report malformed connection strings.
    }
    this.databaseIdentity = `postgres:${decodeURIComponent(databaseName)}`;
    this.pool = new Pool({ connectionString, max: 5 });
    this.drizzle = drizzle(this.pool, { schema: postgresSchema });
    this.pool.on("error", () => {
      // Idle client failures are surfaced on the next checked-out connection.
    });
  }

  migrate(options: MigrationOptions = {}): Promise<MigrationResult> {
    return applyPostgresMigrations(this.pool, options);
  }

  async transaction<T>(work: (context: UnitOfWorkContext) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const db = drizzle(client, { schema: postgresSchema });
      const session: QuerySession = {
        all: async <TRow extends Record<string, unknown>>(query: SQL) => {
          const result = await db.execute<TRow>(query);
          if (Array.isArray(result)) {
            return result as TRow[];
          }
          const rows = (result as unknown as { rows?: TRow[] }).rows;
          return rows ?? [];
        },
        run: async (query) => {
          await db.execute(query);
        },
      };
      const context = createUnitOfWorkContext("postgres", session);
      const result = await work(context);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The original failure is the actionable error.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function openPostgresDatabase(connectionString: string): PostgresDatabaseHandle {
  return new PostgresDatabaseHandle(connectionString);
}
