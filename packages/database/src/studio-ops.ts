import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  DesignBindingRecord,
  DesignIssueRecord,
  DesignRecord,
  DesignReleaseOutcome,
  DesignRevisionCreateOutcome,
  DesignRevisionRecord,
  DesignSharedSectionRecord,
} from "./types";

export interface StudioSession {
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
function mapDesign(row: Record<string, unknown>): DesignRecord {
  return {
    id: String(row.id),
    pageKey: String(row.page_key),
    locale: String(row.locale),
    headRevisionId: nullableString(row.head_revision_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapIssue(raw: unknown): DesignIssueRecord | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.code !== "string" || typeof value.message !== "string") return null;
  return {
    code: value.code,
    severity: value.severity === "error" ? "error" : "warning",
    nodeId: typeof value.nodeId === "string" ? value.nodeId : null,
    fieldId: typeof value.fieldId === "string" ? value.fieldId : null,
    sourceKey: typeof value.sourceKey === "string" ? value.sourceKey : null,
    subfield: typeof value.subfield === "string" ? value.subfield : null,
    message: value.message,
  };
}
function mapRevision(row: Record<string, unknown>): DesignRevisionRecord {
  const issuesRaw = toJson<unknown>(row.issues);
  const issues = Array.isArray(issuesRaw)
    ? issuesRaw.map(mapIssue).filter((issue): issue is DesignIssueRecord => issue !== null)
    : [];
  return {
    id: String(row.id),
    designId: String(row.design_id),
    baseRevisionId: nullableString(row.base_revision_id),
    schemaVersion: toNumber(row.schema_version, "schema_version"),
    tree: toJson<Record<string, unknown>>(row.tree),
    authorUserId: String(row.author_user_id),
    issues,
    status: String(row.status) as "draft" | "released",
    releasedAt: nullableNumber(row.released_at, "released_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapBinding(row: Record<string, unknown>): DesignBindingRecord {
  return {
    id: String(row.id),
    revisionId: String(row.revision_id),
    nodeId: String(row.node_id),
    prop: String(row.prop),
    fieldId: String(row.field_id),
    sourceKey: String(row.source_key),
    subfield: nullableString(row.subfield),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapSharedSection(row: Record<string, unknown>): DesignSharedSectionRecord {
  return {
    key: String(row.key),
    content: toJson<Record<string, unknown>>(row.content),
    revision: toNumber(row.revision, "revision"),
    updatedByUserId: String(row.updated_by_user_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}

const DESIGN_COLUMNS = sql`id, page_key, locale, head_revision_id, created_at, updated_at, revision`;
const REVISION_COLUMNS = sql`id, design_id, base_revision_id, schema_version, tree, author_user_id, issues, status, released_at, created_at, updated_at, revision`;
const BINDING_COLUMNS = sql`id, revision_id, node_id, prop, field_id, source_key, subfield, created_at`;
const SHARED_SECTION_COLUMNS = sql`key, content, revision, updated_by_user_id, created_at, updated_at`;

export function createStudioOperations(dialect: DatabaseDialect, session: StudioSession) {
  const getDesign = async (id: string): Promise<DesignRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${DESIGN_COLUMNS} FROM design WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapDesign(rows[0]) : null;
  };
  const getRevision = async (id: string): Promise<DesignRevisionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${REVISION_COLUMNS} FROM design_revision WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapRevision(rows[0]) : null;
  };

  return {
    async getOrCreateDesign(input: {
      pageKey: string;
      locale: string;
      at: number;
    }): Promise<{ design: DesignRecord; created: boolean }> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT ${DESIGN_COLUMNS} FROM design
        WHERE page_key = ${input.pageKey} AND locale = ${input.locale} LIMIT 1
      `);
      if (existing[0]) return { design: mapDesign(existing[0]), created: false };
      const id = newId();
      await session.run(sql`
        INSERT INTO design (id, page_key, locale, head_revision_id, created_at, updated_at, revision)
        VALUES (${id}, ${input.pageKey}, ${input.locale}, NULL, ${input.at}, ${input.at}, 1)
      `);
      const created = await getDesign(id);
      if (!created) throw new Error("Design insert failed");
      return { design: created, created: true };
    },
    getDesign,
    async listDesigns(): Promise<readonly DesignRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${DESIGN_COLUMNS} FROM design ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapDesign);
    },
    getRevision,
    async listRevisions(designId: string): Promise<readonly DesignRevisionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REVISION_COLUMNS} FROM design_revision
        WHERE design_id = ${designId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapRevision);
    },
    async listHeadRevisions(): Promise<readonly DesignRevisionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT r.id, r.design_id, r.base_revision_id, r.schema_version, r.tree,
               r.author_user_id, r.issues, r.status, r.released_at, r.created_at,
               r.updated_at, r.revision
        FROM design d
        JOIN design_revision r ON r.id = d.head_revision_id
        ORDER BY d.created_at ASC, d.id ASC
      `);
      return rows.map(mapRevision);
    },
    async createRevision(input: {
      designId: string;
      baseRevisionId: string | null;
      schemaVersion: number;
      tree: Record<string, unknown>;
      authorUserId: string;
      issues: readonly DesignIssueRecord[];
      bindings: readonly {
        readonly nodeId: string;
        readonly prop: string;
        readonly fieldId: string;
        readonly sourceKey: string;
        readonly subfield?: string | null;
      }[];
      at: number;
    }): Promise<DesignRevisionCreateOutcome> {
      const design = await getDesign(input.designId);
      if (!design) return { status: "design_missing" };
      if (design.headRevisionId !== input.baseRevisionId) {
        return { status: "conflict", currentHeadRevisionId: design.headRevisionId };
      }
      const revisionId = newId();
      await session.run(sql`
        INSERT INTO design_revision (
          id, design_id, base_revision_id, schema_version, tree, author_user_id, issues,
          status, released_at, created_at, updated_at, revision
        ) VALUES (
          ${revisionId}, ${input.designId}, ${input.baseRevisionId}, ${input.schemaVersion},
          ${jsonValue(dialect, input.tree)}, ${input.authorUserId},
          ${jsonValue(dialect, input.issues)}, 'draft', NULL, ${input.at}, ${input.at}, 1
        )
      `);
      for (const binding of input.bindings) {
        await session.run(sql`
          INSERT INTO design_binding (
            id, revision_id, node_id, prop, field_id, source_key, subfield, created_at
          ) VALUES (
            ${newId()}, ${revisionId}, ${binding.nodeId}, ${binding.prop}, ${binding.fieldId},
            ${binding.sourceKey}, ${binding.subfield ?? null}, ${input.at}
          )
        `);
      }
      const baseMatches =
        input.baseRevisionId === null
          ? sql`head_revision_id IS NULL`
          : dialect === "postgres"
            ? sql`head_revision_id = ${input.baseRevisionId}`
            : sql`head_revision_id IS ${input.baseRevisionId}`;
      await session.run(sql`
        UPDATE design
        SET head_revision_id = ${revisionId}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.designId} AND ${baseMatches}
      `);
      const updatedDesign = await getDesign(input.designId);
      if (!updatedDesign) {
        await session.run(sql`DELETE FROM design_binding WHERE revision_id = ${revisionId}`);
        await session.run(sql`DELETE FROM design_revision WHERE id = ${revisionId}`);
        return { status: "design_missing" };
      }
      if (updatedDesign.headRevisionId !== revisionId) {
        await session.run(sql`DELETE FROM design_binding WHERE revision_id = ${revisionId}`);
        await session.run(sql`DELETE FROM design_revision WHERE id = ${revisionId}`);
        return {
          status: "conflict",
          currentHeadRevisionId: updatedDesign.headRevisionId,
        };
      }
      const revision = await getRevision(revisionId);
      if (!revision) throw new Error("Design revision insert failed");
      return { status: "ok", revision };
    },
    async releaseRevision(input: {
      designId: string;
      revisionId: string;
      at: number;
    }): Promise<DesignReleaseOutcome> {
      const design = await getDesign(input.designId);
      if (!design) return { status: "design_missing" };
      const revision = await getRevision(input.revisionId);
      if (!revision || revision.designId !== input.designId) {
        return { status: "revision_missing" };
      }
      if (revision.status === "released") return { status: "ok", revision };
      if (design.headRevisionId !== input.revisionId) {
        return { status: "not_head", headRevisionId: design.headRevisionId };
      }
      const blocking = revision.issues.filter((issue) => issue.severity === "error");
      if (blocking.length > 0) return { status: "blocked", issues: blocking };
      await session.run(sql`
        UPDATE design_revision
        SET status = 'released', released_at = ${input.at}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.revisionId}
      `);
      const released = await getRevision(input.revisionId);
      if (!released) throw new Error("Design release lost its row");
      return { status: "ok", revision: released };
    },
    async listBindings(revisionId: string): Promise<readonly DesignBindingRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BINDING_COLUMNS} FROM design_binding
        WHERE revision_id = ${revisionId}
        ORDER BY node_id ASC, prop ASC
      `);
      return rows.map(mapBinding);
    },
    async getSharedSection(key: string): Promise<DesignSharedSectionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SHARED_SECTION_COLUMNS} FROM design_shared_section
        WHERE key = ${key} LIMIT 1
      `);
      return rows[0] ? mapSharedSection(rows[0]) : null;
    },
    async listSharedSections(): Promise<readonly DesignSharedSectionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SHARED_SECTION_COLUMNS} FROM design_shared_section
        ORDER BY key ASC
      `);
      return rows.map(mapSharedSection);
    },
    async createSharedSection(input: {
      key: string;
      content: Record<string, unknown>;
      userId: string;
      at: number;
    }): Promise<DesignSharedSectionRecord | null> {
      const inserted =
        dialect === "postgres"
          ? await session.all<Record<string, unknown>>(sql`
              INSERT INTO design_shared_section (
                key, content, revision, updated_by_user_id, created_at, updated_at
              ) VALUES (
                ${input.key}, ${jsonValue(dialect, input.content)}, 1, ${input.userId},
                ${input.at}, ${input.at}
              )
              ON CONFLICT ("key") DO NOTHING
              RETURNING key
            `)
          : await session.all<Record<string, unknown>>(sql`
              INSERT OR IGNORE INTO design_shared_section (
                key, content, revision, updated_by_user_id, created_at, updated_at
              ) VALUES (
                ${input.key}, ${jsonValue(dialect, input.content)}, 1, ${input.userId},
                ${input.at}, ${input.at}
              )
              RETURNING key
            `);
      if (!inserted[0]) return null;
      const created = await session.all<Record<string, unknown>>(sql`
        SELECT ${SHARED_SECTION_COLUMNS} FROM design_shared_section
        WHERE key = ${input.key} LIMIT 1
      `);
      if (!created[0]) throw new Error("Design shared section insert lost its row");
      return mapSharedSection(created[0]);
    },
    async updateSharedSection(input: {
      key: string;
      content: Record<string, unknown>;
      userId: string;
      at: number;
      expectedRevision: number;
    }): Promise<DesignSharedSectionRecord | null> {
      const updated = await session.all<Record<string, unknown>>(sql`
        UPDATE design_shared_section
        SET content = ${jsonValue(dialect, input.content)},
            revision = revision + 1,
            updated_by_user_id = ${input.userId},
            updated_at = ${input.at}
        WHERE key = ${input.key} AND revision = ${input.expectedRevision}
        RETURNING key
      `);
      if (!updated[0]) return null;
      const row = await session.all<Record<string, unknown>>(sql`
        SELECT ${SHARED_SECTION_COLUMNS} FROM design_shared_section
        WHERE key = ${input.key} LIMIT 1
      `);
      if (!row[0]) throw new Error("Design shared section update lost its row");
      return mapSharedSection(row[0]);
    },
  };
}
