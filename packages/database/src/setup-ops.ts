import { type SQL, sql } from "drizzle-orm";
import type { DatabaseDialect, SetupCheckRecord, SetupRecord } from "./types";

export interface SetupSession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}

function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value))) {
    return Number(value);
  }
  throw new Error(`Expected numeric database value for ${field}`);
}
function nullableNumber(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : toNumber(value, field);
}
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}

const SETUP_COLUMNS = sql`singleton, preset_key, preset_number, step, completed, version, updated_at`;
const CHECK_COLUMNS = sql`key, observed, status, reason, target, updated_at`;

function mapSetup(row: Record<string, unknown>): SetupRecord {
  return {
    singleton: Boolean(row.singleton),
    presetKey: nullableString(row.preset_key),
    presetNumber: nullableNumber(row.preset_number, "preset_number"),
    step: String(row.step),
    completed: toJson<Readonly<Record<string, unknown>>>(row.completed),
    version: toNumber(row.version, "version"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapCheck(row: Record<string, unknown>): SetupCheckRecord {
  return {
    key: String(row.key),
    observed: toNumber(row.observed, "observed"),
    status: String(row.status) as SetupCheckRecord["status"],
    reason: nullableString(row.reason),
    target: String(row.target),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}

export function createSetupOperations(dialect: DatabaseDialect, session: SetupSession) {
  const getSingleton = async (): Promise<SetupRecord> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SETUP_COLUMNS} FROM setup
      WHERE singleton = ${dialect === "postgres" ? sql`true` : sql`1`}
      LIMIT 1
    `);
    if (!rows[0]) throw new Error("Setup row is missing");
    return mapSetup(rows[0]);
  };
  return {
    getSingleton,
    async setPreset(input: {
      presetKey: string;
      presetNumber: number;
      at: number;
    }): Promise<SetupRecord> {
      await session.run(sql`
        UPDATE setup
        SET preset_key = ${input.presetKey}, preset_number = ${input.presetNumber},
            updated_at = ${input.at}
        WHERE singleton = ${dialect === "postgres" ? sql`true` : sql`1`}
      `);
      return getSingleton();
    },
    async update(input: {
      step: string;
      completed: Record<string, unknown>;
      version: number;
      updatedAt: number;
    }): Promise<SetupRecord> {
      await session.run(sql`
        UPDATE setup
        SET step = ${input.step}, completed = ${jsonValue(dialect, input.completed)},
            version = ${input.version}, updated_at = ${input.updatedAt}
        WHERE singleton = ${dialect === "postgres" ? sql`true` : sql`1`}
      `);
      return getSingleton();
    },
    async getCheck(key: string): Promise<SetupCheckRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CHECK_COLUMNS} FROM setup_check WHERE key = ${key} LIMIT 1
      `);
      return rows[0] ? mapCheck(rows[0]) : null;
    },
    async listChecks(): Promise<readonly SetupCheckRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CHECK_COLUMNS} FROM setup_check ORDER BY key ASC
      `);
      return rows.map(mapCheck);
    },
    async upsertCheck(input: {
      key: string;
      observed: number;
      status: "passed" | "blocked" | "warning";
      reason: string | null;
      target: string;
      at: number;
    }): Promise<SetupCheckRecord> {
      await session.run(sql`
        INSERT INTO setup_check (key, observed, status, reason, target, updated_at)
        VALUES (
          ${input.key}, ${input.observed}, ${input.status}, ${input.reason},
          ${input.target}, ${input.at}
        )
        ON CONFLICT (key)
        DO UPDATE SET observed = excluded.observed, status = excluded.status,
          reason = excluded.reason, target = excluded.target, updated_at = excluded.updated_at
      `);
      const saved = await session.all<Record<string, unknown>>(sql`
        SELECT ${CHECK_COLUMNS} FROM setup_check WHERE key = ${input.key} LIMIT 1
      `);
      if (!saved[0]) throw new Error("Setup check upsert failed");
      return mapCheck(saved[0]);
    },
  };
}
