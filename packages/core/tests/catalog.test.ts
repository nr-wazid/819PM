import { describe, expect, it } from "vitest";
import {
  buildCatalogAvailabilitySlots,
  formatPriceDisplay,
  resolveCatalogChargeSnapshot,
  resolveCatalogLineUnitPrice,
} from "../src/index";

describe("M14.B catalog availability slots", () => {
  it("removes the final slot when a selected extra extends duration past closing", () => {
    const base = buildCatalogAvailabilitySlots({
      intervals: [{ start: "09:00", end: "11:30" }],
      durationMin: 60,
      stepMin: 30,
    });
    const withExtra = buildCatalogAvailabilitySlots({
      intervals: [{ start: "09:00", end: "11:30" }],
      durationMin: 75,
      stepMin: 30,
    });
    expect(base.map((slot) => slot.start)).toEqual(["09:00", "09:30", "10:00", "10:30"]);
    expect(withExtra.map((slot) => slot.start)).toEqual(["09:00", "09:30", "10:00"]);
    expect(base.at(-1)).toEqual({
      start: "10:30",
      end: "11:30",
      startMinute: 630,
      endMinute: 690,
    });
    expect(withExtra.at(-1)?.end).toBe("11:15");
  });

  it("handles multiple intervals, closures and invalid durations safely", () => {
    expect(
      buildCatalogAvailabilitySlots({
        intervals: [
          { start: "09:00", end: "10:00" },
          { start: "13:00", end: "15:00" },
        ],
        durationMin: 45,
        stepMin: 30,
      }).map((slot) => slot.start),
    ).toEqual(["09:00", "13:00", "13:30", "14:00"]);
    expect(buildCatalogAvailabilitySlots({ intervals: [], durationMin: 30, stepMin: 30 })).toEqual(
      [],
    );
    expect(
      buildCatalogAvailabilitySlots({
        intervals: [{ start: "09:00", end: "10:00" }],
        durationMin: 0,
        stepMin: 30,
      }),
    ).toEqual([]);
    expect(
      buildCatalogAvailabilitySlots({
        intervals: [{ start: "09:00", end: "10:00" }],
        durationMin: 30,
        stepMin: 0,
      }),
    ).toEqual([]);
  });
});

describe("M14.C catalog pricing mode rules", () => {
  it("resolves chargeable snapshots only for explicit positive fixed/starting prices", () => {
    expect(
      resolveCatalogChargeSnapshot({ pricing: "fixed", amount: 5000, currency: "usd" }),
    ).toEqual({ kind: "chargeable", amountMinor: 5000, currency: "USD" });
    expect(
      resolveCatalogChargeSnapshot({ pricing: "starting", amount: 4500, currency: "USD" }),
    ).toEqual({ kind: "chargeable", amountMinor: 4500, currency: "USD" });
    expect(
      resolveCatalogChargeSnapshot({ pricing: "quote", amount: null, currency: "USD" }),
    ).toEqual({ kind: "quote_required" });
    expect(
      resolveCatalogChargeSnapshot({ pricing: "quote", amount: 5000, currency: "USD" }),
    ).toEqual({ kind: "quote_required" });
    expect(resolveCatalogChargeSnapshot({ pricing: "free", amount: 0, currency: "USD" })).toEqual({
      kind: "unpriced",
      reason: "free",
    });
    expect(resolveCatalogChargeSnapshot({ pricing: "fixed", amount: 0, currency: "USD" })).toEqual({
      kind: "unpriced",
      reason: "non_positive",
    });
    expect(
      resolveCatalogChargeSnapshot({ pricing: "fixed", amount: null, currency: "USD" }),
    ).toEqual({ kind: "unpriced", reason: "missing_amount" });
    expect(
      resolveCatalogChargeSnapshot({ pricing: "fixed", amount: 5000, currency: "US" }),
    ).toEqual({ kind: "unpriced", reason: "invalid_currency" });
  });

  it("resolves catalog quote lines by pricing mode without inferring zero", () => {
    expect(resolveCatalogLineUnitPrice({ pricing: "quote", offeringAmount: null })).toEqual({
      ok: false,
      code: "quote_price_required",
      message:
        "Quote-priced catalog lines require an explicit unitPriceMinor; zero is never inferred.",
    });
    expect(
      resolveCatalogLineUnitPrice({
        pricing: "quote",
        offeringAmount: null,
        explicitUnitPriceMinor: 12500,
      }),
    ).toEqual({ ok: true, unitPriceMinor: 12500 });
    expect(resolveCatalogLineUnitPrice({ pricing: "fixed", offeringAmount: 5000 })).toEqual({
      ok: true,
      unitPriceMinor: 5000,
    });
    expect(
      resolveCatalogLineUnitPrice({
        pricing: "fixed",
        offeringAmount: 5000,
        explicitUnitPriceMinor: 6000,
      }),
    ).toMatchObject({ ok: false, code: "quote_price_mismatch" });
    expect(resolveCatalogLineUnitPrice({ pricing: "free", offeringAmount: 0 })).toEqual({
      ok: true,
      unitPriceMinor: 0,
    });
    expect(resolveCatalogLineUnitPrice({ pricing: "free", offeringAmount: null })).toMatchObject({
      ok: false,
      code: "missing_price",
    });
    expect(resolveCatalogLineUnitPrice({ pricing: "starting", offeringAmount: 4500 })).toEqual({
      ok: true,
      unitPriceMinor: 4500,
    });
    expect(
      resolveCatalogLineUnitPrice({
        pricing: "starting",
        offeringAmount: 4500,
        explicitUnitPriceMinor: 5500,
      }),
    ).toEqual({ ok: true, unitPriceMinor: 5500 });
  });

  it("never displays free or fixed prices from a missing amount", () => {
    expect(formatPriceDisplay("free", 0, "USD")).toBe("Free");
    expect(formatPriceDisplay("free", null, "USD")).toBe("Unavailable");
    expect(formatPriceDisplay("quote", null, "USD")).toBe("Quote");
    expect(formatPriceDisplay("starting", 4500, "USD")).toBe("From USD 45.00");
    expect(formatPriceDisplay("fixed", null, "USD")).toBe("Unavailable");
  });
});
