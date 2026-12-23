import { describe, expect, it } from "vitest";
import {
  type ExceptionHours,
  effectiveHoursForDate,
  previewBusinessHours,
  validateBusinessHours,
  type WeekDayHours,
} from "../src/index";

function emptyWeek(): WeekDayHours[] {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, intervals: [] }));
}

describe("M13.A business hours rules", () => {
  it("rejects overlapping intervals without accepting the schedule", () => {
    const week = emptyWeek();
    week[1] = {
      weekday: 1,
      intervals: [
        { start: "09:00", end: "12:00" },
        { start: "11:00", end: "13:00" },
      ],
    };
    const result = validateBusinessHours({ week, exceptions: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("overlap");
  });

  it("splits overnight intervals across both local dates", () => {
    const week = emptyWeek();
    week[1] = { weekday: 1, intervals: [{ start: "22:00", end: "02:00" }] };
    const result = validateBusinessHours({ week, exceptions: [] });
    expect(result.ok).toBe(true);
    const monday = effectiveHoursForDate({ date: "2026-01-05", week, exceptions: [] });
    expect(monday.intervals).toEqual([{ start: "22:00", end: "24:00" }]);
    const tuesday = effectiveHoursForDate({ date: "2026-01-06", week, exceptions: [] });
    expect(tuesday.intervals).toEqual([{ start: "00:00", end: "02:00" }]);
  });

  it("lets a date exception replace that day's hours including closure", () => {
    const week = emptyWeek();
    week[1] = { weekday: 1, intervals: [{ start: "09:00", end: "17:00" }] };
    const exceptions: ExceptionHours[] = [{ day: "2026-01-05", intervals: [] }];
    const validation = validateBusinessHours({ week, exceptions });
    expect(validation.ok).toBe(true);
    const monday = effectiveHoursForDate({ date: "2026-01-05", week, exceptions });
    expect(monday.intervals).toEqual([]);
    expect(monday.exceptionApplied).toBe(true);
    expect(monday.closure).toBe(true);
    const preview = previewBusinessHours({
      date: "2026-01-05",
      time: "10:00",
      nowMs: Date.UTC(2026, 0, 5, 10, 0),
      zone: "UTC",
      week,
      exceptions,
      configured: true,
    });
    expect(preview.status).toBe("closed");
    expect(preview.reason).toBe("exception_closure");
    const nextMonday = effectiveHoursForDate({
      date: "2026-01-12",
      week,
      exceptions,
    });
    expect(nextMonday.intervals).toEqual([{ start: "09:00", end: "17:00" }]);
  });

  it("distinguishes closed from not configured and open/preview times", () => {
    const week = emptyWeek();
    const notConfigured = previewBusinessHours({
      date: "2026-01-05",
      time: "10:00",
      nowMs: Date.UTC(2026, 0, 5, 10, 0),
      zone: "UTC",
      week,
      exceptions: [],
      configured: false,
    });
    expect(notConfigured.status).toBe("not_configured");
    expect(notConfigured.reason).toBe("hours_not_configured");
    week[1] = { weekday: 1, intervals: [{ start: "09:00", end: "12:00" }] };
    const open = previewBusinessHours({
      date: "2026-01-05",
      time: "10:00",
      nowMs: Date.UTC(2026, 0, 5, 10, 0),
      zone: "UTC",
      week,
      exceptions: [],
      configured: true,
    });
    expect(open.status).toBe("open");
    expect(open.reason).toBe("within_hours");
    const outside = previewBusinessHours({
      date: "2026-01-05",
      time: "13:00",
      nowMs: Date.UTC(2026, 0, 5, 13, 0),
      zone: "UTC",
      week,
      exceptions: [],
      configured: true,
    });
    expect(outside.status).toBe("closed");
    expect(outside.reason).toBe("outside_hours");
    const tuesday = previewBusinessHours({
      date: "2026-01-06",
      time: "10:00",
      nowMs: Date.UTC(2026, 0, 6, 10, 0),
      zone: "UTC",
      week,
      exceptions: [],
      configured: true,
    });
    expect(tuesday.status).toBe("closed");
    expect(tuesday.reason).toBe("day_closed");
  });
});
