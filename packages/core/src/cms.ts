export const CMS_FIELD_TYPES = [
  "text",
  "rich_text",
  "number",
  "boolean",
  "select",
  "media",
  "repeater",
  "relation",
  "computed",
] as const;
export type CmsFieldType = (typeof CMS_FIELD_TYPES)[number];

export const CMS_SUBFIELD_TYPES = [
  "text",
  "rich_text",
  "number",
  "boolean",
  "select",
  "media",
] as const;
export type CmsSubfieldType = (typeof CMS_SUBFIELD_TYPES)[number];

export interface CmsSubfieldDefinition {
  readonly key: string;
  readonly label: string;
  readonly type: CmsSubfieldType;
  readonly required: boolean;
  readonly options?: readonly string[];
  readonly min?: number;
  readonly max?: number;
}

export interface CmsFieldDefinition {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly type: CmsFieldType;
  readonly required: boolean;
  readonly unique: boolean;
  readonly options?: readonly string[];
  readonly subfields?: readonly CmsSubfieldDefinition[];
  readonly targetCollection?: string;
  readonly multiple?: boolean;
  readonly formula?: string;
  readonly readAbility?: string;
  readonly writeAbility?: string;
  readonly min?: number;
  readonly max?: number;
}

export interface CmsValueError {
  readonly fieldId: string;
  readonly fieldKey: string;
  readonly message: string;
}

export type CmsValueValidation =
  | { readonly ok: true; readonly data: Record<string, unknown> }
  | { readonly ok: false; readonly errors: readonly CmsValueError[] };

export function isEmptyCmsValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string" && value.trim().length === 0) return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

const RICH_TEXT_ALLOWED = new Set([
  "p",
  "br",
  "strong",
  "em",
  "b",
  "i",
  "ul",
  "ol",
  "li",
  "a",
  "blockquote",
  "h2",
  "h3",
  "h4",
  "code",
  "pre",
]);
const RICH_TEXT_FORBIDDEN_TAG =
  /<(script|style|iframe|object|embed|svg|math|form|input|textarea|select|template)\b/i;
const RICH_TEXT_EVENT_ATTR = /\son[a-z]+\s*=/i;
const RICH_TEXT_BAD_SCHEME = /javascript\s*:|data\s*:\s*text\/html|vbscript\s*:/i;
const MAX_RICH_TEXT_LENGTH = 20_000;

function escapeHtmlText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replaceAll('"', "&quot;");
}

function parseHref(attrs: string): { ok: true; href: string } | { ok: false; message: string } {
  if (attrs.trim().length === 0) return { ok: false, message: "Rich text link requires an href." };
  const match = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
  if (!match) return { ok: false, message: "Rich text link requires a valid href attribute." };
  const raw = (match[1] ?? match[2] ?? match[3] ?? "").trim();
  if (raw.length === 0 || raw.length > 1000) {
    return { ok: false, message: "Rich text link URL is invalid." };
  }
  if (RICH_TEXT_BAD_SCHEME.test(raw)) {
    return { ok: false, message: "Rich text link URL scheme is not allowed." };
  }
  const relative = raw.startsWith("/") || raw.startsWith("#");
  const allowedScheme = /^(https?:\/\/|mailto:|tel:)/i.test(raw);
  if (!relative && !allowedScheme) {
    return {
      ok: false,
      message: "Rich text link URL must be http, https, mailto, tel, root-relative or a fragment.",
    };
  }
  return { ok: true, href: raw };
}

