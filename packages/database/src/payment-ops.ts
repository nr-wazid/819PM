import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  PaymentAttemptRecord,
  PaymentDisputeRecord,
  PaymentDisputeState,
  PaymentMovementKind,
  PaymentMovementRecord,
  PaymentProviderEventRecord,
  PaymentProviderEventState,
  PaymentProviderEventType,
  PaymentRecord,
  PaymentRefundRecord,
  PaymentRefundState,
  PaymentState,
} from "./types";
export interface PaymentSession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}
function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value)))
    return Number(value);
  throw new Error(`Expected numeric database value for ${field}`);
}
function nullableNumber(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : toNumber(value, field);
}
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
const PAYMENT_COLUMNS = sql`id, source_key, purpose, pricing_version, amount_minor, currency, state, checkout_token_hash, expires_at, reconciliation_reason, created_at, updated_at, version`;
const ATTEMPT_COLUMNS = sql`id, payment_id, connection_id, key, provider_ref, created_at`;
const MOVEMENT_COLUMNS = sql`id, payment_id, external_key, kind, amount_minor, posted_at, created_at`;
const REFUND_COLUMNS = sql`id, payment_id, request_key, amount_minor, state, created_at, updated_at, revision`;
const EVENT_COLUMNS = sql`id, payment_id, provider_id, type, payload, state, received_at, applied_at, revision`;
const DISPUTE_COLUMNS = sql`id, payment_id, provider_dispute_id, amount_minor, currency, state, reason, opened_at, resolved_at, updated_at, revision`;
function mapPayment(row: Record<string, unknown>): PaymentRecord {
  return {
    id: String(row.id),
    sourceKey: String(row.source_key),
    purpose: String(row.purpose),
    pricingVersion: String(row.pricing_version),
    amountMinor: toNumber(row.amount_minor, "amount_minor"),
    currency: String(row.currency),
    state: String(row.state) as PaymentState,
    checkoutTokenHash: String(row.checkout_token_hash),
    expiresAt: toNumber(row.expires_at, "expires_at"),
    reconciliationReason: nullableString(row.reconciliation_reason),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    version: toNumber(row.version, "version"),
  };
}
function mapAttempt(row: Record<string, unknown>): PaymentAttemptRecord {
  return {
    id: String(row.id),
    paymentId: String(row.payment_id),
    connectionId: String(row.connection_id),
    key: String(row.key),
    providerRef: nullableString(row.provider_ref),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapMovement(row: Record<string, unknown>): PaymentMovementRecord {
  return {
    id: String(row.id),
    paymentId: String(row.payment_id),
    externalKey: String(row.external_key),
    kind: String(row.kind) as PaymentMovementKind,
    amountMinor: toNumber(row.amount_minor, "amount_minor"),
    postedAt: toNumber(row.posted_at, "posted_at"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}
function mapProviderEvent(row: Record<string, unknown>): PaymentProviderEventRecord {
  return {
    id: String(row.id),
    paymentId: String(row.payment_id),
    providerId: String(row.provider_id),
    type: String(row.type) as PaymentProviderEventType,
    payload:
      typeof row.payload === "string"
        ? (JSON.parse(row.payload) as Record<string, unknown>)
        : ((row.payload ?? {}) as Record<string, unknown>),
    state: String(row.state) as PaymentProviderEventState,
    receivedAt: toNumber(row.received_at, "received_at"),
    appliedAt: nullableNumber(row.applied_at, "applied_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapDispute(row: Record<string, unknown>): PaymentDisputeRecord {
  return {
    id: String(row.id),
    paymentId: String(row.payment_id),
    providerDisputeId: String(row.provider_dispute_id),
    amountMinor: toNumber(row.amount_minor, "amount_minor"),
    currency: String(row.currency),
    state: String(row.state) as PaymentDisputeState,
    reason: nullableString(row.reason),
    openedAt: toNumber(row.opened_at, "opened_at"),
    resolvedAt: nullableNumber(row.resolved_at, "resolved_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapRefund(row: Record<string, unknown>): PaymentRefundRecord {
  return {
    id: String(row.id),
    paymentId: String(row.payment_id),
    requestKey: String(row.request_key),
    amountMinor: toNumber(row.amount_minor, "amount_minor"),
    state: String(row.state) as PaymentRefundState,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
export function createPaymentOperations(dialect: DatabaseDialect, session: PaymentSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getPayment = async (id: string): Promise<PaymentRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${PAYMENT_COLUMNS} FROM payment WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapPayment(rows[0]) : null;
  };
  const getRefund = async (id: string): Promise<PaymentRefundRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${REFUND_COLUMNS} FROM payment_refund WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapRefund(rows[0]) : null;
  };
  return {
    async listPayments(): Promise<readonly PaymentRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PAYMENT_COLUMNS} FROM payment ORDER BY created_at DESC, id DESC`,
      );
      return rows.map(mapPayment);
    },
    getPayment,
    async getPaymentForUpdate(id: string): Promise<PaymentRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PAYMENT_COLUMNS} FROM payment WHERE id = ${id} LIMIT 1${lockClause}`,
      );
      return rows[0] ? mapPayment(rows[0]) : null;
    },
    async getPaymentBySourceKey(sourceKey: string): Promise<PaymentRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PAYMENT_COLUMNS} FROM payment WHERE source_key = ${sourceKey} LIMIT 1`,
      );
      return rows[0] ? mapPayment(rows[0]) : null;
    },
    async getCheckoutByTokenHash(hash: string): Promise<PaymentRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${PAYMENT_COLUMNS} FROM payment WHERE checkout_token_hash = ${hash} LIMIT 1`,
      );
      return rows[0] ? mapPayment(rows[0]) : null;
    },
    async createPayment(input: {
      id?: string;
      sourceKey: string;
      purpose: string;
      pricingVersion: string;
      amountMinor: number;
      currency: string;
      checkoutTokenHash: string;
      expiresAt: number;
      at: number;
    }): Promise<PaymentRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO payment (id, source_key, purpose, pricing_version, amount_minor, currency, state, checkout_token_hash, expires_at, reconciliation_reason, created_at, updated_at, version) VALUES (${id}, ${input.sourceKey}, ${input.purpose}, ${input.pricingVersion}, ${input.amountMinor}, ${input.currency}, 'pending', ${input.checkoutTokenHash}, ${input.expiresAt}, NULL, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getPayment(id);
      if (!created) throw new Error("Payment create failed");
      return created;
    },
    async updatePaymentState(input: {
      id: string;
      state: PaymentState;
      reconciliationReason?: string | null;
      at: number;
    }): Promise<PaymentRecord | null> {
      const existing = await getPayment(input.id);
      if (!existing) return null;
      const reason = Object.hasOwn(input, "reconciliationReason")
        ? (input.reconciliationReason ?? null)
        : existing.reconciliationReason;
      await session.run(
        sql`UPDATE payment SET state = ${input.state}, reconciliation_reason = ${reason}, updated_at = ${input.at}, version = version + 1 WHERE id = ${input.id}`,
      );
      return getPayment(input.id);
    },
    async createAttemptRef(input: {
      id?: string;
      paymentId: string;
      connectionId: string;
      key: string;
      providerRef: string | null;
      at: number;
    }): Promise<PaymentAttemptRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO payment_attempt_ref (id, payment_id, connection_id, key, provider_ref, created_at) VALUES (${id}, ${input.paymentId}, ${input.connectionId}, ${input.key}, ${input.providerRef}, ${input.at})`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ATTEMPT_COLUMNS} FROM payment_attempt_ref WHERE id = ${id} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Attempt ref create failed");
      return mapAttempt(rows[0]);
    },
    async listAttempts(paymentId: string): Promise<readonly PaymentAttemptRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ATTEMPT_COLUMNS} FROM payment_attempt_ref WHERE payment_id = ${paymentId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapAttempt);
    },
    async listAttemptConnectionIds(): Promise<readonly string[]> {
      const rows = await session.all<{ connection_id: string }>(sql`
        SELECT DISTINCT connection_id FROM payment_attempt_ref ORDER BY connection_id ASC
      `);
      return rows.map((row) => String(row.connection_id));
    },
    async getAttemptByProviderRef(
      connectionId: string,
      providerRef: string,
    ): Promise<PaymentAttemptRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ATTEMPT_COLUMNS} FROM payment_attempt_ref WHERE connection_id = ${connectionId} AND provider_ref = ${providerRef} LIMIT 1`,
      );
      return rows[0] ? mapAttempt(rows[0]) : null;
    },
    async getMovement(id: string): Promise<PaymentMovementRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${MOVEMENT_COLUMNS} FROM payment_movement WHERE id = ${id} LIMIT 1`,
      );
      return rows[0] ? mapMovement(rows[0]) : null;
    },
    async createMovement(input: {
      id?: string;
      paymentId: string;
      externalKey: string;
      kind: PaymentMovementKind;
      amountMinor: number;
      postedAt: number;
      at: number;
    }): Promise<PaymentMovementRecord | null> {
      const id = input.id ?? newId();
      const inserted = await session.all<{ id: string }>(
        sql`INSERT INTO payment_movement (id, payment_id, external_key, kind, amount_minor, posted_at, created_at) VALUES (${id}, ${input.paymentId}, ${input.externalKey}, ${input.kind}, ${input.amountMinor}, ${input.postedAt}, ${input.at}) ON CONFLICT (external_key) DO NOTHING RETURNING id`,
      );
      if (inserted.length === 0) return null;
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${MOVEMENT_COLUMNS} FROM payment_movement WHERE id = ${id} LIMIT 1`,
      );
      return rows[0] ? mapMovement(rows[0]) : null;
    },
    async listMovements(paymentId: string): Promise<readonly PaymentMovementRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${MOVEMENT_COLUMNS} FROM payment_movement WHERE payment_id = ${paymentId} ORDER BY posted_at ASC, id ASC`,
      );
      return rows.map(mapMovement);
    },
    async createRefund(input: {
      id?: string;
      paymentId: string;
      requestKey: string;
      amountMinor: number;
      at: number;
    }): Promise<PaymentRefundRecord | null> {
      const id = input.id ?? newId();
      const inserted = await session.all<{ id: string }>(
        sql`INSERT INTO payment_refund (id, payment_id, request_key, amount_minor, state, created_at, updated_at, revision) VALUES (${id}, ${input.paymentId}, ${input.requestKey}, ${input.amountMinor}, 'pending', ${input.at}, ${input.at}, 1) ON CONFLICT (payment_id, request_key) DO NOTHING RETURNING id`,
      );
      if (inserted.length === 0) return null;
      return getRefund(id);
    },
    async getRefundByRequestKey(
      paymentId: string,
      requestKey: string,
    ): Promise<PaymentRefundRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${REFUND_COLUMNS} FROM payment_refund WHERE payment_id = ${paymentId} AND request_key = ${requestKey} LIMIT 1`,
      );
      return rows[0] ? mapRefund(rows[0]) : null;
    },
    getRefund,
    async listRefunds(paymentId: string): Promise<readonly PaymentRefundRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${REFUND_COLUMNS} FROM payment_refund WHERE payment_id = ${paymentId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapRefund);
    },
    async updateRefundState(input: {
      id: string;
      state: PaymentRefundState;
      at: number;
    }): Promise<PaymentRefundRecord | null> {
      const existing = await getRefund(input.id);
      if (!existing) return null;
      await session.run(
        sql`UPDATE payment_refund SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      return getRefund(input.id);
    },
    async createProviderEvent(input: {
      id?: string;
      paymentId: string;
      providerId: string;
      type: PaymentProviderEventType;
      payload: Record<string, unknown>;
      receivedAt: number;
    }): Promise<PaymentProviderEventRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO payment_provider_event (id, payment_id, provider_id, type, payload, state, received_at, applied_at, revision) VALUES (${id}, ${input.paymentId}, ${input.providerId}, ${input.type}, ${jsonValue(dialect, input.payload)}, 'deferred', ${input.receivedAt}, NULL, 1)`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${EVENT_COLUMNS} FROM payment_provider_event WHERE id = ${id} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Payment provider event create failed");
      return mapProviderEvent(rows[0]);
    },
    async getProviderEventByProviderId(
      providerId: string,
    ): Promise<PaymentProviderEventRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${EVENT_COLUMNS} FROM payment_provider_event WHERE provider_id = ${providerId} LIMIT 1`,
      );
      return rows[0] ? mapProviderEvent(rows[0]) : null;
    },
    async listProviderEvents(
      paymentId: string,
      state?: PaymentProviderEventState,
    ): Promise<readonly PaymentProviderEventRecord[]> {
      const rows = state
        ? await session.all<Record<string, unknown>>(
            sql`SELECT ${EVENT_COLUMNS} FROM payment_provider_event WHERE payment_id = ${paymentId} AND state = ${state} ORDER BY received_at ASC, id ASC`,
          )
        : await session.all<Record<string, unknown>>(
            sql`SELECT ${EVENT_COLUMNS} FROM payment_provider_event WHERE payment_id = ${paymentId} ORDER BY received_at ASC, id ASC`,
          );
      return rows.map(mapProviderEvent);
    },
    async updateProviderEventState(input: {
      id: string;
      state: PaymentProviderEventState;
      appliedAt: number | null;
    }): Promise<PaymentProviderEventRecord | null> {
      await session.run(
        sql`UPDATE payment_provider_event SET state = ${input.state}, applied_at = ${input.appliedAt}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${EVENT_COLUMNS} FROM payment_provider_event WHERE id = ${input.id} LIMIT 1`,
      );
      return rows[0] ? mapProviderEvent(rows[0]) : null;
    },
    async createDispute(input: {
      id?: string;
      paymentId: string;
      providerDisputeId: string;
      amountMinor: number;
      currency: string;
      reason: string | null;
      openedAt: number;
    }): Promise<PaymentDisputeRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO payment_dispute (id, payment_id, provider_dispute_id, amount_minor, currency, state, reason, opened_at, resolved_at, updated_at, revision) VALUES (${id}, ${input.paymentId}, ${input.providerDisputeId}, ${input.amountMinor}, ${input.currency}, 'opened', ${input.reason}, ${input.openedAt}, NULL, ${input.openedAt}, 1)`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${DISPUTE_COLUMNS} FROM payment_dispute WHERE id = ${id} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Payment dispute create failed");
      return mapDispute(rows[0]);
    },
    async getDisputeByProviderId(
      paymentId: string,
      providerDisputeId: string,
    ): Promise<PaymentDisputeRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${DISPUTE_COLUMNS} FROM payment_dispute WHERE payment_id = ${paymentId} AND provider_dispute_id = ${providerDisputeId} LIMIT 1`,
      );
      return rows[0] ? mapDispute(rows[0]) : null;
    },
    async listDisputes(paymentId: string): Promise<readonly PaymentDisputeRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${DISPUTE_COLUMNS} FROM payment_dispute WHERE payment_id = ${paymentId} ORDER BY opened_at ASC, id ASC`,
      );
      return rows.map(mapDispute);
    },
    async updateDisputeState(input: {
      id: string;
      state: PaymentDisputeState;
      resolvedAt: number | null;
      at: number;
    }): Promise<PaymentDisputeRecord | null> {
      await session.run(
        sql`UPDATE payment_dispute SET state = ${input.state}, resolved_at = ${input.resolvedAt}, updated_at = ${input.at}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${DISPUTE_COLUMNS} FROM payment_dispute WHERE id = ${input.id} LIMIT 1`,
      );
      return rows[0] ? mapDispute(rows[0]) : null;
    },
  };
}
