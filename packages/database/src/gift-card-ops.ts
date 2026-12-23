import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  GiftCardEntryKind,
  GiftCardEntryRecord,
  GiftCardFundingKind,
  GiftCardHoldRecord,
  GiftCardHoldState,
  GiftCardRecord,
  GiftCardState,
} from "./types";

export interface GiftCardSession {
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

const CARD_COLUMNS = sql`id, lookup_digest, suffix, currency, expires_at, state, source_key, funding_kind, created_at, updated_at, revision`;
const ENTRY_COLUMNS = sql`id, card_id, delta, reference, kind, at, created_at`;
const HOLD_COLUMNS = sql`id, card_id, order_key, amount_minor, expires_at, state, created_at, updated_at, revision`;

function mapCard(row: Record<string, unknown>): GiftCardRecord {
  return {
    id: String(row.id),
    lookupDigest: String(row.lookup_digest),
    suffix: String(row.suffix),
    currency: String(row.currency),
    expiresAt: nullableNumber(row.expires_at, "expires_at"),
    state: String(row.state) as GiftCardState,
    sourceKey: String(row.source_key),
    fundingKind: String(row.funding_kind) as GiftCardFundingKind,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapEntry(row: Record<string, unknown>): GiftCardEntryRecord {
  return {
    id: String(row.id),
    cardId: String(row.card_id),
    delta: toNumber(row.delta, "delta"),
    reference: String(row.reference),
    kind: String(row.kind) as GiftCardEntryKind,
    at: toNumber(row.at, "at"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapHold(row: Record<string, unknown>): GiftCardHoldRecord {
  return {
    id: String(row.id),
    cardId: String(row.card_id),
    orderKey: String(row.order_key),
    amountMinor: toNumber(row.amount_minor, "amount_minor"),
    expiresAt: toNumber(row.expires_at, "expires_at"),
    state: String(row.state) as GiftCardHoldState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

export function createGiftCardOperations(dialect: DatabaseDialect, session: GiftCardSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getCard = async (id: string): Promise<GiftCardRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${CARD_COLUMNS} FROM gift_card WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapCard(rows[0]) : null;
  };
  const getEntry = async (id: string): Promise<GiftCardEntryRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${ENTRY_COLUMNS} FROM gift_card_entry WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapEntry(rows[0]) : null;
  };
  const getHold = async (id: string): Promise<GiftCardHoldRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${HOLD_COLUMNS} FROM gift_card_hold WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapHold(rows[0]) : null;
  };
  return {
    getCard,
    async getCardForUpdate(id: string): Promise<GiftCardRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${CARD_COLUMNS} FROM gift_card WHERE id = ${id} LIMIT 1${lockClause}`,
      );
      return rows[0] ? mapCard(rows[0]) : null;
    },
    async getCardByLookupDigest(digest: string): Promise<GiftCardRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${CARD_COLUMNS} FROM gift_card WHERE lookup_digest = ${digest} LIMIT 1`,
      );
      return rows[0] ? mapCard(rows[0]) : null;
    },
    async getCardBySourceKey(sourceKey: string): Promise<GiftCardRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${CARD_COLUMNS} FROM gift_card WHERE source_key = ${sourceKey} LIMIT 1`,
      );
      return rows[0] ? mapCard(rows[0]) : null;
    },
    async listCards(): Promise<readonly GiftCardRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${CARD_COLUMNS} FROM gift_card ORDER BY created_at DESC, id DESC`,
      );
      return rows.map(mapCard);
    },
    async createCard(input: {
      id?: string;
      lookupDigest: string;
      suffix: string;
      currency: string;
      expiresAt: number | null;
      sourceKey: string;
      fundingKind: GiftCardFundingKind;
      at: number;
    }): Promise<GiftCardRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO gift_card (id, lookup_digest, suffix, currency, expires_at, state, source_key, funding_kind, created_at, updated_at, revision) VALUES (${id}, ${input.lookupDigest}, ${input.suffix}, ${input.currency}, ${input.expiresAt}, 'active', ${input.sourceKey}, ${input.fundingKind}, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getCard(id);
      if (!created) throw new Error("Gift card create failed");
      return created;
    },
    async updateCardState(input: {
      id: string;
      state: GiftCardState;
      at: number;
    }): Promise<GiftCardRecord | null> {
      await session.run(
        sql`UPDATE gift_card SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      return getCard(input.id);
    },
    async listEntries(cardId: string): Promise<readonly GiftCardEntryRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ENTRY_COLUMNS} FROM gift_card_entry WHERE card_id = ${cardId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapEntry);
    },
    async getEntryByReference(
      cardId: string,
      reference: string,
    ): Promise<GiftCardEntryRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ENTRY_COLUMNS} FROM gift_card_entry WHERE card_id = ${cardId} AND reference = ${reference} LIMIT 1`,
      );
      return rows[0] ? mapEntry(rows[0]) : null;
    },
    async createEntry(input: {
      id?: string;
      cardId: string;
      delta: number;
      reference: string;
      kind: GiftCardEntryKind;
      at: number;
    }): Promise<GiftCardEntryRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO gift_card_entry (id, card_id, delta, reference, kind, at, created_at) VALUES (${id}, ${input.cardId}, ${input.delta}, ${input.reference}, ${input.kind}, ${input.at}, ${input.at})`,
      );
      const created = await getEntry(id);
      if (!created) throw new Error("Gift card entry create failed");
      return created;
    },
    async sumCreditsByReference(reference: string): Promise<number> {
      const rows = await session.all<{ total: unknown }>(
        sql`SELECT COALESCE(SUM(delta), 0) AS total FROM gift_card_entry WHERE kind = 'credit' AND reference = ${reference}`,
      );
      return toNumber(rows[0]?.total ?? 0, "total");
    },
    async listHolds(cardId: string): Promise<readonly GiftCardHoldRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${HOLD_COLUMNS} FROM gift_card_hold WHERE card_id = ${cardId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapHold);
    },
    getHold,
    async getHoldForUpdate(id: string): Promise<GiftCardHoldRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${HOLD_COLUMNS} FROM gift_card_hold WHERE id = ${id} LIMIT 1${lockClause}`,
      );
      return rows[0] ? mapHold(rows[0]) : null;
    },
    async getHoldByOrderKey(cardId: string, orderKey: string): Promise<GiftCardHoldRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${HOLD_COLUMNS} FROM gift_card_hold WHERE card_id = ${cardId} AND order_key = ${orderKey} LIMIT 1`,
      );
      return rows[0] ? mapHold(rows[0]) : null;
    },
    async createHold(input: {
      id?: string;
      cardId: string;
      orderKey: string;
      amountMinor: number;
      expiresAt: number;
      at: number;
    }): Promise<GiftCardHoldRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO gift_card_hold (id, card_id, order_key, amount_minor, expires_at, state, created_at, updated_at, revision) VALUES (${id}, ${input.cardId}, ${input.orderKey}, ${input.amountMinor}, ${input.expiresAt}, 'active', ${input.at}, ${input.at}, 1)`,
      );
      const created = await getHold(id);
      if (!created) throw new Error("Gift card hold create failed");
      return created;
    },
    async updateHoldState(input: {
      id: string;
      state: GiftCardHoldState;
      at: number;
    }): Promise<GiftCardHoldRecord | null> {
      await session.run(
        sql`UPDATE gift_card_hold SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      return getHold(input.id);
    },
  };
}
