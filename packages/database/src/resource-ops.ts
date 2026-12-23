import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  OfferingRequirementRecord,
  ResourceBlockRecord,
  ResourceCalendarSyncCreateOutcome,
  ResourceCalendarSyncRecord,
  ResourceCreateInput,
  ResourceCreateOutcome,
  ResourceKind,
  ResourceQualificationRecord,
  ResourceRecord,
  ResourceRosterSaveInput,
  ResourceRosterSaveOutcome,
  ResourceShiftRuleRecord,
  StaffProfileRecord,
  StaffProfileUpdateOutcome,
} from "./types";

export interface ResourceSession {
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
function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.toLowerCase().includes("unique");
}

const RESOURCE_COLUMNS = sql`id, kind, name, capacity, location_id, enabled, roster_zone, roster_version, created_at, updated_at, revision`;
const STAFF_COLUMNS = sql`resource_id, user_id, public_bio, public_visible, created_at, updated_at, revision`;
const QUALIFICATION_COLUMNS = sql`resource_id, service_id, location_id, created_at`;
const REQUIREMENT_COLUMNS = sql`service_id, location_id, kind, units, created_at, updated_at`;
const SHIFT_COLUMNS = sql`id, resource_id, position, zone, effective_date, rule, created_at, updated_at`;
const BLOCK_COLUMNS = sql`id, resource_id, source_key, start_at, end_at, created_at, updated_at`;
const CALENDAR_COLUMNS = sql`id, resource_id, connection_id, provider, calendar_id, last_sync_at, last_error_code, state, created_at, updated_at, revision`;

