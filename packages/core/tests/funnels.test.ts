import { describe, expect, it } from "vitest";
import {
  evaluateFunnelProgress,
  funnelRateBps,
  normalizeFunnelCorrelation,
  validateFunnelDefinition,
} from "../src/funnels";

const steps = [
  { key: "landing", label: "Landing", kind: "page" as const, source: "/landing" },
  { key: "enquiry", label: "Enquiry", kind: "form_submission" as const, source: "contact" },
  { key: "booking", label: "Booking", kind: "booking" as const, source: "*", optional: true },
  {
    key: "confirmation",
    label: "Confirmation",
    kind: "confirmation" as const,
    source: "*",
    next: [],
  },
];

describe("funnel rules", () => {
  it("validates reachability, cycles, dead ends and goal terminality", () => {
    const valid = validateFunnelDefinition({ steps, goal: "confirmation", inactivityMin: 30 });
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    expect(valid.definition.entryKey).toBe("landing");
    expect(valid.definition.steps[0]?.source).toBe("/landing");
    expect(valid.definition.steps[1]?.next).toEqual(["booking"]);
    const cycle = validateFunnelDefinition({
      steps: [
        { key: "a", label: "A", kind: "page", source: "/a", next: ["b"] },
        { key: "b", label: "B", kind: "page", source: "/b", next: ["a"] },
      ],
      goal: "b",
      inactivityMin: 30,
    });
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) {
      expect(cycle.errors.join(" ")).toContain("cycle");
      expect(cycle.errors.join(" ")).toContain("terminal");
    }
    const deadEnd = validateFunnelDefinition({
      steps: [
        { key: "a", label: "A", kind: "page", source: "/a", next: ["b", "c"] },
        { key: "b", label: "B", kind: "page", source: "/b", next: [] },
        { key: "c", label: "C", kind: "page", source: "/c", next: [] },
      ],
      goal: "c",
      inactivityMin: 30,
    });
    expect(deadEnd.ok).toBe(false);
    if (!deadEnd.ok) expect(deadEnd.errors.join(" ")).toContain("dead end");
    expect(
      validateFunnelDefinition({
        steps: [
          { key: "a", label: "A", kind: "page", source: "/a" },
          { key: "b", label: "B", kind: "form_submission", source: "Bad Key" },
        ],
        goal: "b",
        inactivityMin: 0,
      }).ok,
    ).toBe(false);
  });

  it("advances only on reached path facts, skipping optional steps", () => {
    const validated = validateFunnelDefinition({ steps, goal: "confirmation", inactivityMin: 30 });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(evaluateFunnelProgress(validated.definition, new Set(["landing"])).completed).toBe(
      false,
    );
    expect(
      evaluateFunnelProgress(validated.definition, new Set(["landing", "enquiry"])).completed,
    ).toBe(false);
    const complete = evaluateFunnelProgress(
      validated.definition,
      new Set(["landing", "enquiry", "confirmation"]),
    );
    expect(complete.completed).toBe(true);
    expect(complete.skippedOptional).toEqual(["booking"]);
    expect(complete.onPathReached).toEqual(["landing", "enquiry", "confirmation"]);
    // Later-step facts alone cannot complete without the entry path.
    expect(evaluateFunnelProgress(validated.definition, new Set(["confirmation"])).completed).toBe(
      false,
    );
    expect(
      evaluateFunnelProgress(
        validated.definition,
        new Set(["landing", "enquiry", "booking", "confirmation"]),
      ).completed,
    ).toBe(true);
  });

  it("validates correlations and calculates basis-point rates", () => {
    expect(normalizeFunnelCorrelation(" journey:abc123 ")).toBe("journey:abc123");
    expect(normalizeFunnelCorrelation("short")).toBeNull();
    expect(normalizeFunnelCorrelation("bad correlation value")).toBeNull();
    expect(funnelRateBps(1, 2)).toBe(5000);
    expect(funnelRateBps(1, 3)).toBe(3333);
    expect(funnelRateBps(1, 0)).toBeNull();
  });
});
