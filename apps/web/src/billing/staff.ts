import type { InvoiceState, UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import {
  adjustmentView,
  applicationView,
  BillingError,
  buildInvoiceView,
  captureSnapshots,
  computeInvoiceBalance,
  creditView,
  invoiceStateForBalance,
  receiptView,
  reminderView,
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
  const netPaymentsAfter = Math.max(0, paymentsAfter - balance.refundsMinor);
  const balanceAfter = Math.max(
    0,
    invoice.totalMinor + balance.adjustmentsMinor - netPaymentsAfter - balance.creditsMinor,
  );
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
  const finalState = invoiceStateForBalance(invoice, {
    balanceMinor: balanceAfter,
    netPaymentsMinor: netPaymentsAfter,
    creditsMinor: balance.creditsMinor,
  });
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
  if (
    balance.paymentsMinor > 0 ||
    balance.creditsMinor > 0 ||
    balance.refundsMinor > 0 ||
    balance.adjustments.length > 0 ||
    balance.balanceMinor <= 0
  ) {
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
  const creditsAfter = balance.creditsMinor + input.amountMinor;
  const balanceAfter = Math.max(
    0,
    invoice.totalMinor + balance.adjustmentsMinor - balance.netPaymentsMinor - creditsAfter,
  );
  const state = invoiceStateForBalance(invoice, {
    balanceMinor: balanceAfter,
    netPaymentsMinor: balance.netPaymentsMinor,
    creditsMinor: creditsAfter,
  });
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

export async function createCreditNote(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  invoiceId: string,
  input: {
    readonly amountMinor: number;
    readonly reason: string;
    readonly paymentId?: string;
    readonly refundRequestKey?: string;
  },
  at: number,
  traceId: string,
) {
  requireBillingAbility(snapshot, actorUserId);
  const invoice = await tx.billing.getInvoiceForUpdate(invoiceId);
  if (!invoice) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  if (invoice.state === "draft" || invoice.state === "void") {
    throw new BillingError(
      "INVOICE_NOT_ISSUED",
      "Issue the invoice before adding credit notes.",
      409,
    );
  }
  let refundId: string | null = null;
  if (input.paymentId && input.refundRequestKey) {
    const payment = await tx.payments.getPayment(input.paymentId);
    const refund = await tx.payments.getRefundByRequestKey(input.paymentId, input.refundRequestKey);
    if (
      !payment ||
      !refund ||
      payment.currency !== invoice.currency ||
      refund.state !== "succeeded" ||
      refund.amountMinor !== input.amountMinor
    ) {
      throw new BillingError(
        "INVOICE_REFUND_CREDIT_MISMATCH",
        "The credit note must match a succeeded refund in the invoice currency.",
        409,
      );
    }
    const credits = await tx.billing.listCredits(invoice.id);
    if (credits.some((credit) => credit.paymentRefundId === refund.id)) {
      throw new BillingError(
        "INVOICE_REFUND_ALREADY_CREDITED",
        "That payment refund already has a matching credit note.",
        409,
      );
    }
    refundId = refund.id;
  }
  const balance = await computeInvoiceBalance(tx, invoice);
  if (input.amountMinor > balance.balanceMinor) {
    throw new BillingError(
      "INVOICE_CREDIT_EXCEEDS_BALANCE",
      "Credit note exceeds the outstanding balance.",
      409,
    );
  }
  const number = await tx.billing.allocateNumber("credit_note", "CN");
  const credit = await tx.billing.createCredit({
    invoiceId: invoice.id,
    number,
    amountMinor: input.amountMinor,
    reason: input.reason,
    kind: "credit_note",
    paymentRefundId: refundId,
    at,
  });
  const creditsAfter = balance.creditsMinor + input.amountMinor;
  const balanceAfter = Math.max(
    0,
    invoice.totalMinor + balance.adjustmentsMinor - balance.netPaymentsMinor - creditsAfter,
  );
  const state = invoiceStateForBalance(invoice, {
    balanceMinor: balanceAfter,
    netPaymentsMinor: balance.netPaymentsMinor,
    creditsMinor: creditsAfter,
  });
  const updated = await tx.billing.updateInvoice({ id: invoice.id, state, at });
  if (!updated) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "invoice.credit_note_issued",
    targetKey: `invoice:${invoice.id}`,
    outcome: "success",
    change: {
      invoiceId: invoice.id,
      creditId: credit.id,
      number,
      amountMinor: credit.amountMinor,
      reason: credit.reason,
      refundId,
      balanceAfterMinor: balanceAfter,
      state,
    },
    trace: traceId,
    at,
  });
  return { invoice: await buildInvoiceView(tx, updated, at), credit: creditView(credit) };
}

export async function createAdjustment(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  invoiceId: string,
  input: { readonly sourceKey: string; readonly amountMinor: number; readonly reason: string },
  at: number,
  traceId: string,
) {
  requireBillingAbility(snapshot, actorUserId);
  const invoice = await tx.billing.getInvoiceForUpdate(invoiceId);
  if (!invoice) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  if (invoice.state === "draft" || invoice.state === "void") {
    throw new BillingError(
      "INVOICE_NOT_ISSUED",
      "Issue the invoice before adding adjustments.",
      409,
    );
  }
  const existing = await tx.billing.getAdjustmentBySourceKey(input.sourceKey);
  if (existing) {
    if (
      existing.invoiceId !== invoice.id ||
      existing.amountMinor !== input.amountMinor ||
      existing.reason !== input.reason
    ) {
      throw new BillingError(
        "INVOICE_ADJUSTMENT_SOURCE_CONFLICT",
        "sourceKey already belongs to a different invoice adjustment.",
        409,
      );
    }
    return {
      invoice: await buildInvoiceView(tx, invoice, at),
      adjustment: adjustmentView(existing),
      replayed: true,
    };
  }
  const balance = await computeInvoiceBalance(tx, invoice);
  if (input.amountMinor < 0 && -input.amountMinor > balance.balanceMinor) {
    throw new BillingError(
      "INVOICE_ADJUSTMENT_EXCEEDS_BALANCE",
      "A negative adjustment cannot reduce the balance below zero.",
      409,
    );
  }
  const number = await tx.billing.allocateNumber("adjustment", "ADJ");
  const adjustment = await tx.billing.createAdjustment({
    invoiceId: invoice.id,
    sourceKey: input.sourceKey,
    number,
    amountMinor: input.amountMinor,
    reason: input.reason,
    at,
  });
  const adjustmentsMinorAfter = balance.adjustmentsMinor + input.amountMinor;
  const effectiveTotal = Math.max(0, invoice.totalMinor + adjustmentsMinorAfter);
  const balanceAfter = Math.max(
    0,
    effectiveTotal - balance.netPaymentsMinor - balance.creditsMinor,
  );
  const state = invoiceStateForBalance(invoice, {
    balanceMinor: balanceAfter,
    netPaymentsMinor: balance.netPaymentsMinor,
    creditsMinor: balance.creditsMinor,
  });
  const updated = await tx.billing.updateInvoice({ id: invoice.id, state, at });
  if (!updated) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "invoice.adjusted",
    targetKey: `invoice:${invoice.id}`,
    outcome: "success",
    change: {
      invoiceId: invoice.id,
      adjustmentId: adjustment.id,
      number,
      amountMinor: adjustment.amountMinor,
      reason: adjustment.reason,
      adjustmentsMinor: adjustmentsMinorAfter,
      balanceAfterMinor: balanceAfter,
      state,
    },
    trace: traceId,
    at,
  });
  return {
    invoice: await buildInvoiceView(tx, updated, at),
    adjustment: adjustmentView(adjustment),
    replayed: false,
  };
}

