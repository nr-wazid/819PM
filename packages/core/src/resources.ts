import {
  addCalendarDays,
  type ExceptionHours,
  effectiveHoursForDate,
  localCalendarNow,
  parseCalendarDate,
  parseHoursTime,
  type WeekDayHours,
} from "./business-hours";
import { isValidTimeZone, zonedDateTimeToUtc } from "./schedule";

export const RESOURCE_KINDS = ["staff", "room", "chair", "equipment"] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export interface ShiftBreak {
  readonly start: string;
  readonly end: string;
}

export interface ShiftRule {
  readonly weekdays: readonly number[];
  readonly start: string;
  readonly end: string;
  readonly effectiveFrom: string;
  readonly effectiveTo?: string | null;
  readonly breaks?: readonly ShiftBreak[];
}

export type ShiftRuleValidation =
  | { readonly ok: true; readonly rule: ShiftRule; readonly weekdays: number[] }
  | { readonly ok: false; readonly message: string };

function parseMinutesStrict(value: string): number | null {
  return parseHoursTime(value);
}

function parseHoursMinutesLoose(value: string): number | null {
  if (value === "24:00") return 1440;
  return parseHoursTime(value);
}

export function validateShiftRule(input: ShiftRule): ShiftRuleValidation {
  if (!Array.isArray(input.weekdays) || input.weekdays.length === 0) {
    return { ok: false, message: "Shift rule requires at least one weekday." };
  }
  const weekdays = new Set<number>();
  for (const weekday of input.weekdays) {
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      return { ok: false, message: "Shift weekdays must be integers 0 through 6." };
    }
    weekdays.add(weekday);
  }
  const sortedWeekdays = [...weekdays].sort((left, right) => left - right);
  const start = parseMinutesStrict(input.start);
  const end = parseMinutesStrict(input.end);
  if (start === null || end === null) {
    return { ok: false, message: "Shift start and end must use HH:MM." };
  }
  if (end <= start) {
    return { ok: false, message: "Shift end must be later than shift start on the same day." };
  }
  const fromParts = parseCalendarDate(input.effectiveFrom);
  if (!fromParts) return { ok: false, message: "Shift effectiveFrom must be a calendar date." };
  if (input.effectiveTo !== undefined && input.effectiveTo !== null) {
    const toParts = parseCalendarDate(input.effectiveTo);
    if (!toParts) return { ok: false, message: "Shift effectiveTo must be a calendar date." };
    if (input.effectiveTo < input.effectiveFrom) {
      return { ok: false, message: "Shift effectiveTo must not precede effectiveFrom." };
    }
  }
  const rawBreaks = input.breaks ?? [];
  if (rawBreaks.length > 10)
    return { ok: false, message: "At most 10 breaks are allowed per shift." };
  const breaks: ShiftBreak[] = [];
  for (const item of rawBreaks) {
    const breakStart = parseMinutesStrict(item.start);
    const breakEnd = parseMinutesStrict(item.end);
    if (breakStart === null || breakEnd === null || breakEnd <= breakStart) {
      return { ok: false, message: "Break end must be later than break start on the same day." };
    }
    if (breakStart < start || breakEnd > end) {
      return { ok: false, message: "Break must lie within the shift interval." };
    }
    breaks.push({ start: item.start, end: item.end });
  }
  breaks.sort((left, right) => left.start.localeCompare(right.start));
  for (let index = 1; index < breaks.length; index += 1) {
    if ((breaks[index]?.start ?? "") < (breaks[index - 1]?.end ?? "")) {
      return { ok: false, message: "Shift breaks must not overlap." };
    }
  }
  return {
    ok: true,
    weekdays: sortedWeekdays,
    rule: {
      weekdays: sortedWeekdays,
      start: input.start,
      end: input.end,
      effectiveFrom: input.effectiveFrom,
      ...(input.effectiveTo ? { effectiveTo: input.effectiveTo } : {}),
      ...(breaks.length > 0 ? { breaks } : {}),
    },
  };
}

