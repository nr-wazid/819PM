import {
  type CatalogPriceDisplayMode,
  connectionHealth,
  resolveCatalogChargeSnapshot,
} from "@sbp/core";
import type {
  ConnectionRecord,
  PaymentAttemptRecord,
  PaymentMovementRecord,
  PaymentRecord,
  PaymentRefundRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY, type PolicySnapshot } from "@sbp/permissions";

export class PaymentError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 401 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 401 | 403 | 404 | 409) {
    super(message);
    this.name = "PaymentError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}
export function requirePaymentsAbility(snapshot: PolicySnapshot, userId: string): void {
  if (
    !evaluatePolicy(snapshot, {
      userId,
      ability: "payments.collect",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    }).allowed
  ) {
    throw new PaymentError("FORBIDDEN", "You do not have access to collect payments.", 403);
  }
}
export function attemptView(record: PaymentAttemptRecord) {
  return {
    id: record.id,
    paymentId: record.paymentId,
    connectionId: record.connectionId,
    key: record.key,
    providerRef: record.providerRef,
    createdAt: record.createdAt,
  };
}
export function movementView(record: PaymentMovementRecord) {
  return {
    id: record.id,
    paymentId: record.paymentId,
    externalKey: record.externalKey,
    kind: record.kind,
    amountMinor: record.amountMinor,
    postedAt: record.postedAt,
    createdAt: record.createdAt,
  };
}
export function refundView(record: PaymentRefundRecord) {
  return {
    id: record.id,
    paymentId: record.paymentId,
    requestKey: record.requestKey,
    amountMinor: record.amountMinor,
    state: record.state,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}
export async function computeBalance(tx: UnitOfWorkContext, paymentId: string) {
  const movements = await tx.payments.listMovements(paymentId);
  const refunds = await tx.payments.listRefunds(paymentId);
  const netMinor = movements.reduce((sum, movement) => sum + movement.amountMinor, 0);
  const pendingRefundMinor = refunds
    .filter((refund) => refund.state === "pending")
    .reduce((sum, refund) => sum + refund.amountMinor, 0);
  return {
    movements,
    refunds,
    netMinor,
    refundableMinor: Math.max(0, netMinor - pendingRefundMinor),
  };
}
export async function buildPaymentView(tx: UnitOfWorkContext, payment: PaymentRecord, now: number) {
  const attempts = await tx.payments.listAttempts(payment.id);
  const balance = await computeBalance(tx, payment.id);
  const disputes = await tx.payments.listDisputes(payment.id);
  return {
    id: payment.id,
    sourceKey: payment.sourceKey,
    purpose: payment.purpose,
    pricingVersion: payment.pricingVersion,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    state: payment.state,
    reconciliationReason: payment.reconciliationReason,
    checkoutExpiresAt: payment.expiresAt,
    checkoutExpired: payment.expiresAt <= now,
    version: payment.version,
    attempts: attempts.map(attemptView),
    movements: balance.movements.map(movementView),
    refunds: balance.refunds.map(refundView),
    disputes: disputes.map((dispute) => ({
      id: dispute.id,
      paymentId: dispute.paymentId,
      providerDisputeId: dispute.providerDisputeId,
      amountMinor: dispute.amountMinor,
      currency: dispute.currency,
      state: dispute.state,
      reason: dispute.reason,
      openedAt: dispute.openedAt,
      resolvedAt: dispute.resolvedAt,
      updatedAt: dispute.updatedAt,
      revision: dispute.revision,
    })),
    netMinor: balance.netMinor,
    refundableMinor: balance.refundableMinor,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
  };
}
export function publicPaymentView(payment: PaymentRecord, now: number) {
  return {
    paymentId: payment.id,
    purpose: payment.purpose,
    amountMinor: payment.amountMinor,
    currency: payment.currency,
    state: payment.state,
    expiresAt: payment.expiresAt,
    expired: payment.expiresAt <= now,
    reconciliationReason: payment.reconciliationReason,
  };
}

function readBookingFeeSnapshot(policy: unknown): {
  readonly pricing: CatalogPriceDisplayMode;
  readonly amount: number | null;
  readonly currency: string;
} | null {
  if (policy === null || typeof policy !== "object" || Array.isArray(policy)) return null;
  const fee = (policy as Record<string, unknown>).fee;
  if (fee === null || typeof fee !== "object" || Array.isArray(fee)) return null;
  const entry = fee as Record<string, unknown>;
  const pricing = entry.pricing;
  if (pricing !== "fixed" && pricing !== "starting" && pricing !== "free" && pricing !== "quote") {
    return null;
  }
  const amount = entry.amount;
  if (
    amount !== null &&
    (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0)
  ) {
    return null;
  }
  const currency = entry.currency;
  if (typeof currency !== "string" || !/^[A-Za-z]{3}$/.test(currency)) return null;
  return { pricing, amount: amount as number | null, currency: currency.toUpperCase() };
}

function frozenBookingChargeOrThrow(
  booking: { readonly policy: unknown },
  purposeType: "booking_deposit" | "booking_full",
): { readonly amountMinor: number; readonly currency: string } {
  const fee = readBookingFeeSnapshot(booking.policy);
  if (!fee) {
    throw new PaymentError(
      "PAYMENT_PAYABLE_INVALID",
      "That booking has no frozen fee snapshot.",
      409,
    );
  }
  const resolution = resolveCatalogChargeSnapshot(fee);
  if (resolution.kind === "quote_required") {
    throw new PaymentError(
      "PAYMENT_QUOTE_REQUIRED",
      "That booking has a quote-only price; confirm an explicit quote before initiating a charge.",
      409,
    );
  }
  if (resolution.kind === "unpriced") {
    const message =
      resolution.reason === "free"
        ? "Free bookings have no payable amount; no charge can be initiated."
        : resolution.reason === "non_positive"
          ? `${purposeType === "booking_deposit" ? "Deposit" : "Payment"} amount must be positive.`
          : "That booking has no positive frozen fee snapshot.";
    throw new PaymentError("PAYMENT_PAYABLE_INVALID", message, 409);
  }
  return { amountMinor: resolution.amountMinor, currency: resolution.currency };
}

export async function resolvePayable(
  tx: UnitOfWorkContext,
  purpose: string,
  pricingVersion: string,
): Promise<{
  readonly purposeType: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly pricingVersion: string;
}> {
  if (purpose.startsWith("booking_deposit:")) {
    const bookingId = purpose.slice("booking_deposit:".length);
    const booking = bookingId ? await tx.booking.getBooking(bookingId) : null;
    if (!booking)
      throw new PaymentError("PAYMENT_PAYABLE_NOT_FOUND", "That booking does not exist.", 404);
    if (booking.status !== "confirmed") {
      throw new PaymentError(
        "PAYMENT_PAYABLE_INVALID",
        "Only confirmed bookings can start a deposit.",
        409,
      );
    }
    const frozen = frozenBookingChargeOrThrow(booking, "booking_deposit");
    const policy =
      booking.policy !== null &&
      typeof booking.policy === "object" &&
      !Array.isArray(booking.policy)
        ? (booking.policy as Record<string, unknown>)
        : {};
    const policyDeposit = policy.depositMinor;
    const policyCurrency = policy.depositCurrency;
    const amountMinor =
      typeof policyDeposit === "number" && Number.isSafeInteger(policyDeposit) && policyDeposit > 0
        ? policyDeposit
        : frozen.amountMinor;
    const currency = (
      typeof policyCurrency === "string" && /^[A-Za-z]{3}$/.test(policyCurrency)
        ? policyCurrency
        : frozen.currency
    ).toUpperCase();
    if (amountMinor <= 0)
      throw new PaymentError("PAYMENT_PAYABLE_INVALID", "Deposit amount must be positive.", 409);
    const expected = `deposit:${amountMinor}:${currency}`;
    if (pricingVersion !== expected) {
      const [kind, amountPart, currencyPart] = pricingVersion.split(":");
      if (kind === "deposit" && Number(amountPart) !== amountMinor) {
        throw new PaymentError(
          "PAYMENT_AMOUNT_MISMATCH",
          "The deposit amount does not match the payable snapshot.",
          400,
        );
      }
      if (kind === "deposit" && currencyPart && currencyPart.toUpperCase() !== currency) {
        throw new PaymentError(
          "PAYMENT_CURRENCY_MISMATCH",
          "The deposit currency does not match the payable snapshot.",
          400,
        );
      }
      throw new PaymentError(
        "PAYMENT_PRICING_MISMATCH",
        "The pricing version does not match the payable snapshot.",
        409,
      );
    }
    return { purposeType: "booking_deposit", amountMinor, currency, pricingVersion: expected };
  }
  if (purpose.startsWith("booking_full:")) {
    const bookingId = purpose.slice("booking_full:".length);
    const booking = bookingId ? await tx.booking.getBooking(bookingId) : null;
    if (!booking)
      throw new PaymentError("PAYMENT_PAYABLE_NOT_FOUND", "That booking does not exist.", 404);
    if (booking.status !== "confirmed") {
      throw new PaymentError(
        "PAYMENT_PAYABLE_INVALID",
        "Only confirmed bookings can pay in full.",
        409,
      );
    }
    const frozen = frozenBookingChargeOrThrow(booking, "booking_full");
    const amountMinor = frozen.amountMinor;
    const currency = frozen.currency;
    const expected = `full:${amountMinor}:${currency}`;
    if (pricingVersion !== expected) {
      const [kind, amountPart, currencyPart] = pricingVersion.split(":");
      if (kind === "full" && Number(amountPart) !== amountMinor) {
        throw new PaymentError(
          "PAYMENT_AMOUNT_MISMATCH",
          "The full payment amount does not match the payable snapshot.",
          400,
        );
      }
      if (kind === "full" && currencyPart && currencyPart.toUpperCase() !== currency) {
        throw new PaymentError(
          "PAYMENT_CURRENCY_MISMATCH",
          "The full payment currency does not match the payable snapshot.",
          400,
        );
      }
      throw new PaymentError(
        "PAYMENT_PRICING_MISMATCH",
        "The pricing version does not match the payable snapshot.",
        409,
      );
    }
    return { purposeType: "booking_full", amountMinor, currency, pricingVersion: expected };
  }
  if (purpose.startsWith("order_payment:")) {
    const orderId = purpose.slice("order_payment:".length);
    const order = orderId ? await tx.orders.getOrder(orderId) : null;
    if (!order)
      throw new PaymentError("PAYMENT_PAYABLE_NOT_FOUND", "That order does not exist.", 404);
    const agreement = order.agreement;
    const total = agreement.totalMinor;
    const currencyRaw = agreement.currency;
    const digest = agreement.revisionDigest;
    if (
      typeof total !== "number" ||
      !Number.isSafeInteger(total) ||
      total <= 0 ||
      typeof currencyRaw !== "string" ||
      !/^[A-Za-z]{3}$/.test(currencyRaw) ||
      typeof digest !== "string"
    ) {
      throw new PaymentError(
        "PAYMENT_PAYABLE_INVALID",
        "That order has no frozen payable snapshot.",
        409,
      );
    }
    const expected = `order:${digest}`;
    if (pricingVersion !== expected) {
      throw new PaymentError(
        "PAYMENT_PRICING_MISMATCH",
        "The pricing version does not match the order snapshot.",
        409,
      );
    }
    return {
      purposeType: "order_payment",
      amountMinor: total,
      currency: currencyRaw.toUpperCase(),
      pricingVersion: expected,
    };
  }
  if (purpose.startsWith("membership:")) {
    const parts = purpose.slice("membership:".length).split(":");
    const planVersionId = parts.shift() ?? "";
    const contactId = parts.join(":");
    if (!planVersionId || !contactId) {
      throw new PaymentError(
        "PAYMENT_PAYABLE_INVALID",
        "The membership payment purpose is invalid.",
        400,
      );
    }
    const plan = await tx.memberships.getPlanVersion(planVersionId);
    if (!plan) {
      throw new PaymentError(
        "PAYMENT_PAYABLE_NOT_FOUND",
        "That membership plan does not exist.",
        404,
      );
    }
    const contact = await tx.crm.getContact(contactId);
    if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
      throw new PaymentError("PAYMENT_PAYABLE_NOT_FOUND", "That contact does not exist.", 404);
    }
    const expected = `membership:${plan.priceMinor}:${plan.currency}`;
    if (pricingVersion !== expected) {
      throw new PaymentError(
        "PAYMENT_PRICING_MISMATCH",
        "The pricing version does not match the membership plan snapshot.",
        409,
      );
    }
    return {
      purposeType: "membership",
      amountMinor: plan.priceMinor,
      currency: plan.currency,
      pricingVersion: expected,
    };
  }
  throw new PaymentError(
    "PAYMENT_PAYABLE_INVALID",
    "The payment purpose is not a supported payable snapshot.",
    400,
  );
}
export async function selectPaymentConnection(
  tx: UnitOfWorkContext,
  now: number,
): Promise<ConnectionRecord> {
  const connections = await tx.integrations.listConnections();
  const candidates = connections.filter(
    (connection) =>
      connection.kind === "payments" &&
      connection.provider === "test" &&
      typeof connection.config.paymentAccount === "string" &&
      connection.config.paymentAccount.length > 0,
  );
  const healthy = candidates.find(
    (connection) => connectionHealth(connection, now).status === "connected",
  );
  if (healthy) return healthy;
  const expired = candidates.find(
    (connection) => connectionHealth(connection, now).status === "expired",
  );
  if (expired) {
    const health = connectionHealth(expired, now);
    throw new PaymentError(
      "PAYMENT_PROVIDER_EXPIRED",
      `Payment provider "${expired.label}" expired. ${
        health.recovery ?? "Renew the provider credential and test it."
      } Existing pages stay available; renew and test it in Setup (/admin/setup#provider-recovery) before collecting new payments.`,
      409,
    );
  }
  const unavailable = candidates.find((connection) => !connectionHealth(connection, now).healthy);
  if (unavailable) {
    const health = connectionHealth(unavailable, now);
    throw new PaymentError(
      "PAYMENT_PROVIDER_UNAVAILABLE",
      `Payment provider "${unavailable.label}" is ${health.status}. ${
        health.recovery ?? "Check the provider credential and test the connection."
      } Open Setup (/admin/setup#provider-recovery) to recover it before collecting payments.`,
      409,
    );
  }
  throw new PaymentError(
    "PAYMENT_ACCOUNT_UNAVAILABLE",
    "No connected payment account is available.",
    409,
  );
}
