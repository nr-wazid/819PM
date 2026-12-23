import { detectFallbackCycle, newId, normalizeLocalPath } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  LocaleConfigRecord,
  LocaleUpsertOutcome,
  LocalPathRecord,
  TranslationApproveOutcome,
  TranslationRecord,
  TranslationSaveOutcome,
  TranslationSourceRecord,
  TranslationState,
} from "./types";

export interface LocalizationSession {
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
function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}
function mapLocale(row: Record<string, unknown>): LocaleConfigRecord {
  return {
    tag: String(row.tag),
    fallback: row.fallback === null || row.fallback === undefined ? null : String(row.fallback),
    enabled: Boolean(row.enabled),
    isDefault: Boolean(row.is_default),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapSource(row: Record<string, unknown>): TranslationSourceRecord {
  const requiredFields = toJson<unknown>(row.required_fields);
  return {
    subject: String(row.subject_key),
    version: toNumber(row.version, "version"),
    fields: toJson<Record<string, unknown>>(row.fields),
    requiredFields: Array.isArray(requiredFields)
      ? requiredFields.filter((field): field is string => typeof field === "string")
      : [],
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapTranslation(row: Record<string, unknown>, dialect: DatabaseDialect): TranslationRecord {
  return {
    id: String(row.id),
    subject: String(row.subject_key),
    locale: String(row.locale),
    fieldKey: String(row.field_key),
    sourceVersion: toNumber(row.source_version, "source_version"),
    value: dialect === "postgres" ? row.value : toJson<unknown>(row.value),
    state: String(row.state) as TranslationState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapPath(row: Record<string, unknown>): LocalPathRecord {
  return {
    id: String(row.id),
    locale: String(row.locale),
    path: String(row.path),
    subject: String(row.subject_key),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function hasUsableValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  return true;
}

const LOCALE_COLUMNS = sql`tag, fallback, enabled, is_default, created_at, updated_at, revision`;
const SOURCE_COLUMNS = sql`subject_key, version, fields, required_fields, created_at, updated_at, revision`;
const TRANSLATION_COLUMNS = sql`id, subject_key, locale, field_key, source_version, value, state, created_at, updated_at, revision`;
const PATH_COLUMNS = sql`id, locale, path, subject_key, created_at, updated_at`;

export function createLocalizationOperations(
  dialect: DatabaseDialect,
  session: LocalizationSession,
) {
  const readLocales = async (): Promise<LocaleConfigRecord[]> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${LOCALE_COLUMNS} FROM locale_config
      ORDER BY is_default DESC, tag ASC
    `);
    return rows.map(mapLocale);
  };
  const getLocale = async (tag: string): Promise<LocaleConfigRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${LOCALE_COLUMNS} FROM locale_config WHERE tag = ${tag} LIMIT 1
    `);
    return rows[0] ? mapLocale(rows[0]) : null;
  };
  const getSource = async (subject: string): Promise<TranslationSourceRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SOURCE_COLUMNS} FROM translation_source WHERE subject_key = ${subject} LIMIT 1
    `);
    return rows[0] ? mapSource(rows[0]) : null;
  };
  const readTranslations = async (
    subject: string,
    locale: string,
  ): Promise<TranslationRecord[]> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${TRANSLATION_COLUMNS} FROM translation
      WHERE subject_key = ${subject} AND locale = ${locale}
      ORDER BY field_key ASC
    `);
    return rows.map((row) => mapTranslation(row, dialect));
  };
  const getPathForSubject = async (
    subject: string,
    locale: string,
  ): Promise<LocalPathRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${PATH_COLUMNS} FROM local_path
      WHERE subject_key = ${subject} AND locale = ${locale}
      ORDER BY path ASC LIMIT 1
    `);
    return rows[0] ? mapPath(rows[0]) : null;
  };

  return {
    listLocales: readLocales,
    getLocale,
    async upsertLocale(input: {
      tag: string;
      fallback?: string | null;
      enabled?: boolean;
      default?: boolean;
      at: number;
    }): Promise<LocaleUpsertOutcome> {
      const existing = await getLocale(input.tag);
      const all = await readLocales();
      const nextFallback =
        input.fallback !== undefined ? input.fallback : (existing?.fallback ?? null);
      const nextEnabled = input.enabled ?? existing?.enabled ?? true;
      const nextDefault = input.default ?? existing?.isDefault ?? false;
      if (nextFallback === input.tag) {
        return { status: "fallback_cycle", path: `${input.tag} -> ${input.tag}` };
      }
      if (nextFallback !== null && !all.some((locale) => locale.tag === nextFallback)) {
        return { status: "fallback_missing", fallback: nextFallback };
      }
      if (existing?.isDefault && !nextEnabled) return { status: "default_required" };
      if (existing?.isDefault && input.default === false) return { status: "default_required" };
      const candidate = {
        tag: input.tag,
        fallback: nextFallback,
      };
      const nodes = [
        ...all.map((locale) => ({ tag: locale.tag, fallback: locale.fallback })),
        candidate,
      ];
      const cycle = detectFallbackCycle(nodes, input.tag);
      if (cycle) return { status: "fallback_cycle", path: cycle };
      if (nextDefault) {
        await session.run(sql`
          UPDATE locale_config
          SET is_default = ${boolValue(dialect, false)}, updated_at = ${input.at},
              revision = revision + 1
          WHERE is_default = ${boolValue(dialect, true)} AND tag <> ${input.tag}
        `);
      }
      if (existing) {
        await session.run(sql`
          UPDATE locale_config
          SET fallback = ${nextFallback}, enabled = ${boolValue(dialect, nextEnabled)},
              is_default = ${boolValue(dialect, nextDefault)}, updated_at = ${input.at},
              revision = revision + 1
          WHERE tag = ${input.tag}
        `);
      } else {
        await session.run(sql`
          INSERT INTO locale_config (tag, fallback, enabled, is_default, created_at, updated_at, revision)
          VALUES (
            ${input.tag}, ${nextFallback}, ${boolValue(dialect, nextEnabled)},
            ${boolValue(dialect, nextDefault)}, ${input.at}, ${input.at}, 1
          )
        `);
      }
      const saved = await getLocale(input.tag);
      if (!saved) throw new Error("Locale upsert failed");
      return { status: "ok", locale: saved };
    },
    async listSources(): Promise<readonly TranslationSourceRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SOURCE_COLUMNS} FROM translation_source ORDER BY subject_key ASC
      `);
      return rows.map(mapSource);
    },
    getSource,
    async saveSource(input: {
      subject: string;
      fields: Record<string, unknown>;
      requiredFields: readonly string[];
      at: number;
    }): Promise<TranslationSourceRecord> {
      const existing = await getSource(input.subject);
      if (existing) {
        await session.run(sql`
          UPDATE translation_source
          SET version = ${existing.version + 1},
              fields = ${jsonValue(dialect, input.fields)},
              required_fields = ${jsonValue(dialect, input.requiredFields)},
              updated_at = ${input.at}, revision = revision + 1
          WHERE subject_key = ${input.subject}
        `);
      } else {
        await session.run(sql`
          INSERT INTO translation_source (subject_key, version, fields, required_fields, created_at, updated_at, revision)
          VALUES (
            ${input.subject}, 1, ${jsonValue(dialect, input.fields)},
            ${jsonValue(dialect, input.requiredFields)}, ${input.at}, ${input.at}, 1
          )
        `);
      }
      await session.run(sql`
        UPDATE translation
        SET state = 'stale', updated_at = ${input.at}, revision = revision + 1
        WHERE subject_key = ${input.subject} AND state <> 'stale'
      `);
      const saved = await getSource(input.subject);
      if (!saved) throw new Error("Translation source save failed");
      return saved;
    },
    async listTranslations(subject?: string): Promise<readonly TranslationRecord[]> {
      const rows = subject
        ? await session.all<Record<string, unknown>>(sql`
            SELECT ${TRANSLATION_COLUMNS} FROM translation
            WHERE subject_key = ${subject}
            ORDER BY locale ASC, subject_key ASC, field_key ASC
          `)
        : await session.all<Record<string, unknown>>(sql`
            SELECT ${TRANSLATION_COLUMNS} FROM translation
            ORDER BY subject_key ASC, locale ASC, field_key ASC
          `);
      return rows.map((row) => mapTranslation(row, dialect));
    },
    async getLocalPathForSubject(subject: string, locale: string): Promise<LocalPathRecord | null> {
      return getPathForSubject(subject, locale);
    },
    async getLocalPath(locale: string, path: string): Promise<LocalPathRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PATH_COLUMNS} FROM local_path WHERE locale = ${locale} AND path = ${path} LIMIT 1
      `);
      return rows[0] ? mapPath(rows[0]) : null;
    },
    async saveTranslation(input: {
      subject: string;
      locale: string;
      sourceVersion: number;
      fields: Record<string, unknown>;
      path?: string;
      at: number;
    }): Promise<TranslationSaveOutcome> {
      const source = await getSource(input.subject);
      if (!source) return { status: "source_missing" };
      if (input.sourceVersion > source.version) {
        return { status: "source_conflict", currentSourceVersion: source.version };
      }
      const locale = await getLocale(input.locale);
      if (!locale) return { status: "locale_missing" };
      if (!locale.enabled) return { status: "locale_disabled" };
      let normalizedPath: string | null = null;
      let existingSubjectPath: LocalPathRecord | null = null;
      if (input.path !== undefined) {
        normalizedPath = normalizeLocalPath(input.path);
        if (normalizedPath === null) return { status: "path_invalid" };
        const occupantRows = await session.all<Record<string, unknown>>(sql`
          SELECT ${PATH_COLUMNS} FROM local_path
          WHERE locale = ${input.locale} AND path = ${normalizedPath} LIMIT 1
        `);
        if (occupantRows[0]) {
          const occupant = mapPath(occupantRows[0]);
          if (occupant.subject !== input.subject) {
            return { status: "path_conflict", path: normalizedPath, subject: occupant.subject };
          }
        }
        existingSubjectPath = await getPathForSubject(input.subject, input.locale);
      }
      const nextState: TranslationState =
        input.sourceVersion === source.version ? "draft" : "stale";
      for (const [fieldKey, value] of Object.entries(input.fields)) {
        if (dialect === "postgres") {
          await session.run(sql`
            INSERT INTO translation (
              id, subject_key, locale, field_key, source_version, value, state,
              created_at, updated_at, revision
            ) VALUES (
              ${newId()}, ${input.subject}, ${input.locale}, ${fieldKey}, ${input.sourceVersion},
              ${jsonValue(dialect, value)}, ${nextState}, ${input.at}, ${input.at}, 1
            )
            ON CONFLICT (subject_key, locale, field_key) DO UPDATE SET
              source_version = EXCLUDED.source_version,
              value = EXCLUDED.value,
              state = EXCLUDED.state,
              updated_at = EXCLUDED.updated_at,
              revision = translation.revision + 1
          `);
        } else {
          await session.run(sql`
            INSERT INTO translation (
              id, subject_key, locale, field_key, source_version, value, state,
              created_at, updated_at, revision
            ) VALUES (
              ${newId()}, ${input.subject}, ${input.locale}, ${fieldKey}, ${input.sourceVersion},
              ${jsonValue(dialect, value)}, ${nextState}, ${input.at}, ${input.at}, 1
            )
            ON CONFLICT (subject_key, locale, field_key) DO UPDATE SET
              source_version = excluded.source_version,
              value = excluded.value,
              state = excluded.state,
              updated_at = excluded.updated_at,
              revision = translation.revision + 1
          `);
        }
      }
      if (normalizedPath !== null) {
        if (existingSubjectPath && existingSubjectPath.path !== normalizedPath) {
          await session.run(sql`
            DELETE FROM local_path
            WHERE locale = ${input.locale} AND subject_key = ${input.subject} AND path <> ${normalizedPath}
          `);
        }
        const samePath = await session.all<Record<string, unknown>>(sql`
          SELECT ${PATH_COLUMNS} FROM local_path
          WHERE locale = ${input.locale} AND path = ${normalizedPath} LIMIT 1
        `);
        if (samePath[0]) {
          await session.run(sql`
            UPDATE local_path
            SET subject_key = ${input.subject}, updated_at = ${input.at}
            WHERE locale = ${input.locale} AND path = ${normalizedPath}
          `);
        } else {
          await session.run(sql`
            INSERT INTO local_path (id, locale, path, subject_key, created_at, updated_at)
            VALUES (${newId()}, ${input.locale}, ${normalizedPath}, ${input.subject}, ${input.at}, ${input.at})
          `);
        }
      }
      const savedRows = await readTranslations(input.subject, input.locale);
      const state: TranslationState =
        savedRows.length === 0
          ? "draft"
          : savedRows.some((row) => row.state === "stale")
            ? "stale"
            : savedRows.some((row) => row.state === "draft")
              ? "draft"
              : "approved";
      const conflict = state === "stale" || input.sourceVersion !== source.version;
      const pathRecord = await getPathForSubject(input.subject, input.locale);
      return {
        status: "ok",
        state,
        conflict,
        currentSourceVersion: source.version,
        path: pathRecord?.path ?? null,
      };
    },
    async approveTranslation(input: {
      subject: string;
      locale: string;
      sourceVersion: number;
      at: number;
    }): Promise<TranslationApproveOutcome> {
      const source = await getSource(input.subject);
      if (!source) return { status: "source_missing" };
      const locale = await getLocale(input.locale);
      if (!locale) return { status: "locale_missing" };
      if (!locale.enabled) return { status: "locale_disabled" };
      const rows = await readTranslations(input.subject, input.locale);
      const staleFields = rows
        .filter((row) => row.sourceVersion !== source.version)
        .map((row) => row.fieldKey)
        .sort();
      if (input.sourceVersion !== source.version || staleFields.length > 0) {
        return {
          status: "source_conflict",
          currentSourceVersion: source.version,
          fields: staleFields,
        };
      }
      const byField = new Map(rows.map((row) => [row.fieldKey, row]));
      const missingRequired = source.requiredFields.filter((field) => {
        const row = byField.get(field);
        return !row || row.sourceVersion !== source.version || !hasUsableValue(row.value);
      });
      if (missingRequired.length > 0) {
        return { status: "required_missing", missingRequired };
      }
      if (rows.length > 0) {
        await session.run(sql`
          UPDATE translation
          SET state = 'approved', updated_at = ${input.at}, revision = revision + 1
          WHERE subject_key = ${input.subject} AND locale = ${input.locale}
        `);
      }
      return { status: "ok", sourceVersion: source.version, fieldCount: rows.length };
    },
  };
}
