import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type { DatabaseDialect, TimingSpanInput, TimingSpanKind, TimingSpanRecord } from "./types";

export interface TelemetrySession {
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
const SPAN_COLUMNS = sql`id, trace, kind, name, started_at, duration_ms, outcome, attributes, created_at`;
function mapSpan(row: Record<string, unknown>): TimingSpanRecord {
  return {
    id: String(row.id),
    trace: String(row.trace),
    kind: String(row.kind) as TimingSpanKind,
    name: String(row.name),
    startedAt: toNumber(row.started_at, "started_at"),
    durationMs: toNumber(row.duration_ms, "duration_ms"),
    outcome: String(row.outcome),
    attributes: toJson<Record<string, unknown>>(row.attributes),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createTelemetryOperations(dialect: DatabaseDialect, session: TelemetrySession) {
  return {
    async recordSpan(input: TimingSpanInput): Promise<TimingSpanRecord> {
      if (input.trace.trim().length === 0 || input.name.trim().length === 0) {
        throw new Error("Timing span requires trace and name");
      }
      if (!["request", "job", "provider"].includes(input.kind)) {
        throw new Error("Timing span kind must be request, job or provider");
      }
      if (!Number.isSafeInteger(input.startedAt) || input.startedAt < 0) {
        throw new Error("startedAt must be a non-negative safe integer");
      }
      if (!Number.isSafeInteger(input.durationMs) || input.durationMs < 0) {
        throw new Error("durationMs must be a non-negative safe integer");
      }
      const id = newId();
      const at = input.at ?? input.startedAt + input.durationMs;
      await session.run(sql`
        INSERT INTO timing_span (id, trace, kind, name, started_at, duration_ms, outcome, attributes, created_at)
        VALUES (
          ${id}, ${input.trace}, ${input.kind}, ${input.name}, ${input.startedAt},
          ${input.durationMs}, ${input.outcome}, ${jsonValue(dialect, input.attributes ?? {})}, ${at}
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SPAN_COLUMNS} FROM timing_span WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Timing span insert failed");
      return mapSpan(rows[0]);
    },
    async listRecent(limit = 500): Promise<readonly TimingSpanRecord[]> {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
        throw new Error("limit must be an integer between 1 and 1000");
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SPAN_COLUMNS} FROM timing_span
        ORDER BY started_at DESC, id DESC
        LIMIT ${limit}
      `);
      return rows.map(mapSpan);
    },
    async listByTrace(trace: string, limit = 100): Promise<readonly TimingSpanRecord[]> {
      if (trace.trim().length === 0) throw new Error("trace must be non-empty");
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
        throw new Error("limit must be an integer between 1 and 1000");
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SPAN_COLUMNS} FROM timing_span
        WHERE trace = ${trace}
        ORDER BY started_at ASC, id ASC
        LIMIT ${limit}
      `);
      return rows.map(mapSpan);
    },
  };
}
