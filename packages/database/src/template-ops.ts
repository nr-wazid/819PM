import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  TemplateImportResultRecord,
  TemplateKind,
  TemplateRecord,
  TemplateVersionRecord,
} from "./types";

export interface TemplateSession {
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
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}

const TEMPLATE_COLUMNS = sql`id, kind, key, title, purpose, industry, owner_user_id, created_at, updated_at, revision`;
const VERSION_COLUMNS = sql`id, template_id, number, content, requires, rights, created_by_user_id, created_at`;

function mapTemplate(row: Record<string, unknown>): TemplateRecord {
  return {
    id: String(row.id),
    kind: String(row.kind) as TemplateKind,
    key: String(row.key),
    title: String(row.title),
    purpose: String(row.purpose),
    industry: String(row.industry),
    ownerUserId: nullableString(row.owner_user_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapVersion(row: Record<string, unknown>): TemplateVersionRecord {
  return {
    id: String(row.id),
    templateId: String(row.template_id),
    number: toNumber(row.number, "number"),
    content: toJson<Record<string, unknown>>(row.content),
    requires: toJson<Record<string, unknown>>(row.requires),
    rights: String(row.rights),
    createdByUserId: nullableString(row.created_by_user_id),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createTemplateOperations(dialect: DatabaseDialect, session: TemplateSession) {
  const getTemplate = async (id: string): Promise<TemplateRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${TEMPLATE_COLUMNS} FROM template WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapTemplate(rows[0]) : null;
  };
  const getVersion = async (id: string): Promise<TemplateVersionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${VERSION_COLUMNS} FROM template_version WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapVersion(rows[0]) : null;
  };

  return {
    getTemplate,
    async getTemplateByKey(key: string): Promise<TemplateRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TEMPLATE_COLUMNS} FROM template WHERE key = ${key} LIMIT 1
      `);
      return rows[0] ? mapTemplate(rows[0]) : null;
    },
    listTemplates(): Promise<readonly TemplateRecord[]> {
      return session
        .all<Record<string, unknown>>(sql`
          SELECT ${TEMPLATE_COLUMNS} FROM template ORDER BY created_at DESC, key ASC
        `)
        .then((rows) => rows.map(mapTemplate));
    },
    async createTemplate(input: {
      key: string;
      kind: TemplateKind;
      title: string;
      purpose: string;
      industry: string;
      ownerUserId: string | null;
      content: Record<string, unknown>;
      requires: Record<string, unknown>;
      rights: string;
      createdByUserId: string | null;
      versionId?: string;
      at: number;
    }): Promise<
      | {
          status: "ok";
          template: TemplateRecord;
          version: TemplateVersionRecord;
        }
      | { status: "key_conflict" }
    > {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM template WHERE key = ${input.key} LIMIT 1
      `);
      if (existing[0]) return { status: "key_conflict" };
      const templateId = newId();
      await session.run(sql`
        INSERT INTO template (
          id, kind, key, title, purpose, industry, owner_user_id, created_at, updated_at, revision
        ) VALUES (
          ${templateId}, ${input.kind}, ${input.key}, ${input.title}, ${input.purpose},
          ${input.industry}, ${input.ownerUserId}, ${input.at}, ${input.at}, 1
        )
      `);
      const versionId = input.versionId ?? newId();
      await session.run(sql`
        INSERT INTO template_version (
          id, template_id, number, content, requires, rights, created_by_user_id, created_at
        ) VALUES (
          ${versionId}, ${templateId}, 1, ${jsonValue(dialect, input.content)},
          ${jsonValue(dialect, input.requires)}, ${input.rights}, ${input.createdByUserId},
          ${input.at}
        )
      `);
      const template = await getTemplate(templateId);
      const version = await getVersion(versionId);
      if (!template || !version) throw new Error("Template create failed");
      return { status: "ok", template, version };
    },
    getVersion,
    async getVersionByNumber(
      templateId: string,
      number: number,
    ): Promise<TemplateVersionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VERSION_COLUMNS} FROM template_version
        WHERE template_id = ${templateId} AND number = ${number} LIMIT 1
      `);
      return rows[0] ? mapVersion(rows[0]) : null;
    },
    async listVersions(templateId: string): Promise<readonly TemplateVersionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VERSION_COLUMNS} FROM template_version
        WHERE template_id = ${templateId}
        ORDER BY number ASC
      `);
      return rows.map(mapVersion);
    },
    async getLatestVersion(templateId: string): Promise<TemplateVersionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${VERSION_COLUMNS} FROM template_version
        WHERE template_id = ${templateId}
        ORDER BY number DESC LIMIT 1
      `);
      return rows[0] ? mapVersion(rows[0]) : null;
    },
    async createVersion(input: {
      templateId: string;
      content: Record<string, unknown>;
      requires: Record<string, unknown>;
      rights: string;
      createdByUserId: string | null;
      versionId?: string;
      at: number;
    }): Promise<{ status: "ok"; version: TemplateVersionRecord } | { status: "template_missing" }> {
      const template = await getTemplate(input.templateId);
      if (!template) return { status: "template_missing" };
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COALESCE(MAX(number), 0) AS max_number FROM template_version
        WHERE template_id = ${input.templateId}
      `);
      const number = toNumber(rows[0]?.max_number ?? 0, "number") + 1;
      const versionId = input.versionId ?? newId();
      await session.run(sql`
        INSERT INTO template_version (
          id, template_id, number, content, requires, rights, created_by_user_id, created_at
        ) VALUES (
          ${versionId}, ${input.templateId}, ${number}, ${jsonValue(dialect, input.content)},
          ${jsonValue(dialect, input.requires)}, ${input.rights}, ${input.createdByUserId},
          ${input.at}
        )
      `);
      await session.run(sql`
        UPDATE template
        SET updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.templateId}
      `);
      const version = await getVersion(versionId);
      if (!version) throw new Error("Template version create failed");
      return { status: "ok", version };
    },
    async getImportResult(runId: string): Promise<TemplateImportResultRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT run_id, template_version_id, target_design_id, mode, result, created_at
        FROM template_import_result WHERE run_id = ${runId} LIMIT 1
      `);
      const row = rows[0];
      if (!row) return null;
      return {
        runId: String(row.run_id),
        templateVersionId: String(row.template_version_id),
        targetDesignId: String(row.target_design_id),
        mode: String(row.mode) as "copy" | "linked",
        result: toJson<Record<string, unknown>>(row.result),
        createdAt: toNumber(row.created_at, "created_at"),
      };
    },
    async recordImport(input: {
      runId: string;
      templateVersionId: string;
      targetDesignId: string;
      mode: "copy" | "linked";
      result: Record<string, unknown>;
      mappings: readonly { source: string; destination: string }[];
      at: number;
    }): Promise<void> {
      await session.run(sql`
        INSERT INTO template_import_result (
          run_id, template_version_id, target_design_id, mode, result, created_at
        ) VALUES (
          ${input.runId}, ${input.templateVersionId}, ${input.targetDesignId}, ${input.mode},
          ${jsonValue(dialect, input.result)}, ${input.at}
        )
      `);
      for (const mapping of input.mappings) {
        await session.run(sql`
          INSERT INTO template_import_map (id, run_id, source, destination, created_at)
          VALUES (
            ${newId()}, ${input.runId}, ${mapping.source}, ${mapping.destination}, ${input.at}
          )
        `);
      }
    },
  };
}
