import { describe, expect, it } from "vitest";
import { buildCatalogAvailabilitySlots } from "../src/index";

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
