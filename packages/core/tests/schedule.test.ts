import { describe, expect, it } from "vitest";
import { isValidTimeZone, nextScheduleOccurrence, SCHEDULE_CATCH_UP_POLICIES } from "../src/index";

describe("M55.B schedule occurrence rules", () => {
  it("validates named time zones", () => {
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
  });

  it("preserves interval cadence across missed occurrences", () => {
    const anchor = 1_000_000;
    expect(nextScheduleOccurrence({ type: "interval", everyMs: 60_000 }, "UTC", anchor)).toBe(
      anchor + 60_000,
    );
    expect(
      nextScheduleOccurrence(
        { type: "interval", everyMs: 60_000 },
        "UTC",
        anchor + 180_000,
        anchor,
      ),
    ).toBe(anchor + 240_000);
    expect(
      nextScheduleOccurrence(
        { type: "interval", everyMs: 60_000 },
        "UTC",
        anchor + 179_999,
        anchor,
      ),
    ).toBe(anchor + 180_000);
  });

  it("computes daily wall-clock occurrences in a named zone", () => {
    const after = Date.UTC(2026, 0, 15, 12, 0, 0); // 07:00 in New York (EST)
    const next = nextScheduleOccurrence(
      { type: "daily", hour: 9, minute: 30 },
      "America/New_York",
      after,
    );
    expect(next).toBe(Date.UTC(2026, 0, 15, 14, 30, 0));
    const nextDay = nextScheduleOccurrence(
      { type: "daily", hour: 9, minute: 30 },
      "America/New_York",
      next,
    );
    expect(nextDay).toBe(Date.UTC(2026, 0, 16, 14, 30, 0));
  });

  it("rejects invalid rules", () => {
    expect(() => nextScheduleOccurrence({ type: "interval", everyMs: 0 }, "UTC", 1000)).toThrow();
    expect(() =>
      nextScheduleOccurrence({ type: "daily", hour: 24, minute: 0 }, "UTC", 1000),
    ).toThrow();
    expect(() =>
      nextScheduleOccurrence({ type: "interval", everyMs: 1000 }, "Bad/Zone", 1000),
    ).toThrow();
    expect(SCHEDULE_CATCH_UP_POLICIES).toEqual(["skip", "run_once"]);
  });
});
