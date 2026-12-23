import { describe, expect, it } from "vitest";
import {
  conversionWithinWindow,
  experimentBucket,
  experimentRateBps,
  experimentWindowActive,
  selectExperimentVariant,
  validateExperimentWeights,
} from "../src/experiments";

const variants = [
  { key: "control", label: "Control", content: { title: "Control" } },
  { key: "variant_b", label: "Variant B", content: { title: "Variant B" } },
];
const weights = [
  { key: "control", weightBps: 5000 },
  { key: "variant_b", weightBps: 5000 },
];

describe("experiment rules", () => {
  it("validates full variant weight coverage summing to 10000", () => {
    expect(validateExperimentWeights(variants, weights)).toEqual({ ok: true, weights });
    expect(
      validateExperimentWeights(variants, [
        { key: "control", weightBps: 5000 },
        { key: "variant_b", weightBps: 4999 },
      ]),
    ).toEqual({ ok: false, message: "Variant weights must total exactly 10000 basis points." });
    expect(
      validateExperimentWeights(variants, [{ key: "control", weightBps: 10_000 }]),
    ).toMatchObject({ ok: false });
    expect(
      validateExperimentWeights(variants, [
        { key: "control", weightBps: 10_000 },
        { key: "unknown", weightBps: 0 },
      ]),
    ).toMatchObject({ ok: false });
  });

  it("assigns deterministic buckets and respects zero weights", () => {
    const bucket = experimentBucket("exp-1", "visitor:abc");
    expect(bucket).toBeGreaterThanOrEqual(0);
    expect(bucket).toBeLessThan(10_000);
    expect(experimentBucket("exp-1", "visitor:abc")).toBe(bucket);
    expect(
      selectExperimentVariant({
        experimentId: "exp-1",
        subjectKey: "visitor:abc",
        variants,
        weights: [
          { key: "control", weightBps: 10_000 },
          { key: "variant_b", weightBps: 0 },
        ],
        controlKey: "control",
      }).key,
    ).toBe("control");
    const seen = new Set<string>();
    for (let index = 0; index < 100; index += 1) {
      seen.add(
        selectExperimentVariant({
          experimentId: "exp-1",
          subjectKey: `visitor:${index}`,
          variants,
          weights,
          controlKey: "control",
        }).key,
      );
    }
    expect(seen.size).toBe(2);
  });

  it("checks experiment windows, conversion windows and rates", () => {
    const running = { state: "running" as const, startAt: 1000, endAt: 2000 };
    expect(experimentWindowActive(running, 999)).toBe(false);
    expect(experimentWindowActive(running, 1000)).toBe(true);
    expect(experimentWindowActive(running, 1999)).toBe(true);
    expect(experimentWindowActive(running, 2000)).toBe(false);
    expect(experimentWindowActive({ ...running, state: "draft" }, 1500)).toBe(false);
    expect(conversionWithinWindow({ exposedAt: 1000, conversionWindowMs: 500, now: 1500 })).toEqual(
      { ok: true },
    );
    expect(conversionWithinWindow({ exposedAt: 1000, conversionWindowMs: 500, now: 1501 })).toEqual(
      { ok: false, reason: "window_expired" },
    );
    expect(conversionWithinWindow({ exposedAt: null, conversionWindowMs: 500, now: 1000 })).toEqual(
      { ok: false, reason: "not_exposed" },
    );
    expect(experimentRateBps(1, 3)).toBe(3333);
    expect(experimentRateBps(1, 0)).toBeNull();
  });
});
