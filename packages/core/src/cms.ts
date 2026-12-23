export const CMS_FIELD_TYPES = ["text", "number", "boolean", "select"] as const;
export type CmsFieldType = (typeof CMS_FIELD_TYPES)[number];

export interface CmsFieldDefinition {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly type: CmsFieldType;
  readonly required: boolean;
  readonly unique: boolean;
  readonly options?: readonly string[];
}

export interface CmsValueError {
  readonly fieldId: string;
  readonly fieldKey: string;
  readonly message: string;
}

export type CmsValueValidation =
  | { readonly ok: true; readonly data: Record<string, unknown> }
  | { readonly ok: false; readonly errors: readonly CmsValueError[] };

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string" && value.trim().length === 0) return true;
  return false;
}

export function validateCmsValues(
  fields: readonly CmsFieldDefinition[],
  values: Readonly<Record<string, unknown>>,
): CmsValueValidation {
  const errors: CmsValueError[] = [];
  const data: Record<string, unknown> = {};
  const byInputKey = new Map<string, CmsFieldDefinition>();
  for (const field of fields) {
    byInputKey.set(field.id, field);
    byInputKey.set(field.key, field);
  }
  const assigned = new Set<string>();
  for (const [inputKey, rawValue] of Object.entries(values)) {
    const field = byInputKey.get(inputKey);
    if (!field) {
      errors.push({ fieldId: inputKey, fieldKey: inputKey, message: "Unknown field." });
      continue;
    }
    if (assigned.has(field.id)) {
      errors.push({
        fieldId: field.id,
        fieldKey: field.key,
        message: "Field value provided more than once.",
      });
      continue;
    }
    assigned.add(field.id);
    if (isEmptyValue(rawValue)) {
      if (field.required) {
        errors.push({ fieldId: field.id, fieldKey: field.key, message: "Field is required." });
      }
      continue;
    }
    if (field.type === "text") {
      if (typeof rawValue !== "string" || rawValue.length > 5000) {
        errors.push({
          fieldId: field.id,
          fieldKey: field.key,
          message: "Value must be text up to 5000 characters.",
        });
        continue;
      }
      data[field.id] = rawValue;
      continue;
    }
    if (field.type === "number") {
      if (typeof rawValue !== "number" || !Number.isFinite(rawValue)) {
        errors.push({
          fieldId: field.id,
          fieldKey: field.key,
          message: "Value must be a finite number.",
        });
        continue;
      }
      data[field.id] = rawValue;
      continue;
    }
    if (field.type === "boolean") {
      if (typeof rawValue !== "boolean") {
        errors.push({
          fieldId: field.id,
          fieldKey: field.key,
          message: "Value must be true or false.",
        });
        continue;
      }
      data[field.id] = rawValue;
      continue;
    }
    if (typeof rawValue !== "string" || !(field.options ?? []).includes(rawValue)) {
      errors.push({
        fieldId: field.id,
        fieldKey: field.key,
        message: "Value must be one of the declared options.",
      });
      continue;
    }
    data[field.id] = rawValue;
  }
  for (const field of fields) {
    if (!field.required || assigned.has(field.id)) continue;
    errors.push({ fieldId: field.id, fieldKey: field.key, message: "Field is required." });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data };
}

export function normalizeCmsUniqueValue(field: CmsFieldDefinition, value: unknown): string {
  if (field.type === "text") return String(value).trim().toLowerCase();
  if (field.type === "select") return String(value).trim();
  if (field.type === "number") return String(value);
  return value === true ? "true" : "false";
}

export const CMS_FILTER_OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "contains"] as const;
export type CmsFilterOp = (typeof CMS_FILTER_OPS)[number];

export interface CmsFilter {
  readonly field: string;
  readonly op: CmsFilterOp;
  readonly value: string;
}

export function parseCmsFilter(
  input: string,
):
  | { readonly ok: true; readonly filter: CmsFilter }
  | { readonly ok: false; readonly message: string } {
  const first = input.indexOf(":");
  const second = input.indexOf(":", first + 1);
  if (first <= 0 || second <= first + 1) {
    return { ok: false, message: "Filter must use field:op:value syntax." };
  }
  const field = input.slice(0, first).trim();
  const op = input.slice(first + 1, second).trim();
  const value = input.slice(second + 1);
  if (!field || !value || !(CMS_FILTER_OPS as readonly string[]).includes(op)) {
    return { ok: false, message: "Filter field, operator and value are required." };
  }
  return { ok: true, filter: { field, op: op as CmsFilterOp, value } };
}

export function matchesCmsFilter(
  field: CmsFieldDefinition,
  value: unknown,
  filter: CmsFilter,
):
  | { readonly ok: true; readonly matched: boolean }
  | { readonly ok: false; readonly message: string } {
  if (field.type === "number") {
    const expected = Number(filter.value);
    if (!Number.isFinite(expected)) {
      return { ok: false, message: "Numeric filter value is required." };
    }
    if (typeof value !== "number") return { ok: true, matched: filter.op === "neq" };
    if (filter.op === "eq") return { ok: true, matched: value === expected };
    if (filter.op === "neq") return { ok: true, matched: value !== expected };
    if (filter.op === "gt") return { ok: true, matched: value > expected };
    if (filter.op === "gte") return { ok: true, matched: value >= expected };
    if (filter.op === "lt") return { ok: true, matched: value < expected };
    if (filter.op === "lte") return { ok: true, matched: value <= expected };
    return { ok: false, message: "contains is not supported for number fields." };
  }
  if (field.type === "boolean") {
    if (filter.value !== "true" && filter.value !== "false") {
      return { ok: false, message: "Boolean filter value must be true or false." };
    }
    if (filter.op !== "eq" && filter.op !== "neq") {
      return { ok: false, message: "Boolean fields support eq and neq filters." };
    }
    const expected = filter.value === "true";
    if (typeof value !== "boolean") return { ok: true, matched: filter.op === "neq" };
    return { ok: true, matched: filter.op === "eq" ? value === expected : value !== expected };
  }
  if (filter.op !== "eq" && filter.op !== "neq" && filter.op !== "contains") {
    return { ok: false, message: "Text/select fields support eq, neq and contains filters." };
  }
  if (typeof value !== "string") return { ok: true, matched: filter.op === "neq" };
  if (filter.op === "eq") return { ok: true, matched: value === filter.value };
  if (filter.op === "neq") return { ok: true, matched: value !== filter.value };
  return {
    ok: true,
    matched: value.toLowerCase().includes(filter.value.toLowerCase()),
  };
}

export const CMS_COLLECTION_PRESETS = {
  blog: {
    key: "blog",
    fields: [
      { key: "title", label: "Title", type: "text", required: true, unique: false },
      { key: "slug", label: "Slug", type: "text", required: true, unique: true },
      { key: "excerpt", label: "Excerpt", type: "text", required: false, unique: false },
      { key: "body", label: "Body", type: "text", required: true, unique: false },
    ],
  },
} as const;
