import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  BookingAllocationRecord,
  BookingAllocationStatus,
  BookingConflictRecord,
  BookingEmbedRecord,
  BookingHistoryRecord,
  BookingHoldRecord,
  BookingHoldState,
  BookingRecord,
  BookingSeriesRecord,
  BookingStatus,
  DatabaseDialect,
} from "./types";

export interface BookingSession {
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

const HOLD_COLUMNS = sql`id, service_id, location_id, owner_key, idempotency_key, request_hash, contact, start_at, end_at, occupied_from, occupied_to, zone, expires_at, state, terms, created_at, updated_at, revision`;
const BOOKING_COLUMNS = sql`id, hold_id, contact_id, service_id, location_id, start_at, end_at, occupied_from, occupied_to, zone, status, series_id, policy, identity_status, review_id, activity_id, created_at, updated_at, cancelled_at, completed_at, revision`;
const ALLOCATION_COLUMNS = sql`id, resource_id, hold_id, booking_id, kind, units, from_utc, to_utc, status, created_at, updated_at, revision`;
const HISTORY_COLUMNS = sql`id, booking_id, seq, action, actor_key, detail, created_at`;
const SERIES_COLUMNS = sql`id, rule, zone, until, created_at`;
const EMBED_COLUMNS = sql`id, name, allowed_origin, location_id, service_id, token_hash, revoked_at, created_at, updated_at, revision`;

function mapEmbed(row: Record<string, unknown>): BookingEmbedRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    allowedOrigin: String(row.allowed_origin),
    locationId: nullableString(row.location_id),
    serviceId: nullableString(row.service_id),
    tokenHash: String(row.token_hash),
    revokedAt: nullableNumber(row.revoked_at, "revoked_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapSeries(row: Record<string, unknown>): BookingSeriesRecord {
  return {
    id: String(row.id),
    rule: toJson<Record<string, unknown>>(row.rule),
    zone: String(row.zone),
    until: String(row.until),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapHold(row: Record<string, unknown>): BookingHoldRecord {
  return {
    id: String(row.id),
    serviceId: String(row.service_id),
    locationId: String(row.location_id),
    ownerKey: String(row.owner_key),
    idempotencyKey: String(row.idempotency_key),
    requestHash: String(row.request_hash),
    contact: toJson<Record<string, unknown>>(row.contact),
    startAt: toNumber(row.start_at, "start_at"),
    endAt: toNumber(row.end_at, "end_at"),
    occupiedFrom: toNumber(row.occupied_from, "occupied_from"),
    occupiedTo: toNumber(row.occupied_to, "occupied_to"),
    zone: String(row.zone),
    expiresAt: toNumber(row.expires_at, "expires_at"),
    state: String(row.state) as BookingHoldState,
    terms: toJson<Record<string, unknown>>(row.terms),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapBooking(row: Record<string, unknown>): BookingRecord {
  return {
    id: String(row.id),
    holdId: String(row.hold_id),
    contactId: String(row.contact_id),
    serviceId: String(row.service_id),
    locationId: String(row.location_id),
    startAt: toNumber(row.start_at, "start_at"),
    endAt: toNumber(row.end_at, "end_at"),
    occupiedFrom: toNumber(row.occupied_from, "occupied_from"),
    occupiedTo: toNumber(row.occupied_to, "occupied_to"),
    zone: String(row.zone),
    status: String(row.status) as BookingStatus,
    seriesId: nullableString(row.series_id),
    policy: toJson<Record<string, unknown>>(row.policy),
    identityStatus: String(row.identity_status),
    reviewId: nullableString(row.review_id),
    activityId: nullableString(row.activity_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    cancelledAt: nullableNumber(row.cancelled_at, "cancelled_at"),
    completedAt: nullableNumber(row.completed_at, "completed_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapAllocation(row: Record<string, unknown>): BookingAllocationRecord {
  return {
    id: String(row.id),
    resourceId: String(row.resource_id),
    holdId: String(row.hold_id),
    bookingId: nullableString(row.booking_id),
    kind: String(row.kind),
    units: toNumber(row.units, "units"),
    fromUtc: toNumber(row.from_utc, "from_utc"),
    toUtc: toNumber(row.to_utc, "to_utc"),
    status: String(row.status) as BookingAllocationStatus,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapHistory(row: Record<string, unknown>): BookingHistoryRecord {
  return {
    id: String(row.id),
    bookingId: String(row.booking_id),
    seq: toNumber(row.seq, "seq"),
    action: String(row.action),
    actorKey: String(row.actor_key),
    detail: toJson<Record<string, unknown>>(row.detail),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createBookingOperations(dialect: DatabaseDialect, session: BookingSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getEmbed = async (id: string): Promise<BookingEmbedRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${EMBED_COLUMNS} FROM booking_embed WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapEmbed(rows[0]) : null;
  };
  const getSeries = async (id: string): Promise<BookingSeriesRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SERIES_COLUMNS} FROM booking_series WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapSeries(rows[0]) : null;
  };
  const getHold = async (id: string): Promise<BookingHoldRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${HOLD_COLUMNS} FROM booking_hold WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapHold(rows[0]) : null;
  };
  const getBooking = async (id: string): Promise<BookingRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${BOOKING_COLUMNS} FROM booking WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapBooking(rows[0]) : null;
  };
  const listBookingAllocations = async (
    bookingId: string,
  ): Promise<readonly BookingAllocationRecord[]> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ALLOCATION_COLUMNS} FROM booking_allocation
      WHERE booking_id = ${bookingId}
      ORDER BY created_at ASC, id ASC
    `);
    return rows.map(mapAllocation);
  };

  return {
    async createEmbed(input: {
      id?: string;
      name: string;
      allowedOrigin: string;
      locationId: string | null;
      serviceId: string | null;
      tokenHash: string;
      at: number;
    }): Promise<BookingEmbedRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO booking_embed (
          id, name, allowed_origin, location_id, service_id, token_hash, revoked_at,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.name}, ${input.allowedOrigin}, ${input.locationId},
          ${input.serviceId}, ${input.tokenHash}, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getEmbed(id);
      if (!created) throw new Error("Booking embed create failed");
      return created;
    },

    getEmbed,

    async getEmbedByTokenHash(tokenHash: string): Promise<BookingEmbedRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EMBED_COLUMNS} FROM booking_embed WHERE token_hash = ${tokenHash} LIMIT 1
      `);
      return rows[0] ? mapEmbed(rows[0]) : null;
    },

    async getEmbedByTokenHashForUpdate(tokenHash: string): Promise<BookingEmbedRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EMBED_COLUMNS} FROM booking_embed WHERE token_hash = ${tokenHash} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapEmbed(rows[0]) : null;
    },

    async listEmbeds(): Promise<readonly BookingEmbedRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EMBED_COLUMNS} FROM booking_embed ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapEmbed);
    },

    async revokeEmbed(input: { id: string; at: number }): Promise<BookingEmbedRecord | null> {
      const existing = await getEmbed(input.id);
      if (!existing) return null;
      if (existing.revokedAt !== null) return existing;
      await session.run(sql`
        UPDATE booking_embed
        SET revoked_at = ${input.at}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getEmbed(input.id);
    },

    async createSeries(input: {
      id?: string;
      rule: Record<string, unknown>;
      zone: string;
      until: string;
      at: number;
    }): Promise<BookingSeriesRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO booking_series (id, rule, zone, until, created_at)
        VALUES (${id}, ${jsonValue(dialect, input.rule)}, ${input.zone}, ${input.until}, ${input.at})
      `);
      const created = await getSeries(id);
      if (!created) throw new Error("Booking series create failed");
      return created;
    },

    getSeries,

    async listSeries(): Promise<readonly BookingSeriesRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SERIES_COLUMNS} FROM booking_series ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapSeries);
    },

    async createHold(input: {
      id?: string;
      serviceId: string;
      locationId: string;
      ownerKey: string;
      idempotencyKey: string;
      requestHash: string;
      contact: Record<string, unknown>;
      startAt: number;
      endAt: number;
      occupiedFrom: number;
      occupiedTo: number;
      zone: string;
      expiresAt: number;
      state: BookingHoldState;
      terms: Record<string, unknown>;
      at: number;
    }): Promise<BookingHoldRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO booking_hold (
          id, service_id, location_id, owner_key, idempotency_key, request_hash, contact,
          start_at, end_at, occupied_from, occupied_to, zone, expires_at, state, terms,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.serviceId}, ${input.locationId}, ${input.ownerKey},
          ${input.idempotencyKey}, ${input.requestHash}, ${jsonValue(dialect, input.contact)},
          ${input.startAt}, ${input.endAt}, ${input.occupiedFrom}, ${input.occupiedTo},
          ${input.zone}, ${input.expiresAt}, ${input.state}, ${jsonValue(dialect, input.terms)},
          ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getHold(id);
      if (!created) throw new Error("Booking hold create failed");
      return created;
    },

    getHold,

    async getHoldByIdempotency(idempotencyKey: string): Promise<BookingHoldRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${HOLD_COLUMNS} FROM booking_hold
        WHERE idempotency_key = ${idempotencyKey}
        LIMIT 1
      `);
      return rows[0] ? mapHold(rows[0]) : null;
    },

    async getHoldForUpdate(id: string): Promise<BookingHoldRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${HOLD_COLUMNS} FROM booking_hold WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapHold(rows[0]) : null;
    },

    async updateHold(input: {
      id: string;
      state?: BookingHoldState;
      startAt?: number;
      endAt?: number;
      occupiedFrom?: number;
      occupiedTo?: number;
      expiresAt?: number;
      terms?: Record<string, unknown>;
      at: number;
    }): Promise<BookingHoldRecord | null> {
      const existing = await getHold(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE booking_hold
        SET state = ${input.state ?? existing.state},
            start_at = ${input.startAt ?? existing.startAt},
            end_at = ${input.endAt ?? existing.endAt},
            occupied_from = ${input.occupiedFrom ?? existing.occupiedFrom},
            occupied_to = ${input.occupiedTo ?? existing.occupiedTo},
            expires_at = ${input.expiresAt ?? existing.expiresAt},
            terms = ${jsonValue(dialect, input.terms ?? existing.terms)},
            updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getHold(input.id);
    },

    async createAllocation(input: {
      resourceId: string;
      holdId: string;
      bookingId: string | null;
      kind: string;
      units: number;
      fromUtc: number;
      toUtc: number;
      status: BookingAllocationStatus;
      at: number;
    }): Promise<BookingAllocationRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO booking_allocation (
          id, resource_id, hold_id, booking_id, kind, units, from_utc, to_utc, status,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.resourceId}, ${input.holdId}, ${input.bookingId}, ${input.kind},
          ${input.units}, ${input.fromUtc}, ${input.toUtc}, ${input.status}, ${input.at},
          ${input.at}, 1
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ALLOCATION_COLUMNS} FROM booking_allocation WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Booking allocation create failed");
      return mapAllocation(rows[0]);
    },

    async listAllocationsForHold(holdId: string): Promise<readonly BookingAllocationRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ALLOCATION_COLUMNS} FROM booking_allocation
        WHERE hold_id = ${holdId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapAllocation);
    },

    listAllocationsForBooking: listBookingAllocations,

    async releaseAllocationsForHold(holdId: string, at: number): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        UPDATE booking_allocation
        SET status = 'released', updated_at = ${at}, revision = revision + 1
        WHERE hold_id = ${holdId} AND status IN ('active', 'converted')
        RETURNING id
      `);
      return rows.length;
    },

    async releaseAllocationsForBooking(bookingId: string, at: number): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        UPDATE booking_allocation
        SET status = 'released', updated_at = ${at}, revision = revision + 1
        WHERE booking_id = ${bookingId} AND status = 'converted'
        RETURNING id
      `);
      return rows.length;
    },

    async listConflictingAllocations(input: {
      resourceIds: readonly string[];
      from: number;
      to: number;
      now: number;
      excludeHoldId?: string | null;
      excludeBookingId?: string | null;
    }): Promise<readonly BookingConflictRecord[]> {
      if (input.resourceIds.length === 0) return [];
      const placeholders = sql.join(
        input.resourceIds.map((id) => sql`${id}`),
        sql`, `,
      );
      const excludeHold = input.excludeHoldId
        ? sql` AND a.hold_id <> ${input.excludeHoldId}`
        : sql``;
      const excludeBooking = input.excludeBookingId
        ? sql` AND (a.booking_id IS NULL OR a.booking_id <> ${input.excludeBookingId})`
        : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT a.resource_id, a.hold_id, a.booking_id, a.from_utc, a.to_utc, a.units, a.status
        FROM booking_allocation a
        JOIN booking_hold h ON h.id = a.hold_id
        WHERE a.resource_id IN (${placeholders})
          AND a.from_utc < ${input.to} AND a.to_utc > ${input.from}
          AND a.status IN ('active', 'converted')
          AND (a.status = 'converted' OR (h.state = 'active' AND h.expires_at > ${input.now}))
          ${excludeHold}${excludeBooking}
        ORDER BY a.resource_id ASC, a.from_utc ASC, a.id ASC
      `);
      return rows.map((row) => ({
        resourceId: String(row.resource_id),
        holdId: String(row.hold_id),
        bookingId: nullableString(row.booking_id),
        fromUtc: toNumber(row.from_utc, "from_utc"),
        toUtc: toNumber(row.to_utc, "to_utc"),
        units: toNumber(row.units, "units"),
        status: String(row.status) as BookingAllocationStatus,
      }));
    },

    async createBooking(input: {
      id?: string;
      holdId: string;
      contactId: string;
      serviceId: string;
      locationId: string;
      startAt: number;
      endAt: number;
      occupiedFrom: number;
      occupiedTo: number;
      zone: string;
      status: BookingStatus;
      seriesId: string | null;
      policy: Record<string, unknown>;
      identityStatus: string;
      reviewId: string | null;
      activityId: string | null;
      at: number;
    }): Promise<BookingRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO booking (
          id, hold_id, contact_id, service_id, location_id, start_at, end_at, occupied_from,
          occupied_to, zone, status, series_id, policy, identity_status, review_id, activity_id,
          created_at, updated_at, cancelled_at, completed_at, revision
        ) VALUES (
          ${id}, ${input.holdId}, ${input.contactId}, ${input.serviceId}, ${input.locationId},
          ${input.startAt}, ${input.endAt}, ${input.occupiedFrom}, ${input.occupiedTo},
          ${input.zone}, ${input.status}, ${input.seriesId}, ${jsonValue(dialect, input.policy)},
          ${input.identityStatus}, ${input.reviewId}, ${input.activityId}, ${input.at},
          ${input.at}, NULL, NULL, 1
        )
      `);
      const created = await getBooking(id);
      if (!created) throw new Error("Booking create failed");
      return created;
    },

    getBooking,

    async getBookingForUpdate(id: string): Promise<BookingRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BOOKING_COLUMNS} FROM booking WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapBooking(rows[0]) : null;
    },

    async getBookingByHold(holdId: string): Promise<BookingRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BOOKING_COLUMNS} FROM booking WHERE hold_id = ${holdId} LIMIT 1
      `);
      return rows[0] ? mapBooking(rows[0]) : null;
    },

    async listBookings(input?: {
      locationId?: string;
      contactIds?: readonly string[];
      status?: BookingStatus;
      from?: number;
      to?: number;
      limit?: number;
    }): Promise<readonly BookingRecord[]> {
      if (input?.contactIds && input.contactIds.length === 0) return [];
      const conditions: SQL[] = [];
      if (input?.locationId) conditions.push(sql`location_id = ${input.locationId}`);
      if (input?.contactIds) {
        const placeholders = sql.join(
          input.contactIds.map((contactId) => sql`${contactId}`),
          sql`, `,
        );
        conditions.push(sql`contact_id IN (${placeholders})`);
      }
      if (input?.status) conditions.push(sql`status = ${input.status}`);
      if (input?.from !== undefined) conditions.push(sql`start_at >= ${input.from}`);
      if (input?.to !== undefined) conditions.push(sql`start_at < ${input.to}`);
      const limit = Math.min(Math.max(input?.limit ?? 100, 1), 500);
      const where = conditions.length > 0 ? sql` WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BOOKING_COLUMNS} FROM booking
        ${where}
        ORDER BY start_at ASC, id ASC
        LIMIT ${limit}
      `);
      return rows.map(mapBooking);
    },
    async listAllBookings(): Promise<readonly BookingRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BOOKING_COLUMNS} FROM booking
        ORDER BY start_at ASC, id ASC
      `);
      return rows.map(mapBooking);
    },

    async updateBooking(input: {
      id: string;
      status?: BookingStatus;
      startAt?: number;
      endAt?: number;
      occupiedFrom?: number;
      occupiedTo?: number;
      policy?: Record<string, unknown>;
      cancelledAt?: number | null;
      completedAt?: number | null;
      at: number;
    }): Promise<BookingRecord | null> {
      const existing = await getBooking(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE booking
        SET status = ${input.status ?? existing.status},
            start_at = ${input.startAt ?? existing.startAt},
            end_at = ${input.endAt ?? existing.endAt},
            occupied_from = ${input.occupiedFrom ?? existing.occupiedFrom},
            occupied_to = ${input.occupiedTo ?? existing.occupiedTo},
            policy = ${jsonValue(dialect, input.policy ?? existing.policy)},
            cancelled_at = ${
              Object.hasOwn(input, "cancelledAt")
                ? (input.cancelledAt ?? null)
                : existing.cancelledAt
            },
            completed_at = ${
              Object.hasOwn(input, "completedAt")
                ? (input.completedAt ?? null)
                : existing.completedAt
            },
            updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getBooking(input.id);
    },

    async appendHistory(input: {
      bookingId: string;
      action: string;
      actorKey: string;
      detail: Record<string, unknown>;
      at: number;
    }): Promise<BookingHistoryRecord> {
      const seqRows = await session.all<Record<string, unknown>>(sql`
        SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq
        FROM booking_history WHERE booking_id = ${input.bookingId}
      `);
      const seq = toNumber(seqRows[0]?.next_seq ?? 1, "next_seq");
      const id = newId();
      await session.run(sql`
        INSERT INTO booking_history (id, booking_id, seq, action, actor_key, detail, created_at)
        VALUES (
          ${id}, ${input.bookingId}, ${seq}, ${input.action}, ${input.actorKey},
          ${jsonValue(dialect, input.detail)}, ${input.at}
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${HISTORY_COLUMNS} FROM booking_history WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Booking history append failed");
      return mapHistory(rows[0]);
    },

    async listHistory(bookingId: string): Promise<readonly BookingHistoryRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${HISTORY_COLUMNS} FROM booking_history
        WHERE booking_id = ${bookingId}
        ORDER BY seq ASC
      `);
      return rows.map(mapHistory);
    },
  };
}
