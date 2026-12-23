import { addCalendarDays, parseCalendarDate } from "./business-hours";
import { isValidTimeZone } from "./schedule";

export const BOOKING_RECURRENCE_FREQUENCIES = ["daily", "weekly", "monthly"] as const;
export type BookingRecurrenceFrequency = (typeof BOOKING_RECURRENCE_FREQUENCIES)[number];

export interface BookingRecurrenceRule {
  readonly frequency: BookingRecurrenceFrequency;
  readonly interval: number;
  readonly weekdays?: readonly number[];
  readonly anchorDate: string;
  readonly localTime: string;
  readonly count?: number;
  readonly untilDate?: string;
}
export interface BookingRecurrenceOccurrence {
  readonly key: string;
  readonly localDate: string;
  readonly localTime: string;
  readonly instant: number;
  readonly offsetMinutes: number;
  readonly offsetLabel: string;
  readonly ambiguous: boolean;
}
export interface BookingRecurrenceSkipped {
  readonly localDate: string;
  readonly localTime: string;
  readonly reason: "nonexistent_local_time";
}
export interface BookingRecurrenceExpansion {
  readonly occurrences: readonly BookingRecurrenceOccurrence[];
  readonly skipped: readonly BookingRecurrenceSkipped[];
  readonly untilDate: string;
}
export type BookingRecurrenceResult =
  | { readonly ok: true; readonly expansion: BookingRecurrenceExpansion }
  | { readonly ok: false; readonly message: string };

const MAX_OCCURRENCES = 100;
const formatterCache = new Map<string, Intl.DateTimeFormat>();
function formatterFor(zone: string): Intl.DateTimeFormat {
  let formatter = formatterCache.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set(zone, formatter);
  }
  return formatter;
}
interface LocalParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}
function localPartsAt(ms: number, zone: string): LocalParts {
  const parts = formatterFor(zone).formatToParts(new Date(ms));
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  return {
    year: values.year ?? 1970,
    month: values.month ?? 1,
    day: values.day ?? 1,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  };
}
function offsetMinutesAt(ms: number, zone: string): number {
  const parts = localPartsAt(ms, zone);
  const roundedMs = Math.floor(ms / 1000) * 1000;
  const wall = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return Math.round((wall - roundedMs) / 60_000);
}
export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? "-" : "+";
  const absolute = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absolute / 60)).padStart(2, "0");
  const minutes = String(absolute % 60).padStart(2, "0");
  return `${sign}${hours}:${minutes}`;
}
function parseLocalTime(localTime: string): { hour: number; minute: number } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(localTime);
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function resolveBookingLocalTime(
  localDate: string,
  localTime: string,
  zone: string,
): readonly number[] {
  if (!parseCalendarDate(localDate) || !parseLocalTime(localTime) || !isValidTimeZone(zone)) {
    return [];
  }
  const dateParts = parseCalendarDate(localDate);
  const timeParts = parseLocalTime(localTime);
  if (!dateParts || !timeParts) return [];
  const wall = Date.UTC(
    dateParts.year,
    dateParts.month - 1,
    dateParts.day,
    timeParts.hour,
    timeParts.minute,
    0,
  );
  const offsets = new Set<number>();
  for (let delta = -36 * 3_600_000; delta <= 36 * 3_600_000; delta += 3 * 3_600_000) {
    offsets.add(offsetMinutesAt(wall + delta, zone));
  }
  offsets.add(offsetMinutesAt(wall, zone));
  const instants = new Set<number>();
  for (const offset of offsets) {
    let candidate = wall - offset * 60_000;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const parts = localPartsAt(candidate, zone);
      if (
        parts.year === dateParts.year &&
        parts.month === dateParts.month &&
        parts.day === dateParts.day &&
        parts.hour === timeParts.hour &&
        parts.minute === timeParts.minute &&
        parts.second === 0
      ) {
        instants.add(candidate);
        break;
      }
      const next = wall - offsetMinutesAt(candidate, zone) * 60_000;
      if (next === candidate) break;
      candidate = next;
    }
  }
  return [...instants].sort((left, right) => left - right);
}

