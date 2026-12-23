import { describe, expect, it } from "vitest";
import { bookingWithinBusinessHours } from "../src/business-hours";

const week = Array.from({ length: 7 }, (_, weekday) => ({
  weekday,
  intervals: [{ start: "09:00", end: "17:00" }],
}));
const utc = (date: string, hour: number, minute = 0) => {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1, hour, minute);
};

describe("booking business-hours conflict detection", () => {
  it("detects bookings inside, across and outside open intervals", () => {
    expect(
      bookingWithinBusinessHours({
        startAt: utc("2027-03-01", 10),
        endAt: utc("2027-03-01", 11),
        week,
        exceptions: [],
        zone: "UTC",
      }),
    ).toBe(true);
    expect(
      bookingWithinBusinessHours({
        startAt: utc("2027-03-01", 16, 30),
        endAt: utc("2027-03-01", 17, 30),
        week,
        exceptions: [],
        zone: "UTC",
      }),
    ).toBe(false);
    expect(
      bookingWithinBusinessHours({
        startAt: utc("2027-03-01", 17),
        endAt: utc("2027-03-01", 18),
        week,
        exceptions: [],
        zone: "UTC",
      }),
    ).toBe(false);
    expect(
      bookingWithinBusinessHours({
        startAt: utc("2027-03-01", 10),
        endAt: utc("2027-03-01", 11),
        week,
        exceptions: [{ day: "2027-03-01", intervals: [] }],
        zone: "UTC",
      }),
    ).toBe(false);
  });

  it("handles overnight intervals and date exceptions", () => {
    const overnightWeek = Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      intervals: weekday === 1 ? [{ start: "22:00", end: "02:00" }] : [],
    }));
    expect(
      bookingWithinBusinessHours({
        startAt: utc("2027-03-01", 23),
        endAt: utc("2027-03-02", 1),
        week: overnightWeek,
        exceptions: [],
        zone: "UTC",
      }),
    ).toBe(true);
    expect(
      bookingWithinBusinessHours({
        startAt: utc("2027-03-01", 21),
        endAt: utc("2027-03-01", 23),
        week: overnightWeek,
        exceptions: [],
        zone: "UTC",
      }),
    ).toBe(false);
    expect(
      bookingWithinBusinessHours({
        startAt: utc("2027-03-02", 1),
        endAt: utc("2027-03-02", 3),
        week: overnightWeek,
        exceptions: [],
        zone: "UTC",
      }),
    ).toBe(false);
    expect(
      bookingWithinBusinessHours({
        startAt: utc("2027-03-01", 23),
        endAt: utc("2027-03-02", 0),
        week: overnightWeek,
        exceptions: [],
        zone: "UTC",
      }),
    ).toBe(true);
    expect(
      bookingWithinBusinessHours({
        startAt: utc("2027-03-01", 23),
        endAt: utc("2027-03-02", 1),
        week: overnightWeek,
        exceptions: [{ day: "2027-03-02", intervals: [] }],
        zone: "UTC",
      }),
    ).toBe(false);
  });
});
