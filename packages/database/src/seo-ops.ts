import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  SeoApprovedOriginRecord,
  SeoLinkFindingRecord,
  SeoLinkResult,
  SeoMetaRecord,
  SeoPreviewProviderKind,
  SeoPreviewProviderRecord,
  SeoPreviewProviderState,
  SeoScanRecord,
  SeoScanResult,
} from "./types";

export interface SeoSession {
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
function _nullableNumber(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : toNumber(value, field);
}
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
function toBool(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value === "true" || value === "1";
  return Boolean(value);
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

const META_COLUMNS = sql`subject, locale, title, description, canonical, social_image_asset_version_id, indexable, schema_json, revision, updated_at, updated_by_user_id`;
const SCAN_COLUMNS = sql`id, scan_id, release_id, url, checked_at, result, detail, created_at`;
const ORIGIN_COLUMNS = sql`origin, created_at, created_by_user_id`;
const LINK_FINDING_COLUMNS = sql`id, scan_id, release_id, source_url, source_page_key, source_kind, node_ids, link_kind, target, resolved_path, result, detail, checked_at, created_at`;
const PREVIEW_PROVIDER_COLUMNS = sql`key, kind, label, state, revision, created_at, updated_at, updated_by_user_id`;

function mapMeta(row: Record<string, unknown>): SeoMetaRecord {
  return {
    subject: String(row.subject),
    locale: String(row.locale),
    title: String(row.title),
    description: String(row.description),
    canonical: nullableString(row.canonical),
    socialImageAssetVersionId: nullableString(row.social_image_asset_version_id),
    indexable: toBool(row.indexable),
    schema: toJson<Record<string, unknown>>(row.schema_json),
    revision: toNumber(row.revision, "revision"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    updatedByUserId: nullableString(row.updated_by_user_id),
  };
}
function mapScan(row: Record<string, unknown>): SeoScanRecord {
  const detail = row.detail;
  return {
    id: String(row.id),
    scanId: String(row.scan_id),
    releaseId: String(row.release_id),
    url: String(row.url),
    checkedAt: toNumber(row.checked_at, "checked_at"),
    result: String(row.result) as SeoScanResult,
    detail:
      detail === null || detail === undefined ? null : toJson<Record<string, unknown>>(detail),
  };
}
function toStringArray(value: unknown): readonly string[] {
  const parsed = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
  return Array.isArray(parsed) ? parsed.map((entry) => String(entry)) : [];
}
function mapOrigin(row: Record<string, unknown>): SeoApprovedOriginRecord {
  return {
    origin: String(row.origin),
    createdAt: toNumber(row.created_at, "created_at"),
    createdByUserId: nullableString(row.created_by_user_id),
  };
}
function mapPreviewProvider(row: Record<string, unknown>): SeoPreviewProviderRecord {
  return {
    key: String(row.key),
    kind: String(row.kind) as SeoPreviewProviderKind,
    label: String(row.label),
    state: String(row.state) as SeoPreviewProviderState,
    revision: toNumber(row.revision, "revision"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    updatedByUserId: nullableString(row.updated_by_user_id),
  };
}
function mapLinkFinding(row: Record<string, unknown>): SeoLinkFindingRecord {
  const detail = row.detail;
  return {
    id: String(row.id),
    scanId: String(row.scan_id),
    releaseId: String(row.release_id),
    sourceUrl: String(row.source_url),
    sourcePageKey: String(row.source_page_key),
    sourceKind: String(row.source_kind) as SeoLinkFindingRecord["sourceKind"],
    nodeIds: toStringArray(row.node_ids),
    linkKind: String(row.link_kind) as SeoLinkFindingRecord["linkKind"],
    target: String(row.target),
    resolvedPath: nullableString(row.resolved_path),
    result: String(row.result) as SeoLinkResult,
    detail:
      detail === null || detail === undefined ? null : toJson<Record<string, unknown>>(detail),
    checkedAt: toNumber(row.checked_at, "checked_at"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createSeoOperations(dialect: DatabaseDialect, session: SeoSession) {
  const getMeta = async (subject: string, locale: string): Promise<SeoMetaRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${META_COLUMNS} FROM seo_meta
      WHERE subject = ${subject} AND locale = ${locale} LIMIT 1
    `);
    return rows[0] ? mapMeta(rows[0]) : null;
  };

  return {
    getMeta,
    async listMeta(): Promise<readonly SeoMetaRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${META_COLUMNS} FROM seo_meta ORDER BY subject ASC, locale ASC
      `);
      return rows.map(mapMeta);
    },
    async upsertMeta(input: {
      subject: string;
      locale: string;
      title: string;
      description: string;
      canonical: string | null;
      socialImageAssetVersionId: string | null;
      indexable: boolean;
      schema: Record<string, unknown>;
      updatedByUserId: string | null;
      at: number;
    }): Promise<SeoMetaRecord> {
      const existing = await getMeta(input.subject, input.locale);
      if (existing) {
        await session.run(sql`
          UPDATE seo_meta
          SET title = ${input.title},
              description = ${input.description},
              canonical = ${input.canonical},
              social_image_asset_version_id = ${input.socialImageAssetVersionId},
              indexable = ${boolValue(dialect, input.indexable)},
              schema_json = ${jsonValue(dialect, input.schema)},
              revision = revision + 1,
              updated_at = ${input.at},
              updated_by_user_id = ${input.updatedByUserId}
          WHERE subject = ${input.subject} AND locale = ${input.locale}
        `);
      } else {
        await session.run(sql`
          INSERT INTO seo_meta (
            subject, locale, title, description, canonical, social_image_asset_version_id,
            indexable, schema_json, revision, updated_at, updated_by_user_id
          ) VALUES (
            ${input.subject}, ${input.locale}, ${input.title}, ${input.description},
            ${input.canonical}, ${input.socialImageAssetVersionId},
            ${boolValue(dialect, input.indexable)}, ${jsonValue(dialect, input.schema)},
            1, ${input.at}, ${input.updatedByUserId}
          )
        `);
      }
      const saved = await getMeta(input.subject, input.locale);
      if (!saved) throw new Error("SEO metadata upsert failed");
      return saved;
    },
    async insertScanBatch(input: {
      releaseId: string;
      scanId: string;
      checkedAt: number;
      entries: readonly {
        readonly url: string;
        readonly result: SeoScanResult;
        readonly detail: Record<string, unknown> | null;
      }[];
      at: number;
    }): Promise<readonly SeoScanRecord[]> {
      for (const entry of input.entries) {
        const detail = entry.detail === null ? null : jsonValue(dialect, entry.detail);
        if (dialect === "postgres") {
          await session.run(sql`
            INSERT INTO seo_scan (
              id, scan_id, release_id, url, checked_at, result, detail, created_at
            ) VALUES (
              ${newId()}, ${input.scanId}, ${input.releaseId}, ${entry.url},
              ${input.checkedAt}, ${entry.result}, ${detail}, ${input.at}
            ) ON CONFLICT (scan_id, url) DO NOTHING
          `);
        } else {
          await session.run(sql`
            INSERT OR IGNORE INTO seo_scan (
              id, scan_id, release_id, url, checked_at, result, detail, created_at
            ) VALUES (
              ${newId()}, ${input.scanId}, ${input.releaseId}, ${entry.url},
              ${input.checkedAt}, ${entry.result}, ${detail}, ${input.at}
            )
          `);
        }
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCAN_COLUMNS} FROM seo_scan
        WHERE scan_id = ${input.scanId}
        ORDER BY url ASC
      `);
      return rows.map(mapScan);
    },
    async listScans(releaseId: string): Promise<readonly SeoScanRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCAN_COLUMNS} FROM seo_scan
        WHERE release_id = ${releaseId}
        ORDER BY checked_at DESC, scan_id DESC, url ASC
        LIMIT 500
      `);
      return rows.map(mapScan);
    },
    async listApprovedOrigins(): Promise<readonly SeoApprovedOriginRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ORIGIN_COLUMNS} FROM seo_approved_origin ORDER BY origin ASC
      `);
      return rows.map(mapOrigin);
    },
    async replaceApprovedOrigins(input: {
      origins: readonly string[];
      createdByUserId: string | null;
      at: number;
    }): Promise<readonly SeoApprovedOriginRecord[]> {
      await session.run(sql`DELETE FROM seo_approved_origin`);
      for (const origin of input.origins) {
        await session.run(sql`
          INSERT INTO seo_approved_origin (origin, created_at, created_by_user_id)
          VALUES (${origin}, ${input.at}, ${input.createdByUserId})
        `);
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ORIGIN_COLUMNS} FROM seo_approved_origin ORDER BY origin ASC
      `);
      return rows.map(mapOrigin);
    },
    async insertLinkFindings(input: {
      scanId: string;
      releaseId: string;
      checkedAt: number;
      findings: readonly {
        readonly sourceUrl: string;
        readonly sourcePageKey: string;
        readonly sourceKind: "page" | "menu";
        readonly nodeIds: readonly string[];
        readonly linkKind: "internal" | "external";
        readonly target: string;
        readonly resolvedPath: string | null;
        readonly result: SeoLinkResult;
        readonly detail: Record<string, unknown> | null;
      }[];
      at: number;
    }): Promise<readonly SeoLinkFindingRecord[]> {
      for (const finding of input.findings) {
        const nodeIds = jsonValue(dialect, finding.nodeIds);
        const detail = finding.detail === null ? null : jsonValue(dialect, finding.detail);
        if (dialect === "postgres") {
          await session.run(sql`
            INSERT INTO seo_link_finding (
              id, scan_id, release_id, source_url, source_page_key, source_kind, node_ids,
              link_kind, target, resolved_path, result, detail, checked_at, created_at
            ) VALUES (
              ${newId()}, ${input.scanId}, ${input.releaseId}, ${finding.sourceUrl},
              ${finding.sourcePageKey}, ${finding.sourceKind}, ${nodeIds},
              ${finding.linkKind}, ${finding.target}, ${finding.resolvedPath}, ${finding.result},
              ${detail}, ${input.checkedAt}, ${input.at}
            ) ON CONFLICT (scan_id, source_url, target) DO NOTHING
          `);
        } else {
          await session.run(sql`
            INSERT OR IGNORE INTO seo_link_finding (
              id, scan_id, release_id, source_url, source_page_key, source_kind, node_ids,
              link_kind, target, resolved_path, result, detail, checked_at, created_at
            ) VALUES (
              ${newId()}, ${input.scanId}, ${input.releaseId}, ${finding.sourceUrl},
              ${finding.sourcePageKey}, ${finding.sourceKind}, ${nodeIds},
              ${finding.linkKind}, ${finding.target}, ${finding.resolvedPath}, ${finding.result},
              ${detail}, ${input.checkedAt}, ${input.at}
            )
          `);
        }
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LINK_FINDING_COLUMNS} FROM seo_link_finding
        WHERE scan_id = ${input.scanId}
        ORDER BY source_url ASC, target ASC, id ASC
      `);
      return rows.map(mapLinkFinding);
    },
    async listLinkFindings(scanId: string): Promise<readonly SeoLinkFindingRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LINK_FINDING_COLUMNS} FROM seo_link_finding
        WHERE scan_id = ${scanId}
        ORDER BY source_url ASC, target ASC, id ASC
      `);
      return rows.map(mapLinkFinding);
    },
    async listPreviewProviders(): Promise<readonly SeoPreviewProviderRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PREVIEW_PROVIDER_COLUMNS} FROM seo_preview_provider ORDER BY key ASC
      `);
      return rows.map(mapPreviewProvider);
    },
    async upsertPreviewProvider(input: {
      key: string;
      kind: SeoPreviewProviderKind;
      label: string;
      state: SeoPreviewProviderState;
      updatedByUserId: string | null;
      at: number;
    }): Promise<SeoPreviewProviderRecord> {
      const existingRows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PREVIEW_PROVIDER_COLUMNS} FROM seo_preview_provider
        WHERE key = ${input.key} LIMIT 1
      `);
      if (existingRows[0]) {
        await session.run(sql`
          UPDATE seo_preview_provider
          SET kind = ${input.kind}, label = ${input.label}, state = ${input.state},
              revision = revision + 1, updated_at = ${input.at},
              updated_by_user_id = ${input.updatedByUserId}
          WHERE key = ${input.key}
        `);
      } else {
        await session.run(sql`
          INSERT INTO seo_preview_provider (
            key, kind, label, state, revision, created_at, updated_at, updated_by_user_id
          ) VALUES (
            ${input.key}, ${input.kind}, ${input.label}, ${input.state}, 1,
            ${input.at}, ${input.at}, ${input.updatedByUserId}
          )
        `);
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PREVIEW_PROVIDER_COLUMNS} FROM seo_preview_provider
        WHERE key = ${input.key} LIMIT 1
      `);
      const saved = rows[0];
      if (!saved) throw new Error("SEO preview provider upsert failed");
      return mapPreviewProvider(saved);
    },
  };
}