export async function scheduleInvoiceReminder(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  invoiceId: string,
  input: { readonly sourceKey: string; readonly scheduledFor: number; readonly note?: string },
  at: number,
  traceId: string,
) {
  requireBillingAbility(snapshot, actorUserId);
  const invoice = await tx.billing.getInvoiceForUpdate(invoiceId);
  if (!invoice) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  if (invoice.state === "draft" || invoice.state === "void") {
    throw new BillingError(
      "INVOICE_NOT_ISSUED",
      "Issue the invoice before scheduling a reminder.",
      409,
    );
  }
  const balance = await computeInvoiceBalance(tx, invoice);
  if (balance.balanceMinor <= 0) {
    throw new BillingError(
      "INVOICE_NO_BALANCE_DUE",
      "Paid or fully credited invoices cannot receive due reminders.",
      409,
    );
  }
  if (input.scheduledFor < at) {
    throw new BillingError(
      "INVOICE_REMINDER_STATE_INVALID",
      "Reminder scheduledFor must not be in the past.",
      400,
    );
  }
  const note = input.note?.trim() ? input.note.trim() : null;
  const existing = await tx.billing.getReminderBySourceKey(input.sourceKey);
  if (existing) {
    if (
      existing.invoiceId !== invoice.id ||
      existing.scheduledFor !== input.scheduledFor ||
      existing.note !== note
    ) {
      throw new BillingError(
        "INVOICE_REMINDER_SOURCE_CONFLICT",
        "sourceKey already belongs to a different invoice reminder.",
        409,
      );
    }
    return {
      invoice: await buildInvoiceView(tx, invoice, at),
      reminder: reminderView(existing),
      replayed: true,
    };
  }
  const reminder = await tx.billing.createReminder({
    invoiceId: invoice.id,
    sourceKey: input.sourceKey,
    scheduledFor: input.scheduledFor,
    note,
    at,
  });
  await tx.jobs.enqueue({
    kind: "invoice.remind",
    dedupeKey: `invoice.remind:${reminder.id}`,
    dueAt: reminder.scheduledFor,
    payload: { invoiceId: invoice.id, reminderId: reminder.id },
    trace: traceId,
    now: at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "invoice.reminder_scheduled",
    targetKey: `invoice:${invoice.id}`,
    outcome: "success",
    change: {
      invoiceId: invoice.id,
      reminderId: reminder.id,
      scheduledFor: reminder.scheduledFor,
      state: reminder.state,
    },
    trace: traceId,
    at,
  });
  return {
    invoice: await buildInvoiceView(tx, invoice, at),
    reminder: reminderView(reminder),
    replayed: false,
  };
}

