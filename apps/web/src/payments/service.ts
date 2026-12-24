import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import {
  buildPaymentView,
  computeBalance,
  PaymentError,
  publicPaymentView,
  refundView,
  requirePaymentsAbility,
  resolvePayable,
  selectPaymentConnection,
} from "./core";

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
export async function createPayment(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly sourceKey: string;
    readonly purpose: string;
    readonly pricingVersion: string;
    readonly ttlSeconds?: number;
  },
  appUrl: string,
  at: number,
  traceId: string,
) {
  requirePaymentsAbility(snapshot, actorUserId);
  const existing = await tx.payments.getPaymentBySourceKey(input.sourceKey);
  if (existing) {
    return { paymentId: existing.id, state: existing.state, checkoutUrl: null, created: false };
  }
  const payable = await resolvePayable(tx, input.purpose, input.pricingVersion);
  const connection = await selectPaymentConnection(tx, at);
  const checkoutToken = `paytok_${randomBytes(32).toString("base64url")}`;
  const providerRef = `payref_${randomUUID()}`;
  const expiresAt = at + (input.ttlSeconds ?? 30 * 60) * 1000;
  const payment = await tx.payments.createPayment({
    sourceKey: input.sourceKey,
    purpose: input.purpose,
    pricingVersion: payable.pricingVersion,
    amountMinor: payable.amountMinor,
    currency: payable.currency,
    checkoutTokenHash: sha256(checkoutToken),
    expiresAt,
    at,
  });
  await tx.payments.createAttemptRef({
    paymentId: payment.id,
    connectionId: connection.id,
    key: `payment:${payment.id}:1`,
    providerRef,
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "payment.created",
    targetKey: `payment:${payment.id}`,
    outcome: "success",
    change: {
      paymentId: payment.id,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      purposeType: payable.purposeType,
      connectionId: connection.id,
      expiresAt,
      attemptKey: `payment:${payment.id}:1`,
    },
    trace: traceId,
    at,
  });
  return {
    paymentId: payment.id,
    state: payment.state,
    checkoutUrl: `${appUrl.replace(/\/$/, "")}/pay/${encodeURIComponent(checkoutToken)}`,
    created: true,
  };
}
export async function listPayments(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  now: number,
) {
  requirePaymentsAbility(snapshot, actorUserId);
  const records = await tx.payments.listPayments();
  const views = [];
  for (const record of records) views.push(await buildPaymentView(tx, record, now));
  return views;
}
export async function getPayment(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  paymentId: string,
  now: number,
) {
  requirePaymentsAbility(snapshot, actorUserId);
  const payment = await tx.payments.getPayment(paymentId);
  if (!payment) throw new PaymentError("PAYMENT_NOT_FOUND", "That payment does not exist.", 404);
  return buildPaymentView(tx, payment, now);
}
export async function getPublicPayment(tx: UnitOfWorkContext, token: string, now: number) {
  const payment = await tx.payments.getCheckoutByTokenHash(sha256(token));
  if (!payment)
    throw new PaymentError("PAYMENT_NOT_FOUND", "That payment link does not exist.", 404);
  return publicPaymentView(payment, now);
}
export async function refundPreview(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  paymentId: string,
  amountMinor: number,
) {
  requirePaymentsAbility(snapshot, actorUserId);
  const payment = await tx.payments.getPayment(paymentId);
  if (!payment) throw new PaymentError("PAYMENT_NOT_FOUND", "That payment does not exist.", 404);
  const balance = await computeBalance(tx, payment.id);
  const stateReason =
    payment.state === "disputed"
      ? "payment_disputed"
      : payment.state !== "settled" && payment.state !== "partially_refunded"
        ? "payment_not_refundable"
        : null;
  const allowed = stateReason === null && amountMinor <= balance.refundableMinor;
  return {
    paymentId: payment.id,
    amountMinor,
    refundableMinor: balance.refundableMinor,
    allowed,
    reason: stateReason ?? (allowed ? null : "exceeds_refundable"),
  };
}
export async function requestRefund(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  paymentId: string,
  input: { readonly requestKey: string; readonly amountMinor: number },
  at: number,
  traceId: string,
) {
  requirePaymentsAbility(snapshot, actorUserId);
  const payment = await tx.payments.getPaymentForUpdate(paymentId);
  if (!payment) throw new PaymentError("PAYMENT_NOT_FOUND", "That payment does not exist.", 404);
  const existing = await tx.payments.getRefundByRequestKey(payment.id, input.requestKey);
  if (existing) {
    if (existing.amountMinor !== input.amountMinor) {
      throw new PaymentError(
        "REFUND_REQUEST_CONFLICT",
        "That refund request key already has a different amount.",
        409,
      );
    }
    const balance = await computeBalance(tx, payment.id);
    return {
      refund: refundView(existing),
      refundableMinor: balance.refundableMinor,
      replayed: true,
    };
  }
  if (payment.state === "disputed") {
    throw new PaymentError(
      "PAYMENT_DISPUTED",
      "Refunds are blocked while a provider dispute is open or unresolved.",
      409,
    );
  }
  if (payment.state !== "settled" && payment.state !== "partially_refunded") {
    throw new PaymentError(
      "PAYMENT_NOT_REFUNDABLE",
      "Only settled or partially refunded payments can be refunded.",
      409,
    );
  }
  const balance = await computeBalance(tx, payment.id);
  if (input.amountMinor > balance.refundableMinor) {
    throw new PaymentError(
      "REFUND_EXCEEDS_AVAILABLE",
      "Refund exceeds the settled refundable balance.",
      409,
    );
  }
  const refund = await tx.payments.createRefund({
    paymentId: payment.id,
    requestKey: input.requestKey,
    amountMinor: input.amountMinor,
    at,
  });
  if (!refund)
    throw new PaymentError(
      "REFUND_REQUEST_CONFLICT",
      "That refund request could not be created.",
      409,
    );
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "payment.refund_requested",
    targetKey: `payment:${payment.id}`,
    outcome: "success",
    change: {
      paymentId: payment.id,
      refundId: refund.id,
      amountMinor: refund.amountMinor,
      currency: payment.currency,
      state: refund.state,
    },
    trace: traceId,
    at,
  });
  return {
    refund: refundView(refund),
    refundableMinor: Math.max(0, balance.refundableMinor - input.amountMinor),
    replayed: false,
  };
}
