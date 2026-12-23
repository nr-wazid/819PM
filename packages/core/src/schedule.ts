export const SCHEDULE_CATCH_UP_POLICIES = ["skip", "run_once"] as const;
export type ScheduleCatchUpPolicy = (typeof SCHEDULE_CATCH_UP_POLICIES)[number];

export type ScheduleRule =
  | { readonly type: "interval"; readonly everyMs: number }
  | { readonly type: "daily"; readonly hour: number; readonly minute: number };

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

export function isValidTimeZone(zone: string): boolean {
  if (zone.trim().length === 0 || zone.length > 80) return false;
  try {
    formatterFor(zone).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

interface LocalParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

function localParts(ms: number, zone: string): LocalParts {
  const parts = formatterFor(zone).formatToParts(new Date(ms));
  const values: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  const year = values.year ?? 1970;
  const month = values.month ?? 1;
  const day = values.day ?? 1;
  const hour = values.hour ?? 0;
  const minute = values.minute ?? 0;
  const second = values.second ?? 0;
  return { year, month, day, hour, minute, second };
}

function localDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  zone: string,
): number {
  const target = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = target;
  for (let index = 0; index < 5; index += 1) {
    const parts = localParts(guess, zone);
    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const offset = asUtc - Math.floor(guess / 1000) * 1000;
    const next = target - offset;
    if (next === guess) return guess;
    guess = next;
  }
  return guess;
}

export function zonedDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  zone: string,
): number {
  return localDateTimeToUtc(year, month, day, hour, minute, zone);
}

function nextDailyOccurrence(hour: number, minute: number, zone: string, afterMs: number): number {
  const start = localParts(afterMs, zone);
  let year = start.year;
  let month = start.month;
  let day = start.day;
  for (let step = 0; step < 3700; step += 1) {
    const candidate = localDateTimeToUtc(year, month, day, hour, minute, zone);
    if (candidate > afterMs) return candidate;
    const nextDate = new Date(Date.UTC(year, month - 1, day + 1));
    year = nextDate.getUTCFullYear();
    month = nextDate.getUTCMonth() + 1;
    day = nextDate.getUTCDate();
  }
  throw new Error("Unable to compute next daily schedule occurrence");
}

/**
 * Computes the next occurrence strictly after `afterMs`.
 * Interval rules preserve cadence from `anchorMs` (the previous `nextAt` or
 * creation time); daily rules resolve wall-clock time in the named zone.
 */
export function nextScheduleOccurrence(
  rule: ScheduleRule,
  zone: string,
  afterMs: number,
  anchorMs: number = afterMs,
): number {
  if (!Number.isSafeInteger(afterMs) || afterMs < 0) {
    throw new Error("afterMs must be a non-negative safe integer");
  }
  if (!isValidTimeZone(zone)) {
    throw new Error("Invalid time zone");
  }
  if (rule.type === "interval") {
    if (!Number.isSafeInteger(rule.everyMs) || rule.everyMs < 1) {
      throw new Error("Interval schedule everyMs must be a positive safe integer");
    }
    const anchor = Number.isSafeInteger(anchorMs) && anchorMs >= 0 ? anchorMs : afterMs;
    const elapsed = afterMs - anchor;
    const steps = elapsed >= 0 ? Math.floor(elapsed / rule.everyMs) + 1 : 1;
    return anchor + steps * rule.everyMs;
  }
  if (
    !Number.isInteger(rule.hour) ||
    rule.hour < 0 ||
    rule.hour > 23 ||
    !Number.isInteger(rule.minute) ||
    rule.minute < 0 ||
    rule.minute > 59
  ) {
    throw new Error("Daily schedule requires hour 0-23 and minute 0-59");
  }
  return nextDailyOccurrence(rule.hour, rule.minute, zone, afterMs);
}
