import type { PaymentMovementRecord, PaymentRecord, UnitOfWorkContext } from "@sbp/database";
import { reverseOrderEarningForRefund } from "../loyalty";
import { activateMembershipFromPayment } from "../memberships";
import { computeBalance } from "./core";

interface ProviderEvent {
  readonly providerId: string;
  readonly type: "payment.settled" | "refund.succeeded";
  readonly paymentId: string;
  readonly providerRef: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly accountRef: string;
  readonly refundRequestKey?: string;
}
function parseProviderEvent(raw: unknown): ProviderEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (
    typeof value.providerId !== "string" ||
    value.providerId.length === 0 ||
    (value.type !== "payment.settled" && value.type !== "refund.succeeded") ||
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
  return {
    providerId: value.providerId,
    type: value.type,
    paymentId: value.paymentId,
    providerRef: value.providerRef,
    amountMinor: value.amountMinor,
    currency: value.currency.toUpperCase(),
    accountRef: value.accountRef,
    ...(typeof value.refundRequestKey === "string"
      ? { refundRequestKey: value.refundRequestKey }
      : {}),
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
async function emitPosted(
  tx: UnitOfWorkContext,
  paymentId: string,
  movement: PaymentMovementRecord,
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
  if (event.type === "payment.settled") {
    if (event.amountMinor !== payment.amountMinor) {
      await recordMismatch(tx, payment, "amount_mismatch", input.at, input.traceId);
      return { kind: "reconciliation", paymentId: payment.id };
    }
    if (event.currency !== payment.currency) {
      await recordMismatch(tx, payment, "currency_mismatch", input.at, input.traceId);
      return { kind: "reconciliation", paymentId: payment.id };
    }
    const balance = await computeBalance(tx, payment.id);
    if (balance.movements.some((movement) => movement.kind === "charge")) {
      return { kind: "duplicate", paymentId: payment.id };
    }
    let lateReason: string | null = null;
    if (payment.purpose.startsWith("booking_deposit:")) {
      const booking = await tx.booking.getBooking(payment.purpose.slice("booking_deposit:".length));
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
    return { kind: state, paymentId: payment.id };
  }
  {
    const refundKey = event.refundRequestKey;
    if (!refundKey) {
      await recordMismatch(tx, payment, "refund_request_missing", input.at, input.traceId);
      return { kind: "reconciliation", paymentId: payment.id };
    }
    const refund = await tx.payments.getRefundByRequestKey(payment.id, refundKey);
    if (!refund) {
      await recordMismatch(tx, payment, "refund_not_found", input.at, input.traceId);
      return { kind: "reconciliation", paymentId: payment.id };
    }
    if (event.amountMinor !== refund.amountMinor || event.currency !== payment.currency) {
      await recordMismatch(tx, payment, "refund_amount_mismatch", input.at, input.traceId);
      return { kind: "reconciliation", paymentId: payment.id };
    }
    if (refund.state !== "pending") return { kind: "duplicate", paymentId: payment.id };
    const movement = await tx.payments.createMovement({
      paymentId: payment.id,
      externalKey: `refund:${event.providerId}`,
      kind: "refund",
      amountMinor: -refund.amountMinor,
      postedAt: input.at,
      at: input.at,
    });
    if (!movement) return { kind: "duplicate", paymentId: payment.id };
    await tx.payments.updateRefundState({ id: refund.id, state: "succeeded", at: input.at });
    const balance = await computeBalance(tx, payment.id);
    const state = balance.netMinor <= 0 ? "refunded" : "partially_refunded";
    await tx.payments.updatePaymentState({
      id: payment.id,
      state,
      reconciliationReason: null,
      at: input.at,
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
      },
      trace: input.traceId,
      at: input.at,
    });
    await reverseOrderEarningForRefund(
      tx,
      { payment, state, refundId: refund.id, movementId: movement.id },
      input.at,
      input.traceId,
    );
    await emitPosted(tx, payment.id, movement, input.at, input.traceId);
    return { kind: "refund_settled", paymentId: payment.id };
  }
}
