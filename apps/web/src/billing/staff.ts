import type { InvoiceState, UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import {
  applicationView,
  BillingError,
  buildInvoiceView,
  captureSnapshots,
  computeInvoiceBalance,
  creditView,
  receiptView,
  requireBillingAbility,
} from "./core";

export async function createInvoice(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly sourceKey: string;
    readonly contactId: string;
    readonly currency: string;
    readonly lines: readonly {
      readonly description: string;
      readonly quantity: number;
      readonly unitPriceMinor: number;
    }[];
    readonly dueDate: string;
  },
  at: number,
  traceId: string,
) {
  requireBillingAbility(snapshot, actorUserId);
  const existing = await tx.billing.getInvoiceBySourceKey(input.sourceKey);
  if (existing) return { invoice: await buildInvoiceView(tx, existing, at), created: false };
  const contact = await tx.crm.getContact(input.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new BillingError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  if (Number.isNaN(Date.parse(`${input.dueDate}T00:00:00Z`))) {
    throw new BillingError("INVALID_REQUEST", "dueDate must be a valid date.", 400);
  }
  let totalMinor = 0;
  const lines = [];
  for (const line of input.lines) {
    const amountMinor = line.quantity * line.unitPriceMinor;
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) {
      throw new BillingError("INVALID_REQUEST", "Invoice line amount is out of range.", 400);
    }
    lines.push({
      description: line.description,
      quantity: line.quantity,
      unitPriceMinor: line.unitPriceMinor,
      amountMinor,
    });
    totalMinor += amountMinor;
  }
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) {
    throw new BillingError("INVALID_REQUEST", "Invoice total must be positive.", 400);
  }
  const invoice = await tx.billing.createInvoice({
    sourceKey: input.sourceKey,
    contactId: contact.id,
    currency: input.currency,
    lines,
    totalMinor,
    dueDate: input.dueDate,
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "invoice.created",
    targetKey: `invoice:${invoice.id}`,
    outcome: "success",
    change: {
      invoiceId: invoice.id,
      contactId: contact.id,
      currency: invoice.currency,
      totalMinor: invoice.totalMinor,
      dueDate: invoice.dueDate,
      lineCount: lines.length,
    },
    trace: traceId,
    at,
  });
  return { invoice: await buildInvoiceView(tx, invoice, at), created: true };
}

export async function issueInvoice(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  invoiceId: string,
  expectedTotal: number,
  at: number,
  traceId: string,
) {
  requireBillingAbility(snapshot, actorUserId);
  const invoice = await tx.billing.getInvoiceForUpdate(invoiceId);
  if (!invoice) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  if (invoice.totalMinor !== expectedTotal) {
    throw new BillingError(
      "INVOICE_TOTAL_MISMATCH",
      "The invoice total changed; review before issuing.",
      409,
    );
  }
  if (invoice.state === "void") {
    throw new BillingError("INVOICE_ALREADY_VOID", "Void invoices cannot be issued.", 409);
  }
  if (invoice.number !== null) {
    const balance = await computeInvoiceBalance(tx, invoice);
    return { number: invoice.number, balance: balance.balanceMinor, created: false };
  }
  const number = await tx.billing.allocateNumber("invoice", "INV");
  const { sellerSnapshot, recipientSnapshot } = await captureSnapshots(tx, invoice.contactId);
  const updated = await tx.billing.updateInvoice({
    id: invoice.id,
    number,
    state: "issued",
    sellerSnapshot,
    recipientSnapshot,
    issuedAt: at,
    at,
  });
  if (!updated) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "invoice.issued",
    targetKey: `invoice:${invoice.id}`,
    outcome: "success",
    change: {
      invoiceId: invoice.id,
      number,
      currency: invoice.currency,
      totalMinor: invoice.totalMinor,
      dueDate: invoice.dueDate,
      lineCount: invoice.lines.length,
    },
    trace: traceId,
    at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("invoice", invoice.id);
  await tx.outbox.append({
    aggregateType: "invoice",
    aggregateId: invoice.id,
    streamSequence,
    eventType: "invoice.issued",
    eventVersion: 1,
    occurredAt: at,
    trace: traceId,
    payload: { invoiceId: invoice.id, number },
    availableAt: at,
  });
  return { number, balance: updated.totalMinor, created: true };
}

