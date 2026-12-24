import { formatHoursMinutes, parseHoursTime } from "./business-hours";

export type CatalogPriceDisplayMode = "fixed" | "starting" | "free" | "quote";

export function formatPriceDisplay(
  pricing: CatalogPriceDisplayMode,
  amount: number | null,
  currency: string | null,
): string {
  if (pricing === "quote") return "Quote";
  if (pricing === "free") return "Free";
  if (amount === null || currency === null) return "Unavailable";
  const formatted = `${currency} ${(amount / 100).toFixed(2)}`;
  return pricing === "starting" ? `From ${formatted}` : formatted;
}

export interface CatalogAvailabilitySlot {
  readonly start: string;
  readonly end: string;
  readonly startMinute: number;
  readonly endMinute: number;
}

export interface CatalogAvailabilityInterval {
  readonly start: string;
  readonly end: string;
}

export function buildCatalogAvailabilitySlots(input: {
  readonly intervals: readonly CatalogAvailabilityInterval[];
  readonly durationMin: number;
  readonly stepMin?: number;
}): CatalogAvailabilitySlot[] {
  const stepMin = input.stepMin ?? 30;
  if (!Number.isInteger(input.durationMin) || input.durationMin <= 0) return [];
  if (!Number.isInteger(stepMin) || stepMin <= 0 || stepMin > 240) return [];
  const slots: CatalogAvailabilitySlot[] = [];
  for (const interval of input.intervals) {
    const intervalStart = parseHoursTime(interval.start);
    const intervalEnd = parseHoursTime(interval.end);
    if (intervalStart === null || intervalEnd === null || intervalEnd <= intervalStart) continue;
    for (
      let startMinute = intervalStart;
      startMinute + input.durationMin <= intervalEnd;
      startMinute += stepMin
    ) {
      const endMinute = startMinute + input.durationMin;
      slots.push({
        start: formatHoursMinutes(startMinute),
        end: formatHoursMinutes(endMinute),
        startMinute,
        endMinute,
      });
    }
  }
  return slots;
}
