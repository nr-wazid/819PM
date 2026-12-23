import { resolveBookingLocalTime } from "./booking-recurrence";
import { addCalendarDays, localCalendarNow, parseCalendarDate } from "./business-hours";
import { isValidTimeZone } from "./schedule";

export const ENGAGEMENT_PLACEMENT_KINDS = [
  "banner",
  "inline",
  "modal",
  "fullscreen",
  "slide_in",
  "sidebar",
  "floating",
  "sticky_mobile",
] as const;
export type EngagementKind = (typeof ENGAGEMENT_PLACEMENT_KINDS)[number];

export const ENGAGEMENT_DEVICES = ["mobile", "tablet", "desktop"] as const;
export type EngagementDevice = (typeof ENGAGEMENT_DEVICES)[number];

export const ENGAGEMENT_TRIGGER_TYPES = [
  "immediate",
  "load",
  "delay",
  "scroll",
  "inactivity",
  "click",
  "exit",
] as const;
export type EngagementTriggerType = (typeof ENGAGEMENT_TRIGGER_TYPES)[number];

export const ENGAGEMENT_CAP_WINDOWS = ["session", "day", "week"] as const;
export type EngagementCapWindow = (typeof ENGAGEMENT_CAP_WINDOWS)[number];

export const ENGAGEMENT_CAP_SCOPES = ["session", "visitor"] as const;
export type EngagementCapScope = (typeof ENGAGEMENT_CAP_SCOPES)[number];

export interface EngagementAudience {
  readonly pages?: readonly string[];
  readonly devices?: readonly EngagementDevice[];
  readonly referrers?: readonly string[];
  readonly utm?: Readonly<Record<string, readonly string[]>>;
  readonly requireConsent?: boolean;
}
export interface EngagementCaps {
  readonly maxShown: number;
  readonly window: EngagementCapWindow;
  readonly scope: EngagementCapScope;
  readonly cooldownMinutes: number;
  readonly dismissMinutes: number;
}
export interface EngagementTrigger {
  readonly type: EngagementTriggerType;
  readonly delayMs?: number;
  readonly percent?: number;
  readonly idleMs?: number;
  readonly selector?: string;
}
export interface EngagementWindowResult {
  readonly startAt: number;
  readonly endAt: number;
  readonly startLocal: string;
  readonly endLocal: string;
  readonly zone: string;
}

const LOCAL_DATE_TIME = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

export function resolveEngagementLocalDateTime(local: string, zone: string): number | null {
  const match = LOCAL_DATE_TIME.exec(local);
  if (!match || !isValidTimeZone(zone)) return null;
  const localDate = match[1] ?? "";
  const localTime = `${match[2]}:${match[3]}`;
  const instants = resolveBookingLocalTime(localDate, localTime, zone);
  return instants[0] ?? null;
}

export function parseEngagementWindow(
  input: { readonly start: string; readonly end: string },
  zone: string,
):
  | { readonly ok: true; readonly window: EngagementWindowResult }
  | { readonly ok: false; readonly message: string } {
  if (!isValidTimeZone(zone)) return { ok: false, message: "A valid IANA time zone is required." };
  if (!LOCAL_DATE_TIME.test(input.start) || !LOCAL_DATE_TIME.test(input.end)) {
    return { ok: false, message: "Window start and end must use YYYY-MM-DDTHH:MM local time." };
  }
  const startAt = resolveEngagementLocalDateTime(input.start, zone);
  if (startAt === null) {
    return { ok: false, message: "Window start is a nonexistent local time in that zone." };
  }
  const endAt = resolveEngagementLocalDateTime(input.end, zone);
  if (endAt === null) {
    return { ok: false, message: "Window end is a nonexistent local time in that zone." };
  }
  if (endAt <= startAt) {
    return { ok: false, message: "Window end must be later than window start." };
  }
  return {
    ok: true,
    window: {
      startAt,
      endAt,
      startLocal: input.start,
      endLocal: input.end,
      zone,
    },
  };
}

export function parseStoredEngagementSchedule(
  raw: Record<string, unknown> | null | undefined,
):
  | { readonly ok: true; readonly window: EngagementWindowResult }
  | { readonly ok: false; readonly message: string } {
  if (!raw) return { ok: false, message: "No schedule is configured." };
  if (
    typeof raw.start !== "string" ||
    typeof raw.end !== "string" ||
    typeof raw.zone !== "string"
  ) {
    return { ok: false, message: "The stored schedule is incomplete." };
  }
  return parseEngagementWindow({ start: raw.start, end: raw.end }, raw.zone);
}

