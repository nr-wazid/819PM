import type { ExceptionHours, WeekDayHours } from "@sbp/core";
import {
  addCalendarDays,
  expandRoster,
  isValidTimeZone,
  localCalendarNow,
  parseCalendarDate,
  type ShiftRule,
  validateShiftRule,
} from "@sbp/core";
import type {
  ResourceBlockRecord,
  ResourceQualificationRecord,
  ResourceRecord,
  ResourceShiftRuleRecord,
  StaffProfileRecord,
  UnitOfWorkContext,
} from "@sbp/database";

export function resourceView(resource: ResourceRecord, staff: StaffProfileRecord | null) {
  return {
    id: resource.id,
    kind: resource.kind,
    name: resource.name,
    capacity: resource.capacity,
    locationId: resource.locationId,
    enabled: resource.enabled,
    rosterZone: resource.rosterZone,
    rosterVersion: resource.rosterVersion,
    createdAt: resource.createdAt,
    updatedAt: resource.updatedAt,
    revision: resource.revision,
    staff: staff
      ? {
          resourceId: staff.resourceId,
          userId: staff.userId,
          publicBio: staff.publicBio,
          publicVisible: staff.publicVisible,
          createdAt: staff.createdAt,
          updatedAt: staff.updatedAt,
          revision: staff.revision,
        }
      : null,
  };
}

export function qualificationView(qualification: ResourceQualificationRecord) {
  return {
    resourceId: qualification.resourceId,
    serviceId: qualification.serviceId,
    locationId: qualification.locationId,
    createdAt: qualification.createdAt,
  };
}

export function requirementView(requirement: { kind: string; units: number }) {
  return {
    kind: requirement.kind as "staff" | "room" | "chair" | "equipment",
    units: requirement.units,
  };
}

export function blockView(block: ResourceBlockRecord) {
  return {
    id: block.id,
    resourceId: block.resourceId,
    sourceKey: block.sourceKey,
    start: block.start,
    end: block.end,
    createdAt: block.createdAt,
    updatedAt: block.updatedAt,
  };
}

export interface HoursConfigLike {
  readonly week: readonly WeekDayHours[];
  readonly exceptions: readonly ExceptionHours[];
}

export function storedRuleToInput(record: ResourceShiftRuleRecord): ShiftRule {
  const raw = record.rule;
  return {
    weekdays: Array.isArray(raw.weekdays)
      ? raw.weekdays.filter((value): value is number => typeof value === "number")
      : [],
    start: typeof raw.start === "string" ? raw.start : "",
    end: typeof raw.end === "string" ? raw.end : "",
    effectiveFrom: typeof raw.effectiveFrom === "string" ? raw.effectiveFrom : record.effectiveDate,
    ...(typeof raw.effectiveTo === "string" && raw.effectiveTo.length > 0
      ? { effectiveTo: raw.effectiveTo }
      : {}),
    ...(Array.isArray(raw.breaks)
      ? {
          breaks: raw.breaks
            .filter(
              (item): item is { start: string; end: string } =>
                item !== null &&
                typeof item === "object" &&
                typeof (item as { start?: unknown }).start === "string" &&
                typeof (item as { end?: unknown }).end === "string",
            )
            .map((item) => ({ start: item.start, end: item.end })),
        }
      : {}),
  };
}

export function normalizeRosterRules(
  rules: readonly ShiftRule[],
): { ok: true; rules: ShiftRule[]; effectiveDates: string[] } | { ok: false; message: string } {
  const normalized: ShiftRule[] = [];
  const effectiveDates: string[] = [];
  for (const rule of rules) {
    const validated = validateShiftRule(rule);
    if (!validated.ok) return { ok: false, message: validated.message };
    normalized.push(validated.rule);
    effectiveDates.push(validated.rule.effectiveFrom);
  }
  return { ok: true, rules: normalized, effectiveDates };
}

export function scheduleForResource(input: {
  readonly resource: ResourceRecord;
  readonly zone: string;
  readonly rules: readonly ResourceShiftRuleRecord[];
  readonly blocks: readonly ResourceBlockRecord[];
  readonly hours: HoursConfigLike | null;
  readonly from: string;
  readonly to: string;
}) {
  const parsedRules = input.rules.map((record) => ({
    id: record.id,
    rule: storedRuleToInput(record),
  }));
  const expansion = expandRoster({
    from: input.from,
    to: input.to,
    zone: input.zone,
    rules: parsedRules,
    blocks: input.blocks.map((block) => ({
      sourceKey: block.sourceKey,
      start: block.start,
      end: block.end,
    })),
    hours: input.hours,
  });
  return {
    resourceId: input.resource.id,
    zone: input.zone,
    from: input.from,
    to: input.to,
    hoursConfigured: expansion.hoursConfigured,
    intervals: expansion.intervals.map((interval) => ({
      date: interval.date,
      start: interval.start,
      end: interval.end,
      startLocal: interval.startLocal,
      endLocal: interval.endLocal,
    })),
    blocks: input.blocks.map((block) => ({
      sourceKey: block.sourceKey,
      start: block.start,
      end: block.end,
    })),
    conflicts: expansion.conflicts.map((conflict) => ({
      sourceKey: conflict.sourceKey,
      start: conflict.start,
      end: conflict.end,
    })),
  };
}

export function validateDateRange(from: string, to: string): string | null {
  const fromParts = parseCalendarDate(from);
  const toParts = parseCalendarDate(to);
  if (!fromParts || !toParts) return "from and to must be calendar dates (YYYY-MM-DD).";
  if (from > to) return "to must not precede from.";
  let days = 0;
  let cursor = from;
  while (cursor <= to) {
    days += 1;
    if (days > 62) return "Schedule range must be at most 62 days.";
    cursor = addCalendarDays(cursor, 1);
  }
  return null;
}

export async function loadResourceSchedule(
  tx: UnitOfWorkContext,
  resource: ResourceRecord,
  from: string,
  to: string,
) {
  const location = await tx.business.getLocation(resource.locationId);
  if (!location) return null;
  const zone = resource.rosterZone ?? location.zone;
  if (!isValidTimeZone(zone)) throw new Error("Resource roster zone is invalid");
  const hours = await tx.business.getHoursConfig(location.id);
  const rules = await tx.resources.listShiftRules(resource.id);
  const blocks = await tx.resources.listBlocks(resource.id);
  return scheduleForResource({
    resource,
    zone,
    rules,
    blocks,
    hours: hours ? { week: hours.week, exceptions: hours.exceptions } : null,
    from,
    to,
  });
}

export function localDateInZone(ms: number, zone: string): string {
  return localCalendarNow(ms, zone).date;
}