export async function applyInvoiceMovement(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  invoiceId: string,
  movementId: string,
  at: number,
  traceId: string,
) {
  requireBillingAbility(snapshot, actorUserId);
  const invoice = await tx.billing.getInvoiceForUpdate(invoiceId);
  if (!invoice) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  if (invoice.state === "draft" || invoice.state === "void") {
    throw new BillingError(
      "INVOICE_NOT_ISSUED",
      "Issue the invoice before applying payments.",
      409,
    );
  }
  const movement = await tx.payments.getMovement(movementId);
  if (!movement)
    throw new BillingError(
      "INVOICE_MOVEMENT_NOT_FOUND",
      "That payment movement does not exist.",
      404,
    );
  const payment = await tx.payments.getPayment(movement.paymentId);
  if (!payment)
    throw new BillingError(
      "INVOICE_MOVEMENT_NOT_FOUND",
      "That payment movement does not exist.",
      404,
    );
  if (payment.currency !== invoice.currency) {
    throw new BillingError(
      "INVOICE_CURRENCY_MISMATCH",
      "Only matching-currency movements can be applied.",
      409,
    );
  }
  if (movement.kind !== "charge" || movement.amountMinor <= 0) {
    throw new BillingError(
      "INVOICE_MOVEMENT_INVALID",
      "Only positive charge movements can be applied to an invoice.",
      409,
    );
  }
  const existing = await tx.billing.getApplication(invoice.id, movement.id);
  if (existing) {
    const existingReceipt = await tx.billing.getReceiptByMovement(movement.id);
    if (!existingReceipt)
      throw new BillingError(
        "INVOICE_MOVEMENT_ALREADY_APPLIED",
        "Movement receipt is missing.",
        409,
      );
    return {
      invoice: await buildInvoiceView(tx, invoice, at),
      application: applicationView(existing),
      receipt: receiptView(existingReceipt),
      replayed: true,
    };
  }
  const existingReceipt = await tx.billing.getReceiptByMovement(movement.id);
  if (existingReceipt) {
    throw new BillingError(
      "INVOICE_MOVEMENT_ALREADY_APPLIED",
      "That movement is already receipted.",
      409,
    );
  }
  const balance = await computeInvoiceBalance(tx, invoice);
  if (balance.balanceMinor <= 0) {
    throw new BillingError("INVOICE_ALREADY_PAID", "This invoice has no outstanding balance.", 409);
  }
  const appliedAlready = await tx.billing.sumApplicationsForMovement(movement.id);
  const available = movement.amountMinor - appliedAlready;
  if (available <= 0) {
    throw new BillingError(
      "INVOICE_MOVEMENT_ALREADY_APPLIED",
      "That movement has no unapplied amount.",
      409,
    );
  }
  const applied = Math.min(available, balance.balanceMinor);
  const overpayment = available - applied;
  const application = await tx.billing.createApplication({
    invoiceId: invoice.id,
    movementId: movement.id,
    amountMinor: applied,
    at,
  });
  const receiptNumber = await tx.billing.allocateNumber("receipt", "RCT");
  const paymentsAfter = balance.paymentsMinor + applied;
  const balanceAfter = Math.max(0, invoice.totalMinor - paymentsAfter - balance.creditsMinor);
  const receiptSnapshot = {
    receiptNumber,
    invoiceId: invoice.id,
    invoiceNumber: invoice.number,
    issuedAt: invoice.issuedAt,
    currency: invoice.currency,
    lines: invoice.lines,
    totalMinor: invoice.totalMinor,
    dueDate: invoice.dueDate,
    seller: invoice.sellerSnapshot,
    recipient: invoice.recipientSnapshot,
    movementId: movement.id,
    amountAppliedMinor: applied,
    overpaymentMinor: overpayment,
    paymentsMinor: paymentsAfter,
    creditsMinor: balance.creditsMinor,
    balanceAfterMinor: balanceAfter,
  };
  const receipt = await tx.billing.createReceipt({
    movementId: movement.id,
    invoiceId: invoice.id,
    number: receiptNumber,
    snapshot: receiptSnapshot,
    at,
  });
  const finalState = balanceAfter === 0 ? "paid" : "partial";
  const updated = await tx.billing.updateInvoice({ id: invoice.id, state: finalState, at });
  if (!updated) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "invoice.movement_applied",
    targetKey: `invoice:${invoice.id}`,
    outcome: "success",
    change: {
      invoiceId: invoice.id,
      applicationId: application.id,
      movementId: movement.id,
      receiptId: receipt.id,
      receiptNumber,
      amountAppliedMinor: applied,
      overpaymentMinor: overpayment,
      balanceAfterMinor: balanceAfter,
      currency: invoice.currency,
      state: finalState,
    },
    trace: traceId,
    at,
  });
  if (overpayment > 0) {
    await tx.audit.append({
      actorKey: `user:${actorUserId}`,
      action: "invoice.overpayment_recorded",
      targetKey: `invoice:${invoice.id}`,
      outcome: "success",
      change: {
        invoiceId: invoice.id,
        movementId: movement.id,
        overpaymentMinor: overpayment,
        currency: invoice.currency,
      },
      trace: traceId,
      at,
    });
  }
  return {
    invoice: await buildInvoiceView(tx, updated, at),
    application: applicationView(application),
    receipt: receiptView(receipt),
    replayed: false,
  };
}

