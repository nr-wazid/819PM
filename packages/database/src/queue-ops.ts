import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  QueueInvitationRecord,
  QueueInvitationState,
  QueueStateRecord,
  QueueTicketRecord,
  QueueTicketState,
  QueueWaitEntryRecord,
  QueueWaitState,
} from "./types";

export interface QueueSession {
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

const STATE_COLUMNS = sql`location_id, version, updated_at`;
const TICKET_COLUMNS = sql`id, location_id, day, number, booking_id, contact_id, urgency, state, arrived_at, called_at, completed_at, created_at, updated_at, revision`;
const WAIT_COLUMNS = sql`id, location_id, service_id, contact_id, "window", joined_at, state, created_at, updated_at, revision`;
const INVITATION_COLUMNS = sql`id, entry_id, location_id, service_id, hold_id, until_at, state, created_at, updated_at, revision`;

function mapState(row: Record<string, unknown>): QueueStateRecord {
  return {
    locationId: String(row.location_id),
    version: toNumber(row.version, "version"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapTicket(row: Record<string, unknown>): QueueTicketRecord {
  return {
    id: String(row.id),
    locationId: String(row.location_id),
    day: String(row.day),
    number: toNumber(row.number, "number"),
    bookingId: nullableString(row.booking_id),
    contactId: nullableString(row.contact_id),
    urgency: toNumber(row.urgency, "urgency"),
    state: String(row.state) as QueueTicketState,
    arrivedAt: toNumber(row.arrived_at, "arrived_at"),
    calledAt: nullableNumber(row.called_at, "called_at"),
    completedAt: nullableNumber(row.completed_at, "completed_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapWaitEntry(row: Record<string, unknown>): QueueWaitEntryRecord {
  return {
    id: String(row.id),
    locationId: String(row.location_id),
    serviceId: String(row.service_id),
    contactId: String(row.contact_id),
    window: toJson<{ start: number; end: number }>(row.window),
    joinedAt: toNumber(row.joined_at, "joined_at"),
    state: String(row.state) as QueueWaitState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapInvitation(row: Record<string, unknown>): QueueInvitationRecord {
  return {
    id: String(row.id),
    entryId: String(row.entry_id),
    locationId: String(row.location_id),
    serviceId: String(row.service_id),
    holdId: String(row.hold_id),
    untilAt: toNumber(row.until_at, "until_at"),
    state: String(row.state) as QueueInvitationState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

export function createQueueOperations(dialect: DatabaseDialect, session: QueueSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const readState = async (locationId: string): Promise<QueueStateRecord> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${STATE_COLUMNS} FROM queue_state WHERE location_id = ${locationId} LIMIT 1
    `);
    return rows[0] ? mapState(rows[0]) : { locationId, version: 0, updatedAt: 0 };
  };
  const getTicket = async (id: string): Promise<QueueTicketRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${TICKET_COLUMNS} FROM queue_ticket WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapTicket(rows[0]) : null;
  };
  const getWaitEntry = async (id: string): Promise<QueueWaitEntryRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${WAIT_COLUMNS} FROM queue_wait_entry WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapWaitEntry(rows[0]) : null;
  };
  const getInvitation = async (id: string): Promise<QueueInvitationRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${INVITATION_COLUMNS} FROM queue_wait_invitation WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapInvitation(rows[0]) : null;
  };

  return {
    getQueueState: readState,

    async lockQueue(locationId: string, at: number): Promise<QueueStateRecord> {
      await session.run(sql`
        INSERT INTO queue_state (location_id, version, updated_at)
        VALUES (${locationId}, 0, ${at})
        ON CONFLICT (location_id) DO NOTHING
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${STATE_COLUMNS} FROM queue_state WHERE location_id = ${locationId} LIMIT 1${lockClause}
      `);
      if (!rows[0]) throw new Error("Queue state lock failed");
      return mapState(rows[0]);
    },

    async bumpQueueVersion(locationId: string, at: number): Promise<QueueStateRecord> {
      const current = await readState(locationId);
      if (current.updatedAt === 0 && current.version === 0) {
        await session.run(sql`
          INSERT INTO queue_state (location_id, version, updated_at)
          VALUES (${locationId}, 1, ${at})
          ON CONFLICT (location_id) DO UPDATE SET
            version = queue_state.version + 1, updated_at = excluded.updated_at
        `);
      } else {
        await session.run(sql`
          UPDATE queue_state
          SET version = version + 1, updated_at = ${at}
          WHERE location_id = ${locationId}
        `);
      }
      return readState(locationId);
    },

    async nextTicketNumber(locationId: string, day: string): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COALESCE(MAX(number), 0) + 1 AS next_number
        FROM queue_ticket WHERE location_id = ${locationId} AND day = ${day}
      `);
      return toNumber(rows[0]?.next_number ?? 1, "next_number");
    },

    async createTicket(input: {
      id?: string;
      locationId: string;
      day: string;
      number: number;
      bookingId: string | null;
      contactId: string | null;
      urgency: number;
      state: QueueTicketState;
      arrivedAt: number;
      at: number;
    }): Promise<QueueTicketRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO queue_ticket (
          id, location_id, day, number, booking_id, contact_id, urgency, state,
          arrived_at, called_at, completed_at, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.locationId}, ${input.day}, ${input.number}, ${input.bookingId},
          ${input.contactId}, ${input.urgency}, ${input.state}, ${input.arrivedAt}, NULL, NULL,
          ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getTicket(id);
      if (!created) throw new Error("Queue ticket create failed");
      return created;
    },

    getTicket,

    async getTicketByBooking(bookingId: string): Promise<QueueTicketRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TICKET_COLUMNS} FROM queue_ticket WHERE booking_id = ${bookingId} LIMIT 1
      `);
      return rows[0] ? mapTicket(rows[0]) : null;
    },

    async listTickets(locationId: string, day: string): Promise<readonly QueueTicketRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TICKET_COLUMNS} FROM queue_ticket
        WHERE location_id = ${locationId} AND day = ${day}
        ORDER BY number ASC
      `);
      return rows.map(mapTicket);
    },

    async updateTicket(input: {
      id: string;
      state: QueueTicketState;
      calledAt?: number | null;
      completedAt?: number | null;
      at: number;
    }): Promise<QueueTicketRecord | null> {
      const existing = await getTicket(input.id);
      if (!existing) return null;
      const calledAt = Object.hasOwn(input, "calledAt")
        ? (input.calledAt ?? null)
        : existing.calledAt;
      const completedAt = Object.hasOwn(input, "completedAt")
        ? (input.completedAt ?? null)
        : existing.completedAt;
      await session.run(sql`
        UPDATE queue_ticket
        SET state = ${input.state}, called_at = ${calledAt}, completed_at = ${completedAt},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getTicket(input.id);
    },

    async createWaitEntry(input: {
      id?: string;
      locationId: string;
      serviceId: string;
      contactId: string;
      window: { readonly start: number; readonly end: number };
      joinedAt: number;
      state: QueueWaitState;
      at: number;
    }): Promise<QueueWaitEntryRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO queue_wait_entry (
          id, location_id, service_id, contact_id, "window", joined_at, state,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.locationId}, ${input.serviceId}, ${input.contactId},
          ${jsonValue(dialect, input.window)}, ${input.joinedAt}, ${input.state},
          ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getWaitEntry(id);
      if (!created) throw new Error("Queue wait entry create failed");
      return created;
    },

    getWaitEntry,

    async listWaitEntries(input?: {
      locationId?: string;
      serviceId?: string;
      state?: QueueWaitState;
    }): Promise<readonly QueueWaitEntryRecord[]> {
      const conditions: SQL[] = [];
      if (input?.locationId) conditions.push(sql`location_id = ${input.locationId}`);
      if (input?.serviceId) conditions.push(sql`service_id = ${input.serviceId}`);
      if (input?.state) conditions.push(sql`state = ${input.state}`);
      const where = conditions.length > 0 ? sql` WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${WAIT_COLUMNS} FROM queue_wait_entry
        ${where}
        ORDER BY joined_at ASC, id ASC
      `);
      return rows.map(mapWaitEntry);
    },

    async updateWaitEntry(input: {
      id: string;
      state: QueueWaitState;
      at: number;
    }): Promise<QueueWaitEntryRecord | null> {
      const existing = await getWaitEntry(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE queue_wait_entry
        SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getWaitEntry(input.id);
    },

    async createInvitation(input: {
      id?: string;
      entryId: string;
      locationId: string;
      serviceId: string;
      holdId: string;
      untilAt: number;
      state: QueueInvitationState;
      at: number;
    }): Promise<QueueInvitationRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO queue_wait_invitation (
          id, entry_id, location_id, service_id, hold_id, until_at, state,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.entryId}, ${input.locationId}, ${input.serviceId}, ${input.holdId},
          ${input.untilAt}, ${input.state}, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getInvitation(id);
      if (!created) throw new Error("Queue invitation create failed");
      return created;
    },

    getInvitation,

    async listInvitations(input?: {
      locationId?: string;
      state?: QueueInvitationState;
    }): Promise<readonly QueueInvitationRecord[]> {
      const conditions: SQL[] = [];
      if (input?.locationId) conditions.push(sql`location_id = ${input.locationId}`);
      if (input?.state) conditions.push(sql`state = ${input.state}`);
      const where = conditions.length > 0 ? sql` WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${INVITATION_COLUMNS} FROM queue_wait_invitation
        ${where}
        ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapInvitation);
    },

    async updateInvitation(input: {
      id: string;
      state: QueueInvitationState;
      at: number;
    }): Promise<QueueInvitationRecord | null> {
      const existing = await getInvitation(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE queue_wait_invitation
        SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getInvitation(input.id);
    },
  };
}
