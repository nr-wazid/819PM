import type {
  Offer,
  OfferQuoteResponse,
  OfferRedemption,
  OfferRule,
  OfferState,
} from "@sbp/contracts";
import {
  evaluateOfferForBasket,
  normalizeOfferCode,
  normalizeOfferRuleInput,
  type OfferBasketLine,
  offerState,
  selectBestOffer,
} from "@sbp/core";
import type { OfferRecord, OfferRedemptionRecord, UnitOfWorkContext } from "@sbp/database";

export class OfferError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 403 | 404 | 409 = 400) {
    super(message);
    this.name = "OfferError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface OfferBasketItemInput {
  readonly serviceId: string;
  readonly locationId: string;
  readonly quantity: number;
}

export interface TrustedBasket {
  readonly lines: readonly OfferBasketLine[];
  readonly subtotal: number;
  readonly currency: string;
}

export function offerRuleFromRecord(record: OfferRecord): OfferRule {
  const normalized = normalizeOfferRuleInput(record.rule);
  if (!normalized.ok)
    return { services: [], minSubtotal: 0, minQuantity: 1, reservationMinutes: 15 };
  return {
    services: [...normalized.rule.services],
    minSubtotal: normalized.rule.minSubtotal,
    minQuantity: normalized.rule.minQuantity,
    reservationMinutes: normalized.rule.reservationMinutes,
  };
}

