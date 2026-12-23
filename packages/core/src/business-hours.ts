import { isValidTimeZone } from "./schedule";

export interface HoursInterval {
  readonly start: string;
  readonly end: string;
}

export interface WeekDayHours {
  readonly weekday: number;
  readonly intervals: readonly HoursInterval[];
}

export interface ExceptionHours {
  readonly day: string;
  readonly intervals: readonly HoursInterval[];
}

export type BusinessHoursErrorCode =
  | "invalid_week"
  | "invalid_date"
  | "invalid_time"
  | "invalid_interval"
  | "overlap"
  | "duplicate_exception"
  | "invalid_zone";

export type BusinessHoursValidationResult =
  | {
      readonly ok: true;
      readonly week: readonly WeekDayHours[];
      readonly exceptions: readonly ExceptionHours[];
    }
  | { readonly ok: false; readonly code: BusinessHoursErrorCode; readonly message: string };

interface DateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseHoursTime(value: string): number | null {
  const match = TIME_PATTERN.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function formatHoursMinutes(minutes: number): string {
  if (minutes === 1440) return "24:00";
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function parseCalendarDate(value: string): DateParts | null {
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day, weekday: check.getUTCDay() };
}

export function addCalendarDays(value: string, days: number): string {
  const parts = parseCalendarDate(value);
  if (!parts) throw new Error("Invalid calendar date");
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return `${String(date.getUTCFullYear()).padStart(4, "0")}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

interface MinuteInterval {
  readonly start: number;
  readonly end: number;
}

function intervalsForWeek(
  week: readonly WeekDayHours[],
): { ok: true; segments: Map<number, MinuteInterval[]> } | { ok: false } {
  const segments = new Map<number, MinuteInterval[]>();
  const add = (weekday: number, start: number, end: number) => {
    const list = segments.get(weekday) ?? [];
    list.push({ start, end });
    segments.set(weekday, list);
  };
  for (const day of week) {
    for (const interval of day.intervals) {
      const start = parseHoursTime(interval.start);
      const end = parseHoursTime(interval.end);
      if (start === null || end === null || start === end) return { ok: false };
      if (end > start) {
        add(day.weekday, start, end);
      } else {
        add(day.weekday, start, 1440);
        add((day.weekday + 1) % 7, 0, end);
      }
    }
  }
  for (const list of segments.values()) {
    list.sort((left, right) => left.start - right.start || left.end - right.end);
    for (let index = 1; index < list.length; index += 1) {
      const previous = list[index - 1]!;
      const current = list[index]!;
      if (current.start < previous.end) return { ok: false };
    }
  }
  return { ok: true, segments };
}

function intervalsForExceptions(
  exceptions: readonly ExceptionHours[],
  seenDays: Set<string>,
): { ok: true } | { ok: false; code: BusinessHoursErrorCode } {
  for (const exception of exceptions) {
    if (!parseCalendarDate(exception.day)) return { ok: false, code: "invalid_date" };
    if (seenDays.has(exception.day)) return { ok: false, code: "duplicate_exception" };
    seenDays.add(exception.day);
    const segments = new Map<string, MinuteInterval[]>();
    const add = (day: string, start: number, end: number) => {
      const list = segments.get(day) ?? [];
      list.push({ start, end });
      segments.set(day, list);
    };
    for (const interval of exception.intervals) {
      const start = parseHoursTime(interval.start);
      const end = parseHoursTime(interval.end);
      if (start === null || end === null || start === end) {
        return { ok: false, code: "invalid_interval" };
      }
      if (end > start) {
        add(exception.day, start, end);
      } else {
        add(exception.day, start, 1440);
        add(addCalendarDays(exception.day, 1), 0, end);
      }
    }
    for (const list of segments.values()) {
      list.sort((left, right) => left.start - right.start || left.end - right.end);
      for (let index = 1; index < list.length; index += 1) {
        if (list[index]!.start < list[index - 1]!.end) {
          return { ok: false, code: "overlap" };
        }
      }
    }
  }
  return { ok: true };
}

export function validateBusinessHours(input: {
  readonly week: readonly WeekDayHours[];
  readonly exceptions: readonly ExceptionHours[];
}): BusinessHoursValidationResult {
  if (input.week.length !== 7) {
    return {
      ok: false,
      code: "invalid_week",
      message: "Week must include weekdays 0 through 6 once.",
    };
  }
  const seenWeekdays = new Set<number>();
  const week: WeekDayHours[] = [];
  for (const day of input.week) {
    if (
      !Number.isInteger(day.weekday) ||
      day.weekday < 0 ||
      day.weekday > 6 ||
      seenWeekdays.has(day.weekday)
    ) {
      return {
        ok: false,
        code: "invalid_week",
        message: "Week must include weekdays 0 through 6 once.",
      };
    }
    seenWeekdays.add(day.weekday);
    week.push(day);
  }
  week.sort((left, right) => left.weekday - right.weekday);
  for (const day of week) {
    for (const interval of day.intervals) {
      const start = parseHoursTime(interval.start);
      const end = parseHoursTime(interval.end);
      if (start === null || end === null) {
        return { ok: false, code: "invalid_time", message: "Times must use 24-hour HH:MM format." };
      }
      if (start === end) {
        return {
          ok: false,
          code: "invalid_interval",
          message: "An interval start and end must differ.",
        };
      }
    }
  }
  const weekly = intervalsForWeek(week);
  if (!weekly.ok) {
    return {
      ok: false,
      code: "overlap",
      message: "Weekly intervals overlap after splitting overnight hours.",
    };
  }
  const exceptions = input.exceptions.map((exception) => ({
    day: exception.day,
    intervals: [...exception.intervals],
  }));
  for (const exception of exceptions) {
    for (const interval of exception.intervals) {
      const start = parseHoursTime(interval.start);
      const end = parseHoursTime(interval.end);
      if (start === null || end === null) {
        return { ok: false, code: "invalid_time", message: "Times must use 24-hour HH:MM format." };
      }
      if (start === end) {
        return {
          ok: false,
          code: "invalid_interval",
          message: "An interval start and end must differ.",
        };
      }
    }
  }
  const exceptionCheck = intervalsForExceptions(exceptions, new Set());
  if (!exceptionCheck.ok) {
    if (exceptionCheck.code === "overlap") {
      return {
        ok: false,
        code: "overlap",
        message: "Exception intervals overlap after splitting overnight hours.",
      };
    }
    if (exceptionCheck.code === "duplicate_exception") {
      return {
        ok: false,
        code: "duplicate_exception",
        message: "A date exception may appear only once.",
      };
    }
    return {
      ok: false,
      code: exceptionCheck.code,
      message: "Exception date or interval is invalid.",
    };
  }
  exceptions.sort((left, right) => left.day.localeCompare(right.day));
  return { ok: true, week, exceptions };
}

export interface EffectiveInterval {
  readonly start: string;
  readonly end: string;
}

export interface EffectiveDateHours {
  readonly date: string;
  readonly weekday: number;
  readonly intervals: readonly EffectiveInterval[];
  readonly exceptionApplied: boolean;
  readonly closure: boolean;
}

function projectedSegments(intervals: readonly HoursInterval[]): MinuteInterval[] {
  const segments: MinuteInterval[] = [];
  for (const interval of intervals) {
    const start = parseHoursTime(interval.start);
    const end = parseHoursTime(interval.end);
    if (start === null || end === null) continue;
    if (end > start) segments.push({ start, end });
    else if (end < start) segments.push({ start, end: 1440 });
  }
  return segments;
}

export function effectiveHoursForDate(input: {
  readonly date: string;
  readonly week: readonly WeekDayHours[];
  readonly exceptions: readonly ExceptionHours[];
}): EffectiveDateHours {
  const dateParts = parseCalendarDate(input.date);
  if (!dateParts) throw new Error("Invalid date");
  const exception = input.exceptions.find((candidate) => candidate.day === input.date);
  if (exception) {
    const segments = projectedSegments(exception.intervals).sort(
      (left, right) => left.start - right.start || left.end - right.end,
    );
    return {
      date: input.date,
      weekday: dateParts.weekday,
      intervals: segments.map((segment) => ({
        start: formatHoursMinutes(segment.start),
        end: formatHoursMinutes(segment.end),
      })),
      exceptionApplied: true,
      closure: exception.intervals.length === 0,
    };
  }
  const weekly = input.week.find((candidate) => candidate.weekday === dateParts.weekday);
  const segments = projectedSegments(weekly?.intervals ?? []);
  const previousDate = addCalendarDays(input.date, -1);
  const previousParts = parseCalendarDate(previousDate);
  const previousException = input.exceptions.find((candidate) => candidate.day === previousDate);
  const previousWeekly = input.week.find(
    (candidate) => candidate.weekday === (previousParts?.weekday ?? 0),
  );
  const previousIntervals = previousException?.intervals ?? previousWeekly?.intervals ?? [];
  for (const interval of previousIntervals) {
    const start = parseHoursTime(interval.start);
    const end = parseHoursTime(interval.end);
    if (start === null || end === null) continue;
    if (end < start) segments.push({ start: 0, end });
  }
  segments.sort((left, right) => left.start - right.start || left.end - right.end);
  return {
    date: input.date,
    weekday: dateParts.weekday,
    intervals: segments.map((segment) => ({
      start: formatHoursMinutes(segment.start),
      end: formatHoursMinutes(segment.end),
    })),
    exceptionApplied: false,
    closure: false,
  };
}

export function projectHoursRange(input: {
  readonly from: string;
  readonly days: number;
  readonly week: readonly WeekDayHours[];
  readonly exceptions: readonly ExceptionHours[];
}): EffectiveDateHours[] {
  const days: EffectiveDateHours[] = [];
  for (let offset = 0; offset < input.days; offset += 1) {
    days.push(
      effectiveHoursForDate({
        date: addCalendarDays(input.from, offset),
        week: input.week,
        exceptions: input.exceptions,
      }),
    );
  }
  return days;
}

export function localCalendarNow(nowMs: number, zone: string): { date: string; time: string } {
  if (!isValidTimeZone(zone)) throw new Error("Invalid time zone");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(nowMs));
  const values: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = part.value;
  }
  const hour = values.hour === "24" ? "00" : (values.hour ?? "00");
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${hour}:${values.minute}`,
  };
}