function mapResource(row: Record<string, unknown>): ResourceRecord {
  return {
    id: String(row.id),
    kind: String(row.kind) as ResourceKind,
    name: String(row.name),
    capacity: toNumber(row.capacity, "capacity"),
    locationId: String(row.location_id),
    enabled: Boolean(row.enabled),
    rosterZone: nullableString(row.roster_zone),
    rosterVersion: toNumber(row.roster_version, "roster_version"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapStaff(row: Record<string, unknown>): StaffProfileRecord {
  return {
    resourceId: String(row.resource_id),
    userId: nullableString(row.user_id),
    publicBio: nullableString(row.public_bio),
    publicVisible: Boolean(row.public_visible),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapQualification(row: Record<string, unknown>): ResourceQualificationRecord {
  return {
    resourceId: String(row.resource_id),
    serviceId: String(row.service_id),
    locationId: String(row.location_id),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapRequirement(row: Record<string, unknown>): OfferingRequirementRecord {
  return {
    serviceId: String(row.service_id),
    locationId: String(row.location_id),
    kind: String(row.kind) as ResourceKind,
    units: toNumber(row.units, "units"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapShift(row: Record<string, unknown>): ResourceShiftRuleRecord {
  return {
    id: String(row.id),
    resourceId: String(row.resource_id),
    position: toNumber(row.position, "position"),
    zone: String(row.zone),
    effectiveDate: String(row.effective_date),
    rule: toJson<Record<string, unknown>>(row.rule),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapCalendarSync(row: Record<string, unknown>): ResourceCalendarSyncRecord {
  return {
    id: String(row.id),
    resourceId: String(row.resource_id),
    connectionId: String(row.connection_id),
    provider: String(row.provider) as ResourceCalendarSyncRecord["provider"],
    calendarId: String(row.calendar_id),
    lastSyncAt: nullableNumber(row.last_sync_at, "last_sync_at"),
    lastErrorCode: nullableString(row.last_error_code),
    state: String(row.state) as ResourceCalendarSyncRecord["state"],
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapBlock(row: Record<string, unknown>): ResourceBlockRecord {
  return {
    id: String(row.id),
    resourceId: String(row.resource_id),
    sourceKey: String(row.source_key),
    start: toNumber(row.start_at, "start_at"),
    end: toNumber(row.end_at, "end_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}

export function createResourceOperations(dialect: DatabaseDialect, session: ResourceSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;

  const get = async (id: string): Promise<ResourceRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${RESOURCE_COLUMNS} FROM resource WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapResource(rows[0]) : null;
  };
  const getLocked = async (id: string): Promise<ResourceRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${RESOURCE_COLUMNS} FROM resource WHERE id = ${id}${lockClause}
    `);
    return rows[0] ? mapResource(rows[0]) : null;
  };
  const getStaff = async (resourceId: string): Promise<StaffProfileRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${STAFF_COLUMNS} FROM staff_profile WHERE resource_id = ${resourceId} LIMIT 1
    `);
    return rows[0] ? mapStaff(rows[0]) : null;
  };
  const listShiftRules = async (
    resourceId: string,
  ): Promise<readonly ResourceShiftRuleRecord[]> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SHIFT_COLUMNS} FROM resource_shift_rule
      WHERE resource_id = ${resourceId}
      ORDER BY position ASC, id ASC
    `);
    return rows.map(mapShift);
  };
  const listBlocks = async (resourceId: string): Promise<readonly ResourceBlockRecord[]> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${BLOCK_COLUMNS} FROM resource_block
      WHERE resource_id = ${resourceId}
      ORDER BY start_at ASC, source_key ASC
    `);
    return rows.map(mapBlock);
  };

  return {
    async createResource(input: ResourceCreateInput): Promise<ResourceCreateOutcome> {
      if (input.kind === "staff" && input.staff?.userId) {
        const existing = await session.all<Record<string, unknown>>(sql`
          SELECT resource_id FROM staff_profile WHERE user_id = ${input.staff.userId} LIMIT 1
        `);
        if (existing.length > 0) return { status: "user_conflict" };
      }
      const id = input.id ?? newId();
      try {
        await session.run(sql`
          INSERT INTO resource (
            id, kind, name, capacity, location_id, enabled, roster_zone, roster_version,
            created_at, updated_at, revision
          ) VALUES (
            ${id}, ${input.kind}, ${input.name}, ${input.capacity}, ${input.locationId},
            ${boolValue(dialect, input.enabled)}, NULL, 0, ${input.at}, ${input.at}, 1
          )
        `);
        let staff: StaffProfileRecord | null = null;
        if (input.kind === "staff") {
          const profile = input.staff ?? { userId: null, publicBio: null, publicVisible: false };
          await session.run(sql`
            INSERT INTO staff_profile (
              resource_id, user_id, public_bio, public_visible, created_at, updated_at, revision
            ) VALUES (
              ${id}, ${profile.userId}, ${profile.publicBio},
              ${boolValue(dialect, profile.publicVisible)}, ${input.at}, ${input.at}, 1
            )
          `);
          staff = await getStaff(id);
        }
        const resource = await get(id);
        if (!resource) throw new Error("Resource insert lost its row");
        return { status: "ok", resource, staff };
      } catch (error) {
        if (isUniqueViolation(error)) return { status: "user_conflict" };
        throw error;
      }
    },

    getResource: get,

    async listResources(): Promise<readonly ResourceRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${RESOURCE_COLUMNS} FROM resource
        ORDER BY location_id ASC, kind ASC, name ASC, id ASC
      `);
      return rows.map(mapResource);
    },

    async updateResource(input: {
      id: string;
      name?: string;
      capacity?: number;
      enabled?: boolean;
      at: number;
    }): Promise<ResourceRecord | null> {
      const existing = await getLocked(input.id);
      if (!existing) return null;
      const name = input.name ?? existing.name;
      const capacity = input.capacity ?? existing.capacity;
      const enabled = input.enabled ?? existing.enabled;
      await session.run(sql`
        UPDATE resource
        SET name = ${name}, capacity = ${capacity},
            enabled = ${boolValue(dialect, enabled)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return get(input.id);
    },

    getStaffProfile: getStaff,

    async listStaffProfiles(): Promise<readonly StaffProfileRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${STAFF_COLUMNS} FROM staff_profile ORDER BY resource_id ASC
      `);
      return rows.map(mapStaff);
    },

    async updateStaffProfile(input: {
      resourceId: string;
      userId?: string | null;
      publicBio?: string | null;
      publicVisible?: boolean;
      at: number;
    }): Promise<StaffProfileUpdateOutcome> {
      const existing = await getStaff(input.resourceId);
      if (!existing) return { status: "not_found" };
      const userId = Object.hasOwn(input, "userId") ? (input.userId ?? null) : existing.userId;
      const publicBio = Object.hasOwn(input, "publicBio")
        ? (input.publicBio ?? null)
        : existing.publicBio;
      const publicVisible = Object.hasOwn(input, "publicVisible")
        ? (input.publicVisible ?? false)
        : existing.publicVisible;
      if (userId) {
        const conflict = await session.all<Record<string, unknown>>(sql`
          SELECT resource_id FROM staff_profile
          WHERE user_id = ${userId} AND resource_id <> ${input.resourceId}
          LIMIT 1
        `);
        if (conflict.length > 0) return { status: "user_conflict" };
      }
      try {
        await session.run(sql`
          UPDATE staff_profile
          SET user_id = ${userId}, public_bio = ${publicBio},
              public_visible = ${boolValue(dialect, publicVisible)},
              updated_at = ${input.at}, revision = revision + 1
          WHERE resource_id = ${input.resourceId}
        `);
      } catch (error) {
        if (isUniqueViolation(error)) return { status: "user_conflict" };
        throw error;
      }
      const updated = await getStaff(input.resourceId);
      if (!updated) return { status: "not_found" };
      return { status: "ok", staff: updated };
    },

    async addQualification(input: {
      resourceId: string;
      serviceId: string;
      locationId: string;
      at: number;
    }): Promise<{
      readonly qualification: ResourceQualificationRecord;
      readonly created: boolean;
    }> {
      const inserted = await session.all<Record<string, unknown>>(sql`
        INSERT INTO resource_qualification (resource_id, service_id, location_id, created_at)
        VALUES (${input.resourceId}, ${input.serviceId}, ${input.locationId}, ${input.at})
        ON CONFLICT (resource_id, service_id, location_id) DO NOTHING
        RETURNING ${QUALIFICATION_COLUMNS}
      `);
      const rows =
        inserted.length > 0
          ? inserted
          : await session.all<Record<string, unknown>>(sql`
              SELECT ${QUALIFICATION_COLUMNS} FROM resource_qualification
              WHERE resource_id = ${input.resourceId} AND service_id = ${input.serviceId}
                AND location_id = ${input.locationId}
              LIMIT 1
            `);
      const row = rows[0];
      if (!row) throw new Error("Qualification insert lost its row");
      return { qualification: mapQualification(row), created: inserted.length > 0 };
    },

    async removeQualification(input: {
      resourceId: string;
      serviceId: string;
      locationId: string;
    }): Promise<boolean> {
      const rows = await session.all<Record<string, unknown>>(sql`
        DELETE FROM resource_qualification
        WHERE resource_id = ${input.resourceId} AND service_id = ${input.serviceId}
          AND location_id = ${input.locationId}
        RETURNING resource_id
      `);
      return rows.length > 0;
    },

    async listQualifications(resourceId?: string): Promise<readonly ResourceQualificationRecord[]> {
      const rows = resourceId
        ? await session.all<Record<string, unknown>>(sql`
            SELECT ${QUALIFICATION_COLUMNS} FROM resource_qualification
            WHERE resource_id = ${resourceId}
            ORDER BY service_id ASC, location_id ASC
          `)
        : await session.all<Record<string, unknown>>(sql`
            SELECT ${QUALIFICATION_COLUMNS} FROM resource_qualification
            ORDER BY resource_id ASC, service_id ASC, location_id ASC
          `);
      return rows.map(mapQualification);
    },

    async getQualification(
      resourceId: string,
      serviceId: string,
      locationId: string,
    ): Promise<ResourceQualificationRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${QUALIFICATION_COLUMNS} FROM resource_qualification
        WHERE resource_id = ${resourceId} AND service_id = ${serviceId}
          AND location_id = ${locationId}
        LIMIT 1
      `);
      return rows[0] ? mapQualification(rows[0]) : null;
    },

    async replaceRequirements(input: {
      serviceId: string;
      locationId: string;
      requirements: readonly { readonly kind: ResourceKind; readonly units: number }[];
      at: number;
    }): Promise<readonly OfferingRequirementRecord[]> {
      await session.run(sql`
        DELETE FROM offering_requirement
        WHERE service_id = ${input.serviceId} AND location_id = ${input.locationId}
      `);
      for (const requirement of [...input.requirements].sort((left, right) =>
        left.kind.localeCompare(right.kind),
      )) {
        await session.run(sql`
          INSERT INTO offering_requirement (
            service_id, location_id, kind, units, created_at, updated_at
          ) VALUES (
            ${input.serviceId}, ${input.locationId}, ${requirement.kind}, ${requirement.units},
            ${input.at}, ${input.at}
          )
        `);
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REQUIREMENT_COLUMNS} FROM offering_requirement
        WHERE service_id = ${input.serviceId} AND location_id = ${input.locationId}
        ORDER BY kind ASC
      `);
      return rows.map(mapRequirement);
    },

    async listRequirements(
      serviceId: string,
      locationId: string,
    ): Promise<readonly OfferingRequirementRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REQUIREMENT_COLUMNS} FROM offering_requirement
        WHERE service_id = ${serviceId} AND location_id = ${locationId}
        ORDER BY kind ASC
      `);
      return rows.map(mapRequirement);
    },

    async saveRoster(input: ResourceRosterSaveInput): Promise<ResourceRosterSaveOutcome> {
      const existing = await getLocked(input.resourceId);
      if (!existing) return { status: "not_found" };
      await session.run(sql`
        DELETE FROM resource_shift_rule WHERE resource_id = ${input.resourceId}
      `);
      for (const [position, entry] of input.rules.entries()) {
        await session.run(sql`
          INSERT INTO resource_shift_rule (
            id, resource_id, position, zone, effective_date, rule, created_at, updated_at
          ) VALUES (
            ${newId()}, ${input.resourceId}, ${position}, ${input.zone},
            ${entry.effectiveDate}, ${jsonValue(dialect, entry.rule)}, ${input.at}, ${input.at}
          )
        `);
      }
      for (const block of input.blocks ?? []) {
        await session.run(sql`
          INSERT INTO resource_block (
            id, resource_id, source_key, start_at, end_at, created_at, updated_at
          ) VALUES (
            ${newId()}, ${input.resourceId}, ${block.sourceKey}, ${block.start}, ${block.end},
            ${input.at}, ${input.at}
          )
          ON CONFLICT (resource_id, source_key) DO UPDATE SET
            start_at = excluded.start_at,
            end_at = excluded.end_at,
            updated_at = excluded.updated_at
        `);
      }
      await session.run(sql`
        UPDATE resource
        SET roster_zone = ${input.zone},
            roster_version = roster_version + 1,
            updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.resourceId}
      `);
      const resource = await get(input.resourceId);
      if (!resource) throw new Error("Resource roster update lost its row");
      return {
        status: "ok",
        resource,
        rules: await listShiftRules(input.resourceId),
        blocks: await listBlocks(input.resourceId),
      };
    },

    async lockLocationResources(locationId: string): Promise<readonly string[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM resource WHERE location_id = ${locationId} ORDER BY id ASC${lockClause}
      `);
      return rows.map((row) => String(row.id));
    },

    listShiftRules,
    listBlocks,

    async createCalendarSync(input: {
      id?: string;
      resourceId: string;
      connectionId: string;
      provider: "google" | "outlook";
      calendarId: string;
      at: number;
    }): Promise<ResourceCalendarSyncCreateOutcome> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT ${CALENDAR_COLUMNS} FROM resource_calendar_sync
        WHERE resource_id = ${input.resourceId} AND connection_id = ${input.connectionId}
          AND calendar_id = ${input.calendarId}
        LIMIT 1
      `);
      if (existing[0]) return { status: "exists" };
      const id = input.id ?? newId();
      try {
        await session.run(sql`
          INSERT INTO resource_calendar_sync (
            id, resource_id, connection_id, provider, calendar_id, last_sync_at,
            last_error_code, state, created_at, updated_at, revision
          ) VALUES (
            ${id}, ${input.resourceId}, ${input.connectionId}, ${input.provider},
            ${input.calendarId}, NULL, NULL, 'stale', ${input.at}, ${input.at}, 1
          )
        `);
      } catch (error) {
        if (isUniqueViolation(error)) return { status: "exists" };
        throw error;
      }
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CALENDAR_COLUMNS} FROM resource_calendar_sync WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Calendar sync create failed");
      return { status: "ok", calendar: mapCalendarSync(rows[0]) };
    },

    async getCalendarSync(id: string): Promise<ResourceCalendarSyncRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CALENDAR_COLUMNS} FROM resource_calendar_sync WHERE id = ${id} LIMIT 1
      `);
      return rows[0] ? mapCalendarSync(rows[0]) : null;
    },

    async listCalendarSyncs(resourceId?: string): Promise<readonly ResourceCalendarSyncRecord[]> {
      const rows = resourceId
        ? await session.all<Record<string, unknown>>(sql`
            SELECT ${CALENDAR_COLUMNS} FROM resource_calendar_sync
            WHERE resource_id = ${resourceId}
            ORDER BY created_at ASC, id ASC
          `)
        : await session.all<Record<string, unknown>>(sql`
            SELECT ${CALENDAR_COLUMNS} FROM resource_calendar_sync
            ORDER BY resource_id ASC, created_at ASC, id ASC
          `);
      return rows.map(mapCalendarSync);
    },

    async updateCalendarSync(input: {
      id: string;
      state?: "active" | "stale";
      lastSyncAt?: number | null;
      lastErrorCode?: string | null;
      at: number;
    }): Promise<ResourceCalendarSyncRecord | null> {
      const existingRows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CALENDAR_COLUMNS} FROM resource_calendar_sync WHERE id = ${input.id} LIMIT 1
      `);
      if (!existingRows[0]) return null;
      const existing = mapCalendarSync(existingRows[0]);
      const state = input.state ?? existing.state;
      const lastSyncAt = Object.hasOwn(input, "lastSyncAt")
        ? (input.lastSyncAt ?? null)
        : existing.lastSyncAt;
      const lastErrorCode = Object.hasOwn(input, "lastErrorCode")
        ? (input.lastErrorCode ?? null)
        : existing.lastErrorCode;
      await session.run(sql`
        UPDATE resource_calendar_sync
        SET state = ${state}, last_sync_at = ${lastSyncAt}, last_error_code = ${lastErrorCode},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CALENDAR_COLUMNS} FROM resource_calendar_sync WHERE id = ${input.id} LIMIT 1
      `);
      return rows[0] ? mapCalendarSync(rows[0]) : null;
    },

    async deleteCalendarSync(id: string): Promise<boolean> {
      const rows = await session.all<Record<string, unknown>>(sql`
        DELETE FROM resource_calendar_sync WHERE id = ${id} RETURNING id
      `);
      return rows.length > 0;
    },

    async syncCalendarBlocks(input: {
      resourceId: string;
      sourceKeyPrefix: string;
      blocks: readonly {
        readonly sourceKey: string;
        readonly start: number;
        readonly end: number;
      }[];
      at: number;
    }): Promise<{ readonly upserted: number; readonly removed: number; readonly total: number }> {
      const prefixLength = input.sourceKeyPrefix.length;
      const keys = [...new Set(input.blocks.map((block) => block.sourceKey))];
      let removed = 0;
      if (keys.length === 0) {
        const deleted = await session.all<Record<string, unknown>>(sql`
          DELETE FROM resource_block
          WHERE resource_id = ${input.resourceId}
            AND substr(source_key, 1, ${prefixLength}) = ${input.sourceKeyPrefix}
          RETURNING source_key
        `);
        removed = deleted.length;
      } else {
        const placeholders = sql.join(
          keys.map((key) => sql`${key}`),
          sql`, `,
        );
        const deleted = await session.all<Record<string, unknown>>(sql`
          DELETE FROM resource_block
          WHERE resource_id = ${input.resourceId}
            AND substr(source_key, 1, ${prefixLength}) = ${input.sourceKeyPrefix}
            AND source_key NOT IN (${placeholders})
          RETURNING source_key
        `);
        removed = deleted.length;
      }
      for (const block of input.blocks) {
        await session.run(sql`
          INSERT INTO resource_block (
            id, resource_id, source_key, start_at, end_at, created_at, updated_at
          ) VALUES (
            ${newId()}, ${input.resourceId}, ${block.sourceKey}, ${block.start}, ${block.end},
            ${input.at}, ${input.at}
          )
          ON CONFLICT (resource_id, source_key) DO UPDATE SET
            start_at = excluded.start_at,
            end_at = excluded.end_at,
            updated_at = excluded.updated_at
        `);
      }
      const countRows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM resource_block
        WHERE resource_id = ${input.resourceId}
          AND substr(source_key, 1, ${prefixLength}) = ${input.sourceKeyPrefix}
      `);
      const total = toNumber(countRows[0]?.count ?? 0, "count");
      return { upserted: keys.length, removed, total };
    },
  };
}
