import type { PaymentRecord, UnitOfWorkContext } from "@sbp/database";
import { recordBillingRefundForPaymentRefund } from "../billing";
import { reverseOrderEarningForRefund } from "../loyalty";
import { activateMembershipFromPayment } from "../memberships";
import { computeBalance } from "./core";

type ProviderEventType =
  "payment.settled" | "refund.succeeded" | "dispute.opened" | "dispute.resolved";
interface ProviderEvent {
  readonly providerId: string;
  readonly type: ProviderEventType;
  readonly paymentId: string;
  readonly providerRef: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly accountRef: string;
  readonly refundRequestKey?: string;
  readonly disputeId?: string;
  readonly outcome?: "won" | "lost";
  readonly reason?: string;
}
function parseProviderEvent(raw: unknown): ProviderEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const validType =
    value.type === "payment.settled" ||
    value.type === "refund.succeeded" ||
    value.type === "dispute.opened" ||
    value.type === "dispute.resolved";
  if (
    typeof value.providerId !== "string" ||
    value.providerId.length === 0 ||
    !validType ||
    typeof value.paymentId !== "string" ||
    value.paymentId.length === 0 ||
    typeof value.providerRef !== "string" ||
    value.providerRef.length === 0 ||
    typeof value.amountMinor !== "number" ||
    !Number.isSafeInteger(value.amountMinor) ||
    value.amountMinor <= 0 ||
    typeof value.currency !== "string" ||
    typeof value.accountRef !== "string"
  ) {
    return null;
  }
  const type = value.type as ProviderEventType;
  const disputeId =
    typeof value.disputeId === "string" && value.disputeId.length > 0 ? value.disputeId : undefined;
  const outcome = value.outcome === "won" || value.outcome === "lost" ? value.outcome : undefined;
  if (type === "dispute.opened" && !disputeId) return null;
  if (type === "dispute.resolved" && (!disputeId || !outcome)) return null;
  return {
    providerId: value.providerId,
    type,
    paymentId: value.paymentId,
    providerRef: value.providerRef,
    amountMinor: value.amountMinor,
    currency: value.currency.toUpperCase(),
    accountRef: value.accountRef,
    ...(typeof value.refundRequestKey === "string"
      ? { refundRequestKey: value.refundRequestKey }
      : {}),
    ...(disputeId ? { disputeId } : {}),
    ...(outcome ? { outcome } : {}),
    ...(typeof value.reason === "string" ? { reason: value.reason.slice(0, 300) } : {}),
  };
}
async function recordMismatch(
  tx: UnitOfWorkContext,
  payment: PaymentRecord,
  reason: string,
  at: number,
  traceId: string,
): Promise<void> {
  if (["settled", "partially_refunded", "refunded", "late"].includes(payment.state)) return;
  await tx.payments.updatePaymentState({
    id: payment.id,
    state: "unknown",
    reconciliationReason: reason,
    at,
  });
  await tx.audit.append({
    actorKey: "provider:payments",
    action: "payment.reconciliation_required",
    targetKey: `payment:${payment.id}`,
    outcome: "failure",
    change: { paymentId: payment.id, reason },
    trace: traceId,
    at,
  });
}
async function recordEventMismatch(
  tx: UnitOfWorkContext,
  payment: PaymentRecord,
  reason: string,
  at: number,
  traceId: string,
): Promise<void> {
  await tx.payments.updatePaymentState({
    id: payment.id,
    state: "unknown",
    reconciliationReason: reason,
    at,
  });
  await tx.audit.append({
    actorKey: "provider:payments",
    action: "payment.reconciliation_required",
    targetKey: `payment:${payment.id}`,
    outcome: "failure",
    change: { paymentId: payment.id, reason },
    trace: traceId,
    at,
  });
}
async function emitPosted(
  tx: UnitOfWorkContext,
  paymentId: string,
  movement: { readonly id: string },
  at: number,
  traceId: string,
): Promise<void> {
  const streamSequence = await tx.outbox.nextStreamSequence("payment", paymentId);
  await tx.outbox.append({
    aggregateType: "payment",
    aggregateId: paymentId,
    streamSequence,
    eventType: "payment.posted",
    eventVersion: 1,
    occurredAt: at,
    trace: traceId,
    payload: { paymentId, movementId: movement.id },
    availableAt: at,
  });
}
function restoredPaymentState(netMinor: number, hasRefund: boolean) {
  if (netMinor <= 0) return "refunded";
  return hasRefund ? "partially_refunded" : "settled";
}
async function applyRefundEvent(
  tx: UnitOfWorkContext,
  payment: PaymentRecord,
  event: ProviderEvent,
  at: number,
  traceId: string,
): Promise<{ kind: string; paymentId: string }> {
  const refundKey = event.refundRequestKey;
  if (!refundKey) {
    await recordEventMismatch(tx, payment, "refund_request_missing", at, traceId);
    return { kind: "reconciliation", paymentId: payment.id };
  }
  let refund = await tx.payments.getRefundByRequestKey(payment.id, refundKey);
  let reconciledNew = false;
  if (!refund) {
    const balance = await computeBalance(tx, payment.id);
    if (event.amountMinor > balance.netMinor) {
      await recordEventMismatch(tx, payment, "refund_exceeds_capture", at, traceId);
      return { kind: "reconciliation", paymentId: payment.id };
    }
    refund = await tx.payments.createRefund({
      paymentId: payment.id,
      requestKey: refundKey,
      amountMinor: event.amountMinor,
      at,
    });
    if (!refund) {
      await recordEventMismatch(tx, payment, "refund_record_conflict", at, traceId);
      return { kind: "reconciliation", paymentId: payment.id };
    }
    reconciledNew = true;
  }
  if (event.amountMinor !== refund.amountMinor || event.currency !== payment.currency) {
    await recordEventMismatch(tx, payment, "refund_amount_mismatch", at, traceId);
    return { kind: "reconciliation", paymentId: payment.id };
  }
  if (refund.state !== "pending") return { kind: "duplicate", paymentId: payment.id };
  const movement = await tx.payments.createMovement({
    paymentId: payment.id,
    externalKey: `refund:${event.providerId}`,
    kind: "refund",
    amountMinor: -refund.amountMinor,
    postedAt: at,
    at,
  });
  if (!movement) return { kind: "duplicate", paymentId: payment.id };
  await tx.payments.updateRefundState({ id: refund.id, state: "succeeded", at });
  const balance = await computeBalance(tx, payment.id);
  const hasSucceededRefund = balance.refunds.some((item) => item.state === "succeeded");
  const state = restoredPaymentState(balance.netMinor, hasSucceededRefund);
  await tx.payments.updatePaymentState({
    id: payment.id,
    state,
    reconciliationReason: null,
    at,
  });
  await tx.audit.append({
    actorKey: "provider:payments",
    action: "payment.refund_settled",
    targetKey: `payment:${payment.id}`,
    outcome: "success",
    change: {
      paymentId: payment.id,
      refundId: refund.id,
      movementId: movement.id,
      amountMinor: refund.amountMinor,
      currency: payment.currency,
      state,
      reconciled: reconciledNew,
    },
    trace: traceId,
    at,
  });
  await recordBillingRefundForPaymentRefund(
    tx,
    {
      payment,
      refundId: refund.id,
      movementId: movement.id,
      amountMinor: refund.amountMinor,
      currency: payment.currency,
    },
    at,
    traceId,
  );
  await reverseOrderEarningForRefund(
    tx,
    { payment, state, refundId: refund.id, movementId: movement.id },
    at,
    traceId,
  );
  await emitPosted(tx, payment.id, movement, at, traceId);
  return { kind: "refund_settled", paymentId: payment.id };
}
async function applyDisputeEvent(
  tx: UnitOfWorkContext,
  payment: PaymentRecord,
  event: ProviderEvent,
  at: number,
  traceId: string,
): Promise<{ kind: string; paymentId: string }> {
  const disputeId = event.disputeId;
  if (!disputeId) {
    await recordEventMismatch(tx, payment, "dispute_id_missing", at, traceId);
    return { kind: "reconciliation", paymentId: payment.id };
  }
  if (event.type === "dispute.opened") {
    if (event.currency !== payment.currency) {
      await recordEventMismatch(tx, payment, "dispute_currency_mismatch", at, traceId);
      return { kind: "reconciliation", paymentId: payment.id };
    }
    if (event.amountMinor > payment.amountMinor) {
      await recordEventMismatch(tx, payment, "dispute_amount_mismatch", at, traceId);
      return { kind: "reconciliation", paymentId: payment.id };
    }
    const existing = await tx.payments.getDisputeByProviderId(payment.id, disputeId);
    if (existing) return { kind: "duplicate", paymentId: payment.id };
    if (payment.state !== "settled" && payment.state !== "partially_refunded") {
      await recordEventMismatch(tx, payment, "dispute_state_invalid", at, traceId);
      return { kind: "reconciliation", paymentId: payment.id };
    }
    const dispute = await tx.payments.createDispute({
      paymentId: payment.id,
      providerDisputeId: disputeId,
      amountMinor: event.amountMinor,
      currency: event.currency,
      reason: event.reason ?? null,
      openedAt: at,
    });
    await tx.payments.updatePaymentState({
      id: payment.id,
      state: "disputed",
      reconciliationReason: "provider_dispute",
      at,
    });
    await tx.audit.append({
      actorKey: "provider:payments",
      action: "payment.dispute_opened",
      targetKey: `payment:${payment.id}`,
      outcome: "success",
      change: {
        paymentId: payment.id,
        disputeId: dispute.id,
        amountMinor: dispute.amountMinor,
        currency: dispute.currency,
        state: "disputed",
      },
      trace: traceId,
      at,
    });
    return { kind: "dispute_opened", paymentId: payment.id };
  }
  const dispute = await tx.payments.getDisputeByProviderId(payment.id, disputeId);
  if (!dispute) {
    await recordEventMismatch(tx, payment, "dispute_not_found", at, traceId);
    return { kind: "reconciliation", paymentId: payment.id };
  }
  if (dispute.state !== "opened") return { kind: "duplicate", paymentId: payment.id };
  const outcome = event.outcome ?? "lost";
  const nextDisputeState = outcome === "won" ? "won" : "lost";
  await tx.payments.updateDisputeState({
    id: dispute.id,
    state: nextDisputeState,
    resolvedAt: at,
    at,
  });
  if (nextDisputeState === "won") {
    const balance = await computeBalance(tx, payment.id);
    const hasRefund = balance.movements.some((movement) => movement.kind === "refund");
    const state = restoredPaymentState(balance.netMinor, hasRefund);
    await tx.payments.updatePaymentState({
      id: payment.id,
      state,
      reconciliationReason: null,
      at,
    });
    await tx.audit.append({
      actorKey: "provider:payments",
      action: "payment.dispute_resolved",
      targetKey: `payment:${payment.id}`,
      outcome: "success",
      change: {
        paymentId: payment.id,
        disputeId: dispute.id,
        outcome: "won",
        state,
        amountMinor: dispute.amountMinor,
        currency: dispute.currency,
      },
      trace: traceId,
      at,
    });
    return { kind: "dispute_won", paymentId: payment.id };
  }
  await tx.payments.updatePaymentState({
    id: payment.id,
    state: "disputed",
    reconciliationReason: "dispute_lost",
    at,
  });
  await tx.audit.append({
    actorKey: "provider:payments",
    action: "payment.dispute_resolved",
    targetKey: `payment:${payment.id}`,
    outcome: "failure",
    change: {
      paymentId: payment.id,
      disputeId: dispute.id,
      outcome: "lost",
      state: "disputed",
      reasonCode: "dispute_lost",
      amountMinor: dispute.amountMinor,
      currency: dispute.currency,
    },
    trace: traceId,
    at,
  });
  return { kind: "dispute_lost", paymentId: payment.id };
}
async function deferProviderEvent(
  tx: UnitOfWorkContext,
  payment: PaymentRecord,
  event: ProviderEvent,
  reason: string,
  at: number,
  traceId: string,
) {
  const existing = await tx.payments.getProviderEventByProviderId(event.providerId);
  if (existing) return { kind: "duplicate", paymentId: payment.id };
  const record = await tx.payments.createProviderEvent({
    paymentId: payment.id,
    providerId: event.providerId,
    type: event.type,
    payload: { ...event },
    receivedAt: at,
  });
  const nextState =
    payment.state === "late" || payment.state === "unknown" ? payment.state : "requires_action";
  await tx.payments.updatePaymentState({
    id: payment.id,
    state: nextState,
    reconciliationReason: reason,
    at,
  });
  await tx.audit.append({
    actorKey: "provider:payments",
    action: "payment.event_deferred",
    targetKey: `payment:${payment.id}`,
    outcome: "success",
    change: {
      paymentId: payment.id,
      providerEventId: record.id,
      type: record.type,
      reason,
    },
    trace: traceId,
    at,
  });
  return { kind: "deferred", paymentId: payment.id };
}
async function applyDeferredProviderEvents(
  tx: UnitOfWorkContext,
  paymentId: string,
  at: number,
  traceId: string,
) {
  const deferred = await tx.payments.listProviderEvents(paymentId, "deferred");
  for (const record of deferred) {
    const current = await tx.payments.getPayment(paymentId);
    if (!current) break;
    const event = parseProviderEvent(record.payload);
    if (!event) {
      await tx.payments.updateProviderEventState({
        id: record.id,
        state: "failed",
        appliedAt: at,
      });
      continue;
    }
    let outcome: { kind: string; paymentId?: string };
    if (event.type === "refund.succeeded") {
      outcome = await applyRefundEvent(tx, current, event, at, traceId);
    } else if (event.type === "dispute.opened" || event.type === "dispute.resolved") {
      outcome = await applyDisputeEvent(tx, current, event, at, traceId);
    } else {
      outcome = { kind: "ignored" };
    }
    const applied =
      outcome.kind !== "reconciliation" &&
      outcome.kind !== "ignored" &&
      outcome.kind !== "duplicate";
    await tx.payments.updateProviderEventState({
      id: record.id,
      state: applied ? "applied" : outcome.kind === "duplicate" ? "applied" : "failed",
      appliedAt: at,
    });
    await tx.audit.append({
      actorKey: "provider:payments",
      action: "payment.deferred_event_applied",
      targetKey: `payment:${paymentId}`,
      outcome: outcome.kind === "reconciliation" ? "failure" : "success",
      change: {
        paymentId,
        providerEventId: record.id,
        type: record.type,
        outcome: outcome.kind,
      },
      trace: traceId,
      at,
    });
  }
}

