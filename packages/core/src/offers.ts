export const OFFER_KINDS = ["percent", "fixed"] as const;
export type OfferKind = (typeof OFFER_KINDS)[number];
export const OFFER_STATES = ["scheduled", "active", "expired", "archived"] as const;
export type OfferState = (typeof OFFER_STATES)[number];
export const OFFER_REDEMPTION_STATES = ["reserved", "consumed", "released", "expired"] as const;
export type OfferRedemptionState = (typeof OFFER_REDEMPTION_STATES)[number];

export interface OfferRule {
  readonly services: readonly string[];
  readonly minSubtotal: number;
  readonly minQuantity: number;
  readonly reservationMinutes: number;
}
export interface OfferInput {
  readonly id: string;
  readonly code: string;
  readonly kind: OfferKind;
  readonly amount: number;
  readonly currency: string | null;
  readonly rule: OfferRule;
  readonly starts: number;
  readonly ends: number;
  readonly archivedAt: number | null;
}
export interface OfferBasketLine {
  readonly serviceId: string;
  readonly locationId: string;
  readonly quantity: number;
  readonly unitAmount: number;
}
export interface OfferEvaluationLine extends OfferBasketLine {
  readonly lineTotal: number;
  readonly eligible: boolean;
}
export interface OfferEvaluation {
  readonly offerId: string;
  readonly code: string;
  readonly kind: OfferKind;
  readonly amount: number;
  readonly subtotal: number;
  readonly eligibleSubtotal: number;
  readonly eligibleQuantity: number;
  readonly discount: number;
  readonly currency: string;
  readonly lines: readonly OfferEvaluationLine[];
}
export type OfferEvaluationResult =
  | { readonly ok: true; readonly evaluation: OfferEvaluation; readonly rule: OfferRule }
  | { readonly ok: false; readonly reason: string; readonly rule: OfferRule };

const OFFER_CODE = /^[A-Z0-9][A-Z0-9_-]{2,39}$/;

export function normalizeOfferCode(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  return OFFER_CODE.test(code) ? code : null;
}

export function normalizeOfferRuleInput(
  raw: Record<string, unknown> | undefined,
):
  | { readonly ok: true; readonly rule: OfferRule }
  | { readonly ok: false; readonly message: string } {
  const allowed = new Set(["services", "minSubtotal", "minQuantity", "reservationMinutes"]);
  for (const key of Object.keys(raw ?? {})) {
    if (!allowed.has(key)) return { ok: false, message: `Rule field ${key} is not allowed.` };
  }
  const servicesRaw = raw?.services;
  let services: string[] = [];
  if (servicesRaw !== undefined) {
    if (!Array.isArray(servicesRaw)) return { ok: false, message: "services must be an array." };
    services = [];
    for (const entry of servicesRaw) {
      if (typeof entry !== "string" || entry.trim().length === 0 || entry.length > 120) {
        return { ok: false, message: "services must contain non-empty service IDs." };
      }
      if (!services.includes(entry.trim())) services.push(entry.trim());
    }
    if (services.length > 100) return { ok: false, message: "At most 100 services may be scoped." };
  }
  const intField = (
    key: "minSubtotal" | "minQuantity" | "reservationMinutes",
    fallback: number,
    minimum: number,
    maximum: number,
  ): number | string => {
    const value = raw?.[key];
    if (value === undefined) return fallback;
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < minimum ||
      value > maximum
    ) {
      return `${key} must be an integer between ${minimum} and ${maximum}.`;
    }
    return value;
  };
  const minSubtotal = intField("minSubtotal", 0, 0, 1_000_000_000);
  if (typeof minSubtotal === "string") return { ok: false, message: minSubtotal };
  const minQuantity = intField("minQuantity", 1, 1, 10_000);
  if (typeof minQuantity === "string") return { ok: false, message: minQuantity };
  const reservationMinutes = intField("reservationMinutes", 15, 1, 120);
  if (typeof reservationMinutes === "string") {
    return { ok: false, message: reservationMinutes };
  }
  return {
    ok: true,
    rule: { services, minSubtotal, minQuantity, reservationMinutes },
  };
}

