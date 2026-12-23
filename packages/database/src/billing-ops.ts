import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  BillingReceiptRecord,
  BillingRefundRecord,
  DatabaseDialect,
  InvoiceAdjustmentRecord,
  InvoiceApplicationRecord,
  InvoiceCreditRecord,
  InvoiceRecord,
  InvoiceReminderRecord,
  InvoiceReminderState,
  InvoiceState,
} from "./types";
export interface BillingSession {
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
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}
const INVOICE_COLUMNS = sql`id, source_key, number, contact_id, currency, lines, total_minor, due_date, state, seller_snapshot, recipient_snapshot, issued_at, created_at, updated_at, revision`;
const APP_COLUMNS = sql`id, invoice_id, movement_id, amount_minor, created_at`;
const RECEIPT_COLUMNS = sql`id, movement_id, invoice_id, number, snapshot, created_at`;
const CREDIT_COLUMNS = sql`id, invoice_id, number, amount_minor, reason, kind, payment_refund_id, created_at`;
const REFUND_COLUMNS = sql`id, invoice_id, application_id, refund_id, movement_id, amount_minor, currency, created_at`;
const ADJUSTMENT_COLUMNS = sql`id, invoice_id, source_key, number, amount_minor, reason, created_at, updated_at, revision`;
const REMINDER_COLUMNS = sql`id, invoice_id, source_key, scheduled_for, state, note, sent_at, created_at, updated_at, revision`;
function mapInvoice(row: Record<string, unknown>): InvoiceRecord {
  const lines = toJson<unknown>(row.lines);
  return {
    id: String(row.id),
    sourceKey: String(row.source_key),
    number: nullableString(row.number),
    contactId: String(row.contact_id),
    currency: String(row.currency),
    lines: Array.isArray(lines)
      ? lines.filter(
          (l): l is Record<string, unknown> =>
            l !== null && typeof l === "object" && !Array.isArray(l),
        )
      : [],
    totalMinor: toNumber(row.total_minor, "total_minor"),
    dueDate: String(row.due_date),
    state: String(row.state) as InvoiceState,
    sellerSnapshot:
      row.seller_snapshot === null || row.seller_snapshot === undefined
        ? null
        : toJson<Record<string, unknown>>(row.seller_snapshot),
    recipientSnapshot:
      row.recipient_snapshot === null || row.recipient_snapshot === undefined
        ? null
        : toJson<Record<string, unknown>>(row.recipient_snapshot),
    issuedAt: nullableNumber(row.issued_at, "issued_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapApplication(row: Record<string, unknown>): InvoiceApplicationRecord {
  return {
    id: String(row.id),
    invoiceId: String(row.invoice_id),
    movementId: String(row.movement_id),
    amountMinor: toNumber(row.amount_minor, "amount_minor"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapReceipt(row: Record<string, unknown>): BillingReceiptRecord {
  return {
    id: String(row.id),
    movementId: String(row.movement_id),
    invoiceId: String(row.invoice_id),
    number: String(row.number),
    snapshot: toJson<Record<string, unknown>>(row.snapshot),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapCredit(row: Record<string, unknown>): InvoiceCreditRecord {
  return {
    id: String(row.id),
    invoiceId: String(row.invoice_id),
    number: String(row.number),
    amountMinor: toNumber(row.amount_minor, "amount_minor"),
    reason: String(row.reason),
    kind: row.kind === "credit_note" ? "credit_note" : "credit",
    paymentRefundId: nullableString(row.payment_refund_id),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapBillingRefund(row: Record<string, unknown>): BillingRefundRecord {
  return {
    id: String(row.id),
    invoiceId: String(row.invoice_id),
    applicationId: String(row.application_id),
    refundId: String(row.refund_id),
    movementId: String(row.movement_id),
    amountMinor: toNumber(row.amount_minor, "amount_minor"),
    currency: String(row.currency),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapAdjustment(row: Record<string, unknown>): InvoiceAdjustmentRecord {
  return {
    id: String(row.id),
    invoiceId: String(row.invoice_id),
    sourceKey: String(row.source_key),
    number: String(row.number),
    amountMinor: toNumber(row.amount_minor, "amount_minor"),
    reason: String(row.reason),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapReminder(row: Record<string, unknown>): InvoiceReminderRecord {
  return {
    id: String(row.id),
    invoiceId: String(row.invoice_id),
    sourceKey: String(row.source_key),
    scheduledFor: toNumber(row.scheduled_for, "scheduled_for"),
    state: String(row.state) as InvoiceReminderState,
    note: nullableString(row.note),
    sentAt: nullableNumber(row.sent_at, "sent_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
export function createBillingOperations(dialect: DatabaseDialect, session: BillingSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const seriesLock = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getInvoice = async (id: string): Promise<InvoiceRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${INVOICE_COLUMNS} FROM invoice WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapInvoice(rows[0]) : null;
  };
  const getReceipt = async (id: string): Promise<BillingReceiptRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${RECEIPT_COLUMNS} FROM billing_receipt WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapReceipt(rows[0]) : null;
  };
  const getReminder = async (id: string): Promise<InvoiceReminderRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(
      sql`SELECT ${REMINDER_COLUMNS} FROM invoice_reminder WHERE id = ${id} LIMIT 1`,
    );
    return rows[0] ? mapReminder(rows[0]) : null;
  };
  return {
    async allocateNumber(
      series: "invoice" | "receipt" | "credit" | "credit_note" | "adjustment",
      prefix: string,
    ): Promise<string> {
      if (dialect === "postgres")
        await session.run(
          sql`INSERT INTO billing_series (name, next_number) VALUES (${series}, 1) ON CONFLICT (name) DO NOTHING`,
        );
      else
        await session.run(
          sql`INSERT OR IGNORE INTO billing_series (name, next_number) VALUES (${series}, 1)`,
        );
      const rows = await session.all<{ next_number: number | string }>(
        sql`SELECT next_number FROM billing_series WHERE name = ${series} LIMIT 1${seriesLock}`,
      );
      const next = toNumber(rows[0]?.next_number ?? 1, "next_number");
      await session.run(
        sql`UPDATE billing_series SET next_number = ${next + 1} WHERE name = ${series}`,
      );
      return `${prefix}-${String(next).padStart(6, "0")}`;
    },
    async listInvoices(
      filter: { contactId?: string; state?: InvoiceState } = {},
    ): Promise<readonly InvoiceRecord[]> {
      const conditions: SQL[] = [];
      if (filter.contactId) conditions.push(sql`contact_id = ${filter.contactId}`);
      if (filter.state) conditions.push(sql`state = ${filter.state}`);
      const where = conditions.length > 0 ? sql` WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${INVOICE_COLUMNS} FROM invoice${where} ORDER BY created_at DESC, id DESC`,
      );
      return rows.map(mapInvoice);
    },
    getInvoice,
    async getInvoiceForUpdate(id: string): Promise<InvoiceRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${INVOICE_COLUMNS} FROM invoice WHERE id = ${id} LIMIT 1${lockClause}`,
      );
      return rows[0] ? mapInvoice(rows[0]) : null;
    },
    async getInvoiceBySourceKey(sourceKey: string): Promise<InvoiceRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${INVOICE_COLUMNS} FROM invoice WHERE source_key = ${sourceKey} LIMIT 1`,
      );
      return rows[0] ? mapInvoice(rows[0]) : null;
    },
    async createInvoice(input: {
      id?: string;
      sourceKey: string;
      contactId: string;
      currency: string;
      lines: readonly Record<string, unknown>[];
      totalMinor: number;
      dueDate: string;
      at: number;
    }): Promise<InvoiceRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO invoice (id, source_key, number, contact_id, currency, lines, total_minor, due_date, state, seller_snapshot, recipient_snapshot, issued_at, created_at, updated_at, revision) VALUES (${id}, ${input.sourceKey}, NULL, ${input.contactId}, ${input.currency}, ${jsonValue(dialect, input.lines)}, ${input.totalMinor}, ${input.dueDate}, 'draft', NULL, NULL, NULL, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getInvoice(id);
      if (!created) throw new Error("Invoice create failed");
      return created;
    },
    async updateInvoice(input: {
      id: string;
      number?: string | null;
      state?: InvoiceState;
      sellerSnapshot?: Record<string, unknown> | null;
      recipientSnapshot?: Record<string, unknown> | null;
      issuedAt?: number | null;
      at: number;
    }): Promise<InvoiceRecord | null> {
      const existing = await getInvoice(input.id);
      if (!existing) return null;
      const number = Object.hasOwn(input, "number") ? (input.number ?? null) : existing.number;
      const state = input.state ?? existing.state;
      const seller = Object.hasOwn(input, "sellerSnapshot")
        ? (input.sellerSnapshot ?? null)
        : existing.sellerSnapshot;
      const recipient = Object.hasOwn(input, "recipientSnapshot")
        ? (input.recipientSnapshot ?? null)
        : existing.recipientSnapshot;
      const issuedAt = Object.hasOwn(input, "issuedAt")
        ? (input.issuedAt ?? null)
        : existing.issuedAt;
      await session.run(
        sql`UPDATE invoice SET number = ${number}, state = ${state}, seller_snapshot = ${seller === null ? null : jsonValue(dialect, seller)}, recipient_snapshot = ${recipient === null ? null : jsonValue(dialect, recipient)}, issued_at = ${issuedAt}, updated_at = ${input.at}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      return getInvoice(input.id);
    },
    async listApplications(invoiceId: string): Promise<readonly InvoiceApplicationRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${APP_COLUMNS} FROM invoice_application WHERE invoice_id = ${invoiceId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapApplication);
    },
    async getApplication(
      invoiceId: string,
      movementId: string,
    ): Promise<InvoiceApplicationRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${APP_COLUMNS} FROM invoice_application WHERE invoice_id = ${invoiceId} AND movement_id = ${movementId} LIMIT 1`,
      );
      return rows[0] ? mapApplication(rows[0]) : null;
    },
    async sumApplicationsForMovement(movementId: string): Promise<number> {
      const rows = await session.all<{ total: unknown }>(
        sql`SELECT COALESCE(SUM(amount_minor), 0) AS total FROM invoice_application WHERE movement_id = ${movementId}`,
      );
      return toNumber(rows[0]?.total ?? 0, "total");
    },
    async createApplication(input: {
      id?: string;
      invoiceId: string;
      movementId: string;
      amountMinor: number;
      at: number;
    }): Promise<InvoiceApplicationRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO invoice_application (id, invoice_id, movement_id, amount_minor, created_at) VALUES (${id}, ${input.invoiceId}, ${input.movementId}, ${input.amountMinor}, ${input.at})`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${APP_COLUMNS} FROM invoice_application WHERE id = ${id} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Application create failed");
      return mapApplication(rows[0]);
    },
    async listReceipts(invoiceId: string): Promise<readonly BillingReceiptRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${RECEIPT_COLUMNS} FROM billing_receipt WHERE invoice_id = ${invoiceId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapReceipt);
    },
    getReceipt,
    async getReceiptByMovement(movementId: string): Promise<BillingReceiptRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${RECEIPT_COLUMNS} FROM billing_receipt WHERE movement_id = ${movementId} LIMIT 1`,
      );
      return rows[0] ? mapReceipt(rows[0]) : null;
    },
    async createReceipt(input: {
      id?: string;
      movementId: string;
      invoiceId: string;
      number: string;
      snapshot: Record<string, unknown>;
      at: number;
    }): Promise<BillingReceiptRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO billing_receipt (id, movement_id, invoice_id, number, snapshot, created_at) VALUES (${id}, ${input.movementId}, ${input.invoiceId}, ${input.number}, ${jsonValue(dialect, input.snapshot)}, ${input.at})`,
      );
      const created = await getReceipt(id);
      if (!created) throw new Error("Receipt create failed");
      return created;
    },
    async listCredits(invoiceId: string): Promise<readonly InvoiceCreditRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${CREDIT_COLUMNS} FROM invoice_credit WHERE invoice_id = ${invoiceId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapCredit);
    },
    async createCredit(input: {
      id?: string;
      invoiceId: string;
      number: string;
      amountMinor: number;
      reason: string;
      kind?: "credit" | "credit_note";
      paymentRefundId?: string | null;
      at: number;
    }): Promise<InvoiceCreditRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO invoice_credit (id, invoice_id, number, amount_minor, reason, kind, payment_refund_id, created_at) VALUES (${id}, ${input.invoiceId}, ${input.number}, ${input.amountMinor}, ${input.reason}, ${input.kind ?? "credit"}, ${input.paymentRefundId ?? null}, ${input.at})`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${CREDIT_COLUMNS} FROM invoice_credit WHERE id = ${id} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Credit create failed");
      return mapCredit(rows[0]);
    },
    async listApplicationsByMovement(
      movementId: string,
    ): Promise<readonly InvoiceApplicationRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${APP_COLUMNS} FROM invoice_application WHERE movement_id = ${movementId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapApplication);
    },
    async listRefunds(invoiceId: string): Promise<readonly BillingRefundRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${REFUND_COLUMNS} FROM billing_refund WHERE invoice_id = ${invoiceId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapBillingRefund);
    },
    async getBillingRefund(
      refundId: string,
      applicationId: string,
    ): Promise<BillingRefundRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${REFUND_COLUMNS} FROM billing_refund WHERE refund_id = ${refundId} AND application_id = ${applicationId} LIMIT 1`,
      );
      return rows[0] ? mapBillingRefund(rows[0]) : null;
    },
    async createBillingRefund(input: {
      id?: string;
      invoiceId: string;
      applicationId: string;
      refundId: string;
      movementId: string;
      amountMinor: number;
      currency: string;
      at: number;
    }): Promise<BillingRefundRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO billing_refund (id, invoice_id, application_id, refund_id, movement_id, amount_minor, currency, created_at) VALUES (${id}, ${input.invoiceId}, ${input.applicationId}, ${input.refundId}, ${input.movementId}, ${input.amountMinor}, ${input.currency}, ${input.at})`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${REFUND_COLUMNS} FROM billing_refund WHERE id = ${id} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Billing refund create failed");
      return mapBillingRefund(rows[0]);
    },
    async listAdjustments(invoiceId: string): Promise<readonly InvoiceAdjustmentRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ADJUSTMENT_COLUMNS} FROM invoice_adjustment WHERE invoice_id = ${invoiceId} ORDER BY created_at ASC, id ASC`,
      );
      return rows.map(mapAdjustment);
    },
    async getAdjustmentBySourceKey(sourceKey: string): Promise<InvoiceAdjustmentRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ADJUSTMENT_COLUMNS} FROM invoice_adjustment WHERE source_key = ${sourceKey} LIMIT 1`,
      );
      return rows[0] ? mapAdjustment(rows[0]) : null;
    },
    async createAdjustment(input: {
      id?: string;
      invoiceId: string;
      sourceKey: string;
      number: string;
      amountMinor: number;
      reason: string;
      at: number;
    }): Promise<InvoiceAdjustmentRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO invoice_adjustment (id, invoice_id, source_key, number, amount_minor, reason, created_at, updated_at, revision) VALUES (${id}, ${input.invoiceId}, ${input.sourceKey}, ${input.number}, ${input.amountMinor}, ${input.reason}, ${input.at}, ${input.at}, 1)`,
      );
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ADJUSTMENT_COLUMNS} FROM invoice_adjustment WHERE id = ${id} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Invoice adjustment create failed");
      return mapAdjustment(rows[0]);
    },
    async listReminders(invoiceId: string): Promise<readonly InvoiceReminderRecord[]> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${REMINDER_COLUMNS} FROM invoice_reminder WHERE invoice_id = ${invoiceId} ORDER BY scheduled_for ASC, id ASC`,
      );
      return rows.map(mapReminder);
    },
    getReminder,
    async getReminderBySourceKey(sourceKey: string): Promise<InvoiceReminderRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${REMINDER_COLUMNS} FROM invoice_reminder WHERE source_key = ${sourceKey} LIMIT 1`,
      );
      return rows[0] ? mapReminder(rows[0]) : null;
    },
    async createReminder(input: {
      id?: string;
      invoiceId: string;
      sourceKey: string;
      scheduledFor: number;
      note: string | null;
      at: number;
    }): Promise<InvoiceReminderRecord> {
      const id = input.id ?? newId();
      await session.run(
        sql`INSERT INTO invoice_reminder (id, invoice_id, source_key, scheduled_for, state, note, sent_at, created_at, updated_at, revision) VALUES (${id}, ${input.invoiceId}, ${input.sourceKey}, ${input.scheduledFor}, 'scheduled', ${input.note}, NULL, ${input.at}, ${input.at}, 1)`,
      );
      const created = await getReminder(id);
      if (!created) throw new Error("Invoice reminder create failed");
      return created;
    },
    async updateReminderState(input: {
      id: string;
      state: InvoiceReminderState;
      sentAt: number | null;
      at: number;
    }): Promise<InvoiceReminderRecord | null> {
      await session.run(
        sql`UPDATE invoice_reminder SET state = ${input.state}, sent_at = ${input.sentAt}, updated_at = ${input.at}, revision = revision + 1 WHERE id = ${input.id}`,
      );
      return getReminder(input.id);
    },
  };
}