export async function applyPaymentProviderEvent(
  tx: UnitOfWorkContext,
  input: {
    readonly connectionId: string;
    readonly payload: unknown;
    readonly at: number;
    readonly traceId: string;
  },
): Promise<{ readonly kind: string; readonly paymentId?: string }> {
  const event = parseProviderEvent(input.payload);
  if (!event) return { kind: "ignored" };
  const connection = await tx.integrations.getConnection(input.connectionId);
  if (!connection || connection.kind !== "payments") return { kind: "ignored" };
  const attempt = await tx.payments.getAttemptByProviderRef(input.connectionId, event.providerRef);
  if (!attempt || attempt.paymentId !== event.paymentId) return { kind: "ignored" };
  const payment = await tx.payments.getPaymentForUpdate(event.paymentId);
  if (!payment) return { kind: "ignored" };
  const expectedAccount = connection.config.paymentAccount;
  if (typeof expectedAccount !== "string" || event.accountRef !== expectedAccount) {
    await recordMismatch(tx, payment, "account_mismatch", input.at, input.traceId);
    return { kind: "reconciliation", paymentId: payment.id };
  }
  if (event.type === "refund.succeeded" || event.type.startsWith("dispute.")) {
    const balance = await computeBalance(tx, payment.id);
    const hasCharge = balance.movements.some((movement) => movement.kind === "charge");
    if (!hasCharge) {
      return deferProviderEvent(
        tx,
        payment,
        event,
        event.type === "refund.succeeded" ? "refund_before_capture" : "dispute_before_capture",
        input.at,
        input.traceId,
      );
    }
    if (event.type === "refund.succeeded") {
      return applyRefundEvent(tx, payment, event, input.at, input.traceId);
    }
    return applyDisputeEvent(tx, payment, event, input.at, input.traceId);
  }

  if (event.amountMinor !== payment.amountMinor) {
    await recordMismatch(tx, payment, "amount_mismatch", input.at, input.traceId);
    return { kind: "reconciliation", paymentId: payment.id };
  }
  if (event.currency !== payment.currency) {
    await recordMismatch(tx, payment, "currency_mismatch", input.at, input.traceId);
    return { kind: "reconciliation", paymentId: payment.id };
  }
  const preBalance = await computeBalance(tx, payment.id);
  if (preBalance.movements.some((movement) => movement.kind === "charge")) {
    return { kind: "duplicate", paymentId: payment.id };
  }
  let lateReason: string | null = null;
  if (payment.purpose.startsWith("booking_deposit:")) {
    const booking = await tx.booking.getBooking(payment.purpose.slice("booking_deposit:".length));
    if (!booking || booking.status !== "confirmed") lateReason = "booking_not_confirmed";
  } else if (payment.purpose.startsWith("booking_full:")) {
    const booking = await tx.booking.getBooking(payment.purpose.slice("booking_full:".length));
    if (!booking || booking.status !== "confirmed") lateReason = "booking_not_confirmed";
  } else if (payment.purpose.startsWith("order_payment:")) {
    const order = await tx.orders.getOrder(payment.purpose.slice("order_payment:".length));
    if (!order || order.state === "cancelled") lateReason = "order_cancelled";
  }
  const movement = await tx.payments.createMovement({
    paymentId: payment.id,
    externalKey: `charge:${event.providerId}`,
    kind: "charge",
    amountMinor: payment.amountMinor,
    postedAt: input.at,
    at: input.at,
  });
  if (!movement) return { kind: "duplicate", paymentId: payment.id };
  const state = lateReason ? "late" : "settled";
  await tx.payments.updatePaymentState({
    id: payment.id,
    state,
    reconciliationReason: lateReason,
    at: input.at,
  });
  await tx.audit.append({
    actorKey: "provider:payments",
    action: "payment.settled",
    targetKey: `payment:${payment.id}`,
    outcome: "success",
    change: {
      paymentId: payment.id,
      movementId: movement.id,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      state,
      late: lateReason !== null,
      ...(lateReason ? { reasonCode: lateReason } : {}),
    },
    trace: input.traceId,
    at: input.at,
  });
  await activateMembershipFromPayment(tx, {
    payment,
    movementId: movement.id,
    at: input.at,
    traceId: input.traceId,
  });
  await emitPosted(tx, payment.id, movement, input.at, input.traceId);
  await applyDeferredProviderEvents(tx, payment.id, input.at, input.traceId);
  return { kind: state, paymentId: payment.id };
}
