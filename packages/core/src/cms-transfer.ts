import type { CmsFieldDefinition, CmsFieldType } from "./cms";

export type CsvTableResult =
  | { readonly ok: true; readonly headers: string[]; readonly rows: string[][] }
  | { readonly ok: false; readonly message: string };

export function parseCsvTable(input: string): CsvTableResult {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldStarted = false;
  let quoteClosed = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          quoteClosed = true;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      if (field.length > 0 || fieldStarted || quoteClosed) {
        return { ok: false, message: "Unexpected quote inside an unquoted CSV field." };
      }
      inQuotes = true;
      fieldStarted = true;
      continue;
    }
    if (char === ",") {
      row.push(field);
      field = "";
      fieldStarted = false;
      quoteClosed = false;
      continue;
    }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      field = "";
      fieldStarted = false;
      quoteClosed = false;
      if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
      row = [];
      continue;
    }
    if (quoteClosed) {
      return { ok: false, message: "Unexpected text after a closing CSV quote." };
    }
    field += char;
    if (char.trim().length > 0) fieldStarted = true;
  }
  if (inQuotes) return { ok: false, message: "Unterminated quoted CSV field." };
  if (quoteClosed && field.length > 0) {
    return { ok: false, message: "Unexpected text after a closing CSV quote." };
  }
  if (field.length > 0 || row.length > 0 || fieldStarted) {
    row.push(field);
    if (row.some((cell) => cell.trim().length > 0)) rows.push(row);
  }
  if (rows.length === 0) return { ok: false, message: "CSV input has no header row." };
  const headerRow = rows[0] ?? [];
  const headers = headerRow.map((cell) => cell.trim());
  if (headers.some((header) => header.length === 0)) {
    return { ok: false, message: "CSV headers must not be empty." };
  }
  if (new Set(headers).size !== headers.length) {
    return { ok: false, message: "CSV headers must be unique." };
  }
  const dataRows = rows.slice(1);
  for (const [rowIndex, dataRow] of dataRows.entries()) {
    if (dataRow.length !== headers.length) {
      return {
        ok: false,
        message: `CSV row ${rowIndex + 1} has ${dataRow.length} column(s); expected ${headers.length}.`,
      };
    }
  }
  return { ok: true, headers, rows: dataRows };
}

export function stringifyCsvTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const escapeCsvCell = (value: string): string =>
    /[",\r\n]/.test(value) || /^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) lines.push(row.map(escapeCsvCell).join(","));
  return `${lines.join("\n")}\n`;
}

export type CmsConvertResult =
  | { readonly ok: true; readonly value: unknown; readonly omit: boolean }
  | { readonly ok: false; readonly message: string };

export function parseCsvCmsValue(field: CmsFieldDefinition, raw: string): CmsConvertResult {
  if (raw.trim().length === 0) return { ok: true, value: undefined, omit: true };
  if (field.type === "text" || field.type === "rich_text") {
    return { ok: true, value: raw, omit: false };
  }
  if (field.type === "computed") return { ok: true, value: undefined, omit: true };
  if (field.type === "media") return { ok: true, value: raw.trim(), omit: false };
  if (field.type === "select") {
    const value = raw.trim();
    if (!(field.options ?? []).includes(value)) {
      return { ok: false, message: "Value must be one of the declared options." };
    }
    return { ok: true, value, omit: false };
  }
  if (field.type === "number") {
    const value = Number(raw.trim());
    if (!Number.isFinite(value)) {
      return { ok: false, message: "Value must be a finite number." };
    }
    return { ok: true, value, omit: false };
  }
  if (field.type === "boolean") {
    const normalized = raw.trim().toLowerCase();
    if (normalized === "true") return { ok: true, value: true, omit: false };
    if (normalized === "false") return { ok: true, value: false, omit: false };
    return { ok: false, message: "Value must be true or false." };
  }
  if (field.type === "relation" && !field.multiple) {
    return { ok: true, value: raw.trim(), omit: false };
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (field.type === "repeater" && !Array.isArray(parsed)) {
      return { ok: false, message: "Repeater CSV cells must contain a JSON array." };
    }
    if (field.type === "relation" && !Array.isArray(parsed)) {
      return { ok: false, message: "Multiple relation CSV cells must contain a JSON array." };
    }
    return { ok: true, value: parsed, omit: false };
  } catch {
    return { ok: false, message: "Value must be valid JSON for this field type." };
  }
}

export function convertCmsMigrationValue(input: {
  readonly fromType: CmsFieldType;
  readonly toType: CmsFieldType;
  readonly options?: readonly string[];
  readonly value: unknown;
}): CmsConvertResult {
  const { fromType, toType, value } = input;
  if (value === undefined || value === null) return { ok: true, value: undefined, omit: true };
  if (fromType === toType) return { ok: true, value, omit: false };
  const scalarTypes: readonly CmsFieldType[] = ["text", "number", "boolean", "select"];
  if (!scalarTypes.includes(fromType) || !scalarTypes.includes(toType)) {
    return {
      ok: false,
      message: `Converting ${fromType} to ${toType} is not supported.`,
    };
  }
  if (toType === "text") {
    if (typeof value === "string") return { ok: true, value, omit: false };
    if (typeof value === "number" && Number.isFinite(value)) {
      return { ok: true, value: String(value), omit: false };
    }
    if (typeof value === "boolean") {
      return { ok: true, value: value ? "true" : "false", omit: false };
    }
    return { ok: false, message: "Value cannot be converted to text." };
  }
  if (toType === "number") {
    if (typeof value === "number" && Number.isFinite(value)) {
      return { ok: true, value, omit: false };
    }
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        return { ok: false, message: "Empty text cannot be converted to a number." };
      }
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) return { ok: true, value: parsed, omit: false };
    }
    return { ok: false, message: "Value cannot be converted to a finite number." };
  }
  if (toType === "boolean") {
    if (typeof value === "boolean") return { ok: true, value, omit: false };
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (normalized === "true") return { ok: true, value: true, omit: false };
      if (normalized === "false") return { ok: true, value: false, omit: false };
    }
    return { ok: false, message: "Value cannot be converted to true or false." };
  }
  let candidate: string;
  if (typeof value === "string") candidate = value;
  else if (typeof value === "number" && Number.isFinite(value)) candidate = String(value);
  else if (typeof value === "boolean") candidate = value ? "true" : "false";
  else return { ok: false, message: "Value cannot be converted to a select option." };
  if (!(input.options ?? []).includes(candidate)) {
    return { ok: false, message: "Value is not one of the declared select options." };
  }
  return { ok: true, value: candidate, omit: false };
}

export function cmsCsvCellValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}
