export interface LocaleFallbackNode {
  readonly tag: string;
  readonly fallback: string | null;
}

export interface LocalizationSourceFields {
  readonly version: number;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly requiredFields: readonly string[];
}

export interface LocalizationTranslationRow {
  readonly locale: string;
  readonly field: string;
  readonly value: unknown;
  readonly sourceVersion: number;
  readonly state: "draft" | "approved" | "stale";
}

export type LocalizationResolution =
  | {
      readonly ok: true;
      readonly fields: Record<string, unknown>;
      readonly fallbackFields: Array<{ readonly field: string; readonly fromLocale: string }>;
      readonly usedFallback: boolean;
    }
  | {
      readonly ok: false;
      readonly missingRequired: string[];
    };

/**
 * Normalize a locale path for collision checks: NFC, lowercase ASCII, trimmed,
 * collapsed slashes, leading slash, no trailing slash (except root). Returns
 * null for invalid paths (query/fragment/whitespace/dot segments/too long).
 */
export function normalizeLocalPath(input: string): string | null {
  const trimmed = input.trim().normalize("NFC");
  if (trimmed.length === 0 || trimmed.length > 200) return null;
  if (/[\s?#]/.test(trimmed)) return null;
  const collapsed = trimmed.replace(/\/+/g, "/");
  const withLeading = collapsed.startsWith("/") ? collapsed : `/${collapsed}`;
  const withoutTrailing = withLeading.length > 1 ? withLeading.replace(/\/+$/, "") : "/";
  const segments = withoutTrailing.split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) return null;
  return withoutTrailing.toLowerCase();
}

/** Returns the cycle path string if following fallback links from startTag loops. */
export function detectFallbackCycle(
  nodes: readonly LocaleFallbackNode[],
  startTag: string,
): string | null {
  const fallbackByTag = new Map<string, string | null>();
  for (const node of nodes) fallbackByTag.set(node.tag, node.fallback);
  const seen: string[] = [];
  let current: string | null | undefined = startTag;
  while (current !== null && current !== undefined) {
    const index = seen.indexOf(current);
    if (index >= 0) {
      return [...seen.slice(index), current].join(" -> ");
    }
    seen.push(current);
    current = fallbackByTag.get(current) ?? null;
  }
  return null;
}

/** Returns the explicit fallback chain starting with tag; null when a cycle exists. */
export function resolveFallbackChain(
  nodes: readonly LocaleFallbackNode[],
  tag: string,
): string[] | null {
  const fallbackByTag = new Map<string, string | null>();
  for (const node of nodes) fallbackByTag.set(node.tag, node.fallback);
  const chain: string[] = [];
  let current: string | null | undefined = tag;
  while (current !== null && current !== undefined) {
    if (chain.includes(current)) return null;
    chain.push(current);
    current = fallbackByTag.get(current) ?? null;
  }
  return chain;
}

function hasUsableValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  return true;
}

/**
 * Resolve localized fields for a requested locale from a canonical source and
 * translation rows. Default locale reads source fields. Required fields must be
 * approved at the current source version (never fallback); descriptive fields
 * follow only the explicit fallback chain and may end at the default locale.
 */
export function resolveLocalizedFields(input: {
  source: LocalizationSourceFields;
  translations: readonly LocalizationTranslationRow[];
  locales: readonly LocaleFallbackNode[];
  requestedLocale: string;
  defaultLocale: string;
}): LocalizationResolution {
  const sourceFields = input.source.fields;
  if (input.requestedLocale === input.defaultLocale) {
    return { ok: true, fields: { ...sourceFields }, fallbackFields: [], usedFallback: false };
  }
  const chain = resolveFallbackChain(input.locales, input.requestedLocale) ?? [
    input.requestedLocale,
  ];
  const usableCurrent = (locale: string, field: string): unknown | undefined => {
    const row = input.translations.find(
      (candidate) =>
        candidate.locale === locale &&
        candidate.field === field &&
        candidate.sourceVersion === input.source.version &&
        candidate.state === "approved" &&
        hasUsableValue(candidate.value),
    );
    return row?.value;
  };
  const fields: Record<string, unknown> = {};
  const fallbackFields: Array<{ field: string; fromLocale: string }> = [];
  const missingRequired: string[] = [];
  const required = new Set(input.source.requiredFields);
  for (const field of Object.keys(sourceFields)) {
    const requestedValue = usableCurrent(input.requestedLocale, field);
    if (requestedValue !== undefined) {
      fields[field] = requestedValue;
      continue;
    }
    if (required.has(field)) {
      missingRequired.push(field);
      continue;
    }
    let resolved = false;
    for (const fallbackLocale of chain.slice(1)) {
      if (fallbackLocale === input.defaultLocale) {
        const sourceValue = sourceFields[field];
        if (hasUsableValue(sourceValue)) {
          fields[field] = sourceValue;
          fallbackFields.push({ field, fromLocale: fallbackLocale });
          resolved = true;
          break;
        }
        continue;
      }
      const fallbackValue = usableCurrent(fallbackLocale, field);
      if (fallbackValue !== undefined) {
        fields[field] = fallbackValue;
        fallbackFields.push({ field, fromLocale: fallbackLocale });
        resolved = true;
        break;
      }
    }
    void resolved;
  }
  if (missingRequired.length > 0) return { ok: false, missingRequired };
  return {
    ok: true,
    fields,
    fallbackFields,
    usedFallback: fallbackFields.length > 0,
  };
}