export function engagementWindowKey(
  caps: Pick<EngagementCaps, "window">,
  zone: string,
  now: number,
): string {
  if (caps.window === "session") return "session";
  const date = localCalendarNow(now, zone).date;
  if (caps.window === "day") return `day:${date}`;
  const parts = parseCalendarDate(date);
  if (!parts) return `week:${date}`;
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const offset = weekday === 0 ? -6 : 1 - weekday;
  return `week:${addCalendarDays(date, offset)}`;
}

export function normalizeEngagementCaps(raw: Record<string, unknown> | undefined): EngagementCaps {
  const maxShown =
    typeof raw?.maxShown === "number" && Number.isFinite(raw.maxShown)
      ? Math.max(1, Math.trunc(raw.maxShown))
      : 1;
  const window =
    raw?.window === "session" || raw?.window === "day" || raw?.window === "week"
      ? raw.window
      : "day";
  const scope = raw?.scope === "visitor" ? "visitor" : "session";
  const cooldownMinutes =
    typeof raw?.cooldownMinutes === "number" && Number.isFinite(raw.cooldownMinutes)
      ? Math.max(0, Math.trunc(raw.cooldownMinutes))
      : 0;
  const dismissMinutes =
    typeof raw?.dismissMinutes === "number" && Number.isFinite(raw.dismissMinutes)
      ? Math.max(0, Math.trunc(raw.dismissMinutes))
      : 1440;
  return { maxShown, window, scope, cooldownMinutes, dismissMinutes };
}

export function validateEngagementTrigger(
  trigger: Record<string, unknown>,
):
  | { readonly ok: true; readonly trigger: EngagementTrigger }
  | { readonly ok: false; readonly message: string } {
  const type = trigger.type;
  if (
    typeof type !== "string" ||
    !ENGAGEMENT_TRIGGER_TYPES.includes(type as EngagementTriggerType)
  ) {
    return { ok: false, message: "Trigger type is not supported." };
  }
  const allowedKeys = new Set(["type"]);
  if (type === "delay") allowedKeys.add("delayMs");
  if (type === "scroll") allowedKeys.add("percent");
  if (type === "inactivity") allowedKeys.add("idleMs");
  if (type === "click") allowedKeys.add("selector");
  for (const key of Object.keys(trigger)) {
    if (!allowedKeys.has(key)) {
      return { ok: false, message: `Trigger field ${key} is not allowed for ${type}.` };
    }
  }
  if (type === "delay") {
    const delayMs = trigger.delayMs;
    if (
      typeof delayMs !== "number" ||
      !Number.isInteger(delayMs) ||
      delayMs < 0 ||
      delayMs > 3_600_000
    ) {
      return { ok: false, message: "delayMs must be an integer between 0 and 3600000." };
    }
    return { ok: true, trigger: { type: "delay", delayMs } };
  }
  if (type === "scroll") {
    const percent = trigger.percent;
    if (typeof percent !== "number" || !Number.isInteger(percent) || percent < 1 || percent > 100) {
      return { ok: false, message: "percent must be an integer between 1 and 100." };
    }
    return { ok: true, trigger: { type: "scroll", percent } };
  }
  if (type === "inactivity") {
    const idleMs = trigger.idleMs;
    if (
      typeof idleMs !== "number" ||
      !Number.isInteger(idleMs) ||
      idleMs < 1000 ||
      idleMs > 3_600_000
    ) {
      return { ok: false, message: "idleMs must be an integer between 1000 and 3600000." };
    }
    return { ok: true, trigger: { type: "inactivity", idleMs } };
  }
  if (type === "click") {
    const selector = trigger.selector;
    if (typeof selector !== "string" || selector.trim().length === 0 || selector.length > 160) {
      return { ok: false, message: "selector must be a non-empty string up to 160 characters." };
    }
    return { ok: true, trigger: { type: "click", selector: selector.trim() } };
  }
  return { ok: true, trigger: { type: type as "immediate" | "load" | "exit" } };
}

