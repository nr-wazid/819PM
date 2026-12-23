import { newId, resolveBrandTokens } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  BrandComponentsRecord,
  BrandIssueRecord,
  BrandPublishOutcome,
  BrandRevisionCreateOutcome,
  BrandRevisionRecord,
  BrandRevisionState,
  DatabaseDialect,
  FontFaceRecord,
  IconRecord,
} from "./types";

export interface BrandSession {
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
function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}
function mapIssue(raw: unknown): BrandIssueRecord | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.code !== "string" || typeof value.token !== "string") return null;
  const severity = value.severity === "error" ? "error" : "warning";
  return {
    code: value.code,
    severity,
    token: value.token,
    relatedToken: typeof value.relatedToken === "string" ? value.relatedToken : null,
    source: Array.isArray(value.source)
      ? value.source.filter((entry): entry is string => typeof entry === "string")
      : [],
    fallback: typeof value.fallback === "string" ? value.fallback : null,
    ratio: typeof value.ratio === "number" ? value.ratio : null,
    message: typeof value.message === "string" ? value.message : "",
  };
}
function mapComponents(raw: unknown): BrandComponentsRecord {
  const fallback: BrandComponentsRecord = {
    button: { background: "#2563eb", color: "#ffffff" },
    body: { background: "#ffffff", color: "#111111", font: null },
    heading: { color: "#111111", font: null },
  };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return fallback;
  const value = raw as Record<string, unknown>;
  const button = (value.button ?? {}) as Record<string, unknown>;
  const body = (value.body ?? {}) as Record<string, unknown>;
  const heading = (value.heading ?? {}) as Record<string, unknown>;
  return {
    button: {
      background:
        typeof button.background === "string" ? button.background : fallback.button.background,
      color: typeof button.color === "string" ? button.color : fallback.button.color,
    },
    body: {
      background: typeof body.background === "string" ? body.background : fallback.body.background,
      color: typeof body.color === "string" ? body.color : fallback.body.color,
      font: typeof body.font === "string" ? body.font : null,
    },
    heading: {
      color: typeof heading.color === "string" ? heading.color : fallback.heading.color,
      font: typeof heading.font === "string" ? heading.font : null,
    },
  };
}
function mapRevision(row: Record<string, unknown>): BrandRevisionRecord {
  const issuesRaw = toJson<unknown>(row.issues);
  const issues = Array.isArray(issuesRaw)
    ? issuesRaw.map(mapIssue).filter((issue): issue is BrandIssueRecord => issue !== null)
    : [];
  return {
    id: String(row.id),
    parentId: nullableString(row.parent_id),
    tokens: toJson<Record<string, unknown>>(row.tokens),
    resolvedTokens: toJson<Record<string, unknown>>(row.resolved_tokens),
    issues,
    components: mapComponents(toJson<unknown>(row.components)),
    logoVersionId: nullableString(row.logo_version_id),
    state: String(row.state) as BrandRevisionState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    publishedAt: nullableNumber(row.published_at, "published_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

function mapFontFace(row: Record<string, unknown>): FontFaceRecord {
  return {
    id: String(row.id),
    family: String(row.family),
    weight: toNumber(row.weight, "weight"),
    assetVersionId: String(row.asset_version_id),
    rightsRef: String(row.rights_ref),
    reviewed: Boolean(row.reviewed),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapIcon(row: Record<string, unknown>): IconRecord {
  return {
    key: String(row.key),
    assetVersionId: String(row.asset_version_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}

const FONT_COLUMNS = sql`id, family, weight, asset_version_id, rights_ref, reviewed, created_at, updated_at`;
const ICON_COLUMNS = sql`key, asset_version_id, created_at, updated_at`;
const REVISION_COLUMNS = sql`id, parent_id, tokens, resolved_tokens, issues, components, logo_version_id, state, created_at, updated_at, published_at, revision`;

export function createBrandOperations(dialect: DatabaseDialect, session: BrandSession) {
  const getRevision = async (id: string): Promise<BrandRevisionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${REVISION_COLUMNS} FROM brand_revision WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapRevision(rows[0]) : null;
  };
  const getFontFace = async (id: string): Promise<FontFaceRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${FONT_COLUMNS} FROM font_face WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapFontFace(rows[0]) : null;
  };
  const getIcon = async (key: string): Promise<IconRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ICON_COLUMNS} FROM icon WHERE key = ${key} LIMIT 1
    `);
    return rows[0] ? mapIcon(rows[0]) : null;
  };
  const getFontAvailability = async (): Promise<{
    approvedFamilies: readonly string[];
    registeredFamilies: readonly string[];
  }> => {
    const registeredRows = await session.all<Record<string, unknown>>(sql`
      SELECT DISTINCT family FROM font_face ORDER BY family ASC
    `);
    const approvedRows = await session.all<Record<string, unknown>>(sql`
      SELECT DISTINCT f.family
      FROM font_face f
      JOIN asset_version v ON v.id = f.asset_version_id
      JOIN asset a ON a.id = v.asset_id
      WHERE f.reviewed = ${boolValue(dialect, true)}
        AND length(trim(f.rights_ref)) > 0
        AND a.state = 'ready'
        AND a.visibility = 'public'
      ORDER BY f.family ASC
    `);
    return {
      approvedFamilies: approvedRows
        .map((row) => row.family)
        .filter((family): family is string => typeof family === "string"),
      registeredFamilies: registeredRows
        .map((row) => row.family)
        .filter((family): family is string => typeof family === "string"),
    };
  };
  return {
    async createRevision(input: {
      id?: string;
      parentId?: string | null;
      tokens: Readonly<Record<string, unknown>>;
      logoVersionId?: string | null;
      at: number;
    }): Promise<BrandRevisionCreateOutcome> {
      let parent: BrandRevisionRecord | null = null;
      if (input.parentId) {
        parent = await getRevision(input.parentId);
        if (!parent) return { status: "parent_missing" };
      }
      const mergedTokens: Record<string, unknown> = {
        ...(parent?.tokens ?? {}),
        ...input.tokens,
      };
      const logoVersionId =
        input.logoVersionId !== undefined ? input.logoVersionId : (parent?.logoVersionId ?? null);
      const availability = await getFontAvailability();
      const approved = new Set(availability.approvedFamilies);
      const blockedFontFamilies = availability.registeredFamilies.filter(
        (family) => !approved.has(family),
      );
      const resolution = resolveBrandTokens({
        tokens: mergedTokens,
        availableFonts: availability.approvedFamilies,
        blockedFontFamilies,
      });
      if (!resolution.ok) {
        if (resolution.code === "token_cycle") {
          return { status: "token_cycle", cycle: resolution.cycle };
        }
        return { status: "invalid_token", token: resolution.token, message: resolution.message };
      }
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO brand_revision (
          id, parent_id, tokens, resolved_tokens, issues, components, logo_version_id, state,
          created_at, updated_at, published_at, revision
        ) VALUES (
          ${id}, ${input.parentId ?? null}, ${jsonValue(dialect, mergedTokens)},
          ${jsonValue(dialect, resolution.resolvedTokens)},
          ${jsonValue(dialect, resolution.issues)},
          ${jsonValue(dialect, resolution.components)}, ${logoVersionId}, 'draft',
          ${input.at}, ${input.at}, NULL, 1
        )
      `);
      const created = await getRevision(id);
      if (!created) throw new Error("Brand revision insert failed");
      return { status: "ok", revision: created };
    },
    getRevision,
    async listRevisions(): Promise<readonly BrandRevisionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REVISION_COLUMNS} FROM brand_revision
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapRevision);
    },
    async getLatestRevision(): Promise<BrandRevisionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REVISION_COLUMNS} FROM brand_revision
        ORDER BY created_at DESC, id DESC LIMIT 1
      `);
      return rows[0] ? mapRevision(rows[0]) : null;
    },
    async getPublishedRevision(): Promise<BrandRevisionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REVISION_COLUMNS} FROM brand_revision
        WHERE state = 'published'
        ORDER BY published_at DESC, id DESC LIMIT 1
      `);
      return rows[0] ? mapRevision(rows[0]) : null;
    },
    async publishRevision(id: string, at: number): Promise<BrandPublishOutcome> {
      const existing = await getRevision(id);
      if (!existing) return { status: "missing" };
      if (existing.state === "published") return { status: "ok", revision: existing };
      await session.run(sql`
        UPDATE brand_revision
        SET state = 'superseded', updated_at = ${at}, revision = revision + 1
        WHERE state = 'published' AND id <> ${id}
      `);
      await session.run(sql`
        UPDATE brand_revision
        SET state = 'published', published_at = ${at}, updated_at = ${at},
            revision = revision + 1
        WHERE id = ${id}
      `);
      const updated = await getRevision(id);
      if (!updated) throw new Error("Brand revision publish lost its row");
      return { status: "ok", revision: updated };
    },
    getFontAvailability,
    async listFontFaces(): Promise<readonly FontFaceRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FONT_COLUMNS} FROM font_face ORDER BY family ASC, weight ASC, id ASC
      `);
      return rows.map(mapFontFace);
    },
    getFontFace,
    async createFontFace(input: {
      family: string;
      weight: number;
      assetVersionId: string;
      rightsRef: string;
      reviewed: boolean;
      at: number;
    }): Promise<FontFaceRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO font_face (
          id, family, weight, asset_version_id, rights_ref, reviewed, created_at, updated_at
        ) VALUES (
          ${id}, ${input.family}, ${input.weight}, ${input.assetVersionId}, ${input.rightsRef},
          ${boolValue(dialect, input.reviewed)}, ${input.at}, ${input.at}
        )
      `);
      const created = await getFontFace(id);
      if (!created) throw new Error("Font face insert failed");
      return created;
    },
    async updateFontFace(input: {
      id: string;
      rightsRef?: string;
      reviewed?: boolean;
      at: number;
    }): Promise<FontFaceRecord | null> {
      const existing = await getFontFace(input.id);
      if (!existing) return null;
      const rightsRef = input.rightsRef ?? existing.rightsRef;
      const reviewed = input.reviewed ?? existing.reviewed;
      await session.run(sql`
        UPDATE font_face
        SET rights_ref = ${rightsRef}, reviewed = ${boolValue(dialect, reviewed)},
            updated_at = ${input.at}
        WHERE id = ${input.id}
      `);
      return getFontFace(input.id);
    },
    async deleteFontFace(id: string): Promise<boolean> {
      const existing = await getFontFace(id);
      if (!existing) return false;
      await session.run(sql`DELETE FROM font_face WHERE id = ${id}`);
      return true;
    },
    async listIcons(): Promise<readonly IconRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ICON_COLUMNS} FROM icon ORDER BY key ASC
      `);
      return rows.map(mapIcon);
    },
    getIcon,
    async upsertIcon(input: {
      key: string;
      assetVersionId: string;
      at: number;
    }): Promise<IconRecord> {
      const existing = await getIcon(input.key);
      if (existing) {
        await session.run(sql`
          UPDATE icon
          SET asset_version_id = ${input.assetVersionId}, updated_at = ${input.at}
          WHERE key = ${input.key}
        `);
      } else {
        await session.run(sql`
          INSERT INTO icon (key, asset_version_id, created_at, updated_at)
          VALUES (${input.key}, ${input.assetVersionId}, ${input.at}, ${input.at})
        `);
      }
      const saved = await getIcon(input.key);
      if (!saved) throw new Error("Icon upsert failed");
      return saved;
    },
    async deleteIcon(key: string): Promise<boolean> {
      const existing = await getIcon(key);
      if (!existing) return false;
      await session.run(sql`DELETE FROM icon WHERE key = ${key}`);
      return true;
    },
  };
}