export function offerToContract(record: OfferRecord, now: number): Offer {
  return {
    id: record.id,
    code: record.code,
    kind: record.kind,
    amount: record.amount,
    currency: record.currency,
    rule: offerRuleFromRecord(record),
    starts: record.starts,
    ends: record.ends,
    totalLimit: record.totalLimit,
    personLimit: record.personLimit,
    archivedAt: record.archivedAt,
    state: offerState(
      {
        id: record.id,
        code: record.code,
        kind: record.kind,
        amount: record.amount,
        currency: record.currency,
        rule: offerRuleFromRecord(record),
        starts: record.starts,
        ends: record.ends,
        archivedAt: record.archivedAt,
      },
      now,
    ),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export function redemptionToContract(record: OfferRedemptionRecord): OfferRedemption {
  return {
    id: record.id,
    offerId: record.offerId,
    orderKey: record.orderKey,
    pricingVersion: record.pricingVersion,
    subtotal: record.subtotal,
    discount: record.discount,
    currency: record.currency,
    state: record.state,
    until: record.until,
    consumedAt: record.consumedAt,
    releasedAt: record.releasedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export async function buildTrustedBasket(
  tx: UnitOfWorkContext,
  items: readonly OfferBasketItemInput[],
): Promise<TrustedBasket> {
  if (items.length === 0 || items.length > 50) {
    throw new OfferError("OFFER_PRICE_UNAVAILABLE", "A basket needs between 1 and 50 lines.", 409);
  }
  const lines: OfferBasketLine[] = [];
  let currency: string | null = null;
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100) {
      throw new OfferError(
        "OFFER_PRICE_UNAVAILABLE",
        "Basket quantities must be between 1 and 100.",
        409,
      );
    }
    const service = await tx.catalog.getService(item.serviceId);
    if (!service || !service.active) {
      throw new OfferError(
        "OFFER_PRICE_UNAVAILABLE",
        "One or more basket services are unavailable.",
        409,
      );
    }
    const location = await tx.business.getLocation(item.locationId);
    if (!location || !location.active) {
      throw new OfferError(
        "OFFER_PRICE_UNAVAILABLE",
        "One or more basket locations are unavailable.",
        409,
      );
    }
    const offering = await tx.catalog.getOffering(item.serviceId, item.locationId);
    if (!offering || !offering.visible || offering.amount === null) {
      throw new OfferError(
        "OFFER_PRICE_UNAVAILABLE",
        "A trusted price is not available for one or more basket lines.",
        409,
      );
    }
    const lineCurrency = offering.currency.toUpperCase();
    if (currency === null) currency = lineCurrency;
    else if (currency !== lineCurrency) {
      throw new OfferError(
        "OFFER_PRICE_UNAVAILABLE",
        "All basket lines must share one currency.",
        409,
      );
    }
    lines.push({
      serviceId: item.serviceId,
      locationId: item.locationId,
      quantity: item.quantity,
      unitAmount: offering.amount,
    });
  }
  if (currency === null) {
    throw new OfferError("OFFER_PRICE_UNAVAILABLE", "A trusted price is not available.", 409);
  }
  const subtotal = lines.reduce((sum, line) => sum + line.unitAmount * line.quantity, 0);
  return { lines, subtotal, currency };
}

export async function buildOfferQuote(
  tx: UnitOfWorkContext,
  input: {
    readonly items: readonly OfferBasketItemInput[];
    readonly code?: string;
    readonly now: number;
  },
): Promise<OfferQuoteResponse> {
  let requestedCode: string | null = null;
  if (input.code !== undefined) {
    requestedCode = normalizeOfferCode(input.code);
    if (requestedCode === null) {
      throw new OfferError("OFFER_INVALID_RULE", "That offer code is not valid.", 400);
    }
  }
  const basket = await buildTrustedBasket(tx, input.items);
  const offers = await tx.offers.listOffers();
  const eligible: Array<{
    offerId: string;
    code: string;
    kind: "percent" | "fixed";
    amount: number;
    discount: number;
    currency: string;
    subtotal: number;
    eligibleSubtotal: number;
    eligibleQuantity: number;
    starts: number;
    ends: number;
  }> = [];
  const exclusions: Array<{ offerId: string; code: string; reason: string }> = [];
  for (const record of offers) {
    if (requestedCode !== null && record.code !== requestedCode) {
      exclusions.push({ offerId: record.id, code: record.code, reason: "code_mismatch" });
      continue;
    }
    const result = evaluateOfferForBasket({
      offer: {
        id: record.id,
        code: record.code,
        kind: record.kind,
        amount: record.amount,
        currency: record.currency,
        rule: offerRuleFromRecord(record),
        starts: record.starts,
        ends: record.ends,
        archivedAt: record.archivedAt,
      },
      lines: basket.lines,
      currency: basket.currency,
      now: input.now,
    });
    if (!result.ok) {
      exclusions.push({ offerId: record.id, code: record.code, reason: result.reason });
      continue;
    }
    if (record.totalLimit !== null) {
      const activeCount = await tx.offers.countActiveRedemptions(record.id, input.now);
      if (activeCount >= record.totalLimit) {
        exclusions.push({ offerId: record.id, code: record.code, reason: "limit_reached" });
        continue;
      }
    }
    eligible.push({
      offerId: record.id,
      code: record.code,
      kind: record.kind,
      amount: record.amount,
      discount: result.evaluation.discount,
      currency: result.evaluation.currency,
      subtotal: result.evaluation.subtotal,
      eligibleSubtotal: result.evaluation.eligibleSubtotal,
      eligibleQuantity: result.evaluation.eligibleQuantity,
      starts: record.starts,
      ends: record.ends,
    });
  }
  const sortedEligible = [...eligible].sort(
    (left, right) => right.discount - left.discount || left.offerId.localeCompare(right.offerId),
  );
  const best = sortedEligible[0] ?? null;
  return {
    basket: {
      lines: basket.lines.map((line) => ({
        serviceId: line.serviceId,
        locationId: line.locationId,
        quantity: line.quantity,
        unitAmount: line.unitAmount,
        lineTotal: line.unitAmount * line.quantity,
      })),
      subtotal: basket.subtotal,
      currency: basket.currency,
    },
    best,
    eligible: sortedEligible,
    exclusions,
  };
}

export type ReserveOfferOutcome =
  | { readonly kind: "created"; readonly reservation: OfferRedemptionRecord }
  | { readonly kind: "replayed"; readonly reservation: OfferRedemptionRecord }
  | {
      readonly kind: "error";
      readonly code: string;
      readonly message: string;
      readonly status: 409;
    };

export async function reserveOffer(
  tx: UnitOfWorkContext,
  input: {
    readonly offerId: string;
    readonly orderKey: string;
    readonly pricingVersion: string;
    readonly customerKey: string;
    readonly items: readonly OfferBasketItemInput[];
    readonly actorKey: string;
    readonly traceId: string;
    readonly now: number;
  },
): Promise<ReserveOfferOutcome> {
  const offer = await tx.offers.getOfferForUpdate(input.offerId);
  if (!offer) {
    throw new OfferError("OFFER_NOT_FOUND", "That offer does not exist.", 404);
  }
  const existing = await tx.offers.getRedemptionByOfferOrder(offer.id, input.orderKey);
  if (existing) {
    if (existing.pricingVersion !== input.pricingVersion) {
      return {
        kind: "error",
        code: "OFFER_ORDER_CONFLICT",
        message: "That order already reserved this offer with another pricing version.",
        status: 409,
      };
    }
    if (existing.state === "reserved" && existing.until <= input.now) {
      await tx.offers.expireRedemption({ id: existing.id, at: input.now });
      return {
        kind: "error",
        code: "OFFER_RESERVATION_EXPIRED",
        message: "That offer reservation has expired.",
        status: 409,
      };
    }
    if (existing.state === "expired") {
      return {
        kind: "error",
        code: "OFFER_RESERVATION_EXPIRED",
        message: "That offer reservation has expired.",
        status: 409,
      };
    }
    if (existing.state === "released") {
      return {
        kind: "error",
        code: "OFFER_RESERVATION_RELEASED",
        message: "That offer reservation was released.",
        status: 409,
      };
    }
    return { kind: "replayed", reservation: existing };
  }
  const basket = await buildTrustedBasket(tx, input.items);
  const rule = offerRuleFromRecord(offer);
  const evaluation = evaluateOfferForBasket({
    offer: {
      id: offer.id,
      code: offer.code,
      kind: offer.kind,
      amount: offer.amount,
      currency: offer.currency,
      rule,
      starts: offer.starts,
      ends: offer.ends,
      archivedAt: offer.archivedAt,
    },
    lines: basket.lines,
    currency: basket.currency,
    now: input.now,
  });
  if (!evaluation.ok) {
    return {
      kind: "error",
      code: "OFFER_NOT_ELIGIBLE",
      message: `That offer is not eligible for this basket (${evaluation.reason}).`,
      status: 409,
    };
  }
  if (offer.totalLimit !== null) {
    const active = await tx.offers.countActiveRedemptions(offer.id, input.now);
    if (active >= offer.totalLimit) {
      return {
        kind: "error",
        code: "OFFER_LIMIT_REACHED",
        message: "That offer has no remaining uses.",
        status: 409,
      };
    }
  }
  if (offer.personLimit !== null) {
    const activeForCustomer = await tx.offers.countActiveRedemptionsForCustomer(
      offer.id,
      input.customerKey,
      input.now,
    );
    if (activeForCustomer >= offer.personLimit) {
      return {
        kind: "error",
        code: "OFFER_PERSON_LIMIT_REACHED",
        message: "That offer has already been used by this customer.",
        status: 409,
      };
    }
  }
  const until = input.now + rule.reservationMinutes * 60_000;
  const reservation = await tx.offers.createRedemption({
    offerId: offer.id,
    orderKey: input.orderKey,
    customerKey: input.customerKey,
    pricingVersion: input.pricingVersion,
    subtotal: evaluation.evaluation.subtotal,
    discount: evaluation.evaluation.discount,
    currency: evaluation.evaluation.currency,
    until,
    at: input.now,
  });
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "offer.reservation_created",
    targetKey: `offer_redemption:${reservation.id}`,
    outcome: "success",
    change: {
      offerId: offer.id,
      redemptionId: reservation.id,
      subtotal: reservation.subtotal,
      discount: reservation.discount,
      currency: reservation.currency,
      until: reservation.until,
      state: reservation.state,
    },
    trace: input.traceId,
    at: input.now,
  });
  return { kind: "created", reservation };
}