export type BusinessHoursPreviewStatus = "open" | "closed" | "not_configured";
export type BusinessHoursPreviewReason =
  "within_hours" | "outside_hours" | "exception_closure" | "day_closed" | "hours_not_configured";

export interface BusinessHoursPreview {
  readonly date: string;
  readonly time: string;
  readonly status: BusinessHoursPreviewStatus;
  readonly reason: BusinessHoursPreviewReason;
  readonly intervals: readonly EffectiveInterval[];
  readonly exceptionApplied: boolean;
}

export function previewBusinessHours(input: {
  readonly date?: string;
  readonly time?: string;
  readonly nowMs: number;
  readonly zone: string;
  readonly week: readonly WeekDayHours[];
  readonly exceptions: readonly ExceptionHours[];
  readonly configured: boolean;
}): BusinessHoursPreview {
  if (!isValidTimeZone(input.zone)) throw new Error("Invalid time zone");
  const now = localCalendarNow(input.nowMs, input.zone);
  const date = input.date ?? now.date;
  const time = input.time ?? now.time;
  if (!parseCalendarDate(date)) throw new Error("Invalid date");
  const minutes = parseHoursTime(time);
  if (minutes === null) throw new Error("Invalid time");
  const day = effectiveHoursForDate({ date, week: input.week, exceptions: input.exceptions });
  const intervals = day.intervals;
  const open = intervals.some((interval) => {
    const start = parseHoursTime(interval.start);
    const end = interval.end === "24:00" ? 1440 : parseHoursTime(interval.end);
    return start !== null && end !== null && minutes >= start && minutes < end;
  });
  if (!input.configured) {
    return {
      date,
      time,
      status: "not_configured",
      reason: "hours_not_configured",
      intervals,
      exceptionApplied: day.exceptionApplied,
    };
  }
  if (open) {
    return {
      date,
      time,
      status: "open",
      reason: "within_hours",
      intervals,
      exceptionApplied: day.exceptionApplied,
    };
  }
  const reason: BusinessHoursPreviewReason = day.exceptionApplied
    ? "exception_closure"
    : intervals.length === 0
      ? "day_closed"
      : "outside_hours";
  return {
    date,
    time,
    status: "closed",
    reason,
    intervals,
    exceptionApplied: day.exceptionApplied,
  };
}