export async function voidInvoice(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  invoiceId: string,
  reason: string,
  at: number,
  traceId: string,
) {
  requireBillingAbility(snapshot, actorUserId);
  const invoice = await tx.billing.getInvoiceForUpdate(invoiceId);
  if (!invoice) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  if (invoice.state === "draft") {
    throw new BillingError("INVOICE_NOT_ISSUED", "Issue the invoice before voiding it.", 409);
  }
  if (invoice.state === "void") {
    return { invoice: await buildInvoiceView(tx, invoice, at), replayed: true };
  }
  const balance = await computeInvoiceBalance(tx, invoice);
  if (balance.paymentsMinor > 0 || balance.creditsMinor > 0 || balance.balanceMinor <= 0) {
    throw new BillingError(
      "INVOICE_NOT_VOIDABLE",
      "Invoices with payments or credits must be corrected with explicit credits, not voided.",
      409,
    );
  }
  const updated = await tx.billing.updateInvoice({ id: invoice.id, state: "void", at });
  if (!updated) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "invoice.voided",
    targetKey: `invoice:${invoice.id}`,
    outcome: "success",
    change: {
      invoiceId: invoice.id,
      number: invoice.number,
      totalMinor: invoice.totalMinor,
      currency: invoice.currency,
      reason,
    },
    trace: traceId,
    at,
  });
  return { invoice: await buildInvoiceView(tx, updated, at), replayed: false };
}

export async function createCredit(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  invoiceId: string,
  input: { readonly amountMinor: number; readonly reason: string },
  at: number,
  traceId: string,
) {
  requireBillingAbility(snapshot, actorUserId);
  const invoice = await tx.billing.getInvoiceForUpdate(invoiceId);
  if (!invoice) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  if (invoice.state === "draft" || invoice.state === "void") {
    throw new BillingError("INVOICE_NOT_ISSUED", "Issue the invoice before adding credits.", 409);
  }
  const balance = await computeInvoiceBalance(tx, invoice);
  if (input.amountMinor > balance.balanceMinor) {
    throw new BillingError(
      "INVOICE_CREDIT_EXCEEDS_BALANCE",
      "Credit exceeds the outstanding balance.",
      409,
    );
  }
  const number = await tx.billing.allocateNumber("credit", "CRD");
  const credit = await tx.billing.createCredit({
    invoiceId: invoice.id,
    number,
    amountMinor: input.amountMinor,
    reason: input.reason,
    at,
  });
  const balanceAfter = balance.balanceMinor - input.amountMinor;
  const state = balanceAfter === 0 ? "credited" : "partial";
  const updated = await tx.billing.updateInvoice({ id: invoice.id, state, at });
  if (!updated) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "invoice.credit_issued",
    targetKey: `invoice:${invoice.id}`,
    outcome: "success",
    change: {
      invoiceId: invoice.id,
      creditId: credit.id,
      number,
      amountMinor: credit.amountMinor,
      balanceAfterMinor: balanceAfter,
      state,
    },
    trace: traceId,
    at,
  });
  return { invoice: await buildInvoiceView(tx, updated, at), credit: creditView(credit) };
}

export async function listInvoices(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  filter: { contactId?: string; state?: InvoiceState | "overdue" } = {},
  now: number,
) {
  requireBillingAbility(snapshot, actorUserId);
  const rows = await tx.billing.listInvoices(
    filter.contactId ? { contactId: filter.contactId } : {},
  );
  const views = [];
  for (const row of rows) {
    const view = await buildInvoiceView(tx, row, now);
    if (filter.state && view.state !== filter.state) continue;
    views.push(view);
  }
  return views;
}
export async function getInvoice(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  invoiceId: string,
  now: number,
) {
  requireBillingAbility(snapshot, actorUserId);
  const invoice = await tx.billing.getInvoice(invoiceId);
  if (!invoice) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  return buildInvoiceView(tx, invoice, now);
}
export async function getReceipt(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  receiptId: string,
) {
  requireBillingAbility(snapshot, actorUserId);
  const receipt = await tx.billing.getReceipt(receiptId);
  if (!receipt) throw new BillingError("RECEIPT_NOT_FOUND", "That receipt does not exist.", 404);
  return receiptView(receipt);
}