export function offerState(offer: OfferInput, now: number): OfferState {
  if (offer.archivedAt !== null) return "archived";
  if (now < offer.starts) return "scheduled";
  if (now >= offer.ends) return "expired";
  return "active";
}

export function discountPercentHalfUp(subtotal: number, basisPoints: number): number {
  if (!Number.isSafeInteger(subtotal) || subtotal <= 0) return 0;
  if (!Number.isSafeInteger(basisPoints) || basisPoints <= 0) return 0;
  const raw = (BigInt(subtotal) * BigInt(basisPoints) + 5_000n) / 10_000n;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? Math.min(subtotal, value) : subtotal;
}

export function evaluateOfferForBasket(input: {
  readonly offer: OfferInput;
  readonly lines: readonly OfferBasketLine[];
  readonly currency: string;
  readonly now: number;
}): OfferEvaluationResult {
  const rule = input.offer.rule;
  if (input.lines.length === 0) return { ok: false, reason: "empty_basket", rule };
  for (const line of input.lines) {
    if (!Number.isSafeInteger(line.unitAmount) || line.unitAmount < 0 || line.quantity < 1) {
      return { ok: false, reason: "price_unavailable", rule };
    }
  }
  const state = offerState(input.offer, input.now);
  if (state === "archived") return { ok: false, reason: "archived", rule };
  if (state === "scheduled") return { ok: false, reason: "not_started", rule };
  if (state === "expired") return { ok: false, reason: "expired", rule };
  if (input.offer.currency !== null && input.offer.currency !== input.currency) {
    return { ok: false, reason: "currency_mismatch", rule };
  }
  if (input.offer.kind === "fixed" && input.offer.currency === null) {
    return { ok: false, reason: "currency_mismatch", rule };
  }
  const serviceSet = rule.services.length > 0 ? new Set(rule.services) : null;
  const lines: OfferEvaluationLine[] = input.lines.map((line) => ({
    ...line,
    lineTotal: line.unitAmount * line.quantity,
    eligible: serviceSet === null || serviceSet.has(line.serviceId),
  }));
  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const eligibleLines = lines.filter((line) => line.eligible);
  const eligibleSubtotal = eligibleLines.reduce((sum, line) => sum + line.lineTotal, 0);
  const eligibleQuantity = eligibleLines.reduce((sum, line) => sum + line.quantity, 0);
  if (eligibleSubtotal <= 0 || eligibleLines.length === 0) {
    return { ok: false, reason: "no_eligible_items", rule };
  }
  if (eligibleQuantity < rule.minQuantity) {
    return { ok: false, reason: "min_quantity_not_met", rule };
  }
  if (eligibleSubtotal < rule.minSubtotal) {
    return { ok: false, reason: "min_subtotal_not_met", rule };
  }
  let discount = 0;
  if (input.offer.kind === "percent") {
    discount = discountPercentHalfUp(eligibleSubtotal, input.offer.amount);
  } else {
    discount = Math.min(input.offer.amount, eligibleSubtotal);
  }
  if (!Number.isSafeInteger(discount) || discount < 0) discount = 0;
  return {
    ok: true,
    rule,
    evaluation: {
      offerId: input.offer.id,
      code: input.offer.code,
      kind: input.offer.kind,
      amount: input.offer.amount,
      subtotal,
      eligibleSubtotal,
      eligibleQuantity,
      discount,
      currency: input.currency,
      lines,
    },
  };
}

export function selectBestOffer<T extends { readonly id: string; readonly discount: number }>(
  eligible: readonly T[],
): T | null {
  const sorted = [...eligible].sort(
    (left, right) => right.discount - left.discount || left.id.localeCompare(right.id),
  );
  return sorted[0] ?? null;
}