function addMonthsClamped(date: string, months: number): string {
  const parts = parseCalendarDate(date);
  if (!parts) throw new Error("Invalid anchorDate");
  const totalMonths = parts.year * 12 + (parts.month - 1) + months;
  const year = Math.floor(totalMonths / 12);
  const month = (((totalMonths % 12) + 12) % 12) + 1;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(parts.day, maxDay);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
function weekdayOfDate(date: string): number {
  const parts = parseCalendarDate(date);
  if (!parts) throw new Error("Invalid date");
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

function validateRule(rule: BookingRecurrenceRule, zone: string): string | null {
  if (!isValidTimeZone(zone)) return "A valid time zone is required.";
  if (!BOOKING_RECURRENCE_FREQUENCIES.includes(rule.frequency)) {
    return "Recurrence frequency must be daily, weekly or monthly.";
  }
  if (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 52) {
    return "Recurrence interval must be between 1 and 52.";
  }
  if (!parseCalendarDate(rule.anchorDate)) return "Recurrence anchorDate must be YYYY-MM-DD.";
  if (!parseLocalTime(rule.localTime)) return "Recurrence localTime must be HH:MM.";
  if (rule.count === undefined && rule.untilDate === undefined) {
    return "A finite recurrence requires count or untilDate.";
  }
  if (
    rule.count !== undefined &&
    (!Number.isInteger(rule.count) || rule.count < 1 || rule.count > MAX_OCCURRENCES)
  ) {
    return `Recurrence count must be between 1 and ${MAX_OCCURRENCES}.`;
  }
  if (rule.untilDate !== undefined) {
    if (!parseCalendarDate(rule.untilDate)) return "Recurrence untilDate must be YYYY-MM-DD.";
    if (rule.untilDate < rule.anchorDate)
      return "Recurrence untilDate must not precede anchorDate.";
  }
  if (rule.frequency === "weekly") {
    if (!rule.weekdays || rule.weekdays.length === 0) {
      return "Weekly recurrence requires at least one weekday.";
    }
    const seen = new Set<number>();
    for (const weekday of rule.weekdays) {
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || seen.has(weekday)) {
        return "Weekly weekdays must be unique integers from 0 (Sunday) to 6 (Saturday).";
      }
      seen.add(weekday);
    }
  }
  return null;
}

export function expandBookingRecurrence(
  rule: BookingRecurrenceRule,
  zone: string,
): BookingRecurrenceResult {
  const invalid = validateRule(rule, zone);
  if (invalid) return { ok: false, message: invalid };
  const occurrences: BookingRecurrenceOccurrence[] = [];
  const skipped: BookingRecurrenceSkipped[] = [];
  const countLimit = rule.count;
  const untilDate = rule.untilDate;
  let exceeded = false;
  let processedDates = 0;
  const processDate = (date: string): boolean => {
    if (untilDate !== undefined && date > untilDate) return false;
    if (countLimit !== undefined && processedDates >= countLimit) return false;
    processedDates += 1;
    const instants = resolveBookingLocalTime(date, rule.localTime, zone);
    if (instants.length === 0) {
      skipped.push({
        localDate: date,
        localTime: rule.localTime,
        reason: "nonexistent_local_time",
      });
      return !(countLimit !== undefined && processedDates >= countLimit);
    }
    if (occurrences.length + instants.length > MAX_OCCURRENCES) {
      exceeded = true;
      return false;
    }
    for (const instant of instants) {
      const offsetMinutes = offsetMinutesAt(instant, zone);
      const offsetLabel = formatUtcOffset(offsetMinutes);
      occurrences.push({
        key: `${date}T${rule.localTime}@${offsetLabel}`,
        localDate: date,
        localTime: rule.localTime,
        instant,
        offsetMinutes,
        offsetLabel,
        ambiguous: instants.length > 1,
      });
    }
    return !(countLimit !== undefined && processedDates >= countLimit);
  };

  if (rule.frequency === "daily") {
    for (let step = 0; step < 5000; step += 1) {
      const date = addCalendarDays(rule.anchorDate, step * rule.interval);
      if (!processDate(date)) break;
    }
  } else if (rule.frequency === "weekly") {
    const anchorWeekday = weekdayOfDate(rule.anchorDate);
    const weekStart = addCalendarDays(rule.anchorDate, -anchorWeekday);
    const weekdays = [...new Set(rule.weekdays ?? [])].sort((left, right) => left - right);
    let done = false;
    for (let week = 0; week < 800 && !done; week += 1) {
      for (const weekday of weekdays) {
        const date = addCalendarDays(weekStart, week * rule.interval * 7 + weekday);
        if (date < rule.anchorDate) continue;
        if (!processDate(date)) {
          done = true;
          break;
        }
      }
    }
  } else {
    for (let step = 0; step < 1200; step += 1) {
      const date = addMonthsClamped(rule.anchorDate, step * rule.interval);
      if (!processDate(date)) break;
    }
  }
  if (exceeded) {
    return {
      ok: false,
      message: `Recurrence exceeds ${MAX_OCCURRENCES} occurrences; add count or shorten untilDate.`,
    };
  }
  if (occurrences.length === 0) {
    return { ok: false, message: "Recurrence produced no valid occurrences." };
  }
  occurrences.sort(
    (left, right) => left.instant - right.instant || left.key.localeCompare(right.key),
  );
  const lastDate =
    occurrences.length > 0
      ? occurrences[occurrences.length - 1]!.localDate
      : skipped.length > 0
        ? skipped[skipped.length - 1]!.localDate
        : rule.anchorDate;
  const effectiveUntil =
    untilDate !== undefined && untilDate < lastDate ? lastDate : (untilDate ?? lastDate);
  return {
    ok: true,
    expansion: {
      occurrences,
      skipped,
      untilDate: effectiveUntil,
    },
  };
}