interface Interval {
  readonly start: number;
  readonly end: number;
}
function subtractIntervals(base: Interval, cuts: readonly Interval[]): Interval[] {
  let segments: Interval[] = [{ ...base }];
  for (const cut of cuts) {
    const next: Interval[] = [];
    for (const segment of segments) {
      if (cut.end <= segment.start || cut.start >= segment.end) {
        next.push(segment);
        continue;
      }
      if (cut.start > segment.start) next.push({ start: segment.start, end: cut.start });
      if (cut.end < segment.end) next.push({ start: cut.end, end: segment.end });
    }
    segments = next;
    if (segments.length === 0) break;
  }
  return segments.filter((segment) => segment.end > segment.start);
}
function intersectIntervals(left: Interval, right: Interval): Interval | null {
  const start = Math.max(left.start, right.start);
  const end = Math.min(left.end, right.end);
  return end > start ? { start, end } : null;
}
function localMinutesToUtc(date: string, minutes: number, zone: string): number {
  const dayOffset = Math.floor(minutes / 1440);
  const minuteOfDay = ((minutes % 1440) + 1440) % 1440;
  const targetDate = addCalendarDays(date, dayOffset);
  const parts = parseCalendarDate(targetDate);
  if (!parts) throw new Error("Invalid local date");
  return zonedDateTimeToUtc(
    parts.year,
    parts.month,
    parts.day,
    Math.floor(minuteOfDay / 60),
    minuteOfDay % 60,
    zone,
  );
}

export interface RosterRuleInput {
  readonly id: string;
  readonly rule: ShiftRule;
}
export interface RosterBlockInput {
  readonly sourceKey: string;
  readonly start: number;
  readonly end: number;
}
export interface RosterIntervalOutput {
  readonly date: string;
  readonly start: number;
  readonly end: number;
  readonly startLocal: string;
  readonly endLocal: string;
}
export interface RosterConflictOutput {
  readonly sourceKey: string;
  readonly start: number;
  readonly end: number;
}
export interface RosterExpansion {
  readonly hoursConfigured: boolean;
  readonly intervals: readonly RosterIntervalOutput[];
  readonly conflicts: readonly RosterConflictOutput[];
}

export function expandRoster(input: {
  readonly from: string;
  readonly to: string;
  readonly zone: string;
  readonly rules: readonly RosterRuleInput[];
  readonly blocks: readonly RosterBlockInput[];
  readonly hours: {
    readonly week: readonly WeekDayHours[];
    readonly exceptions: readonly ExceptionHours[];
  } | null;
}): RosterExpansion {
  if (!parseCalendarDate(input.from) || !parseCalendarDate(input.to)) {
    throw new Error("Invalid schedule date range");
  }
  if (input.from > input.to) throw new Error("Schedule range start must not exceed end");
  if (!isValidTimeZone(input.zone)) throw new Error("Invalid roster timezone");
  const hoursConfigured = Boolean(
    input.hours &&
      (input.hours.week.some((day) => day.intervals.length > 0) ||
        input.hours.exceptions.length > 0),
  );
  const intervals: RosterIntervalOutput[] = [];
  const conflictMap = new Map<string, RosterConflictOutput>();
  let date = input.from;
  let guard = 0;
  while (date <= input.to) {
    guard += 1;
    if (guard > 400) throw new Error("Schedule range is too large");
    const dateParts = parseCalendarDate(date);
    if (!dateParts) break;
    let openIntervals: Interval[] | null = null;
    if (hoursConfigured && input.hours) {
      const effective = effectiveHoursForDate({
        date,
        week: input.hours.week,
        exceptions: input.hours.exceptions,
      });
      openIntervals = [];
      if (!effective.closure) {
        for (const interval of effective.intervals) {
          const startMinutes = parseHoursMinutesLoose(interval.start);
          const endMinutes = parseHoursMinutesLoose(interval.end);
          if (startMinutes === null || endMinutes === null || endMinutes <= startMinutes) continue;
          openIntervals.push({
            start: localMinutesToUtc(date, startMinutes, input.zone),
            end: localMinutesToUtc(date, endMinutes, input.zone),
          });
        }
      }
    }
    for (const entry of input.rules) {
      const rule = entry.rule;
      if (date < rule.effectiveFrom) continue;
      if (rule.effectiveTo && date > rule.effectiveTo) continue;
      if (!rule.weekdays.includes(dateParts.weekday)) continue;
      const startMinutes = parseMinutesStrict(rule.start);
      const endMinutes = parseMinutesStrict(rule.end);
      if (startMinutes === null || endMinutes === null || endMinutes <= startMinutes) continue;
      const shiftStart = localMinutesToUtc(date, startMinutes, input.zone);
      const shiftEnd = localMinutesToUtc(date, endMinutes, input.zone);
      const breakCuts: Interval[] = [];
      for (const item of rule.breaks ?? []) {
        const bStart = parseMinutesStrict(item.start);
        const bEnd = parseMinutesStrict(item.end);
        if (bStart === null || bEnd === null || bEnd <= bStart) continue;
        breakCuts.push({
          start: localMinutesToUtc(date, bStart, input.zone),
          end: localMinutesToUtc(date, bEnd, input.zone),
        });
      }
      let segments = subtractIntervals({ start: shiftStart, end: shiftEnd }, breakCuts);
      if (openIntervals !== null) {
        const clipped: Interval[] = [];
        for (const segment of segments) {
          for (const open of openIntervals) {
            const intersection = intersectIntervals(segment, open);
            if (intersection) clipped.push(intersection);
          }
        }
        segments = clipped.sort((left, right) => left.start - right.start);
      }
      if (segments.length === 0) continue;
      for (const block of input.blocks) {
        for (const segment of segments) {
          const intersection = intersectIntervals(segment, {
            start: block.start,
            end: block.end,
          });
          if (!intersection) continue;
          const key = `${block.sourceKey}:${intersection.start}:${intersection.end}`;
          if (!conflictMap.has(key)) {
            conflictMap.set(key, {
              sourceKey: block.sourceKey,
              start: intersection.start,
              end: intersection.end,
            });
          }
        }
      }
      const blockRanges = input.blocks.map((block) => ({ start: block.start, end: block.end }));
      const available: Interval[] = [];
      for (const segment of segments) {
        available.push(...subtractIntervals(segment, blockRanges));
      }
      for (const segment of available) {
        const startLocal = localCalendarNow(segment.start, input.zone).time;
        const endLocal = localCalendarNow(segment.end, input.zone).time;
        intervals.push({
          date,
          start: segment.start,
          end: segment.end,
          startLocal,
          endLocal,
        });
      }
    }
    date = addCalendarDays(date, 1);
  }
  intervals.sort((left, right) => left.start - right.start || left.end - right.end);
  const conflicts = [...conflictMap.values()].sort(
    (left, right) => left.start - right.start || left.sourceKey.localeCompare(right.sourceKey),
  );
  return { hoursConfigured, intervals, conflicts };
}

