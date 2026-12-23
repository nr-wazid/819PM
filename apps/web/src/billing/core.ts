import type {
  BillingReceiptRecord,
  BillingRefundRecord,
  InvoiceAdjustmentRecord,
  InvoiceApplicationRecord,
  InvoiceCreditRecord,
  InvoiceRecord,
  InvoiceReminderRecord,
  InvoiceState,
  UnitOfWorkContext,
} from "@sbp/database";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY, type PolicySnapshot } from "@sbp/permissions";

export class BillingError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 401 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 401 | 403 | 404 | 409) {
    super(message);
    this.name = "BillingError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
export function requireBillingAbility(snapshot: PolicySnapshot, userId: string): void {
  if (
    !evaluatePolicy(snapshot, {
      userId,
      ability: "billing.issue",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    }).allowed
  ) {
    throw new BillingError(
      "FORBIDDEN",
      "You do not have access to issue or reconcile invoices.",
      403,
    );
  }
}
export function applicationView(record: InvoiceApplicationRecord) {
  return {
    id: record.id,
    invoiceId: record.invoiceId,
    movementId: record.movementId,
    amountMinor: record.amountMinor,
    createdAt: record.createdAt,
  };
}
export function receiptView(record: BillingReceiptRecord) {
  return {
    id: record.id,
    movementId: record.movementId,
    invoiceId: record.invoiceId,
    number: record.number,
    snapshot: record.snapshot,
    createdAt: record.createdAt,
  };
}
export function creditView(record: InvoiceCreditRecord) {
  return {
    id: record.id,
    invoiceId: record.invoiceId,
    number: record.number,
    amountMinor: record.amountMinor,
    reason: record.reason,
    kind: record.kind,
    paymentRefundId: record.paymentRefundId,
    createdAt: record.createdAt,
  };
}
export function billingRefundView(record: BillingRefundRecord) {
  return {
    id: record.id,
    invoiceId: record.invoiceId,
    applicationId: record.applicationId,
    refundId: record.refundId,
    movementId: record.movementId,
    amountMinor: record.amountMinor,
    currency: record.currency,
    createdAt: record.createdAt,
  };
}
export function adjustmentView(record: InvoiceAdjustmentRecord) {
  return {
    id: record.id,
    invoiceId: record.invoiceId,
    sourceKey: record.sourceKey,
    number: record.number,
    amountMinor: record.amountMinor,
    reason: record.reason,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}
export function reminderView(record: InvoiceReminderRecord) {
  return {
    id: record.id,
    invoiceId: record.invoiceId,
    sourceKey: record.sourceKey,
    scheduledFor: record.scheduledFor,
    state: record.state,
    note: record.note,
    sentAt: record.sentAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}
export function invoiceStateForBalance(
  invoice: InvoiceRecord,
  balance: {
    readonly balanceMinor: number;
    readonly netPaymentsMinor: number;
    readonly creditsMinor: number;
  },
): InvoiceState {
  if (invoice.state === "draft" || invoice.state === "void") return invoice.state;
  if (balance.balanceMinor === 0) {
    return balance.creditsMinor > 0 ? "credited" : "paid";
  }
  if (
    balance.netPaymentsMinor > 0 ||
    balance.creditsMinor > 0 ||
    invoice.state === "paid" ||
    invoice.state === "credited" ||
    invoice.state === "partial"
  ) {
    return "partial";
  }
  return "issued";
}
export function effectiveInvoiceState(
  invoice: InvoiceRecord,
  balanceMinor: number,
  now: number,
): InvoiceState | "overdue" {
  if (invoice.state === "issued" || invoice.state === "partial") {
    if (balanceMinor > 0 && invoice.dueDate < new Date(now).toISOString().slice(0, 10))
      return "overdue";
  }
  return invoice.state;
}
export async function computeInvoiceBalance(tx: UnitOfWorkContext, invoice: InvoiceRecord) {
  const applications = await tx.billing.listApplications(invoice.id);
  const receipts = await tx.billing.listReceipts(invoice.id);
  const credits = await tx.billing.listCredits(invoice.id);
  const refunds = await tx.billing.listRefunds(invoice.id);
  const adjustments = await tx.billing.listAdjustments(invoice.id);
  const paymentsMinor = applications.reduce((sum, a) => sum + a.amountMinor, 0);
  const refundsMinor = refunds.reduce((sum, r) => sum + r.amountMinor, 0);
  const netPaymentsMinor = Math.max(0, paymentsMinor - refundsMinor);
  const creditsMinor = credits.reduce((sum, c) => sum + c.amountMinor, 0);
  const adjustmentsMinor = adjustments.reduce((sum, a) => sum + a.amountMinor, 0);
  const effectiveTotal = Math.max(0, invoice.totalMinor + adjustmentsMinor);
  const balanceMinor = Math.max(0, effectiveTotal - netPaymentsMinor - creditsMinor);
  return {
    applications,
    receipts,
    credits,
    refunds,
    adjustments,
    paymentsMinor,
    netPaymentsMinor,
    refundsMinor,
    creditsMinor,
    adjustmentsMinor,
    balanceMinor,
  };
}
export async function buildInvoiceView(tx: UnitOfWorkContext, invoice: InvoiceRecord, now: number) {
  const contact = await tx.crm.getContact(invoice.contactId);
  const balance = await computeInvoiceBalance(tx, invoice);
  const reminders = await tx.billing.listReminders(invoice.id);
  return {
    id: invoice.id,
    sourceKey: invoice.sourceKey,
    number: invoice.number,
    contactId: invoice.contactId,
    contactDisplay: contact?.display ?? invoice.contactId,
    currency: invoice.currency,
    lines: invoice.lines.map((line) => ({
      description: String(line.description ?? ""),
      quantity: Number(line.quantity ?? 0),
      unitPriceMinor: Number(line.unitPriceMinor ?? 0),
      amountMinor: Number(line.amountMinor ?? 0),
    })),
    totalMinor: invoice.totalMinor,
    dueDate: invoice.dueDate,
    state: effectiveInvoiceState(invoice, balance.balanceMinor, now),
    balanceMinor: balance.balanceMinor,
    paymentsMinor: balance.paymentsMinor,
    netPaymentsMinor: balance.netPaymentsMinor,
    refundsMinor: balance.refundsMinor,
    creditsMinor: balance.creditsMinor,
    adjustmentsMinor: balance.adjustmentsMinor,
    sellerSnapshot: invoice.sellerSnapshot,
    recipientSnapshot: invoice.recipientSnapshot,
    issuedAt: invoice.issuedAt,
    applications: balance.applications.map(applicationView),
    receipts: balance.receipts.map(receiptView),
    credits: balance.credits.map(creditView),
    refunds: balance.refunds.map(billingRefundView),
    adjustments: balance.adjustments.map(adjustmentView),
    reminders: reminders.map(reminderView),
    createdAt: invoice.createdAt,
    updatedAt: invoice.updatedAt,
    revision: invoice.revision,
  };
}
export function buildPortalInvoiceView(
  invoice: InvoiceRecord,
  balance: Awaited<ReturnType<typeof computeInvoiceBalance>>,
  now: number,
) {
  return {
    id: invoice.id,
    number: invoice.number,
    currency: invoice.currency,
    lines: invoice.lines.map((line) => ({
      description: String(line.description ?? ""),
      quantity: Number(line.quantity ?? 0),
      unitPriceMinor: Number(line.unitPriceMinor ?? 0),
      amountMinor: Number(line.amountMinor ?? 0),
    })),
    totalMinor: invoice.totalMinor,
    dueDate: invoice.dueDate,
    state: effectiveInvoiceState(invoice, balance.balanceMinor, now),
    balanceMinor: balance.balanceMinor,
    paymentsMinor: balance.paymentsMinor,
    netPaymentsMinor: balance.netPaymentsMinor,
    refundsMinor: balance.refundsMinor,
    creditsMinor: balance.creditsMinor,
    adjustmentsMinor: balance.adjustmentsMinor,
    sellerSnapshot: invoice.sellerSnapshot,
    issuedAt: invoice.issuedAt,
    credits: balance.credits.map(creditView),
    refunds: balance.refunds.map(billingRefundView),
    adjustments: balance.adjustments.map(adjustmentView),
    receipts: balance.receipts.map(receiptView),
    updatedAt: invoice.updatedAt,
  };
}
export async function captureSnapshots(tx: UnitOfWorkContext, contactId: string) {
  const business = await tx.business.getBusiness();
  const locations = await tx.business.listLocations();
  const contact = await tx.crm.getContact(contactId);
  const channels = await tx.crm.listChannels(contactId);
  const sellerSnapshot = {
    name: business?.name ?? null,
    contact: business?.contact ?? {},
    locations: locations.map((location) => ({
      name: location.name,
      address: location.address,
      zone: location.zone,
      contact: location.contact,
    })),
  };
  const recipientSnapshot = {
    display: contact?.display ?? contactId,
    channels: channels.map((channel) => ({
      kind: channel.kind,
      normalized: channel.normalized,
      verifiedAt: channel.verifiedAt,
    })),
  };
  return { sellerSnapshot, recipientSnapshot };
}