export type ConsumeOfferOutcome =
  | {
      readonly kind: "consumed";
      readonly redemption: OfferRedemptionRecord;
      readonly replayed: boolean;
    }
  | { readonly kind: "expired"; readonly redemption: OfferRedemptionRecord }
  | {
      readonly kind: "error";
      readonly code: string;
      readonly message: string;
      readonly status: 409;
    };

export async function consumeOfferReservation(
  tx: UnitOfWorkContext,
  input: {
    readonly redemptionId: string;
    readonly orderKey: string;
    readonly pricingVersion?: string;
    readonly actorKey: string;
    readonly traceId: string;
    readonly now: number;
  },
): Promise<ConsumeOfferOutcome> {
  const existing = await tx.offers.getRedemptionForUpdate(input.redemptionId);
  if (!existing) {
    throw new OfferError(
      "OFFER_RESERVATION_NOT_FOUND",
      "That offer reservation does not exist.",
      404,
    );
  }
  if (existing.orderKey !== input.orderKey) {
    return {
      kind: "error",
      code: "OFFER_ORDER_CONFLICT",
      message: "That reservation belongs to another order.",
      status: 409,
    };
  }
  if (input.pricingVersion !== undefined && existing.pricingVersion !== input.pricingVersion) {
    return {
      kind: "error",
      code: "OFFER_ORDER_CONFLICT",
      message: "That reservation was priced with another pricing version.",
      status: 409,
    };
  }
  if (existing.state === "consumed") {
    return { kind: "consumed", redemption: existing, replayed: true };
  }
  if (existing.state === "released") {
    return {
      kind: "error",
      code: "OFFER_RESERVATION_RELEASED",
      message: "That offer reservation was released.",
      status: 409,
    };
  }
  if (existing.state === "expired") {
    return { kind: "expired", redemption: existing };
  }
  if (existing.until <= input.now) {
    const expired = await tx.offers.expireRedemption({ id: existing.id, at: input.now });
    if (expired) {
      await tx.audit.append({
        actorKey: input.actorKey,
        action: "offer.reservation_expired",
        targetKey: `offer_redemption:${expired.id}`,
        outcome: "failure",
        change: {
          offerId: expired.offerId,
          redemptionId: expired.id,
          state: expired.state,
          until: expired.until,
        },
        trace: input.traceId,
        at: input.now,
      });
      return { kind: "expired", redemption: expired };
    }
    return { kind: "expired", redemption: existing };
  }
  const consumed = await tx.offers.consumeRedemption({ id: existing.id, at: input.now });
  if (!consumed) {
    throw new OfferError(
      "OFFER_RESERVATION_NOT_FOUND",
      "That offer reservation does not exist.",
      404,
    );
  }
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "offer.redeemed",
    targetKey: `offer_redemption:${consumed.id}`,
    outcome: "success",
    change: {
      offerId: consumed.offerId,
      redemptionId: consumed.id,
      discount: consumed.discount,
      currency: consumed.currency,
      state: consumed.state,
    },
    trace: input.traceId,
    at: input.now,
  });
  await tx.outbox.append({
    aggregateType: "offer_redemption",
    aggregateId: consumed.id,
    streamSequence: await tx.outbox.nextStreamSequence("offer_redemption", consumed.id),
    eventType: "offer.redeemed",
    eventVersion: 1,
    occurredAt: input.now,
    trace: input.traceId,
    payload: { redemptionId: consumed.id, orderKey: consumed.orderKey },
    availableAt: input.now,
  });
  return { kind: "consumed", redemption: consumed, replayed: false };
}

