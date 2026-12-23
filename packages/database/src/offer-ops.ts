import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  OfferKind,
  OfferRecord,
  OfferRedemptionRecord,
  OfferRedemptionState,
} from "./types";

export interface OfferSession {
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

const OFFER_COLUMNS = sql`id, code, kind, amount, currency, rule, starts, ends, total_limit, person_limit, archived_at, created_at, updated_at, revision`;
const REDEMPTION_COLUMNS = sql`id, offer_id, order_key, customer_key, pricing_version, subtotal, discount, currency, state, until, consumed_at, released_at, created_at, updated_at, revision`;

function mapOffer(row: Record<string, unknown>): OfferRecord {
  return {
    id: String(row.id),
    code: String(row.code),
    kind: String(row.kind) as OfferKind,
    amount: toNumber(row.amount, "amount"),
    currency: nullableString(row.currency),
    rule: toJson<Record<string, unknown>>(row.rule),
    starts: toNumber(row.starts, "starts"),
    ends: toNumber(row.ends, "ends"),
    totalLimit: nullableNumber(row.total_limit, "total_limit"),
    personLimit: nullableNumber(row.person_limit, "person_limit"),
    archivedAt: nullableNumber(row.archived_at, "archived_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapRedemption(row: Record<string, unknown>): OfferRedemptionRecord {
  return {
    id: String(row.id),
    offerId: String(row.offer_id),
    orderKey: String(row.order_key),
    customerKey: String(row.customer_key),
    pricingVersion: String(row.pricing_version),
    subtotal: toNumber(row.subtotal, "subtotal"),
    discount: toNumber(row.discount, "discount"),
    currency: String(row.currency),
    state: String(row.state) as OfferRedemptionState,
    until: toNumber(row.until, "until"),
    consumedAt: nullableNumber(row.consumed_at, "consumed_at"),
    releasedAt: nullableNumber(row.released_at, "released_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

export function createOfferOperations(dialect: DatabaseDialect, session: OfferSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getOffer = async (id: string): Promise<OfferRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${OFFER_COLUMNS} FROM offer WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapOffer(rows[0]) : null;
  };
  const getRedemption = async (id: string): Promise<OfferRedemptionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${REDEMPTION_COLUMNS} FROM offer_redemption WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapRedemption(rows[0]) : null;
  };
  return {
    async createOffer(input: {
      code: string;
      kind: OfferKind;
      amount: number;
      currency: string | null;
      rule: Record<string, unknown>;
      starts: number;
      ends: number;
      totalLimit: number | null;
      personLimit: number | null;
      at: number;
    }): Promise<OfferRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO offer (
          id, code, kind, amount, currency, rule, starts, ends, total_limit, person_limit,
          archived_at, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.code}, ${input.kind}, ${input.amount}, ${input.currency},
          ${jsonValue(dialect, input.rule)}, ${input.starts}, ${input.ends},
          ${input.totalLimit}, ${input.personLimit}, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getOffer(id);
      if (!created) throw new Error("Offer create failed");
      return created;
    },
    getOffer,
    async getOfferForUpdate(id: string): Promise<OfferRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${OFFER_COLUMNS} FROM offer WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapOffer(rows[0]) : null;
    },
    async getOfferByCode(code: string): Promise<OfferRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${OFFER_COLUMNS} FROM offer WHERE code = ${code} LIMIT 1
      `);
      return rows[0] ? mapOffer(rows[0]) : null;
    },
    async listOffers(): Promise<readonly OfferRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${OFFER_COLUMNS} FROM offer ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapOffer);
    },
    async archiveOffer(input: { id: string; at: number }): Promise<OfferRecord | null> {
      await session.run(sql`
        UPDATE offer
        SET archived_at = ${input.at}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id} AND archived_at IS NULL
      `);
      return getOffer(input.id);
    },
    async createRedemption(input: {
      offerId: string;
      orderKey: string;
      customerKey: string;
      pricingVersion: string;
      subtotal: number;
      discount: number;
      currency: string;
      until: number;
      at: number;
    }): Promise<OfferRedemptionRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO offer_redemption (
          id, offer_id, order_key, customer_key, pricing_version, subtotal, discount,
          currency, state, until, consumed_at, released_at, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.offerId}, ${input.orderKey}, ${input.customerKey},
          ${input.pricingVersion}, ${input.subtotal}, ${input.discount}, ${input.currency},
          'reserved', ${input.until}, NULL, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getRedemption(id);
      if (!created) throw new Error("Offer redemption create failed");
      return created;
    },
    getRedemption,
    async getRedemptionForUpdate(id: string): Promise<OfferRedemptionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REDEMPTION_COLUMNS} FROM offer_redemption WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapRedemption(rows[0]) : null;
    },
    async getRedemptionByOfferOrder(
      offerId: string,
      orderKey: string,
    ): Promise<OfferRedemptionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REDEMPTION_COLUMNS} FROM offer_redemption
        WHERE offer_id = ${offerId} AND order_key = ${orderKey}
        LIMIT 1
      `);
      return rows[0] ? mapRedemption(rows[0]) : null;
    },
    async listRedemptions(offerId: string): Promise<readonly OfferRedemptionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REDEMPTION_COLUMNS} FROM offer_redemption
        WHERE offer_id = ${offerId}
        ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapRedemption);
    },
    async countActiveRedemptions(offerId: string, now: number): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM offer_redemption
        WHERE offer_id = ${offerId}
          AND (state = 'consumed' OR (state = 'reserved' AND until > ${now}))
      `);
      return toNumber(rows[0]?.count ?? 0, "count");
    },
    async countActiveRedemptionsForCustomer(
      offerId: string,
      customerKey: string,
      now: number,
    ): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM offer_redemption
        WHERE offer_id = ${offerId}
          AND customer_key = ${customerKey}
          AND (state = 'consumed' OR (state = 'reserved' AND until > ${now}))
      `);
      return toNumber(rows[0]?.count ?? 0, "count");
    },
    async countConsumedRedemptions(offerId: string): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM offer_redemption
        WHERE offer_id = ${offerId} AND state = 'consumed'
      `);
      return toNumber(rows[0]?.count ?? 0, "count");
    },
    async consumeRedemption(input: {
      id: string;
      at: number;
    }): Promise<OfferRedemptionRecord | null> {
      await session.run(sql`
        UPDATE offer_redemption
        SET state = 'consumed', consumed_at = ${input.at}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id} AND state = 'reserved'
      `);
      return getRedemption(input.id);
    },
    async releaseRedemption(input: {
      id: string;
      at: number;
    }): Promise<OfferRedemptionRecord | null> {
      await session.run(sql`
        UPDATE offer_redemption
        SET state = 'released', released_at = ${input.at}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id} AND state = 'reserved'
      `);
      return getRedemption(input.id);
    },
    async expireRedemption(input: {
      id: string;
      at: number;
    }): Promise<OfferRedemptionRecord | null> {
      await session.run(sql`
        UPDATE offer_redemption
        SET state = 'expired', updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id} AND state = 'reserved'
      `);
      return getRedemption(input.id);
    },
  };
}
