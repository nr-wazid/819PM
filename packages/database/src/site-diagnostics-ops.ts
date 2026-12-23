import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  SiteDiagnosticCategory,
  SiteDiagnosticFindingRecord,
  SiteDiagnosticRunRecord,
  SiteDiagnosticSeverity,
  SiteManualCheckRecord,
  SiteManualCheckStatus,
} from "./types";

export interface SiteDiagnosticsSession {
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

const RUN_COLUMNS = sql`id, release_id, generation, summary, created_by_user_id, created_at`;
const FINDING_COLUMNS = sql`id, run_id, release_id, category, rule, severity, subject, node_id, message, detail, created_at`;
const MANUAL_COLUMNS = sql`release_id, key, label, status, note, updated_at, updated_by_user_id`;

function mapRun(row: Record<string, unknown>): SiteDiagnosticRunRecord {
  return {
    id: String(row.id),
    releaseId: String(row.release_id),
    generation: toNumber(row.generation, "generation"),
    summary: toJson<Record<string, unknown>>(row.summary),
    createdByUserId: nullableString(row.created_by_user_id),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapFinding(row: Record<string, unknown>): SiteDiagnosticFindingRecord {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    releaseId: String(row.release_id),
    category: String(row.category) as SiteDiagnosticCategory,
    rule: String(row.rule),
    severity: String(row.severity) as SiteDiagnosticSeverity,
    subject: String(row.subject),
    nodeId: nullableString(row.node_id),
    message: String(row.message),
    detail: toJson<Record<string, unknown>>(row.detail),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapManual(row: Record<string, unknown>): SiteManualCheckRecord {
  return {
    releaseId: String(row.release_id),
    key: String(row.key),
    label: String(row.label),
    status: String(row.status) as SiteManualCheckStatus,
    note: nullableString(row.note),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    updatedByUserId: nullableString(row.updated_by_user_id),
  };
}

export function createSiteDiagnosticOperations(
  dialect: DatabaseDialect,
  session: SiteDiagnosticsSession,
) {
  const getRun = async (id: string): Promise<SiteDiagnosticRunRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${RUN_COLUMNS} FROM site_diagnostic_run WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapRun(rows[0]) : null;
  };
  return {
    getRun,
    async getLatestRun(releaseId: string): Promise<SiteDiagnosticRunRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${RUN_COLUMNS} FROM site_diagnostic_run
        WHERE release_id = ${releaseId}
        ORDER BY created_at DESC, id DESC LIMIT 1
      `);
      return rows[0] ? mapRun(rows[0]) : null;
    },
    async createRun(input: {
      releaseId: string;
      generation: number;
      summary: Record<string, unknown>;
      createdByUserId: string | null;
      at: number;
      findings: readonly {
        readonly category: SiteDiagnosticCategory;
        readonly rule: string;
        readonly severity: SiteDiagnosticSeverity;
        readonly subject: string;
        readonly nodeId: string | null;
        readonly message: string;
        readonly detail: Record<string, unknown>;
      }[];
    }): Promise<SiteDiagnosticRunRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO site_diagnostic_run (
          id, release_id, generation, summary, created_by_user_id, created_at
        ) VALUES (
          ${id}, ${input.releaseId}, ${input.generation}, ${jsonValue(dialect, input.summary)},
          ${input.createdByUserId}, ${input.at}
        )
      `);
      for (const finding of input.findings) {
        await session.run(sql`
          INSERT INTO site_diagnostic_finding (
            id, run_id, release_id, category, rule, severity, subject, node_id, message, detail,
            created_at
          ) VALUES (
            ${newId()}, ${id}, ${input.releaseId}, ${finding.category}, ${finding.rule},
            ${finding.severity}, ${finding.subject}, ${finding.nodeId}, ${finding.message},
            ${jsonValue(dialect, finding.detail)}, ${input.at}
          )
        `);
      }
      const saved = await getRun(id);
      if (!saved) throw new Error("Site diagnostic run insert failed");
      return saved;
    },
    async listFindings(runId: string): Promise<readonly SiteDiagnosticFindingRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FINDING_COLUMNS} FROM site_diagnostic_finding
        WHERE run_id = ${runId}
        ORDER BY category ASC, subject ASC, rule ASC, id ASC
      `);
      return rows.map(mapFinding);
    },
    async ensureManualChecks(input: {
      releaseId: string;
      checks: readonly { readonly key: string; readonly label: string }[];
      at: number;
    }): Promise<readonly SiteManualCheckRecord[]> {
      for (const check of input.checks) {
        if (dialect === "postgres") {
          await session.run(sql`
            INSERT INTO site_manual_check (
              release_id, key, label, status, note, updated_at, updated_by_user_id
            ) VALUES (
              ${input.releaseId}, ${check.key}, ${check.label}, 'pending', NULL, ${input.at}, NULL
            ) ON CONFLICT (release_id, key) DO NOTHING
          `);
        } else {
          await session.run(sql`
            INSERT OR IGNORE INTO site_manual_check (
              release_id, key, label, status, note, updated_at, updated_by_user_id
            ) VALUES (
              ${input.releaseId}, ${check.key}, ${check.label}, 'pending', NULL, ${input.at}, NULL
            )
          `);
        }
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${MANUAL_COLUMNS} FROM site_manual_check
        WHERE release_id = ${input.releaseId}
        ORDER BY key ASC
      `);
      return rows.map(mapManual);
    },
    async listManualChecks(releaseId: string): Promise<readonly SiteManualCheckRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${MANUAL_COLUMNS} FROM site_manual_check
        WHERE release_id = ${releaseId}
        ORDER BY key ASC
      `);
      return rows.map(mapManual);
    },
    async upsertManualCheck(input: {
      releaseId: string;
      key: string;
      label: string;
      status: SiteManualCheckStatus;
      note: string | null;
      updatedByUserId: string | null;
      at: number;
    }): Promise<SiteManualCheckRecord> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT ${MANUAL_COLUMNS} FROM site_manual_check
        WHERE release_id = ${input.releaseId} AND key = ${input.key} LIMIT 1
      `);
      if (existing[0]) {
        await session.run(sql`
          UPDATE site_manual_check
          SET label = ${input.label}, status = ${input.status}, note = ${input.note},
              updated_at = ${input.at}, updated_by_user_id = ${input.updatedByUserId}
          WHERE release_id = ${input.releaseId} AND key = ${input.key}
        `);
      } else {
        await session.run(sql`
          INSERT INTO site_manual_check (
            release_id, key, label, status, note, updated_at, updated_by_user_id
          ) VALUES (
            ${input.releaseId}, ${input.key}, ${input.label}, ${input.status}, ${input.note},
            ${input.at}, ${input.updatedByUserId}
          )
        `);
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${MANUAL_COLUMNS} FROM site_manual_check
        WHERE release_id = ${input.releaseId} AND key = ${input.key} LIMIT 1
      `);
      const saved = rows[0];
      if (!saved) throw new Error("Site manual check upsert failed");
      return mapManual(saved);
    },
  };
}
