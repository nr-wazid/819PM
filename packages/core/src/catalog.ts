import { formatHoursMinutes, parseHoursTime } from "./business-hours";

export type CatalogPriceDisplayMode = "fixed" | "starting" | "free" | "quote";

export function formatPriceDisplay(
  pricing: CatalogPriceDisplayMode,
  amount: number | null,
  currency: string | null,
): string {
  if (pricing === "quote") return "Quote";
  if (pricing === "free") return amount === 0 ? "Free" : "Unavailable";
  if (amount === null || currency === null) return "Unavailable";
  const formatted = `${currency} ${(amount / 100).toFixed(2)}`;
  return pricing === "starting" ? `From ${formatted}` : formatted;
}

export type CatalogChargeResolution =
  | {
      readonly kind: "chargeable";
      readonly amountMinor: number;
      readonly currency: string;
    }
  | { readonly kind: "quote_required" }
  | {
      readonly kind: "unpriced";
      readonly reason:
        | "free"
        | "missing_amount"
        | "invalid_amount"
        | "invalid_currency"
        | "non_positive";
    };

export function resolveCatalogChargeSnapshot(input: {
  readonly pricing: CatalogPriceDisplayMode;
  readonly amount: number | null | undefined;
  readonly currency: string | null | undefined;
}): CatalogChargeResolution {
  if (input.pricing === "quote") return { kind: "quote_required" };
  if (input.pricing === "free") return { kind: "unpriced", reason: "free" };
  const rawCurrency = input.currency;
  if (typeof rawCurrency !== "string" || !/^[A-Za-z]{3}$/.test(rawCurrency)) {
    return { kind: "unpriced", reason: "invalid_currency" };
  }
  const amount = input.amount;
  if (amount === null || amount === undefined) {
    return { kind: "unpriced", reason: "missing_amount" };
  }
  if (!Number.isSafeInteger(amount) || amount < 0) {
    return { kind: "unpriced", reason: "invalid_amount" };
  }
  if (amount <= 0) return { kind: "unpriced", reason: "non_positive" };
  return {
    kind: "chargeable",
    amountMinor: amount,
    currency: rawCurrency.toUpperCase(),
  };
}

export type CatalogLinePriceResolution =
  | { readonly ok: true; readonly unitPriceMinor: number }
  | {
      readonly ok: false;
      readonly code: "quote_price_required" | "quote_price_mismatch" | "missing_price";
      readonly message: string;
    };

export function resolveCatalogLineUnitPrice(input: {
  readonly pricing: CatalogPriceDisplayMode;
  readonly offeringAmount: number | null;
  readonly explicitUnitPriceMinor?: number;
}): CatalogLinePriceResolution {
  const explicit = input.explicitUnitPriceMinor;
  if (input.pricing === "quote") {
    if (explicit === undefined) {
      return {
        ok: false,
        code: "quote_price_required",
        message:
          "Quote-priced catalog lines require an explicit unitPriceMinor; zero is never inferred.",
      };
    }
    if (!Number.isSafeInteger(explicit) || explicit < 0) {
      return {
        ok: false,
        code: "quote_price_mismatch",
        message: "Quote-priced catalog line unit prices must be non-negative integers.",
      };
    }
    return { ok: true, unitPriceMinor: explicit };
  }
  const offeringAmount = input.offeringAmount;
  if (
    offeringAmount === null ||
    !Number.isSafeInteger(offeringAmount) ||
    offeringAmount < 0 ||
    (input.pricing === "free" && offeringAmount !== 0)
  ) {
    return {
      ok: false,
      code: "missing_price",
      message: "That catalog service has no valid price at the selected location.",
    };
  }
  if (input.pricing === "fixed") {
    if (explicit !== undefined && explicit !== offeringAmount) {
      return {
        ok: false,
        code: "quote_price_mismatch",
        message: "Fixed catalog lines use the branch offering amount.",
      };
    }
    return { ok: true, unitPriceMinor: offeringAmount };
  }
  if (input.pricing === "free") {
    if (explicit !== undefined && explicit !== 0) {
      return {
        ok: false,
        code: "quote_price_mismatch",
        message: "Free catalog lines must be zero.",
      };
    }
    return { ok: true, unitPriceMinor: 0 };
  }
  if (explicit !== undefined) {
    if (!Number.isSafeInteger(explicit) || explicit < 0) {
      return {
        ok: false,
        code: "quote_price_mismatch",
        message: "Starting-price quote line overrides must be non-negative integers.",
      };
    }
    return { ok: true, unitPriceMinor: explicit };
  }
  return { ok: true, unitPriceMinor: offeringAmount };
}

export interface CatalogAvailabilitySlot {
  readonly start: string;
  readonly end: string;
  readonly startMinute: number;
  readonly endMinute: number;
}

export interface CatalogAvailabilityInterval {
  readonly start: string;
  readonly end: string;
}

export function buildCatalogAvailabilitySlots(input: {
  readonly intervals: readonly CatalogAvailabilityInterval[];
  readonly durationMin: number;
  readonly stepMin?: number;
}): CatalogAvailabilitySlot[] {
  const stepMin = input.stepMin ?? 30;
  if (!Number.isInteger(input.durationMin) || input.durationMin <= 0) return [];
  if (!Number.isInteger(stepMin) || stepMin <= 0 || stepMin > 240) return [];
  const slots: CatalogAvailabilitySlot[] = [];
  for (const interval of input.intervals) {
    const intervalStart = parseHoursTime(interval.start);
    const intervalEnd = parseHoursTime(interval.end);
    if (intervalStart === null || intervalEnd === null || intervalEnd <= intervalStart) continue;
    for (
      let startMinute = intervalStart;
      startMinute + input.durationMin <= intervalEnd;
      startMinute += stepMin
    ) {
      const endMinute = startMinute + input.durationMin;
      slots.push({
        start: formatHoursMinutes(startMinute),
        end: formatHoursMinutes(endMinute),
        startMinute,
        endMinute,
      });
    }
  }
  return slots;
}