export function bookingWithinBusinessHours(input: {
  readonly startAt: number;
  readonly endAt: number;
  readonly week: readonly WeekDayHours[];
  readonly exceptions: readonly ExceptionHours[];
  readonly zone: string;
}): boolean {
  if (!isValidTimeZone(input.zone) || input.endAt <= input.startAt) return false;
  const startLocal = localCalendarNow(input.startAt, input.zone);
  const endLocal = localCalendarNow(input.endAt, input.zone);
  const parseBoundary = (value: string): number | null =>
    value === "24:00" ? 1440 : parseHoursTime(value);
  const startMinute = parseHoursTime(startLocal.time);
  const endMinute = parseHoursTime(endLocal.time);
  if (startMinute === null || endMinute === null) return false;
  const startIntervals = effectiveHoursForDate({
    date: startLocal.date,
    week: input.week,
    exceptions: input.exceptions,
  }).intervals;
  if (startLocal.date === endLocal.date) {
    return startIntervals.some((interval) => {
      const from = parseBoundary(interval.start);
      const to = parseBoundary(interval.end);
      return (
        from !== null &&
        to !== null &&
        startMinute < to &&
        endMinute <= to &&
        startMinute >= from &&
        endMinute >= from
      );
    });
  }
  const startParts = parseCalendarDate(startLocal.date);
  const endParts = parseCalendarDate(endLocal.date);
  if (!startParts || !endParts) return false;
  const startDay = Date.UTC(startParts.year, startParts.month - 1, startParts.day);
  const endDay = Date.UTC(endParts.year, endParts.month - 1, endParts.day);
  if (endDay - startDay !== 86_400_000) return false;
  const startsOpen = startIntervals.some((interval) => {
    const from = parseBoundary(interval.start);
    const to = parseBoundary(interval.end);
    return from !== null && to === 1440 && startMinute >= from && startMinute < 1440;
  });
  if (!startsOpen) return false;
  if (endMinute === 0) return true;
  const endIntervals = effectiveHoursForDate({
    date: endLocal.date,
    week: input.week,
    exceptions: input.exceptions,
  }).intervals;
  return endIntervals.some((interval) => {
    const from = parseBoundary(interval.start);
    const to = parseBoundary(interval.end);
    return from === 0 && to !== null && endMinute > 0 && endMinute <= to;
  });
}
