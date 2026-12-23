import { type SQL, sql } from "drizzle-orm";
import type { DatabaseDialect, PresetApplicationRecord, PresetRecord } from "./types";

export interface PresetSession {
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
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}

const PRESET_COLUMNS = sql`key, number, title, description, modules, vocabulary, templates, pages, defaults, created_at`;
const APPLICATION_COLUMNS = sql`run_key, preset_key, preset_number, baseline, report, created_at`;

function mapPreset(row: Record<string, unknown>): PresetRecord {
  return {
    key: String(row.key),
    number: toNumber(row.number, "number"),
    title: String(row.title),
    description: String(row.description),
    modules: toJson<Readonly<Record<string, unknown>>>(row.modules),
    vocabulary: toJson<Readonly<Record<string, unknown>>>(row.vocabulary),
    templates: toJson<readonly Readonly<Record<string, unknown>>[]>(row.templates),
    pages: toJson<readonly Readonly<Record<string, unknown>>[]>(row.pages),
    defaults: toJson<Readonly<Record<string, unknown>>>(row.defaults),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapApplication(row: Record<string, unknown>): PresetApplicationRecord {
  return {
    runKey: String(row.run_key),
    presetKey: String(row.preset_key),
    presetNumber: toNumber(row.preset_number, "preset_number"),
    baseline: toJson<Readonly<Record<string, unknown>>>(row.baseline),
    report: toJson<Readonly<Record<string, unknown>>>(row.report),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createPresetOperations(_dialect: DatabaseDialect, session: PresetSession) {
  return {
    async listPresets(): Promise<readonly PresetRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PRESET_COLUMNS} FROM preset
        ORDER BY key ASC, number ASC
      `);
      return rows.map(mapPreset);
    },
    async getPreset(key: string, number: number): Promise<PresetRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PRESET_COLUMNS} FROM preset
        WHERE key = ${key} AND number = ${number} LIMIT 1
      `);
      return rows[0] ? mapPreset(rows[0]) : null;
    },
    async getLatestPreset(key: string): Promise<PresetRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PRESET_COLUMNS} FROM preset
        WHERE key = ${key}
        ORDER BY number DESC LIMIT 1
      `);
      return rows[0] ? mapPreset(rows[0]) : null;
    },
    async getApplication(runKey: string): Promise<PresetApplicationRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${APPLICATION_COLUMNS} FROM preset_application
        WHERE run_key = ${runKey} LIMIT 1
      `);
      return rows[0] ? mapApplication(rows[0]) : null;
    },
    async recordApplication(input: {
      runKey: string;
      presetKey: string;
      presetNumber: number;
      baseline: Record<string, unknown>;
      report: Record<string, unknown>;
      at: number;
    }): Promise<void> {
      await session.run(sql`
        INSERT INTO preset_application (
          run_key, preset_key, preset_number, baseline, report, created_at
        ) VALUES (
          ${input.runKey}, ${input.presetKey}, ${input.presetNumber},
          ${jsonValue(_dialect, input.baseline)}, ${jsonValue(_dialect, input.report)},
          ${input.at}
        )
      `);
    },
  };
}
