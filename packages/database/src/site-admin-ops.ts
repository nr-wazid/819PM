import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  SiteCookieCategoryRecord,
  SiteLegalPageRecord,
  SiteScriptRecord,
} from "./types";

export interface SiteAdminSession {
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
function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}
function toBool(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value === "true" || value === "1";
  return Boolean(value);
}

const CATEGORY_COLUMNS = sql`key, name, description, required, default_enabled, purpose, channel, version, updated_at`;
const SCRIPT_COLUMNS = sql`id, provider, purpose, placement, origin, consent_category, digest, approved_by_user_id, enabled, created_at, updated_at`;
const LEGAL_COLUMNS = sql`id, kind, locale, page_key, title, body, version, created_at`;

function mapCategory(row: Record<string, unknown>): SiteCookieCategoryRecord {
  return {
    key: String(row.key),
    name: String(row.name),
    description: String(row.description),
    required: toBool(row.required),
    defaultEnabled: toBool(row.default_enabled),
    purpose: nullableString(row.purpose),
    channel: nullableString(row.channel),
    version: toNumber(row.version, "version"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapScript(row: Record<string, unknown>): SiteScriptRecord {
  return {
    id: String(row.id),
    provider: String(row.provider),
    purpose: String(row.purpose),
    placement: String(row.placement) as SiteScriptRecord["placement"],
    origin: String(row.origin),
    consentCategory: String(row.consent_category),
    digest: String(row.digest),
    approvedByUserId: nullableString(row.approved_by_user_id),
    enabled: toBool(row.enabled),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapLegal(row: Record<string, unknown>): SiteLegalPageRecord {
  return {
    id: String(row.id),
    kind: String(row.kind) as SiteLegalPageRecord["kind"],
    locale: String(row.locale),
    pageKey: String(row.page_key),
    title: String(row.title),
    body: String(row.body),
    version: toNumber(row.version, "version"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createSiteAdminOperations(dialect: DatabaseDialect, session: SiteAdminSession) {
  const getScript = async (id: string): Promise<SiteScriptRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SCRIPT_COLUMNS} FROM site_script WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapScript(rows[0]) : null;
  };
  return {
    async listCookieCategories(): Promise<readonly SiteCookieCategoryRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CATEGORY_COLUMNS} FROM site_cookie_category
        ORDER BY key ASC
      `);
      return rows.map(mapCategory);
    },
    async getCookieCategory(key: string): Promise<SiteCookieCategoryRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CATEGORY_COLUMNS} FROM site_cookie_category
        WHERE key = ${key} LIMIT 1
      `);
      return rows[0] ? mapCategory(rows[0]) : null;
    },
    async listScripts(): Promise<readonly SiteScriptRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCRIPT_COLUMNS} FROM site_script
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapScript);
    },
    getScript,
    async createScript(input: {
      provider: string;
      purpose: string;
      placement: "head" | "body_start" | "body_end";
      origin: string;
      consentCategory: string;
      digest: string;
      at: number;
    }): Promise<SiteScriptRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO site_script (
          id, provider, purpose, placement, origin, consent_category, digest,
          approved_by_user_id, enabled, created_at, updated_at
        ) VALUES (
          ${id}, ${input.provider}, ${input.purpose}, ${input.placement},
          ${input.origin}, ${input.consentCategory}, ${input.digest},
          NULL, ${boolValue(dialect, false)}, ${input.at}, ${input.at}
        )
      `);
      const created = await getScript(id);
      if (!created) throw new Error("Site script create failed");
      return created;
    },
    async setScriptApproval(input: {
      id: string;
      approvedByUserId: string | null;
      at: number;
    }): Promise<SiteScriptRecord | null> {
      const existing = await getScript(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE site_script
        SET approved_by_user_id = ${input.approvedByUserId},
            enabled = ${input.approvedByUserId === null ? boolValue(dialect, false) : boolValue(dialect, existing.enabled)},
            updated_at = ${input.at}
        WHERE id = ${input.id}
      `);
      return getScript(input.id);
    },
    async setScriptEnabled(input: {
      id: string;
      enabled: boolean;
      at: number;
    }): Promise<SiteScriptRecord | null> {
      const existing = await getScript(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE site_script
        SET enabled = ${boolValue(dialect, input.enabled)}, updated_at = ${input.at}
        WHERE id = ${input.id}
      `);
      return getScript(input.id);
    },
    async listLegalPages(): Promise<readonly SiteLegalPageRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LEGAL_COLUMNS} FROM site_legal_page
        ORDER BY kind ASC, locale ASC, version DESC
      `);
      return rows.map(mapLegal);
    },
    async getLatestLegalPage(kind: string, locale: string): Promise<SiteLegalPageRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LEGAL_COLUMNS} FROM site_legal_page
        WHERE kind = ${kind} AND locale = ${locale}
        ORDER BY version DESC LIMIT 1
      `);
      return rows[0] ? mapLegal(rows[0]) : null;
    },
    async createLegalPage(input: {
      kind: string;
      locale: string;
      pageKey: string;
      title: string;
      body: string;
      at: number;
    }): Promise<SiteLegalPageRecord> {
      const maxRows = await session.all<Record<string, unknown>>(sql`
        SELECT COALESCE(MAX(version), 0) AS max_version FROM site_legal_page
        WHERE kind = ${input.kind} AND locale = ${input.locale}
      `);
      const version = toNumber(maxRows[0]?.max_version ?? 0, "version") + 1;
      const id = newId();
      await session.run(sql`
        INSERT INTO site_legal_page (id, kind, locale, page_key, title, body, version, created_at)
        VALUES (
          ${id}, ${input.kind}, ${input.locale}, ${input.pageKey}, ${input.title},
          ${input.body}, ${version}, ${input.at}
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LEGAL_COLUMNS} FROM site_legal_page WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Site legal page create failed");
      return mapLegal(rows[0]);
    },
  };
}
