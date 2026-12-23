import { describe, expect, test } from "vitest";
import {
  expandBookingRecurrence,
  formatUtcOffset,
  resolveBookingLocalTime,
} from "../src/booking-recurrence";

describe("booking recurrence expansion", () => {
  test("spring-forward nonexistent local time is skipped while count still counts the date", () => {
    const expanded = expandBookingRecurrence(
      {
        frequency: "daily",
        interval: 1,
        anchorDate: "2027-03-13",
        localTime: "02:30",
        count: 3,
      },
      "America/New_York",
    );
    expect(expanded.ok).toBe(true);
    if (!expanded.ok) return;
    expect(expanded.expansion.occurrences.map((entry) => entry.localDate)).toEqual([
      "2027-03-13",
      "2027-03-15",
    ]);
    expect(expanded.expansion.occurrences.map((entry) => entry.offsetLabel)).toEqual([
      "-05:00",
      "-04:00",
    ]);
    expect(expanded.expansion.skipped).toEqual([
      { localDate: "2027-03-14", localTime: "02:30", reason: "nonexistent_local_time" },
    ]);
  });

  test("fall-back repeated local hour yields two distinct instants with offsets", () => {
    const expanded = expandBookingRecurrence(
      {
        frequency: "daily",
        interval: 1,
        anchorDate: "2027-11-06",
        localTime: "01:30",
        count: 2,
      },
      "America/New_York",
    );
    expect(expanded.ok).toBe(true);
    if (!expanded.ok) return;
    const repeated = expanded.expansion.occurrences.filter(
      (entry) => entry.localDate === "2027-11-07",
    );
    expect(repeated).toHaveLength(2);
    expect(repeated[0]?.instant).toBe(Date.UTC(2027, 10, 7, 5, 30));
    expect(repeated[0]?.offsetLabel).toBe("-04:00");
    expect(repeated[0]?.ambiguous).toBe(true);
    expect(repeated[1]?.instant).toBe(Date.UTC(2027, 10, 7, 6, 30));
    expect(repeated[1]?.offsetLabel).toBe("-05:00");
    expect(repeated[1]?.ambiguous).toBe(true);
    expect(new Set(repeated.map((entry) => entry.key)).size).toBe(2);
  });

  test("weekly and monthly finite rules respect weekdays and clamp month days", () => {
    const weekly = expandBookingRecurrence(
      {
        frequency: "weekly",
        interval: 1,
        weekdays: [1, 3],
        anchorDate: "2027-03-15",
        localTime: "10:00",
        count: 4,
      },
      "UTC",
    );
    expect(weekly.ok).toBe(true);
    if (weekly.ok) {
      expect(weekly.expansion.occurrences).toHaveLength(4);
      for (const occurrence of weekly.expansion.occurrences) {
        const day = new Date(`${occurrence.localDate}T00:00:00Z`).getUTCDay();
        expect([1, 3]).toContain(day);
      }
    }
    const monthly = expandBookingRecurrence(
      {
        frequency: "monthly",
        interval: 1,
        anchorDate: "2024-01-31",
        localTime: "09:00",
        count: 3,
      },
      "UTC",
    );
    expect(monthly.ok).toBe(true);
    if (monthly.ok) {
      expect(monthly.expansion.occurrences.map((entry) => entry.localDate)).toEqual([
        "2024-01-31",
        "2024-02-29",
        "2024-03-31",
      ]);
    }
  });

  test("finite rules and local time resolution validate inputs", () => {
    expect(
      expandBookingRecurrence(
        {
          frequency: "daily",
          interval: 1,
          anchorDate: "2027-03-13",
          localTime: "02:30",
        },
        "America/New_York",
      ),
    ).toEqual({ ok: false, message: "A finite recurrence requires count or untilDate." });
    expect(
      expandBookingRecurrence(
        {
          frequency: "weekly",
          interval: 1,
          anchorDate: "2027-03-13",
          localTime: "02:30",
          count: 2,
        },
        "America/New_York",
      ),
    ).toEqual({ ok: false, message: "Weekly recurrence requires at least one weekday." });
    expect(resolveBookingLocalTime("2027-03-14", "02:30", "America/New_York")).toEqual([]);
    expect(resolveBookingLocalTime("2027-11-07", "01:30", "America/New_York")).toHaveLength(2);
    expect(formatUtcOffset(-300)).toBe("-05:00");
    expect(formatUtcOffset(330)).toBe("+05:30");
  });
});
