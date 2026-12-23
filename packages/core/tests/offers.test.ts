import { describe, expect, it } from "vitest";
import {
  discountPercentHalfUp,
  evaluateOfferForBasket,
  normalizeOfferCode,
  normalizeOfferRuleInput,
  offerState,
  selectBestOffer,
} from "../src/offers";

const baseRule = { services: [], minSubtotal: 0, minQuantity: 1, reservationMinutes: 15 };
const offer = {
  id: "offer-1",
  code: "SAVE125",
  kind: "percent" as const,
  amount: 1250,
  currency: null,
  rule: baseRule,
  starts: 1000,
  ends: 2000,
  archivedAt: null,
};
const lines = [{ serviceId: "svc", locationId: "loc", quantity: 1, unitAmount: 999 }];

describe("offer rules", () => {
  it("rounds percent discounts half-up with a zero floor", () => {
    expect(discountPercentHalfUp(999, 1250)).toBe(125);
    expect(discountPercentHalfUp(1000, 1250)).toBe(125);
    expect(discountPercentHalfUp(0, 1250)).toBe(0);
    expect(discountPercentHalfUp(1, 1)).toBe(0);
  });

  it("normalizes codes and rules and checks states", () => {
    expect(normalizeOfferCode(" save_125 ")).toBe("SAVE_125");
    expect(normalizeOfferCode("bad code!")).toBeNull();
    expect(normalizeOfferRuleInput({ services: [" a ", "a"], reservationMinutes: 10 })).toEqual({
      ok: true,
      rule: { services: ["a"], minSubtotal: 0, minQuantity: 1, reservationMinutes: 10 },
    });
    expect(normalizeOfferRuleInput({ extra: true }).ok).toBe(false);
    expect(normalizeOfferRuleInput({ reservationMinutes: 0 }).ok).toBe(false);
    expect(offerState(offer, 500)).toBe("scheduled");
    expect(offerState(offer, 1000)).toBe("active");
    expect(offerState(offer, 2000)).toBe("expired");
    expect(offerState({ ...offer, archivedAt: 1500 }, 1500)).toBe("archived");
  });

  it("applies service scope, minimum spend, quantity, currency and fixed caps", () => {
    expect(evaluateOfferForBasket({ offer, lines, currency: "USD", now: 1500 })).toMatchObject({
      ok: true,
      evaluation: { discount: 125, eligibleSubtotal: 999, currency: "USD" },
    });
    expect(
      evaluateOfferForBasket({
        offer: { ...offer, rule: { ...baseRule, services: ["other"] } },
        lines,
        currency: "USD",
        now: 1500,
      }),
    ).toMatchObject({ ok: false, reason: "no_eligible_items" });
    expect(
      evaluateOfferForBasket({
        offer: { ...offer, rule: { ...baseRule, minSubtotal: 1000 } },
        lines,
        currency: "USD",
        now: 1500,
      }),
    ).toMatchObject({ ok: false, reason: "min_subtotal_not_met" });
    expect(
      evaluateOfferForBasket({
        offer: { ...offer, rule: { ...baseRule, minQuantity: 2 } },
        lines,
        currency: "USD",
        now: 1500,
      }),
    ).toMatchObject({ ok: false, reason: "min_quantity_not_met" });
    expect(
      evaluateOfferForBasket({
        offer: { ...offer, currency: "EUR" },
        lines,
        currency: "USD",
        now: 1500,
      }),
    ).toMatchObject({ ok: false, reason: "currency_mismatch" });
    expect(
      evaluateOfferForBasket({
        offer: { ...offer, kind: "fixed", amount: 5000, currency: "USD" },
        lines,
        currency: "USD",
        now: 1500,
      }),
    ).toMatchObject({ ok: true, evaluation: { discount: 999 } });
    expect(
      evaluateOfferForBasket({
        offer: { ...offer, currency: null, kind: "fixed" },
        lines,
        currency: "USD",
        now: 1500,
      }),
    ).toMatchObject({ ok: false, reason: "currency_mismatch" });
  });

  it("selects one best offer by discount then id", () => {
    expect(
      selectBestOffer([
        { id: "b", discount: 100 },
        { id: "a", discount: 100 },
        { id: "c", discount: 50 },
      ]),
    ).toEqual({ id: "a", discount: 100 });
    expect(selectBestOffer([])).toBeNull();
  });
});