export function sanitizeRichText(
  input: string,
): { readonly ok: true; readonly html: string } | { readonly ok: false; readonly message: string } {
  if (input.length > MAX_RICH_TEXT_LENGTH) {
    return { ok: false, message: "Rich text exceeds the maximum length." };
  }
  if (input.includes("<!--")) {
    return { ok: false, message: "Rich text comments are not allowed." };
  }
  if (
    RICH_TEXT_FORBIDDEN_TAG.test(input) ||
    RICH_TEXT_EVENT_ATTR.test(input) ||
    RICH_TEXT_BAD_SCHEME.test(input)
  ) {
    return { ok: false, message: "Rich text contains disallowed markup." };
  }
  const tokens = input.match(/<\/?[a-zA-Z][^>]*>|[^<]+|</g) ?? [];
  const output: string[] = [];
  const stack: string[] = [];
  for (const token of tokens) {
    if (!token.startsWith("<")) {
      output.push(escapeHtmlText(token));
      continue;
    }
    if (token === "<") {
      output.push("&lt;");
      continue;
    }
    const match = /^<\s*(\/?)\s*([a-zA-Z0-9]+)([^>]*)>$/.exec(token);
    if (!match) {
      return { ok: false, message: "Rich text contains malformed markup." };
    }
    const closing = match[1] === "/";
    const tag = (match[2] ?? "").toLowerCase();
    const attrs = match[3] ?? "";
    if (!RICH_TEXT_ALLOWED.has(tag)) {
      if (closing) continue;
      // Strip unknown tags while preserving their text content.
      continue;
    }
    if (closing) {
      if (tag === "br") continue;
      const index = stack.lastIndexOf(tag);
      if (index < 0) continue;
      while (stack.length > index) {
        const popped = stack.pop();
        if (popped) output.push(`</${popped}>`);
      }
      continue;
    }
    if (tag === "br") {
      output.push("<br>");
      continue;
    }
    if (tag === "a") {
      if (attrs.trim().length > 0 && !/^\s*href\s*=/.test(attrs)) {
        return { ok: false, message: "Rich text links support only href attributes." };
      }
      const href = parseHref(attrs);
      if (!href.ok) return href;
      output.push(`<a href="${escapeHtmlAttribute(href.href)}" rel="noopener noreferrer">`);
      stack.push("a");
      continue;
    }
    if (attrs.trim().length > 0) {
      return { ok: false, message: "Rich text formatting tags do not accept attributes." };
    }
    output.push(`<${tag}>`);
    stack.push(tag);
  }
  while (stack.length > 0) {
    const popped = stack.pop();
    if (popped) output.push(`</${popped}>`);
  }
  return { ok: true, html: output.join("") };
}

