export const CRM_CHANNEL_KINDS = ["email", "phone", "subject"] as const;
export type CrmChannelKind = (typeof CRM_CHANNEL_KINDS)[number];

export const CRM_TAG_MAX_LENGTH = 40;
export const CRM_CUSTOM_FIELD_MAX_KEYS = 30;
export const CRM_CUSTOM_FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
export const CRM_CUSTOM_FIELD_VALUE_MAX_LENGTH = 500;

export interface NormalizedCrmTag {
  readonly label: string;
  readonly normalized: string;
}

export type NormalizeCrmTagResult = { readonly ok: true; readonly tag: NormalizedCrmTag };
export type NormalizeCrmTagsResult =
  { readonly ok: true; readonly tags: readonly NormalizedCrmTag[] } | { readonly ok: false };

export type CrmCustomFieldValue = string | number | boolean;

export type NormalizeCrmCustomFieldsResult =
  | {
      readonly ok: true;
      readonly changes: Readonly<Record<string, CrmCustomFieldValue | null>>;
    }
  | { readonly ok: false };

export type MergeCrmCustomFieldsResult = {
  readonly fields: Record<string, unknown>;
  readonly changedKeys: readonly string[];
};

export function normalizeCrmChannelValue(kind: CrmChannelKind, raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 300) return null;
  if (kind === "email") {
    const normalized = trimmed.toLowerCase();
    if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return null;
    return normalized;
  }
  if (kind === "phone") {
    const compact = trimmed.replace(/[\s().-]+/g, "");
    if (!/^\+?\d{5,20}$/.test(compact)) return null;
    return compact;
  }
  const compact = trimmed.replace(/\s+/g, "");
  if (compact.length === 0 || compact.length > 200) return null;
  return compact.includes("@") ? compact.toLowerCase() : compact;
}

function hasDisallowedControl(value: string, allowLineWhitespace: boolean): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 127) return true;
    if (code < 32) {
      if (allowLineWhitespace && (code === 9 || code === 10 || code === 13)) continue;
      return true;
    }
  }
  return false;
}

export function normalizeCrmTag(raw: string): NormalizedCrmTag | null {
  if (typeof raw !== "string") return null;
  const label = raw.trim().replace(/\s+/g, " ");
  if (label.length === 0 || label.length > CRM_TAG_MAX_LENGTH) return null;
  if (hasDisallowedControl(label, false)) return null;
  return { label, normalized: label.toLowerCase() };
}

export function normalizeCrmTags(values: readonly string[]): NormalizeCrmTagsResult {
  const byNormalized = new Map<string, NormalizedCrmTag>();
  for (const value of values) {
    const tag = normalizeCrmTag(value);
    if (!tag) return { ok: false };
    if (!byNormalized.has(tag.normalized)) byNormalized.set(tag.normalized, tag);
  }
  return { ok: true, tags: [...byNormalized.values()] };
}

function isCrmCustomFieldValue(value: unknown): value is CrmCustomFieldValue {
  if (typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "string") {
    return value.length <= CRM_CUSTOM_FIELD_VALUE_MAX_LENGTH && !hasDisallowedControl(value, true);
  }
  return false;
}

export function normalizeCrmCustomFields(
  input: Readonly<Record<string, unknown>>,
): NormalizeCrmCustomFieldsResult {
  const entries = Object.entries(input);
  if (entries.length > CRM_CUSTOM_FIELD_MAX_KEYS) return { ok: false };
  const changes: Record<string, CrmCustomFieldValue | null> = {};
  for (const [key, value] of entries) {
    if (!CRM_CUSTOM_FIELD_KEY_PATTERN.test(key)) return { ok: false };
    if (key === "constructor" || key === "prototype") return { ok: false };
    if (value === null) {
      changes[key] = null;
      continue;
    }
    if (!isCrmCustomFieldValue(value)) return { ok: false };
    changes[key] = value;
  }
  return { ok: true, changes };
}

export function mergeCrmCustomFields(
  existing: Readonly<Record<string, unknown>>,
  changes: Readonly<Record<string, CrmCustomFieldValue | null>>,
): MergeCrmCustomFieldsResult {
  const fields: Record<string, unknown> = { ...existing };
  const changedKeys: string[] = [];
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) {
      if (Object.hasOwn(fields, key)) {
        delete fields[key];
        changedKeys.push(key);
      }
      continue;
    }
    if (!Object.hasOwn(fields, key) || fields[key] !== value) {
      fields[key] = value;
      changedKeys.push(key);
    }
  }
  return { fields, changedKeys: changedKeys.sort() };
}