export interface AllocationCandidate {
  readonly id: string;
  readonly name: string;
  readonly kind: ResourceKind;
  readonly capacity: number;
  readonly enabled: boolean;
  readonly locationId: string;
  readonly qualified: boolean;
  readonly intervals: readonly { readonly start: number; readonly end: number }[];
}
export interface AllocationRequirement {
  readonly kind: ResourceKind;
  readonly units: number;
}
export interface AllocationPlanEntry {
  readonly kind: ResourceKind;
  readonly units: number;
  readonly resource: {
    readonly id: string;
    readonly name: string;
    readonly kind: ResourceKind;
    readonly capacity: number;
  };
}
export interface AllocationPlan {
  readonly allocated: boolean;
  readonly allocations: readonly AllocationPlanEntry[];
  readonly missingKinds: readonly ResourceKind[];
}

export function planResourceAllocation(input: {
  readonly locationId: string;
  readonly start: number;
  readonly end: number;
  readonly requirements: readonly AllocationRequirement[];
  readonly candidates: readonly AllocationCandidate[];
}): AllocationPlan {
  const allocations: AllocationPlanEntry[] = [];
  const missingKinds: ResourceKind[] = [];
  for (const requirement of input.requirements) {
    const eligible = input.candidates
      .filter(
        (candidate) =>
          candidate.enabled &&
          candidate.locationId === input.locationId &&
          candidate.kind === requirement.kind &&
          candidate.capacity >= requirement.units &&
          (requirement.kind !== "staff" || candidate.qualified) &&
          candidate.intervals.some(
            (interval) => interval.start <= input.start && interval.end >= input.end,
          ),
      )
      .sort(
        (left, right) =>
          left.capacity - right.capacity ||
          left.name.localeCompare(right.name) ||
          left.id.localeCompare(right.id),
      );
    const chosen = eligible[0];
    if (!chosen) {
      missingKinds.push(requirement.kind);
      continue;
    }
    allocations.push({
      kind: requirement.kind,
      units: requirement.units,
      resource: {
        id: chosen.id,
        name: chosen.name,
        kind: chosen.kind,
        capacity: chosen.capacity,
      },
    });
  }
  return {
    allocated: input.requirements.length > 0 && missingKinds.length === 0,
    allocations,
    missingKinds,
  };
}