export type ReleaseOfferOutcome =
  | {
      readonly kind: "released";
      readonly redemption: OfferRedemptionRecord;
      readonly replayed: boolean;
    }
  | {
      readonly kind: "error";
      readonly code: string;
      readonly message: string;
      readonly status: 409;
    };

export async function releaseOfferReservation(
  tx: UnitOfWorkContext,
  input: {
    readonly redemptionId: string;
    readonly orderKey: string;
    readonly actorKey: string;
    readonly traceId: string;
    readonly now: number;
  },
): Promise<ReleaseOfferOutcome> {
  const existing = await tx.offers.getRedemptionForUpdate(input.redemptionId);
  if (!existing) {
    throw new OfferError(
      "OFFER_RESERVATION_NOT_FOUND",
      "That offer reservation does not exist.",
      404,
    );
  }
  if (existing.orderKey !== input.orderKey) {
    return {
      kind: "error",
      code: "OFFER_ORDER_CONFLICT",
      message: "That reservation belongs to another order.",
      status: 409,
    };
  }
  if (existing.state === "released") {
    return { kind: "released", redemption: existing, replayed: true };
  }
  if (existing.state === "consumed") {
    return {
      kind: "error",
      code: "OFFER_RESERVATION_CONSUMED",
      message: "A consumed offer reservation cannot be released.",
      status: 409,
    };
  }
  if (existing.state === "expired") {
    return {
      kind: "error",
      code: "OFFER_RESERVATION_EXPIRED",
      message: "That offer reservation has expired.",
      status: 409,
    };
  }
  const released = await tx.offers.releaseRedemption({ id: existing.id, at: input.now });
  if (!released) {
    throw new OfferError(
      "OFFER_RESERVATION_NOT_FOUND",
      "That offer reservation does not exist.",
      404,
    );
  }
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "offer.reservation_released",
    targetKey: `offer_redemption:${released.id}`,
    outcome: "success",
    change: {
      offerId: released.offerId,
      redemptionId: released.id,
      state: released.state,
    },
    trace: input.traceId,
    at: input.now,
  });
  return { kind: "released", redemption: released, replayed: false };
}

export function offerStateForTest(record: OfferRecord, now: number): OfferState {
  return offerState(
    {
      id: record.id,
      code: record.code,
      kind: record.kind,
      amount: record.amount,
      currency: record.currency,
      rule: offerRuleFromRecord(record),
      starts: record.starts,
      ends: record.ends,
      archivedAt: record.archivedAt,
    },
    now,
  );
}