export function stripRichText(html: string): string {
  return html
    .replace(/<br>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replace(/\s+/g, " ")
    .trim();
}

function validateSubfieldValue(
  subfield: CmsSubfieldDefinition,
  rawValue: unknown,
  path: string,
  errors: CmsValueError[],
  fieldId: string,
): { present: boolean; value?: unknown } {
  if (isEmptyCmsValue(rawValue)) {
    if (subfield.required) {
      errors.push({ fieldId, fieldKey: path, message: "Field is required." });
    }
    return { present: false };
  }
  if (subfield.type === "text") {
    if (typeof rawValue !== "string" || rawValue.length > 5000) {
      errors.push({
        fieldId,
        fieldKey: path,
        message: "Value must be text up to 5000 characters.",
      });
      return { present: true };
    }
    return { present: true, value: rawValue };
  }
  if (subfield.type === "rich_text") {
    if (typeof rawValue !== "string") {
      errors.push({ fieldId, fieldKey: path, message: "Value must be rich text." });
      return { present: true };
    }
    const sanitized = sanitizeRichText(rawValue);
    if (!sanitized.ok) {
      errors.push({ fieldId, fieldKey: path, message: sanitized.message });
      return { present: true };
    }
    return { present: true, value: sanitized.html };
  }
  if (subfield.type === "media") {
    if (typeof rawValue !== "string" || !/^[A-Za-z0-9._:-]{1,120}$/.test(rawValue.trim())) {
      errors.push({ fieldId, fieldKey: path, message: "Value must be an asset version id." });
      return { present: true };
    }
    return { present: true, value: rawValue.trim() };
  }
  if (subfield.type === "number") {
    if (typeof rawValue !== "number" || !Number.isFinite(rawValue)) {
      errors.push({ fieldId, fieldKey: path, message: "Value must be a finite number." });
      return { present: true };
    }
    if (subfield.min !== undefined && rawValue < subfield.min) {
      errors.push({ fieldId, fieldKey: path, message: `Value must be at least ${subfield.min}.` });
      return { present: true };
    }
    if (subfield.max !== undefined && rawValue > subfield.max) {
      errors.push({ fieldId, fieldKey: path, message: `Value must be at most ${subfield.max}.` });
      return { present: true };
    }
    return { present: true, value: rawValue };
  }
  if (subfield.type === "boolean") {
    if (typeof rawValue !== "boolean") {
      errors.push({ fieldId, fieldKey: path, message: "Value must be true or false." });
      return { present: true };
    }
    return { present: true, value: rawValue };
  }
  if (typeof rawValue !== "string" || !(subfield.options ?? []).includes(rawValue)) {
    errors.push({
      fieldId,
      fieldKey: path,
      message: "Value must be one of the declared options.",
    });
    return { present: true };
  }
  return { present: true, value: rawValue };
}

function validateRepeaterValue(
  field: CmsFieldDefinition,
  rawValue: unknown,
  errors: CmsValueError[],
): Record<string, unknown>[] | null {
  if (!Array.isArray(rawValue)) {
    errors.push({
      fieldId: field.id,
      fieldKey: field.key,
      message: "Value must be a list of items.",
    });
    return null;
  }
  if (rawValue.length > 50) {
    errors.push({
      fieldId: field.id,
      fieldKey: field.key,
      message: "Repeater allows at most 50 items.",
    });
    return null;
  }
  const subfields = field.subfields ?? [];
  const byKey = new Map(subfields.map((subfield) => [subfield.key, subfield]));
  const items: Record<string, unknown>[] = [];
  for (const [index, rawItem] of rawValue.entries()) {
    if (rawItem === null || typeof rawItem !== "object" || Array.isArray(rawItem)) {
      errors.push({
        fieldId: field.id,
        fieldKey: `${field.key}[${index}]`,
        message: "Repeater item must be an object.",
      });
      continue;
    }
    const itemRecord = rawItem as Record<string, unknown>;
    const item: Record<string, unknown> = {};
    const assigned = new Set<string>();
    for (const [key, value] of Object.entries(itemRecord)) {
      const subfield = byKey.get(key);
      if (!subfield) {
        errors.push({
          fieldId: field.id,
          fieldKey: `${field.key}[${index}].${key}`,
          message: "Unknown repeater field.",
        });
        continue;
      }
      assigned.add(subfield.key);
      const checked = validateSubfieldValue(
        subfield,
        value,
        `${field.key}[${index}].${subfield.key}`,
        errors,
        field.id,
      );
      if (checked.present && checked.value !== undefined) item[subfield.key] = checked.value;
    }
    for (const subfield of subfields) {
      if (subfield.required && !assigned.has(subfield.key)) {
        errors.push({
          fieldId: field.id,
          fieldKey: `${field.key}[${index}].${subfield.key}`,
          message: "Field is required.",
        });
      }
    }
    items.push(item);
  }
  return items;
}

export function validateCmsValues(
  fields: readonly CmsFieldDefinition[],
  values: Readonly<Record<string, unknown>>,
  options?: { readonly canWrite?: (field: CmsFieldDefinition) => boolean },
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
    if (field.type === "computed") {
      if (rawValue !== undefined) {
        errors.push({
          fieldId: field.id,
          fieldKey: field.key,
          message: "Computed fields are derived and cannot be written.",
        });
      }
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
    if (field.writeAbility && options?.canWrite && !options.canWrite(field)) {
      if (rawValue !== undefined) {
        errors.push({
          fieldId: field.id,
          fieldKey: field.key,
          message: "Write access denied for this field.",
        });
      }
      continue;
    }
    if (isEmptyCmsValue(rawValue)) {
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
    if (field.type === "rich_text") {
      if (typeof rawValue !== "string") {
        errors.push({
          fieldId: field.id,
          fieldKey: field.key,
          message: "Value must be rich text.",
        });
        continue;
      }
      const sanitized = sanitizeRichText(rawValue);
      if (!sanitized.ok) {
        errors.push({ fieldId: field.id, fieldKey: field.key, message: sanitized.message });
        continue;
      }
      if (sanitized.html.length === 0) {
        if (field.required) {
          errors.push({ fieldId: field.id, fieldKey: field.key, message: "Field is required." });
        }
        continue;
      }
      data[field.id] = sanitized.html;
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
      if (field.min !== undefined && rawValue < field.min) {
        errors.push({
          fieldId: field.id,
          fieldKey: field.key,
          message: `Value must be at least ${field.min}.`,
        });
        continue;
      }
      if (field.max !== undefined && rawValue > field.max) {
        errors.push({
          fieldId: field.id,
          fieldKey: field.key,
          message: `Value must be at most ${field.max}.`,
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
    if (field.type === "select") {
      if (typeof rawValue !== "string" || !(field.options ?? []).includes(rawValue)) {
        errors.push({
          fieldId: field.id,
          fieldKey: field.key,
          message: "Value must be one of the declared options.",
        });
        continue;
      }
      data[field.id] = rawValue;
      continue;
    }
    if (field.type === "media") {
      if (typeof rawValue !== "string" || !/^[A-Za-z0-9._:-]{1,120}$/.test(rawValue.trim())) {
        errors.push({
          fieldId: field.id,
          fieldKey: field.key,
          message: "Value must be an asset version id.",
        });
        continue;
      }
      data[field.id] = rawValue.trim();
      continue;
    }
    if (field.type === "relation") {
      const validId = (value: unknown): value is string =>
        typeof value === "string" && /^[A-Za-z0-9._:-]{1,120}$/.test(value.trim());
      if (field.multiple) {
        if (
          !Array.isArray(rawValue) ||
          rawValue.length > 100 ||
          rawValue.some((entry) => !validId(entry)) ||
          new Set(rawValue.map((entry) => String(entry).trim())).size !== rawValue.length
        ) {
          errors.push({
            fieldId: field.id,
            fieldKey: field.key,
            message: "Value must be a list of unique entry ids.",
          });
          continue;
        }
        data[field.id] = rawValue.map((entry) => String(entry).trim());
      } else {
        if (!validId(rawValue)) {
          errors.push({
            fieldId: field.id,
            fieldKey: field.key,
            message: "Value must be an entry id.",
          });
          continue;
        }
        data[field.id] = rawValue.trim();
      }
      continue;
    }
    if (field.type === "repeater") {
      const items = validateRepeaterValue(field, rawValue, errors);
      if (items !== null) data[field.id] = items;
    }
  }
  for (const field of fields) {
    if (field.type === "computed") continue;
    if (!field.required || assigned.has(field.id)) continue;
    errors.push({ fieldId: field.id, fieldKey: field.key, message: "Field is required." });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data };
}

export function normalizeCmsUniqueValue(field: CmsFieldDefinition, value: unknown): string {
  if (field.type === "text" || field.type === "rich_text")
    return String(value).trim().toLowerCase();
  if (field.type === "select") return String(value).trim();
  if (field.type === "number") return String(value);
  if (field.type === "boolean") return value === true ? "true" : "false";
  return typeof value === "string" ? value.trim() : JSON.stringify(value);
}

// --- Bounded computed value formulas ---

type FormulaAst =
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "identifier"; readonly name: string }
  | { readonly kind: "unary"; readonly op: "-"; readonly operand: FormulaAst }
  | {
      readonly kind: "binary";
      readonly op: "+" | "-" | "*" | "/";
      readonly left: FormulaAst;
      readonly right: FormulaAst;
    }
  | { readonly kind: "call"; readonly name: string; readonly args: readonly FormulaAst[] };

type FormulaToken =
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "identifier"; readonly value: string }
  | { readonly kind: "symbol"; readonly value: string };

const MAX_FORMULA_LENGTH = 200;
const MAX_FORMULA_TOKENS = 80;

function tokenizeCmsFormula(
  formula: string,
): { ok: true; tokens: FormulaToken[] } | { ok: false; message: string } {
  if (formula.trim().length === 0 || formula.length > MAX_FORMULA_LENGTH) {
    return { ok: false, message: "Formula must be 1 to 200 characters." };
  }
  const tokens: FormulaToken[] = [];
  let index = 0;
  while (index < formula.length) {
    const char = formula[index] ?? "";
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if ("+-*/(),".includes(char)) {
      tokens.push({ kind: "symbol", value: char });
      index += 1;
      continue;
    }
    if (/[0-9]/.test(char)) {
      let end = index + 1;
      while (end < formula.length && /[0-9.]/.test(formula[end] ?? "")) end += 1;
      const text = formula.slice(index, end);
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text) || !Number.isFinite(Number(text))) {
        return { ok: false, message: "Formula contains an invalid number." };
      }
      tokens.push({ kind: "number", value: Number(text) });
      index = end;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      let end = index + 1;
      while (end < formula.length && /[A-Za-z0-9_]/.test(formula[end] ?? "")) end += 1;
      tokens.push({ kind: "identifier", value: formula.slice(index, end) });
      index = end;
      continue;
    }
    return { ok: false, message: "Formula contains unsupported characters." };
  }
  if (tokens.length === 0) return { ok: false, message: "Formula is empty." };
  if (tokens.length > MAX_FORMULA_TOKENS) {
    return { ok: false, message: "Formula is too complex." };
  }
  return { ok: true, tokens };
}

function parseCmsFormulaAst(
  formula: string,
): { ok: true; ast: FormulaAst } | { ok: false; message: string } {
  const tokenized = tokenizeCmsFormula(formula);
  if (!tokenized.ok) return tokenized;
  const tokens = tokenized.tokens;
  let position = 0;
  let depth = 0;
  const peek = (): FormulaToken | undefined => tokens[position];
  const consume = (): FormulaToken | undefined => tokens[position++];
  const fail = (message: string): { ok: false; message: string } => ({ ok: false, message });

  function parseExpression(): FormulaAst {
    let node = parseTerm();
    for (;;) {
      const next = peek();
      if (next?.kind !== "symbol" || (next.value !== "+" && next.value !== "-")) break;
      consume();
      const right = parseTerm();
      node = { kind: "binary", op: next.value, left: node, right };
    }
    return node;
  }
  function parseTerm(): FormulaAst {
    let node = parseFactor();
    for (;;) {
      const next = peek();
      if (next?.kind !== "symbol" || (next.value !== "*" && next.value !== "/")) break;
      consume();
      const right = parseFactor();
      node = { kind: "binary", op: next.value, left: node, right };
    }
    return node;
  }
  function parseFactor(): FormulaAst {
    const token = consume();
    if (!token) throw new Error("Unexpected end of formula.");
    if (token.kind === "symbol" && token.value === "-") {
      return { kind: "unary", op: "-", operand: parseFactor() };
    }
    if (token.kind === "symbol" && token.value === "(") {
      depth += 1;
      if (depth > 12) throw new Error("Formula nesting is too deep.");
      const node = parseExpression();
      const closing = consume();
      if (closing?.kind !== "symbol" || closing.value !== ")") {
        throw new Error("Formula is missing a closing parenthesis.");
      }
      depth -= 1;
      return node;
    }
    if (token.kind === "number") return { kind: "number", value: token.value };
    if (token.kind === "identifier") {
      if (["__proto__", "constructor", "prototype"].includes(token.value)) {
        throw new Error("Formula contains a reserved identifier.");
      }
      const next = peek();
      if (next?.kind === "symbol" && next.value === "(") {
        consume();
        const args: FormulaAst[] = [];
        const closing = peek();
        if (closing?.kind === "symbol" && closing.value === ")") {
          consume();
        } else {
          for (;;) {
            args.push(parseExpression());
            const separator = consume();
            if (separator?.kind === "symbol" && separator.value === ")") break;
            if (separator?.kind !== "symbol" || separator.value !== ",") {
              throw new Error("Formula function arguments are malformed.");
            }
            if (args.length > 20) throw new Error("Formula has too many arguments.");
          }
        }
        if (token.value !== "sum" && token.value !== "concat") {
          throw new Error(`Unknown formula function ${token.value}.`);
        }
        if (args.length === 0)
          throw new Error(`Formula function ${token.value} requires arguments.`);
        return { kind: "call", name: token.value, args };
      }
      return { kind: "identifier", name: token.value };
    }
    throw new Error("Formula is not valid.");
  }

  try {
    const ast = parseExpression();
    if (position !== tokens.length) return fail("Formula has unexpected trailing content.");
    return { ok: true, ast };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Formula is invalid.");
  }
}

export function validateCmsFormula(formula: string): {
  readonly ok: boolean;
  readonly message?: string;
} {
  const parsed = parseCmsFormulaAst(formula);
  return parsed.ok ? { ok: true } : { ok: false, message: parsed.message };
}

export type CmsFormulaResult =
  | { readonly ok: true; readonly value: number | string }
  | { readonly ok: false; readonly message: string };

export function evaluateCmsFormula(
  formula: string,
  resolve: (
    name: string,
  ) =>
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly message: string },
): CmsFormulaResult {
  const parsed = parseCmsFormulaAst(formula);
  if (!parsed.ok) return parsed;
  const evalNode = (node: FormulaAst): number | string => {
    if (node.kind === "number") return node.value;
    if (node.kind === "identifier") {
      const resolved = resolve(node.name);
      if (!resolved.ok) throw new Error(resolved.message);
      if (
        typeof resolved.value !== "number" &&
        typeof resolved.value !== "string" &&
        typeof resolved.value !== "boolean"
      ) {
        throw new Error(`Field ${node.name} cannot be used in a formula.`);
      }
      return typeof resolved.value === "boolean"
        ? resolved.value
          ? "true"
          : "false"
        : resolved.value;
    }
    if (node.kind === "unary") {
      const operand = evalNode(node.operand);
      if (typeof operand !== "number") throw new Error("Unary minus requires a number.");
      return -operand;
    }
    if (node.kind === "binary") {
      const left = evalNode(node.left);
      const right = evalNode(node.right);
      if (typeof left !== "number" || typeof right !== "number") {
        throw new Error("Arithmetic requires numeric fields.");
      }
      if (node.op === "+") return left + right;
      if (node.op === "-") return left - right;
      if (node.op === "*") return left * right;
      if (right === 0) throw new Error("Formula division by zero.");
      return left / right;
    }
    const args = node.args.map(evalNode);
    if (node.name === "sum") {
      if (args.some((value) => typeof value !== "number")) {
        throw new Error("sum() requires numeric arguments.");
      }
      const total = args.reduce<number>((sum, value) => sum + (value as number), 0);
      return total;
    }
    return args.map((value) => String(value)).join("");
  };
  try {
    const value = evalNode(parsed.ast);
    if (typeof value === "number" && !Number.isFinite(value)) {
      return { ok: false, message: "Formula produced a non-finite number." };
    }
    return { ok: true, value };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Formula could not be evaluated.",
    };
  }
}

