import { isValidTimeZone } from "./schedule";

const RTL_LANGUAGE_TAGS = new Set([
  "ar",
  "arc",
  "ckb",
  "dv",
  "fa",
  "he",
  "ks",
  "ku",
  "ps",
  "sd",
  "ug",
  "ur",
  "yi",
]);

export function localeDirection(tag: string): "ltr" | "rtl" {
  const primary = tag.toLowerCase().split("-")[0] ?? "";
  if (RTL_LANGUAGE_TAGS.has(primary)) return "rtl";
  try {
    const locale = new Intl.Locale(tag) as Intl.Locale & {
      getTextInfo?: () => { direction?: string };
    };
    const direction = locale.getTextInfo?.().direction;
    if (direction === "rtl") return "rtl";
  } catch {
    // Fall through to LTR for tags Intl does not know.
  }
  return "ltr";
}

export function currencyMinorDigits(currency: string, locale: string): number {
  try {
    const options = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
    }).resolvedOptions();
    return options.maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export function formatLocalizedMoney(input: {
  readonly minorAmount: number;
  readonly currency: string;
  readonly locale: string;
}): string {
  const digits = currencyMinorDigits(input.currency, input.locale);
  const major = input.minorAmount / 10 ** digits;
  return new Intl.NumberFormat(input.locale, {
    style: "currency",
    currency: input.currency,
  }).format(major);
}

export function formatLocalizedNumber(input: {
  readonly value: number;
  readonly locale: string;
  readonly minimumFractionDigits?: number;
  readonly maximumFractionDigits?: number;
}): string {
  return new Intl.NumberFormat(input.locale, {
    ...(input.minimumFractionDigits !== undefined
      ? { minimumFractionDigits: input.minimumFractionDigits }
      : {}),
    ...(input.maximumFractionDigits !== undefined
      ? { maximumFractionDigits: input.maximumFractionDigits }
      : {}),
  }).format(input.value);
}

export function formatLocalizedDateTime(input: {
  readonly epochMs: number;
  readonly locale: string;
  readonly timeZone: string;
  readonly dateStyle?: "short" | "medium" | "long";
  readonly timeStyle?: "short" | "medium";
}): string {
  if (!isValidTimeZone(input.timeZone)) {
    throw new Error(`Invalid time zone ${input.timeZone}`);
  }
  return new Intl.DateTimeFormat(input.locale, {
    timeZone: input.timeZone,
    dateStyle: input.dateStyle ?? "medium",
    timeStyle: input.timeStyle ?? "short",
  }).format(new Date(input.epochMs));
}

export function formatLocalizedDate(input: {
  readonly epochMs: number;
  readonly locale: string;
  readonly timeZone: string;
  readonly dateStyle?: "short" | "medium" | "long";
}): string {
  if (!isValidTimeZone(input.timeZone)) {
    throw new Error(`Invalid time zone ${input.timeZone}`);
  }
  return new Intl.DateTimeFormat(input.locale, {
    timeZone: input.timeZone,
    dateStyle: input.dateStyle ?? "medium",
  }).format(new Date(input.epochMs));
}

export function localizedLongTextSample(locale: string): string {
  return `Long-string fixture (${locale}): Donaudampfschifffahrtsgesellschaftskapitaenswitwenrentenversicherungsnummer ${"Supercalifragilisticexpialidocious".repeat(2)}`;
}
