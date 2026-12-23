import { newId, type ScheduleCatchUpPolicy, type ScheduleRule } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type { DatabaseDialect, ScheduleCreateInput, ScheduleRecord } from "./types";

export interface ScheduleSession {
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

const SCHEDULE_COLUMNS = sql`id, name, kind, rule, zone, payload, priority, catch_up_policy, next_at, enabled, timeout_ms, concurrency_key, concurrency_limit, last_tick_at, last_job_id, created_at, updated_at, revision`;

function mapSchedule(row: Record<string, unknown>): ScheduleRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    kind: String(row.kind),
    rule: toJson<ScheduleRule>(row.rule),
    zone: String(row.zone),
    payload: toJson<Record<string, unknown>>(row.payload),
    priority: toNumber(row.priority, "priority"),
    catchUpPolicy: String(row.catch_up_policy) as ScheduleCatchUpPolicy,
    nextAt: toNumber(row.next_at, "next_at"),
    enabled: Boolean(row.enabled),
    timeoutMs: nullableNumber(row.timeout_ms, "timeout_ms"),
    concurrencyKey: nullableString(row.concurrency_key),
    concurrencyLimit: nullableNumber(row.concurrency_limit, "concurrency_limit"),
    lastTickAt: nullableNumber(row.last_tick_at, "last_tick_at"),
    lastJobId: nullableString(row.last_job_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

export function createScheduleOperations(dialect: DatabaseDialect, session: ScheduleSession) {
  const get = async (id: string): Promise<ScheduleRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SCHEDULE_COLUMNS} FROM job_schedule WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapSchedule(rows[0]) : null;
  };
  const getByName = async (name: string): Promise<ScheduleRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SCHEDULE_COLUMNS} FROM job_schedule WHERE name = ${name} LIMIT 1
    `);
    return rows[0] ? mapSchedule(rows[0]) : null;
  };
  return {
    get,
    getByName,
    async list(): Promise<readonly ScheduleRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCHEDULE_COLUMNS} FROM job_schedule ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapSchedule);
    },
    async create(input: ScheduleCreateInput): Promise<ScheduleRecord | null> {
      const id = input.id ?? newId();
      const insert =
        dialect === "postgres"
          ? sql`
              INSERT INTO job_schedule (
                id, name, kind, rule, zone, payload, priority, catch_up_policy, next_at,
                enabled, timeout_ms, concurrency_key, concurrency_limit, last_tick_at,
                last_job_id, created_at, updated_at, revision
              ) VALUES (
                ${id}, ${input.name}, ${input.kind}, ${jsonValue(dialect, input.rule)}, ${input.zone},
                ${jsonValue(dialect, input.payload)}, ${input.priority}, ${input.catchUpPolicy},
                ${input.nextAt}, ${boolValue(dialect, input.enabled)}, ${input.timeoutMs},
                ${input.concurrencyKey}, ${input.concurrencyLimit}, NULL, NULL, ${input.at},
                ${input.at}, 1
              ) ON CONFLICT (name) DO NOTHING RETURNING id
            `
          : sql`
              INSERT OR IGNORE INTO job_schedule (
                id, name, kind, rule, zone, payload, priority, catch_up_policy, next_at,
                enabled, timeout_ms, concurrency_key, concurrency_limit, last_tick_at,
                last_job_id, created_at, updated_at, revision
              ) VALUES (
                ${id}, ${input.name}, ${input.kind}, ${jsonValue(dialect, input.rule)}, ${input.zone},
                ${jsonValue(dialect, input.payload)}, ${input.priority}, ${input.catchUpPolicy},
                ${input.nextAt}, ${boolValue(dialect, input.enabled)}, ${input.timeoutMs},
                ${input.concurrencyKey}, ${input.concurrencyLimit}, NULL, NULL, ${input.at},
                ${input.at}, 1
              ) RETURNING id
            `;
      const rows = await session.all<Record<string, unknown>>(insert);
      if (rows.length === 0) return null;
      return get(id);
    },
    async due(now: number): Promise<readonly ScheduleRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCHEDULE_COLUMNS} FROM job_schedule
        WHERE enabled = ${boolValue(dialect, true)} AND next_at <= ${now}
        ORDER BY next_at ASC, id ASC
      `);
      return rows.map(mapSchedule);
    },
    async lockDue(id: string, now: number): Promise<ScheduleRecord | null> {
      const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCHEDULE_COLUMNS} FROM job_schedule
        WHERE id = ${id} AND enabled = ${boolValue(dialect, true)} AND next_at <= ${now}
        LIMIT 1${lockClause}
      `);
      return rows[0] ? mapSchedule(rows[0]) : null;
    },
    async recordTick(input: {
      scheduleId: string;
      nextAt: number;
      jobId: string | null;
      at: number;
    }): Promise<ScheduleRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        UPDATE job_schedule
        SET next_at = ${input.nextAt},
            last_tick_at = ${input.at},
            last_job_id = ${input.jobId},
            updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.scheduleId}
        RETURNING id
      `);
      return rows.length === 1 ? get(input.scheduleId) : null;
    },
    async cancel(
      id: string,
      at: number,
    ): Promise<{ schedule: ScheduleRecord; changed: boolean } | null> {
      const existing = await get(id);
      if (!existing) return null;
      if (!existing.enabled) return { schedule: existing, changed: false };
      await session.run(sql`
        UPDATE job_schedule
        SET enabled = ${boolValue(dialect, false)}, updated_at = ${at}, revision = revision + 1
        WHERE id = ${id}
      `);
      const updated = await get(id);
      if (!updated) throw new Error("Schedule cancel lost its row");
      return { schedule: updated, changed: true };
    },
  };
}