export async function cancelInvoiceReminder(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  invoiceId: string,
  reminderId: string,
  at: number,
  traceId: string,
) {
  requireBillingAbility(snapshot, actorUserId);
  const invoice = await tx.billing.getInvoiceForUpdate(invoiceId);
  if (!invoice) throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  const reminder = await tx.billing.getReminder(reminderId);
  if (!reminder || reminder.invoiceId !== invoice.id) {
    throw new BillingError(
      "INVOICE_REMINDER_NOT_FOUND",
      "That invoice reminder does not exist.",
      404,
    );
  }
  if (reminder.state === "sent") {
    throw new BillingError(
      "INVOICE_REMINDER_STATE_INVALID",
      "Sent reminders cannot be cancelled.",
      409,
    );
  }
  if (reminder.state === "cancelled") {
    return { reminder: reminderView(reminder), replayed: true };
  }
  const updated = await tx.billing.updateReminderState({
    id: reminder.id,
    state: "cancelled",
    sentAt: null,
    at,
  });
  if (!updated) {
    throw new BillingError(
      "INVOICE_REMINDER_NOT_FOUND",
      "That invoice reminder does not exist.",
      404,
    );
  }
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "invoice.reminder_cancelled",
    targetKey: `invoice:${invoice.id}`,
    outcome: "success",
    change: { invoiceId: invoice.id, reminderId: reminder.id, state: "cancelled" },
    trace: traceId,
    at,
  });
  return { reminder: reminderView(updated), replayed: false };
}
