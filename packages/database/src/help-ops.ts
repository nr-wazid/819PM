import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  HelpArticleRecord,
  HelpGuideRecord,
  HelpProgressRecord,
} from "./types";

export interface HelpSession {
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
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function _jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}

const ARTICLE_COLUMNS = sql`key, locale, release_range, title, body, surface, error_code, requires_modules, requires_abilities, actions, created_at`;
const GUIDE_COLUMNS = sql`key, version, title, steps, requires, release_range, created_at`;

function mapArticle(row: Record<string, unknown>): HelpArticleRecord {
  return {
    key: String(row.key),
    locale: String(row.locale),
    releaseRange: String(row.release_range),
    title: String(row.title),
    body: String(row.body),
    surface: String(row.surface),
    errorCode: nullableString(row.error_code),
    requiresModules: toJson<readonly string[]>(row.requires_modules),
    requiresAbilities: toJson<readonly string[]>(row.requires_abilities),
    actions: toJson<readonly Record<string, unknown>[]>(row.actions),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapGuide(row: Record<string, unknown>): HelpGuideRecord {
  return {
    key: String(row.key),
    version: toNumber(row.version, "version"),
    title: String(row.title),
    steps: toJson<readonly Record<string, unknown>[]>(row.steps),
    requires: toJson<Readonly<Record<string, unknown>>>(row.requires),
    releaseRange: String(row.release_range),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createHelpOperations(_dialect: DatabaseDialect, session: HelpSession) {
  return {
    async listArticles(): Promise<readonly HelpArticleRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ARTICLE_COLUMNS} FROM help_article
        ORDER BY key ASC, locale ASC, release_range ASC
      `);
      return rows.map(mapArticle);
    },
    async listGuides(): Promise<readonly HelpGuideRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${GUIDE_COLUMNS} FROM help_walkthrough ORDER BY key ASC, version DESC
      `);
      return rows.map(mapGuide);
    },
    async getGuide(key: string): Promise<HelpGuideRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${GUIDE_COLUMNS} FROM help_walkthrough WHERE key = ${key} ORDER BY version DESC LIMIT 1
      `);
      return rows[0] ? mapGuide(rows[0]) : null;
    },
    async getProgress(userId: string, guideKey: string): Promise<HelpProgressRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT user_id, guide_key, step, updated_at FROM help_progress
        WHERE user_id = ${userId} AND guide_key = ${guideKey} LIMIT 1
      `);
      const row = rows[0];
      if (!row) return null;
      return {
        userId: String(row.user_id),
        guideKey: String(row.guide_key),
        step: String(row.step),
        updatedAt: toNumber(row.updated_at, "updated_at"),
      };
    },
    async saveProgress(input: {
      userId: string;
      guideKey: string;
      step: string;
      at: number;
    }): Promise<HelpProgressRecord> {
      await session.run(sql`
        INSERT INTO help_progress (user_id, guide_key, step, updated_at)
        VALUES (${input.userId}, ${input.guideKey}, ${input.step}, ${input.at})
        ON CONFLICT (user_id, guide_key)
        DO UPDATE SET step = excluded.step, updated_at = excluded.updated_at
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT user_id, guide_key, step, updated_at FROM help_progress
        WHERE user_id = ${input.userId} AND guide_key = ${input.guideKey} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Help progress save failed");
      return {
        userId: String(rows[0].user_id),
        guideKey: String(rows[0].guide_key),
        step: String(rows[0].step),
        updatedAt: toNumber(rows[0].updated_at, "updated_at"),
      };
    },
  };
}
