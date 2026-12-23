import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  MembershipPeriodRecord,
  MembershipPlanVersionRecord,
  MembershipRecord,
  MembershipState,
  MembershipUsageRecord,
  MembershipUsageState,
} from "./types";

export interface MembershipSession {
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

const PLAN_COLUMNS = sql`id, key, version, services, units, period, price_minor, currency, created_at, updated_at, revision`;
const MEMBERSHIP_COLUMNS = sql`id, contact_id, plan_version_id, provider_ref, state, paid_until, created_at, updated_at, revision`;
const PERIOD_COLUMNS = sql`id, membership_id, source_key, starts, ends, granted, created_at, updated_at, revision`;
const USAGE_COLUMNS = sql`id, period_id, booking_id, units, state, created_at, updated_at, revision`;

function mapPlan(row: Record<string, unknown>): MembershipPlanVersionRecord {
  const services = toJson<unknown>(row.services);
  return {
    id: String(row.id),
    key: String(row.key),
    version: toNumber(row.version, "version"),
    services: Array.isArray(services) ? services.map((value) => String(value)) : [],
    units: toNumber(row.units, "units"),
    period: toJson<Record<string, unknown>>(row.period),
    priceMinor: toNumber(row.price_minor, "price_minor"),
    currency: String(row.currency),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapMembership(row: Record<string, unknown>): MembershipRecord {
  return {
    id: String(row.id),
    contactId: String(row.contact_id),
    planVersionId: String(row.plan_version_id),
    providerRef: nullableString(row.provider_ref),
    state: String(row.state) as MembershipState,
    paidUntil: toNumber(row.paid_until, "paid_until"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapPeriod(row: Record<string, unknown>): MembershipPeriodRecord {
  return {
    id: String(row.id),
    membershipId: String(row.membership_id),
    sourceKey: String(row.source_key),
    starts: toNumber(row.starts, "starts"),
    ends: toNumber(row.ends, "ends"),
    granted: toNumber(row.granted, "granted"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapUsage(row: Record<string, unknown>): MembershipUsageRecord {
  return {
    id: String(row.id),
    periodId: String(row.period_id),
    bookingId: String(row.booking_id),
    units: toNumber(row.units, "units"),
    state: String(row.state) as MembershipUsageState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

export function createMembershipOperations(dialect: DatabaseDialect, session: MembershipSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getPlanVersion = async (id: string): Promise<MembershipPlanVersionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${PLAN_COLUMNS} FROM membership_plan_version WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapPlan(rows[0]) : null;
  };
  const getMembership = async (id: string): Promise<MembershipRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${MEMBERSHIP_COLUMNS} FROM membership WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapMembership(rows[0]) : null;
  };
  const getPeriod = async (id: string): Promise<MembershipPeriodRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${PERIOD_COLUMNS} FROM membership_period WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapPeriod(rows[0]) : null;
  };
  const getUsage = async (id: string): Promise<MembershipUsageRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${USAGE_COLUMNS} FROM membership_usage WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapUsage(rows[0]) : null;
  };
  return {
    getPlanVersion,
    async getPlanVersionByKeyVersion(
      key: string,
      version: number,
    ): Promise<MembershipPlanVersionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PLAN_COLUMNS} FROM membership_plan_version WHERE key = ${key} AND version = ${version} LIMIT 1`,
      );
      return rows[0] ? mapPlan(rows[0]) : null;
    },
    async listPlanVersions(): Promise<readonly MembershipPlanVersionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PLAN_COLUMNS} FROM membership_plan_version ORDER BY key ASC, version DESC, id ASC`,
      );
      return rows.map(mapPlan);
    },
    async createPlanVersion(input: {
      id?: string;
      key: string;
      version: number;
      services: readonly string[];
      units: number;
      period: Record<string, unknown>;
      priceMinor: number;
      currency: string;
      at: number;
    }): Promise<MembershipPlanVersionRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO membership_plan_version (id, key, version, services, units, period, price_minor, currency, created_at, updated_at, revision) VALUES (${id}, ${input.key}, ${input.version}, ${jsonValue(dialect, input.services)}, ${input.units}, ${jsonValue(dialect, input.period)}, ${input.priceMinor}, ${input.currency}, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getPlanVersion(id);
      if (!created) throw new Error("Membership plan create failed");
      return created;
    },
    getMembership,
    async getMembershipForUpdate(id: string): Promise<MembershipRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${MEMBERSHIP_COLUMNS} FROM membership WHERE id = ${id} LIMIT 1${lockClause}`,
      );
      return rows[0] ? mapMembership(rows[0]) : null;
    },
    async getMembershipByContactPlan(
      contactId: string,
      planVersionId: string,
    ): Promise<MembershipRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${MEMBERSHIP_COLUMNS} FROM membership WHERE contact_id = ${contactId} AND plan_version_id = ${planVersionId} LIMIT 1`,
      );
      return rows[0] ? mapMembership(rows[0]) : null;
    },
    async listMemberships(contactId?: string): Promise<readonly MembershipRecord[]> {
      const rows = contactId
        ? await session.all<Record<string, unknown>>(
            sql`SELECT ${MEMBERSHIP_COLUMNS} FROM membership WHERE contact_id = ${contactId} ORDER BY created_at DESC, id DESC`,
          )
        : await session.all<Record<string, unknown>>(
            sql`SELECT ${MEMBERSHIP_COLUMNS} FROM membership ORDER BY created_at DESC, id DESC`,
          );
      return rows.map(mapMembership);
    },
    async createMembership(input: {
      id?: string;
      contactId: string;
      planVersionId: string;
      providerRef: string | null;
      state: MembershipState;
      paidUntil: number;
      at: number;
    }): Promise<MembershipRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO membership (id, contact_id, plan_version_id, provider_ref, state, paid_until, created_at, updated_at, revision) VALUES (${id}, ${input.contactId}, ${input.planVersionId}, ${input.providerRef}, ${input.state}, ${input.paidUntil}, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getMembership(id);
      if (!created) throw new Error("Membership create failed");
      return created;
    },
    async updateMembership(input: {
      id: string;
      state?: MembershipState;
      paidUntil?: number;
      providerRef?: string | null;
      at: number;
    }): Promise<MembershipRecord | null> {
      const existing = await getMembership(input.id);
      if (!existing) return null;
      const state = input.state ?? existing.state;
      const paidUntil = input.paidUntil ?? existing.paidUntil;
      const providerRef =
        input.providerRef === undefined ? existing.providerRef : input.providerRef;
      await session.run(
        sql`UPDATE membership SET state = ${state}, paid_until = ${paidUntil}, provider_ref = ${providerRef}, updated_at = ${input.at}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      return getMembership(input.id);
    },
    getPeriod,
    async getPeriodBySourceKey(sourceKey: string): Promise<MembershipPeriodRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PERIOD_COLUMNS} FROM membership_period WHERE source_key = ${sourceKey} LIMIT 1`,
      );
      return rows[0] ? mapPeriod(rows[0]) : null;
    },
    async listPeriods(membershipId: string): Promise<readonly MembershipPeriodRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PERIOD_COLUMNS} FROM membership_period WHERE membership_id = ${membershipId} ORDER BY starts ASC, id ASC`,
      );
      return rows.map(mapPeriod);
    },
    async createPeriod(input: {
      id?: string;
      membershipId: string;
      sourceKey: string;
      starts: number;
      ends: number;
      granted: number;
      at: number;
    }): Promise<MembershipPeriodRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO membership_period (id, membership_id, source_key, starts, ends, granted, created_at, updated_at, revision) VALUES (${id}, ${input.membershipId}, ${input.sourceKey}, ${input.starts}, ${input.ends}, ${input.granted}, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getPeriod(id);
      if (!created) throw new Error("Membership period create failed");
      return created;
    },
    getUsage,
    async getUsageForUpdate(id: string): Promise<MembershipUsageRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${USAGE_COLUMNS} FROM membership_usage WHERE id = ${id} LIMIT 1${lockClause}`,
      );
      return rows[0] ? mapUsage(rows[0]) : null;
    },
    async getUsageByBooking(bookingId: string): Promise<MembershipUsageRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${USAGE_COLUMNS} FROM membership_usage WHERE booking_id = ${bookingId} LIMIT 1`,
      );
      return rows[0] ? mapUsage(rows[0]) : null;
    },
    async getUsageByPeriodBooking(
      periodId: string,
      bookingId: string,
    ): Promise<MembershipUsageRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${USAGE_COLUMNS} FROM membership_usage WHERE period_id = ${periodId} AND booking_id = ${bookingId} LIMIT 1`,
      );
      return rows[0] ? mapUsage(rows[0]) : null;
    },
    async listUsagesForPeriod(periodId: string): Promise<readonly MembershipUsageRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${USAGE_COLUMNS} FROM membership_usage WHERE period_id = ${periodId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapUsage);
    },
    async createUsage(input: {
      id?: string;
      periodId: string;
      bookingId: string;
      units: number;
      state: MembershipUsageState;
      at: number;
    }): Promise<MembershipUsageRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO membership_usage (id, period_id, booking_id, units, state, created_at, updated_at, revision) VALUES (${id}, ${input.periodId}, ${input.bookingId}, ${input.units}, ${input.state}, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getUsage(id);
      if (!created) throw new Error("Membership usage create failed");
      return created;
    },
    async updateUsageState(input: {
      id: string;
      state: MembershipUsageState;
      at: number;
    }): Promise<MembershipUsageRecord | null> {
      await session.run(
        sql`UPDATE membership_usage SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      return getUsage(input.id);
    },
  };
}
