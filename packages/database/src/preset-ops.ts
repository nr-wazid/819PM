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
  const readPreset = async (key: string, number: number): Promise<PresetRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${PRESET_COLUMNS} FROM preset
      WHERE key = ${key} AND number = ${number} LIMIT 1
    `);
    return rows[0] ? mapPreset(rows[0]) : null;
  };
  return {
    async listPresets(): Promise<readonly PresetRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PRESET_COLUMNS} FROM preset
        ORDER BY key ASC, number ASC
      `);
      return rows.map(mapPreset);
    },
    getPreset: readPreset,
    async getLatestPreset(key: string): Promise<PresetRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PRESET_COLUMNS} FROM preset
        WHERE key = ${key}
        ORDER BY number DESC LIMIT 1
      `);
      return rows[0] ? mapPreset(rows[0]) : null;
    },
    async insertPresetIfAbsent(input: {
      key: string;
      number: number;
      title: string;
      description: string;
      modules: Readonly<Record<string, unknown>>;
      vocabulary: Readonly<Record<string, unknown>>;
      templates: readonly Readonly<Record<string, unknown>>[];
      pages: readonly Readonly<Record<string, unknown>>[];
      defaults: Readonly<Record<string, unknown>>;
      createdAt: number;
    }): Promise<PresetRecord | null> {
      if (_dialect === "postgres") {
        await session.run(sql`
          INSERT INTO preset (
            key, number, title, description, modules, vocabulary, templates, pages, defaults, created_at
          ) VALUES (
            ${input.key}, ${input.number}, ${input.title}, ${input.description},
            ${jsonValue(_dialect, input.modules)}, ${jsonValue(_dialect, input.vocabulary)},
            ${jsonValue(_dialect, input.templates)}, ${jsonValue(_dialect, input.pages)},
            ${jsonValue(_dialect, input.defaults)}, ${input.createdAt}
          ) ON CONFLICT (key, number) DO NOTHING
        `);
      } else {
        await session.run(sql`
          INSERT OR IGNORE INTO preset (
            key, number, title, description, modules, vocabulary, templates, pages, defaults, created_at
          ) VALUES (
            ${input.key}, ${input.number}, ${input.title}, ${input.description},
            ${jsonValue(_dialect, input.modules)}, ${jsonValue(_dialect, input.vocabulary)},
            ${jsonValue(_dialect, input.templates)}, ${jsonValue(_dialect, input.pages)},
            ${jsonValue(_dialect, input.defaults)}, ${input.createdAt}
          )
        `);
      }
      return readPreset(input.key, input.number);
    },
    async getApplication(runKey: string): Promise<PresetApplicationRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${APPLICATION_COLUMNS} FROM preset_application
        WHERE run_key = ${runKey} LIMIT 1
      `);
      return rows[0] ? mapApplication(rows[0]) : null;
    },
    async listApplications(presetKey?: string): Promise<readonly PresetApplicationRecord[]> {
      const rows = presetKey
        ? await session.all<Record<string, unknown>>(sql`
            SELECT ${APPLICATION_COLUMNS} FROM preset_application
            WHERE preset_key = ${presetKey}
            ORDER BY created_at ASC, run_key ASC
          `)
        : await session.all<Record<string, unknown>>(sql`
            SELECT ${APPLICATION_COLUMNS} FROM preset_application
            ORDER BY created_at ASC, run_key ASC
          `);
      return rows.map(mapApplication);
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
