import type { ConnectionRecord, ResourceCalendarSyncRecord } from "@sbp/database";
import type { AppConfig } from "./config";
import { decryptSecret } from "./integrations";

export class CalendarSyncError extends Error {
  readonly code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "CalendarSyncError";
    this.code = code;
  }
}

export const CALENDAR_SYNC_STALE_MS = 15 * 60_000;

export function calendarBlockPrefix(connectionId: string, calendarId: string): string {
  return `calendar:${connectionId}:${encodeURIComponent(calendarId)}:`;
}

export function calendarSyncView(record: ResourceCalendarSyncRecord, now: number) {
  const stale =
    record.state === "stale" ||
    record.lastSyncAt === null ||
    now - record.lastSyncAt > CALENDAR_SYNC_STALE_MS;
  return {
    id: record.id,
    resourceId: record.resourceId,
    connectionId: record.connectionId,
    provider: record.provider,
    calendarId: record.calendarId,
    lastSyncAt: record.lastSyncAt,
    lastErrorCode: record.lastErrorCode,
    state: record.state,
    stale,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export function calendarConnectionBaseUrl(connection: ConnectionRecord): URL {
  const baseUrl = typeof connection.config.baseUrl === "string" ? connection.config.baseUrl : "";
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("bad");
    return url;
  } catch {
    throw new CalendarSyncError(
      "provider_unconfigured",
      "Calendar connection requires an http(s) baseUrl.",
    );
  }
}

export function decryptCalendarConnectionSecret(
  config: AppConfig,
  connection: ConnectionRecord,
  encrypted: { ciphertext: string; iv: string; tag: string } | null,
): string {
  if (!connection.secretRef || !encrypted) {
    throw new CalendarSyncError("missing_secret", "Calendar connection has no stored credential.");
  }
  try {
    return decryptSecret(config.betterAuthSecret, encrypted);
  } catch {
    throw new CalendarSyncError(
      "missing_secret",
      "Calendar connection credential could not be read.",
    );
  }
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const raw = value.trim();
  const normalized = raw.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function parseGoogleTime(value: unknown): number | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.dateTime === "string") return parseTimestamp(record.dateTime);
  if (typeof record.date === "string") return parseTimestamp(`${record.date}T00:00:00Z`);
  return null;
}
function parseOutlookTime(value: unknown): number | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  return typeof record.dateTime === "string" ? parseTimestamp(record.dateTime) : null;
}

export interface CalendarBusyOccurrence {
  readonly occurrenceKey: string;
  readonly start: number;
  readonly end: number;
}

async function fetchJson(
  url: URL,
  secret: string,
  timeoutMs: number,
  extraHeaders: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: { authorization: `Bearer ${secret}`, ...extraHeaders },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    throw new CalendarSyncError(
      name === "TimeoutError" || name === "AbortError"
        ? "provider_timeout"
        : "provider_unreachable",
      "Calendar provider could not be reached.",
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new CalendarSyncError("provider_unauthorized", "Calendar provider rejected credentials.");
  }
  if (!response.ok) {
    throw new CalendarSyncError(
      "provider_http_error",
      `Calendar provider returned HTTP ${response.status}.`,
    );
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CalendarSyncError(
      "provider_invalid_response",
      "Calendar provider response was not JSON.",
    );
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new CalendarSyncError(
      "provider_invalid_response",
      "Calendar provider response was invalid.",
    );
  }
  return data as Record<string, unknown>;
}

export async function fetchCalendarBusyOccurrences(input: {
  readonly provider: "google" | "outlook";
  readonly baseUrl: URL;
  readonly secret: string;
  readonly calendarId: string;
  readonly start: number;
  readonly end: number;
  readonly timeoutMs?: number;
}): Promise<CalendarBusyOccurrence[]> {
  const timeoutMs = input.timeoutMs ?? 5000;
  const byKey = new Map<string, CalendarBusyOccurrence>();
  if (input.provider === "google") {
    const url = new URL(
      `/calendar/v3/calendars/${encodeURIComponent(input.calendarId)}/events`,
      input.baseUrl,
    );
    url.searchParams.set("timeMin", new Date(input.start).toISOString());
    url.searchParams.set("timeMax", new Date(input.end).toISOString());
    url.searchParams.set("singleEvents", "true");
    url.searchParams.set("orderBy", "startTime");
    const data = await fetchJson(url, input.secret, timeoutMs);
    if (!Array.isArray(data.items)) {
      throw new CalendarSyncError(
        "provider_invalid_response",
        "Google calendar items are missing.",
      );
    }
    for (const raw of data.items) {
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
      const item = raw as Record<string, unknown>;
      if (item.status === "cancelled" || item.transparency === "transparent") continue;
      if (typeof item.id !== "string" || item.id.length === 0) continue;
      const start = parseGoogleTime(item.start);
      const end = parseGoogleTime(item.end);
      if (start === null || end === null || end <= start) continue;
      const occurrenceKey = `${item.id}:${start}`;
      if (!byKey.has(occurrenceKey)) byKey.set(occurrenceKey, { occurrenceKey, start, end });
    }
  } else {
    const url = new URL(
      `/v1.0/me/calendars/${encodeURIComponent(input.calendarId)}/calendarView`,
      input.baseUrl,
    );
    url.searchParams.set("startDateTime", new Date(input.start).toISOString());
    url.searchParams.set("endDateTime", new Date(input.end).toISOString());
    const data = await fetchJson(url, input.secret, timeoutMs, {
      prefer: 'outlook.timezone="UTC"',
    });
    if (!Array.isArray(data.value)) {
      throw new CalendarSyncError(
        "provider_invalid_response",
        "Outlook calendar value is missing.",
      );
    }
    for (const raw of data.value) {
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
      const item = raw as Record<string, unknown>;
      if (item.isCancelled === true) continue;
      if (item.showAs === "free" || item.showAs === "workingElsewhere") continue;
      if (typeof item.id !== "string" || item.id.length === 0) continue;
      const start = parseOutlookTime(item.start);
      const end = parseOutlookTime(item.end);
      if (start === null || end === null || end <= start) continue;
      const occurrenceKey = `${item.id}:${start}`;
      if (!byKey.has(occurrenceKey)) byKey.set(occurrenceKey, { occurrenceKey, start, end });
    }
  }
  return [...byKey.values()].sort(
    (left, right) =>
      left.start - right.start || left.occurrenceKey.localeCompare(right.occurrenceKey),
  );
}