export function deriveCmsFields(
  fields: readonly CmsFieldDefinition[],
  data: Readonly<Record<string, unknown>>,
  options?: { readonly readable?: (field: CmsFieldDefinition) => boolean },
): Record<string, unknown> {
  const readable = (field: CmsFieldDefinition): boolean => options?.readable?.(field) ?? true;
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const byId = new Map(fields.map((field) => [field.id, field]));
  const derived: Record<string, unknown> = {};
  for (const field of fields) {
    if (field.type === "computed") continue;
    if (!readable(field)) continue;
    if (data[field.id] !== undefined) derived[field.id] = data[field.id];
  }
  for (const field of fields) {
    if (field.type !== "computed" || !field.formula || !readable(field)) continue;
    const result = evaluateCmsFormula(field.formula, (name) => {
      const source = byKey.get(name) ?? byId.get(name);
      if (!source) return { ok: false, message: `Unknown field ${name}.` };
      if (source.type === "computed")
        return { ok: false, message: "Computed fields cannot reference other computed fields." };
      if (!readable(source)) return { ok: false, message: `Field ${name} is not readable.` };
      const value = data[source.id];
      if (value === undefined) return { ok: false, message: `Field ${name} is missing.` };
      return { ok: true, value };
    });
    if (result.ok) derived[field.id] = result.value;
  }
  return derived;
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
  if (field.type === "repeater") {
    return { ok: false, message: "Repeater fields cannot be filtered." };
  }
  if (field.type === "computed") {
    if (typeof value === "number") {
      return matchesCmsFilter({ ...field, type: "number" }, value, filter);
    }
    if (typeof value === "string") {
      return matchesCmsFilter({ ...field, type: "text" }, value, filter);
    }
    if (typeof value === "boolean") {
      return matchesCmsFilter({ ...field, type: "boolean" }, value, filter);
    }
    return { ok: true, matched: filter.op === "neq" };
  }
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
  if (field.type === "relation" && field.multiple) {
    if (filter.op !== "contains" && filter.op !== "neq") {
      return { ok: false, message: "Multiple relation fields support contains and neq filters." };
    }
    const values = Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === "string")
      : [];
    const has = values.some((entry) => entry.toLowerCase().includes(filter.value.toLowerCase()));
    return { ok: true, matched: filter.op === "contains" ? has : !has };
  }
  if (field.type === "relation") {
    if (filter.op !== "eq" && filter.op !== "neq" && filter.op !== "contains") {
      return { ok: false, message: "Relation fields support eq, neq and contains filters." };
    }
    if (typeof value !== "string") return { ok: true, matched: filter.op === "neq" };
    if (filter.op === "eq") return { ok: true, matched: value === filter.value };
    if (filter.op === "neq") return { ok: true, matched: value !== filter.value };
    return { ok: true, matched: value.toLowerCase().includes(filter.value.toLowerCase()) };
  }
  if (field.type === "media") {
    if (filter.op !== "eq" && filter.op !== "neq" && filter.op !== "contains") {
      return { ok: false, message: "Media fields support eq, neq and contains filters." };
    }
    if (typeof value !== "string") return { ok: true, matched: filter.op === "neq" };
    if (filter.op === "eq") return { ok: true, matched: value === filter.value };
    if (filter.op === "neq") return { ok: true, matched: value !== filter.value };
    return { ok: true, matched: value.toLowerCase().includes(filter.value.toLowerCase()) };
  }
  if (filter.op !== "eq" && filter.op !== "neq" && filter.op !== "contains") {
    return { ok: false, message: "Text/select fields support eq, neq and contains filters." };
  }
  if (typeof value !== "string") return { ok: true, matched: filter.op === "neq" };
  const comparable = field.type === "rich_text" ? stripRichText(value) : value;
  if (filter.op === "eq") return { ok: true, matched: comparable === filter.value };
  if (filter.op === "neq") return { ok: true, matched: comparable !== filter.value };
  return {
    ok: true,
    matched: comparable.toLowerCase().includes(filter.value.toLowerCase()),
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