export function normalizeEngagementReferrer(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

export function matchesEngagementUtm(
  rules: Readonly<Record<string, readonly string[]>> | undefined,
  utm: Readonly<Record<string, string>> | undefined,
): boolean {
  if (!rules) return true;
  for (const [key, allowed] of Object.entries(rules)) {
    if (!key.startsWith("utm_") || allowed.length === 0) return false;
    const actual = utm?.[key]?.trim();
    if (!actual || !allowed.includes(actual)) return false;
  }
  return true;
}

export function evaluateEngagementAudience(
  audience: EngagementAudience,
  context: {
    readonly pageKey: string;
    readonly path?: string;
    readonly device: EngagementDevice;
    readonly referrer?: string;
    readonly utm?: Readonly<Record<string, string>>;
    readonly consent: boolean;
  },
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (audience.requireConsent === true && !context.consent) {
    return { ok: false, reason: "consent_required" };
  }
  if (audience.pages && audience.pages.length > 0) {
    const path = (context.path ?? "/").trim();
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const matched = audience.pages.some((allowed) => {
      const value = allowed.trim();
      return value === context.pageKey || value === normalizedPath || value === path;
    });
    if (!matched) return { ok: false, reason: "page_not_targeted" };
  }
  if (
    audience.devices &&
    audience.devices.length > 0 &&
    !audience.devices.includes(context.device)
  ) {
    return { ok: false, reason: "device_not_targeted" };
  }
  if (audience.referrers && audience.referrers.length > 0) {
    const referrer = normalizeEngagementReferrer(context.referrer)?.toLowerCase() ?? "";
    const matched = audience.referrers.some((allowed) => {
      const needle = allowed.trim().toLowerCase();
      return (
        needle.length > 0 &&
        referrer.length > 0 &&
        (referrer === needle || referrer.includes(needle))
      );
    });
    if (!matched) return { ok: false, reason: "referrer_not_targeted" };
  }
  if (!matchesEngagementUtm(audience.utm, context.utm)) {
    return { ok: false, reason: "utm_mismatch" };
  }
  return { ok: true };
}

export function evaluateEngagementCaps(input: {
  readonly caps: EngagementCaps;
  readonly currentExposure: {
    readonly shown: number;
    readonly dismissedAt: number | null;
  } | null;
  readonly scopeExposures: readonly {
    readonly lastShownAt: number | null;
  }[];
  readonly now: number;
}):
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "dismissed" | "frequency_cap" | "cooldown" } {
  const { caps, currentExposure, scopeExposures, now } = input;
  if (currentExposure?.dismissedAt !== null && currentExposure?.dismissedAt !== undefined) {
    const dismissMs = caps.dismissMinutes * 60_000;
    if (dismissMs > 0 && now < currentExposure.dismissedAt + dismissMs) {
      return { ok: false, reason: "dismissed" };
    }
  }
  if (currentExposure && currentExposure.shown >= caps.maxShown) {
    return { ok: false, reason: "frequency_cap" };
  }
  const cooldownMs = caps.cooldownMinutes * 60_000;
  if (cooldownMs > 0) {
    for (const exposure of scopeExposures) {
      if (exposure.lastShownAt !== null && now < exposure.lastShownAt + cooldownMs) {
        return { ok: false, reason: "cooldown" };
      }
    }
  }
  return { ok: true };
}

export function isEngagementOverlayKind(kind: EngagementKind): boolean {
  return kind === "modal" || kind === "fullscreen";
}

export function rankEngagementCandidates<
  T extends {
    readonly id: string;
    readonly placementId: string;
    readonly kind: EngagementKind;
    readonly slot: string;
    readonly priority: number;
    readonly groupKey: string;
  },
>(
  candidates: readonly T[],
): {
  readonly ranked: readonly T[];
  readonly skipped: ReadonlyMap<string, string>;
} {
  const sorted = [...candidates].sort(
    (left, right) => right.priority - left.priority || left.id.localeCompare(right.id),
  );
  const skipped = new Map<string, string>();
  const usedSlots = new Set<string>();
  const usedPlacements = new Set<string>();
  let overlayChosen = false;
  const winners: T[] = [];
  for (const candidate of sorted) {
    if (usedPlacements.has(candidate.placementId)) {
      skipped.set(candidate.id, "placement_already_selected");
      continue;
    }
    if (isEngagementOverlayKind(candidate.kind) && overlayChosen) {
      skipped.set(candidate.id, "modal_already_selected");
      continue;
    }
    if (candidate.slot.length > 0 && usedSlots.has(candidate.slot)) {
      skipped.set(candidate.id, "slot_already_filled");
      continue;
    }
    if (isEngagementOverlayKind(candidate.kind)) overlayChosen = true;
    if (candidate.slot.length > 0) usedSlots.add(candidate.slot);
    usedPlacements.add(candidate.placementId);
    winners.push(candidate);
  }
  return { ranked: winners, skipped };
}

export function canCountEngagementDisplay(visibility: string | undefined): boolean {
  return visibility === "visible";
}

export function isValidEngagementTimezone(zone: string): boolean {
  return isValidTimeZone(zone);
}
