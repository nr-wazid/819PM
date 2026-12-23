import { type ExceptionHours, newId, type WeekDayHours } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  BusinessRecord,
  DatabaseDialect,
  DepartmentCreateOutcome,
  DepartmentRecord,
  DepartmentUpdateOutcome,
  LocationHoursConfig,
  LocationRecord,
} from "./types";

export interface BusinessSession {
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
function mapBusiness(row: Record<string, unknown>): BusinessRecord {
  return {
    singleton: Boolean(row.singleton),
    name: String(row.name),
    locale: String(row.locale),
    currency: String(row.currency),
    contact: toJson<Record<string, unknown>>(row.contact),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapLocation(row: Record<string, unknown>): LocationRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    address: toJson<Record<string, unknown>>(row.address),
    zone: String(row.zone),
    contact: toJson<Record<string, unknown>>(row.contact),
    active: Boolean(row.active),
    hoursVersion: toNumber(row.hours_version, "hours_version"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapDepartment(row: Record<string, unknown>): DepartmentRecord {
  return {
    id: String(row.id),
    locationId: String(row.location_id),
    name: String(row.name),
    contact: toJson<Record<string, unknown>>(row.contact),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /unique constraint failed|duplicate key|UNIQUE constraint/i.test(message);
}
const LOCATION_COLUMNS = sql`id, name, address, zone, contact, active, hours_version, created_at, updated_at, revision`;
const DEPARTMENT_COLUMNS = sql`id, location_id, name, contact, created_at, updated_at, revision`;

export function createBusinessOperations(dialect: DatabaseDialect, session: BusinessSession) {
  const getBusiness = async (): Promise<BusinessRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT singleton, name, locale, currency, contact, created_at, updated_at, revision
      FROM business WHERE singleton = ${boolValue(dialect, true)} LIMIT 1
    `);
    return rows[0] ? mapBusiness(rows[0]) : null;
  };
  const getLocation = async (id: string): Promise<LocationRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${LOCATION_COLUMNS} FROM location WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapLocation(rows[0]) : null;
  };
  const getDepartment = async (id: string): Promise<DepartmentRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${DEPARTMENT_COLUMNS} FROM department WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapDepartment(rows[0]) : null;
  };
  return {
    getBusiness,
    async upsertBusiness(input: {
      name: string;
      locale: string;
      currency: string;
      contact: Record<string, unknown>;
      at: number;
    }): Promise<BusinessRecord> {
      const existing = await getBusiness();
      if (existing) {
        await session.run(sql`
          UPDATE business
          SET name = ${input.name}, locale = ${input.locale}, currency = ${input.currency},
              contact = ${jsonValue(dialect, input.contact)}, updated_at = ${input.at},
              revision = revision + 1
          WHERE singleton = ${boolValue(dialect, true)}
        `);
      } else {
        await session.run(sql`
          INSERT INTO business (singleton, name, locale, currency, contact, created_at, updated_at, revision)
          VALUES (
            ${boolValue(dialect, true)}, ${input.name}, ${input.locale}, ${input.currency},
            ${jsonValue(dialect, input.contact)}, ${input.at}, ${input.at}, 1
          )
        `);
      }
      const saved = await getBusiness();
      if (!saved) throw new Error("Business profile save failed");
      return saved;
    },
    async listLocations(): Promise<readonly LocationRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LOCATION_COLUMNS} FROM location ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapLocation);
    },
    getLocation,
    async createLocation(input: {
      id?: string;
      name: string;
      address: Record<string, unknown>;
      zone: string;
      contact?: Record<string, unknown>;
      active?: boolean;
      at: number;
    }): Promise<LocationRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO location (id, name, address, zone, contact, active, hours_version, created_at, updated_at, revision)
        VALUES (
          ${id}, ${input.name}, ${jsonValue(dialect, input.address)}, ${input.zone},
          ${jsonValue(dialect, input.contact ?? {})},
          ${boolValue(dialect, input.active ?? true)}, 0, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getLocation(id);
      if (!created) throw new Error("Location insert failed");
      return created;
    },
    async updateLocation(
      id: string,
      input: {
        name?: string;
        address?: Record<string, unknown>;
        contact?: Record<string, unknown>;
        active?: boolean;
        at: number;
      },
    ): Promise<LocationRecord | null> {
      const existing = await getLocation(id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE location
        SET name = ${input.name ?? existing.name},
            address = ${jsonValue(dialect, input.address ?? existing.address)},
            contact = ${jsonValue(dialect, input.contact ?? existing.contact)},
            active = ${boolValue(dialect, input.active ?? existing.active)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${id}
      `);
      return getLocation(id);
    },
    async listDepartments(locationId: string): Promise<readonly DepartmentRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${DEPARTMENT_COLUMNS} FROM department
        WHERE location_id = ${locationId}
        ORDER BY name ASC, id ASC
      `);
      return rows.map(mapDepartment);
    },
    getDepartment,
    async createDepartment(input: {
      locationId: string;
      name: string;
      contact?: Record<string, unknown>;
      at: number;
    }): Promise<DepartmentCreateOutcome> {
      const location = await getLocation(input.locationId);
      if (!location) return { status: "location_missing" };
      if (!location.active) return { status: "location_archived" };
      const duplicate = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM department
        WHERE location_id = ${input.locationId} AND name = ${input.name}
        LIMIT 1
      `);
      if (duplicate.length > 0) return { status: "name_conflict" };
      const id = newId();
      try {
        await session.run(sql`
          INSERT INTO department (id, location_id, name, contact, created_at, updated_at, revision)
          VALUES (
            ${id}, ${input.locationId}, ${input.name},
            ${jsonValue(dialect, input.contact ?? {})}, ${input.at}, ${input.at}, 1
          )
        `);
      } catch (error) {
        if (isUniqueViolation(error)) return { status: "name_conflict" };
        throw error;
      }
      const created = await getDepartment(id);
      if (!created) throw new Error("Department insert failed");
      return { status: "ok", department: created };
    },
    async updateDepartment(
      id: string,
      input: {
        name?: string;
        contact?: Record<string, unknown>;
        at: number;
      },
    ): Promise<DepartmentUpdateOutcome> {
      const existing = await getDepartment(id);
      if (!existing) return { status: "not_found" };
      const location = await getLocation(existing.locationId);
      if (!location) return { status: "not_found" };
      if (!location.active) return { status: "location_archived" };
      const nextName = input.name ?? existing.name;
      if (nextName !== existing.name) {
        const duplicate = await session.all<Record<string, unknown>>(sql`
          SELECT id FROM department
          WHERE location_id = ${existing.locationId} AND name = ${nextName} AND id <> ${id}
          LIMIT 1
        `);
        if (duplicate.length > 0) return { status: "name_conflict" };
      }
      try {
        await session.run(sql`
          UPDATE department
          SET name = ${nextName},
              contact = ${jsonValue(dialect, input.contact ?? existing.contact)},
              updated_at = ${input.at}, revision = revision + 1
          WHERE id = ${id}
        `);
      } catch (error) {
        if (isUniqueViolation(error)) return { status: "name_conflict" };
        throw error;
      }
      const updated = await getDepartment(id);
      if (!updated) throw new Error("Department update lost its row");
      return { status: "ok", department: updated };
    },
    async getHoursConfig(locationId: string): Promise<LocationHoursConfig | null> {
      const location = await getLocation(locationId);
      if (!location) return null;
      const hourRows = await session.all<Record<string, unknown>>(sql`
        SELECT weekday, start_time, end_time FROM business_hours
        WHERE location_id = ${locationId}
        ORDER BY weekday ASC, start_time ASC, end_time ASC, id ASC
      `);
      const weekMap = new Map<number, Array<{ start: string; end: string }>>();
      for (let weekday = 0; weekday < 7; weekday += 1) weekMap.set(weekday, []);
      for (const row of hourRows) {
        const weekday = toNumber(row.weekday, "weekday");
        const list = weekMap.get(weekday) ?? [];
        list.push({ start: String(row.start_time), end: String(row.end_time) });
        weekMap.set(weekday, list);
      }
      const week: WeekDayHours[] = [];
      for (let weekday = 0; weekday < 7; weekday += 1) {
        week.push({ weekday, intervals: weekMap.get(weekday) ?? [] });
      }
      const exceptionRows = await session.all<Record<string, unknown>>(sql`
        SELECT day, intervals FROM business_exception
        WHERE location_id = ${locationId}
        ORDER BY day ASC
      `);
      const exceptions: ExceptionHours[] = exceptionRows.map((row) => ({
        day: String(row.day),
        intervals: toJson<Array<{ start: string; end: string }>>(row.intervals),
      }));
      return {
        location,
        week,
        exceptions,
        zone: location.zone,
        version: location.hoursVersion,
      };
    },
    async saveHours(input: {
      locationId: string;
      week: readonly WeekDayHours[];
      exceptions: readonly ExceptionHours[];
      zone: string;
      at: number;
    }): Promise<LocationHoursConfig | null> {
      const existing = await getLocation(input.locationId);
      if (!existing) return null;
      await session.run(sql`DELETE FROM business_hours WHERE location_id = ${input.locationId}`);
      await session.run(
        sql`DELETE FROM business_exception WHERE location_id = ${input.locationId}`,
      );
      for (const day of input.week) {
        for (const interval of day.intervals) {
          await session.run(sql`
            INSERT INTO business_hours (id, location_id, weekday, start_time, end_time)
            VALUES (${newId()}, ${input.locationId}, ${day.weekday}, ${interval.start}, ${interval.end})
          `);
        }
      }
      for (const exception of input.exceptions) {
        await session.run(sql`
          INSERT INTO business_exception (id, location_id, day, intervals, created_at, updated_at)
          VALUES (
            ${newId()}, ${input.locationId}, ${exception.day},
            ${jsonValue(dialect, exception.intervals)}, ${input.at}, ${input.at}
          )
        `);
      }
      await session.run(sql`
        UPDATE location
        SET zone = ${input.zone}, hours_version = hours_version + 1,
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.locationId}
      `);
      return this.getHoursConfig(input.locationId);
    },
  };
}
