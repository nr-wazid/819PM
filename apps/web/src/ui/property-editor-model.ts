export type PropertyValueType = "string" | "number" | "boolean" | "null" | "json";

export interface PropertyRow {
  readonly id: string;
  readonly key: string;
  readonly valueType: PropertyValueType;
  readonly valueText: string;
}

export interface ParsedProperties {
  readonly rows: PropertyRow[];
  readonly error: string;
}

let rowIdCounter = 1;

export function createPropertyRowId(prefix: string): string {
  const id = `${prefix}-${rowIdCounter}`;
  rowIdCounter += 1;
  return id;
}

export function parseJsonObject(value: string): {
  object: Record<string, unknown> | null;
  error: string;
} {
  try {
    const parsed = JSON.parse(value);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { object: null, error: "Value must be a JSON object." };
    }
    return { object: parsed as Record<string, unknown>, error: "" };
  } catch {
    return { object: null, error: "Value is not valid JSON." };
  }
}

export function propertyValueType(value: unknown): PropertyValueType {
  if (typeof value === "string") return "string";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (value === null) return "null";
  return "json";
}

export function propertyValueText(value: unknown, type: PropertyValueType): string {
  if (type === "string") return typeof value === "string" ? value : String(value ?? "");
  if (type === "number")
    return typeof value === "number" && Number.isFinite(value) ? String(value) : "0";
  if (type === "boolean") return value === true ? "true" : "false";
  if (type === "null") return "null";
  return JSON.stringify(value);
}

export function propertiesFromValue(value: string, idPrefix: string): ParsedProperties {
  const { object, error } = parseJsonObject(value);
  if (!object) return { rows: [], error };
  return {
    rows: Object.entries(object).map(([key, entryValue]) => {
      const type = propertyValueType(entryValue);
      return {
        id: createPropertyRowId(idPrefix),
        key,
        valueType: type,
        valueText: propertyValueText(entryValue, type),
      };
    }),
    error: "",
  };
}

export function coercePropertyValue(type: PropertyValueType, text: string): unknown {
  if (type === "string") return text;
  if (type === "number") {
    const trimmed = text.trim();
    if (trimmed.length === 0) return 0;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (type === "boolean") return text === "true";
  if (type === "null") return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function serializeProperties(rows: readonly PropertyRow[]): string {
  const object: Record<string, unknown> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (key.length === 0) continue;
    object[key] = coercePropertyValue(row.valueType, row.valueText);
  }
  return JSON.stringify(object, null, 2);
}

export function convertPropertyRowType(row: PropertyRow, nextType: PropertyValueType): PropertyRow {
  if (row.valueType === nextType) return row;
  let valueText = row.valueText;
  if (nextType === "boolean") {
    valueText = row.valueText.trim().toLowerCase() === "true" ? "true" : "false";
  } else if (nextType === "null") {
    valueText = "null";
  } else if (nextType === "number") {
    const parsed = Number(row.valueText.trim());
    valueText = row.valueText.trim().length > 0 && Number.isFinite(parsed) ? String(parsed) : "0";
  } else if (nextType === "json") {
    if (row.valueType === "string") {
      try {
        const parsed: unknown = JSON.parse(row.valueText);
        valueText = JSON.stringify(parsed);
      } catch {
        valueText = JSON.stringify(row.valueText);
      }
    } else if (row.valueType === "null") {
      valueText = "null";
    }
  } else if (nextType === "string") {
    if (row.valueType === "null") {
      valueText = "";
    } else if (row.valueType === "json") {
      try {
        const parsed: unknown = JSON.parse(row.valueText);
        valueText = typeof parsed === "string" ? parsed : row.valueText;
      } catch {
        valueText = row.valueText;
      }
    }
  }
  return { ...row, valueType: nextType, valueText };
}
