export const STUDIO_SCHEMA_VERSION = 1 as const;
export const STUDIO_COMPONENT_TYPES = [
  "page",
  "section",
  "heading",
  "text",
  "button",
  "card",
  "image",
  "component",
  "script_slot",
] as const;
export type StudioComponentType = (typeof STUDIO_COMPONENT_TYPES)[number];

export const STUDIO_ALLOWED_CHILDREN: Readonly<Record<string, readonly string[]>> = Object.freeze({
  page: ["section"],
  section: ["heading", "text", "button", "card", "image", "component", "script_slot"],
  card: ["heading", "text", "button", "image", "component"],
  heading: [],
  text: [],
  button: [],
  image: [],
  component: [],
  script_slot: [],
});

export const STUDIO_COMPONENT_KEY_PATTERN = /^[a-z0-9][a-z0-9_.:-]{0,119}$/;
export const STUDIO_SCRIPT_SLOT_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{1,59}$/;
export const STUDIO_SCOPED_CSS_MAX_LENGTH = 4000;
export const STUDIO_RESTRICTED_PROPS_MAX_BYTES = 8000;
export const STUDIO_RESTRICTED_PROPS_MAX_DEPTH = 6;
export const STUDIO_SCOPE_ATTRIBUTE = "data-studio-node";

export const STUDIO_BREAKPOINTS = ["tablet", "mobile"] as const;
export type StudioBreakpoint = (typeof STUDIO_BREAKPOINTS)[number];

export const STUDIO_LAYOUT_DIRECTIONS = ["row", "column"] as const;
export const STUDIO_LAYOUT_GAPS = ["none", "sm", "md", "lg"] as const;
export const STUDIO_LAYOUT_MAX_COLUMNS = 12;
export const STUDIO_LAYOUT_TOKENS = ["direction", "columns", "gap", "visible"] as const;
export const STUDIO_SHARED_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{1,59}$/;

export interface StudioNodeBinding {
  readonly prop: string;
  readonly fieldId: string;
  readonly sourceKey: string;
  readonly subfield?: string;
}

export interface StudioNodeOverride {
  readonly props: Readonly<Record<string, unknown>>;
  readonly layout?: Readonly<Record<string, unknown>>;
}

export interface StudioNode {
  readonly id: string;
  readonly type: string;
  readonly props: Readonly<Record<string, unknown>>;
  readonly layout?: Readonly<Record<string, unknown>>;
  readonly sharedKey?: string;
  readonly sharedRevision?: number;
  readonly componentKey?: string;
  readonly scopedCss?: string;
  readonly overrides?: Readonly<Record<string, StudioNodeOverride>>;
  readonly bindings?: readonly StudioNodeBinding[];
  readonly children: readonly StudioNode[];
}

export interface StudioTree {
  readonly schemaVersion: number;
  readonly root: StudioNode;
}

export interface StudioValidationIssue {
  readonly code: string;
  readonly nodeId: string | null;
  readonly path: string;
  readonly message: string;
}

export type StudioValidationResult =
  { readonly ok: true } | { readonly ok: false; readonly issues: readonly StudioValidationIssue[] };

export type StudioAdaptResult =
  | { readonly ok: true; readonly tree: StudioTree; readonly adaptedFrom: "canonical" | "puck" }
  | { readonly ok: false; readonly message: string };

export interface StudioCmsFieldInfo {
  readonly id: string;
  readonly type: string;
  readonly subfields?: readonly { readonly key: string; readonly type: string }[];
}

export interface StudioBindingIssue {
  readonly code: string;
  readonly nodeId: string;
  readonly fieldId: string;
  readonly sourceKey: string;
  readonly subfield: string | null;
  readonly message: string;
}

export interface StudioValidatedBinding {
  readonly nodeId: string;
  readonly prop: string;
  readonly fieldId: string;
  readonly sourceKey: string;
  readonly subfield?: string;
}

export interface StudioBindingValidationResult {
  readonly issues: readonly StudioBindingIssue[];
  readonly bindings: readonly StudioValidatedBinding[];
  readonly repeatNodeIds: readonly string[];
}

export interface StudioSharedSectionContent {
  readonly type: "section";
  readonly props: Readonly<Record<string, unknown>>;
  readonly layout?: Readonly<Record<string, unknown>>;
  readonly scopedCss?: string;
  readonly overrides?: Readonly<Record<string, StudioNodeOverride>>;
  readonly bindings?: readonly StudioNodeBinding[];
  readonly children: readonly StudioNode[];
}

export interface StudioSharedSectionEntry {
  readonly key: string;
  readonly nodeId: string;
  readonly sharedRevision?: number;
  readonly content: StudioSharedSectionContent;
}

export interface StudioScopedCssDeclaration {
  readonly property: string;
  readonly value: string;
}

export interface StudioScopedCssRule {
  readonly selector: string;
  readonly declarations: readonly StudioScopedCssDeclaration[];
}

export type StudioScopedCssParseResult =
  | { readonly ok: true; readonly rules: readonly StudioScopedCssRule[] }
  | { readonly ok: false; readonly message: string };

export interface StudioComponentDeclaration {
  readonly key: string;
  readonly extensionKey: string;
  readonly extensionVersion: string;
  readonly trust: "trusted" | "untrusted";
  readonly state: "installed" | "disabled";
}

export interface StudioScriptDeclaration {
  readonly id: string;
  readonly provider: string;
  readonly purpose: string;
  readonly placement: "head" | "body_start" | "body_end";
  readonly origin: string;
  readonly digest: string;
  readonly consentCategory: string;
  readonly approved: boolean;
  readonly enabled: boolean;
}

export interface StudioRestrictedContext {
  readonly components: readonly StudioComponentDeclaration[];
  readonly scripts: ReadonlyMap<string, StudioScriptDeclaration>;
}

export interface StudioRestrictedIssue {
  readonly code: string;
  readonly nodeId: string;
  readonly message: string;
}

export interface StudioRenderedComponent {
  readonly nodeId: string;
  readonly componentKey: string;
  readonly extensionKey: string;
  readonly extensionVersion: string;
  readonly props: Readonly<Record<string, unknown>>;
}

export interface StudioRenderedScriptSlot {
  readonly nodeId: string;
  readonly slotKey: string;
  readonly scriptId: string;
  readonly provider: string;
  readonly purpose: string;
  readonly placement: "head" | "body_start" | "body_end";
  readonly origin: string;
  readonly digest: string;
  readonly consentCategory: string;
  readonly isolated: true;
}

export interface StudioRenderModel {
  readonly scopedCss: string;
  readonly components: readonly StudioRenderedComponent[];
  readonly scriptSlots: readonly StudioRenderedScriptSlot[];
}

export const EMPTY_STUDIO_RENDER_MODEL: StudioRenderModel = Object.freeze({
  scopedCss: "",
  components: Object.freeze([]),
  scriptSlots: Object.freeze([]),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((entry) => cloneValue(entry)) as unknown as T;
  const copy: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    copy[key] = cloneValue(entry);
  }
  return copy as T;
}

function normalizeLayout(raw: unknown): Readonly<Record<string, unknown>> | undefined {
  if (!isRecord(raw)) return undefined;
  const layout = cloneValue(raw);
  return Object.keys(layout).length > 0 ? layout : undefined;
}

function normalizeOverride(raw: unknown): Readonly<Record<string, StudioNodeOverride>> | undefined {
  if (!isRecord(raw)) return undefined;
  const overrides: Record<string, StudioNodeOverride> = {};
  for (const [breakpoint, value] of Object.entries(raw)) {
    if (!isRecord(value)) continue;
    const hasWrapper = isRecord(value.props) || isRecord(value.layout);
    const props = isRecord(value.props) ? value.props : hasWrapper ? {} : value;
    const layout = normalizeLayout(value.layout);
    overrides[breakpoint] = {
      props: cloneValue(props),
      ...(layout ? { layout } : {}),
    };
  }
  return Object.keys(overrides).length > 0 ? overrides : undefined;
}

function normalizeBindings(raw: unknown): readonly StudioNodeBinding[] | undefined | "invalid" {
  if (!Array.isArray(raw)) return undefined;
  const bindings: StudioNodeBinding[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return "invalid";
    if (
      typeof entry.prop !== "string" ||
      entry.prop.length === 0 ||
      typeof entry.fieldId !== "string" ||
      entry.fieldId.length === 0 ||
      typeof entry.sourceKey !== "string" ||
      entry.sourceKey.length === 0
    ) {
      return "invalid";
    }
    if (entry.subfield !== undefined && typeof entry.subfield !== "string") return "invalid";
    bindings.push({
      prop: entry.prop,
      fieldId: entry.fieldId,
      sourceKey: entry.sourceKey,
      ...(entry.subfield !== undefined ? { subfield: entry.subfield } : {}),
    });
  }
  return bindings.length > 0 ? bindings : undefined;
}

function normalizeCanonicalNode(raw: unknown): StudioNode | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== "string" || raw.id.length === 0) return null;
  if (typeof raw.type !== "string" || raw.type.length === 0) return null;
  const props = isRecord(raw.props) ? cloneValue(raw.props) : {};
  let layout: Readonly<Record<string, unknown>> | undefined;
  if (raw.layout !== undefined) {
    if (!isRecord(raw.layout)) return null;
    layout = normalizeLayout(raw.layout);
  }
  let sharedKey: string | undefined;
  if (raw.sharedKey !== undefined) {
    if (typeof raw.sharedKey !== "string") return null;
    sharedKey = raw.sharedKey;
  }
  let sharedRevision: number | undefined;
  if (raw.sharedRevision !== undefined) {
    if (
      typeof raw.sharedRevision !== "number" ||
      !Number.isInteger(raw.sharedRevision) ||
      raw.sharedRevision < 1
    ) {
      return null;
    }
    sharedRevision = raw.sharedRevision;
  }
  let componentKey: string | undefined;
  if (raw.componentKey !== undefined) {
    if (typeof raw.componentKey !== "string") return null;
    componentKey = raw.componentKey;
  }
  let scopedCss: string | undefined;
  if (raw.scopedCss !== undefined) {
    if (typeof raw.scopedCss !== "string") return null;
    if (raw.scopedCss.trim().length > 0) scopedCss = raw.scopedCss;
  }
  const overrides = normalizeOverride(raw.overrides ?? raw.breakpoints);
  const bindings = normalizeBindings(raw.bindings);
  if (bindings === "invalid") return null;
  const children: StudioNode[] = [];
  if (Array.isArray(raw.children)) {
    for (const child of raw.children) {
      const normalized = normalizeCanonicalNode(child);
      if (!normalized) return null;
      children.push(normalized);
    }
  }
  return {
    id: raw.id,
    type: raw.type,
    props,
    ...(layout ? { layout } : {}),
    ...(sharedKey !== undefined ? { sharedKey } : {}),
    ...(sharedRevision !== undefined ? { sharedRevision } : {}),
    ...(componentKey !== undefined ? { componentKey } : {}),
    ...(scopedCss !== undefined ? { scopedCss } : {}),
    ...(overrides ? { overrides } : {}),
    ...(bindings ? { bindings } : {}),
    children,
  };
}

const SCOPED_CSS_PROPERTIES: ReadonlySet<string> = new Set([
  "align-content",
  "align-items",
  "align-self",
  "aspect-ratio",
  "background",
  "background-color",
  "border",
  "border-bottom",
  "border-bottom-color",
  "border-bottom-left-radius",
  "border-bottom-right-radius",
  "border-bottom-style",
  "border-bottom-width",
  "border-collapse",
  "border-color",
  "border-left",
  "border-left-color",
  "border-left-style",
  "border-left-width",
  "border-radius",
  "border-right",
  "border-right-color",
  "border-right-style",
  "border-right-width",
  "border-spacing",
  "border-style",
  "border-top",
  "border-top-color",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-top-style",
  "border-top-width",
  "border-width",
  "box-shadow",
  "box-sizing",
  "color",
  "column-gap",
  "cursor",
  "display",
  "flex",
  "flex-basis",
  "flex-direction",
  "flex-grow",
  "flex-shrink",
  "flex-wrap",
  "font",
  "font-family",
  "font-size",
  "font-style",
  "font-variant",
  "font-weight",
  "gap",
  "grid-auto-columns",
  "grid-auto-flow",
  "grid-auto-rows",
  "grid-column",
  "grid-row",
  "grid-template-columns",
  "grid-template-rows",
  "height",
  "hyphens",
  "justify-content",
  "justify-items",
  "justify-self",
  "letter-spacing",
  "line-height",
  "list-style",
  "list-style-type",
  "margin",
  "margin-bottom",
  "margin-left",
  "margin-right",
  "margin-top",
  "max-height",
  "max-width",
  "min-height",
  "min-width",
  "object-fit",
  "object-position",
  "opacity",
  "order",
  "outline-color",
  "outline-style",
  "outline-width",
  "overflow",
  "overflow-wrap",
  "overflow-x",
  "overflow-y",
  "padding",
  "padding-bottom",
  "padding-left",
  "padding-right",
  "padding-top",
  "place-content",
  "place-items",
  "place-self",
  "row-gap",
  "text-align",
  "text-decoration",
  "text-decoration-color",
  "text-overflow",
  "text-transform",
  "text-wrap",
  "transform",
  "transform-origin",
  "transition",
  "vertical-align",
  "white-space",
  "width",
  "word-break",
  "word-spacing",
]);
const SCOPED_CSS_VALUE_PATTERN = /^[A-Za-z0-9#%.,()\-+_*\s/]+$/;
const SCOPED_CSS_FORBIDDEN_VALUE =
  /(?:url\s*\(|expression\s*\(|javascript\s*:|@|!important|<\s*\/|\/\*|\*\/|<|>|\\|`|;|\{|\})/i;
const SCOPED_CSS_SIMPLE =
  "(?:[a-z][a-z0-9-]*|\\.[a-z_][a-z0-9_-]*|#[a-z_][a-z0-9_-]*|:[a-z][a-z0-9-]*)";
const SCOPED_CSS_SELECTOR = new RegExp(`^&(?:\\s*(?:[>+~]\\s*)?${SCOPED_CSS_SIMPLE}+)*$`);
const RESTRICTED_PROP_KEY_PATTERN =
  /^(?:__proto__|constructor|prototype|dangerouslysetinnerhtml|innerhtml|outerhtml|html|script|srcdoc)$/i;
const RESTRICTED_EVENT_KEY_PATTERN = /^on[a-z]/i;

function isRestrictedPropKey(key: string): boolean {
  return RESTRICTED_PROP_KEY_PATTERN.test(key) || RESTRICTED_EVENT_KEY_PATTERN.test(key);
}

function hasBalancedCssValueParentheses(value: string): boolean {
  let depth = 0;
  for (const char of value) {
    if (char === "(") {
      depth += 1;
      if (depth > 16) return false;
    } else if (char === ")") {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function parseScopedCssDeclaration(raw: string):
  | { readonly ok: true; readonly declaration: StudioScopedCssDeclaration }
  | {
      readonly ok: false;
      readonly message: string;
    } {
  const text = raw.trim();
  if (text.length === 0) return { ok: false, message: "Empty CSS declaration." };
  const colon = text.indexOf(":");
  if (colon <= 0) {
    return {
      ok: false,
      message: `CSS declaration "${text.slice(0, 60)}" requires property: value.`,
    };
  }
  const property = text.slice(0, colon).trim().toLowerCase();
  const value = text.slice(colon + 1).trim();
  if (!/^[a-z][a-z0-9-]{1,40}$/.test(property)) {
    return { ok: false, message: `Scoped CSS property "${property.slice(0, 40)}" is invalid.` };
  }
  if (!SCOPED_CSS_PROPERTIES.has(property)) {
    return { ok: false, message: `Scoped CSS property "${property}" is not allowed.` };
  }
  if (value.length === 0) {
    return { ok: false, message: `Scoped CSS property "${property}" requires a value.` };
  }
  if (value.length > 200) {
    return { ok: false, message: `Scoped CSS value for "${property}" exceeds 200 characters.` };
  }
  if (SCOPED_CSS_FORBIDDEN_VALUE.test(value)) {
    return {
      ok: false,
      message: `Scoped CSS value for "${property}" contains a forbidden token.`,
    };
  }
  if (!SCOPED_CSS_VALUE_PATTERN.test(value)) {
    return {
      ok: false,
      message: `Scoped CSS value for "${property}" contains unsupported characters.`,
    };
  }
  if (!hasBalancedCssValueParentheses(value)) {
    return {
      ok: false,
      message: `Scoped CSS value for "${property}" has unbalanced parentheses.`,
    };
  }
  return { ok: true, declaration: { property, value } };
}

export function parseScopedCss(input: string): StudioScopedCssParseResult {
  if (typeof input !== "string") {
    return { ok: false, message: "Scoped CSS must be a string." };
  }
  if (input.length > STUDIO_SCOPED_CSS_MAX_LENGTH) {
    return {
      ok: false,
      message: `Scoped CSS exceeds ${STUDIO_SCOPED_CSS_MAX_LENGTH} characters.`,
    };
  }
  const source = input.trim();
  if (source.length === 0) return { ok: true, rules: [] };
  const rules: StudioScopedCssRule[] = [];
  const rootDeclarations: StudioScopedCssDeclaration[] = [];
  let index = 0;
  while (index < source.length) {
    while (index < source.length && /\s/.test(source[index] ?? "")) index += 1;
    if (index >= source.length) break;
    const start = index;
    let delimiter = -1;
    let delimiterChar = "";
    for (let cursor = index; cursor < source.length; cursor += 1) {
      const ch = source[cursor] ?? "";
      if (ch === ";" || ch === "{" || ch === "}") {
        delimiter = cursor;
        delimiterChar = ch;
        break;
      }
    }
    if (delimiterChar === "}") {
      return { ok: false, message: "Scoped CSS contains an unexpected closing brace." };
    }
    const head = source.slice(start, delimiter === -1 ? source.length : delimiter).trim();
    if (delimiter === -1 || delimiterChar === ";") {
      if (head.length > 0) {
        const parsed = parseScopedCssDeclaration(head);
        if (!parsed.ok) return parsed;
        rootDeclarations.push(parsed.declaration);
      }
      index = delimiter === -1 ? source.length : delimiter + 1;
      continue;
    }
    if (head.length === 0) {
      return { ok: false, message: "Scoped CSS rule requires a selector before {." };
    }
    const selector = head;
    if (!SCOPED_CSS_SELECTOR.test(selector)) {
      return {
        ok: false,
        message: `Scoped CSS selector "${selector.slice(0, 80)}" must start with & and use simple selectors.`,
      };
    }
    let close = -1;
    for (let cursor = delimiter + 1; cursor < source.length; cursor += 1) {
      const ch = source[cursor] ?? "";
      if (ch === "{") {
        return { ok: false, message: "Nested CSS blocks are not allowed in scoped CSS." };
      }
      if (ch === "}") {
        close = cursor;
        break;
      }
    }
    if (close === -1) {
      return { ok: false, message: `Scoped CSS rule "${selector.slice(0, 80)}" is unterminated.` };
    }
    const block = source.slice(delimiter + 1, close);
    const declarations: StudioScopedCssDeclaration[] = [];
    for (const rawDeclaration of block.split(";")) {
      if (rawDeclaration.trim().length === 0) continue;
      const parsed = parseScopedCssDeclaration(rawDeclaration);
      if (!parsed.ok) return parsed;
      declarations.push(parsed.declaration);
    }
    if (declarations.length === 0) {
      return {
        ok: false,
        message: `Scoped CSS rule "${selector.slice(0, 80)}" requires at least one declaration.`,
      };
    }
    rules.push({ selector, declarations });
    index = close + 1;
    while (index < source.length && /\s/.test(source[index] ?? "")) index += 1;
    if (source[index] === ";") index += 1;
  }
  if (rootDeclarations.length > 0) {
    rules.unshift({ selector: "&", declarations: rootDeclarations });
  }
  return { ok: true, rules };
}

function escapeScopedAttributeValue(value: string): string {
  let escaped = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      char === "_" ||
      char === "-" ||
      char === "." ||
      char === ":"
    ) {
      escaped += char;
    } else {
      escaped += `\\${code.toString(16)} `;
    }
  }
  return escaped;
}

export function escapeStudioAttributeValue(value: string): string {
  let escaped = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "&") escaped += "&amp;";
    else if (char === '"') escaped += "&quot;";
    else if (char === "'") escaped += "&#39;";
    else if (char === "<") escaped += "&lt;";
    else if (char === ">") escaped += "&gt;";
    else if (code === 0x0a) escaped += "&#10;";
    else if (code === 0x0d) escaped += "&#13;";
    else if (code === 0x0c) escaped += "&#12;";
    else if (code === 0x09) escaped += "&#9;";
    else if (code < 0x20 || code === 0x7f) escaped += `&#x${code.toString(16)};`;
    else escaped += char;
  }
  return escaped;
}

export function compileStudioScopedCss(tree: StudioTree): string {
  const chunks: string[] = [];
  const visit = (node: StudioNode): void => {
    if (node.scopedCss !== undefined && node.scopedCss.trim().length > 0) {
      const parsed = parseScopedCss(node.scopedCss);
      if (parsed.ok) {
        const scope = `[${STUDIO_SCOPE_ATTRIBUTE}="${escapeScopedAttributeValue(node.id)}"]`;
        for (const rule of parsed.rules) {
          const scopedSelector =
            rule.selector === "&" ? scope : `${scope}${rule.selector.slice(1)}`;
          const declarations = rule.declarations
            .map((declaration) => `${declaration.property}: ${declaration.value};`)
            .join(" ");
          chunks.push(`${scopedSelector} { ${declarations} }`);
        }
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(tree.root);
  return chunks.join("\n");
}

function validateRestrictedProps(
  value: unknown,
  path: string,
  depth: number,
  nodeId: string,
  issues: StudioValidationIssue[],
): void {
  if (depth > STUDIO_RESTRICTED_PROPS_MAX_DEPTH) {
    issues.push({
      code: "restricted_props_too_deep",
      nodeId,
      path,
      message: `Restricted props on ${nodeId} exceed ${STUDIO_RESTRICTED_PROPS_MAX_DEPTH} levels.`,
    });
    return;
  }
  if (typeof value === "string") {
    if (value.length > 2000) {
      issues.push({
        code: "restricted_prop_value",
        nodeId,
        path,
        message: `Restricted prop string on ${nodeId} exceeds 2000 characters.`,
      });
    }
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      issues.push({
        code: "restricted_prop_value",
        nodeId,
        path,
        message: `Restricted prop number on ${nodeId} must be finite.`,
      });
    }
    return;
  }
  if (typeof value === "boolean" || value === null) return;
  if (Array.isArray(value)) {
    if (value.length > 100) {
      issues.push({
        code: "restricted_prop_value",
        nodeId,
        path,
        message: `Restricted prop array on ${nodeId} exceeds 100 items.`,
      });
      return;
    }
    for (const [entryIndex, entry] of value.entries()) {
      validateRestrictedProps(entry, `${path}[${entryIndex}]`, depth + 1, nodeId, issues);
    }
    return;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > 100) {
      issues.push({
        code: "restricted_prop_value",
        nodeId,
        path,
        message: `Restricted prop object on ${nodeId} exceeds 100 keys.`,
      });
      return;
    }
    for (const [key, entry] of entries) {
      if (isRestrictedPropKey(key)) {
        issues.push({
          code: "restricted_prop_key",
          nodeId,
          path: `${path}.${key}`,
          message: `Restricted prop key ${key} is not allowed on ${nodeId}.`,
        });
        continue;
      }
      validateRestrictedProps(entry, `${path}.${key}`, depth + 1, nodeId, issues);
    }
  }
}

function restrictedPropsBytes(props: Readonly<Record<string, unknown>>): number {
  try {
    return new TextEncoder().encode(JSON.stringify(props)).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

const RESTRICTED_COMPONENT_PROPS = new Set(["slotKey", "scriptId"]);

export function validateStudioRestrictedContent(
  tree: StudioTree,
  context: StudioRestrictedContext,
): StudioRestrictedIssue[] {
  const issues: StudioRestrictedIssue[] = [];
  const visit = (node: StudioNode): void => {
    if (node.type === "component" && node.componentKey !== undefined) {
      const matches = context.components.filter((candidate) => candidate.key === node.componentKey);
      const active = matches.filter(
        (candidate) => candidate.trust === "trusted" && candidate.state === "installed",
      );
      if (active.length === 0) {
        if (matches.some((candidate) => candidate.trust === "untrusted")) {
          issues.push({
            code: "component_untrusted",
            nodeId: node.id,
            message: `Component ${node.componentKey} on node ${node.id} is only declared by an untrusted extension.`,
          });
        } else if (matches.some((candidate) => candidate.state === "disabled")) {
          issues.push({
            code: "component_disabled",
            nodeId: node.id,
            message: `Component ${node.componentKey} on node ${node.id} belongs to a disabled extension.`,
          });
        } else {
          issues.push({
            code: "component_not_registered",
            nodeId: node.id,
            message: `Component ${node.componentKey} on node ${node.id} is not declared by an installed trusted extension.`,
          });
        }
      } else if (
        active.length > 1 ||
        new Set(active.map((candidate) => candidate.extensionKey)).size > 1
      ) {
        issues.push({
          code: "component_ambiguous",
          nodeId: node.id,
          message: `Component ${node.componentKey} on node ${node.id} is declared by more than one trusted extension.`,
        });
      }
    }
    if (node.type === "script_slot") {
      const slotKey = typeof node.props.slotKey === "string" ? node.props.slotKey : "";
      const scriptId = typeof node.props.scriptId === "string" ? node.props.scriptId : "";
      const script = scriptId.length > 0 ? context.scripts.get(scriptId) : undefined;
      if (!script) {
        issues.push({
          code: "script_slot_missing",
          nodeId: node.id,
          message: `Script slot ${slotKey || node.id} on node ${node.id} references missing M62 script ${scriptId || "none"}.`,
        });
      } else if (!script.approved) {
        issues.push({
          code: "script_slot_unapproved",
          nodeId: node.id,
          message: `Script slot ${slotKey || node.id} on node ${node.id} references unapproved M62 script ${scriptId}.`,
        });
      } else if (!script.enabled) {
        issues.push({
          code: "script_slot_disabled",
          nodeId: node.id,
          message: `Script slot ${slotKey || node.id} on node ${node.id} references disabled M62 script ${scriptId}.`,
        });
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(tree.root);
  return issues;
}

export function renderStudioDocument(
  tree: StudioTree,
  context: StudioRestrictedContext,
): StudioRenderModel {
  const components: StudioRenderedComponent[] = [];
  const scriptSlots: StudioRenderedScriptSlot[] = [];
  const visit = (node: StudioNode): void => {
    if (node.type === "component" && node.componentKey !== undefined) {
      const active = context.components.filter(
        (candidate) =>
          candidate.key === node.componentKey &&
          candidate.trust === "trusted" &&
          candidate.state === "installed",
      );
      if (active.length === 1 && active[0]) {
        components.push({
          nodeId: node.id,
          componentKey: node.componentKey,
          extensionKey: active[0].extensionKey,
          extensionVersion: active[0].extensionVersion,
          props: cloneValue(node.props),
        });
      }
    }
    if (node.type === "script_slot") {
      const slotKey = typeof node.props.slotKey === "string" ? node.props.slotKey : "";
      const scriptId = typeof node.props.scriptId === "string" ? node.props.scriptId : "";
      const script = context.scripts.get(scriptId);
      if (script && script.approved && script.enabled && slotKey.length > 0) {
        scriptSlots.push({
          nodeId: node.id,
          slotKey,
          scriptId,
          provider: script.provider,
          purpose: script.purpose,
          placement: script.placement,
          origin: script.origin,
          digest: script.digest,
          consentCategory: script.consentCategory,
          isolated: true,
        });
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(tree.root);
  return {
    scopedCss: compileStudioScopedCss(tree),
    components,
    scriptSlots,
  };
}

function canonicalTypeFromPuck(rawType: string): { type: string; originalType?: string } {
  const lower = rawType.trim().toLowerCase();
  if ((STUDIO_COMPONENT_TYPES as readonly string[]).includes(lower) && lower !== "page") {
    return { type: lower };
  }
  return { type: "text", originalType: rawType };
}

function adaptPuckTree(input: Record<string, unknown>): StudioAdaptResult {
  if (!Array.isArray(input.content)) {
    return { ok: false, message: "Puck input requires a content array." };
  }
  const rootProps =
    isRecord(input.root) && isRecord(input.root.props) ? cloneValue(input.root.props) : {};
  const sections: StudioNode[] = [];
  input.content.forEach((item, index) => {
    if (!isRecord(item) || typeof item.type !== "string") return;
    const rawProps = isRecord(item.props) ? cloneValue(item.props) : {};
    const nodeId =
      typeof rawProps.id === "string" && rawProps.id.length > 0
        ? rawProps.id
        : `puck-node-${index + 1}`;
    const responsive = rawProps.breakpointOverrides ?? rawProps.overrides;
    delete rawProps.breakpointOverrides;
    delete rawProps.overrides;
    let sharedKey: string | undefined;
    if (typeof rawProps.sharedKey === "string") {
      sharedKey = rawProps.sharedKey;
      delete rawProps.sharedKey;
    }
    const mapped = canonicalTypeFromPuck(item.type);
    const props = mapped.originalType
      ? { ...rawProps, originalType: mapped.originalType }
      : rawProps;
    const node: StudioNode = {
      id: nodeId,
      type: mapped.type,
      props,
      ...(sharedKey !== undefined ? { sharedKey } : {}),
      ...(isRecord(responsive) ? { overrides: normalizeOverride(responsive) } : {}),
      children: [],
    };
    if (node.type === "section") {
      sections.push(node);
    } else {
      sections.push({
        id: `section-${index + 1}`,
        type: "section",
        props: { title: "Section" },
        children: [node],
      });
    }
  });
  const root: StudioNode = {
    id: "root",
    type: "page",
    props: rootProps,
    children: sections,
  };
  return { ok: true, tree: { schemaVersion: STUDIO_SCHEMA_VERSION, root }, adaptedFrom: "puck" };
}

export function adaptStudioTree(input: unknown): StudioAdaptResult {
  if (!isRecord(input)) return { ok: false, message: "Design tree must be an object." };
  if (isRecord(input.root) && typeof input.root.type === "string") {
    const schemaVersion =
      typeof input.schemaVersion === "number" && Number.isInteger(input.schemaVersion)
        ? input.schemaVersion
        : STUDIO_SCHEMA_VERSION;
    if (schemaVersion !== STUDIO_SCHEMA_VERSION) {
      return {
        ok: false,
        message: `Unsupported design schema version ${schemaVersion}; expected ${STUDIO_SCHEMA_VERSION}.`,
      };
    }
    const root = normalizeCanonicalNode(input.root);
    if (!root) return { ok: false, message: "Canonical design tree contains an invalid node." };
    return { ok: true, tree: { schemaVersion, root }, adaptedFrom: "canonical" };
  }
  if (Array.isArray(input.content)) return adaptPuckTree(input);
  return { ok: false, message: "Design tree must be canonical v1 or Puck content input." };
}

function validateLayoutToken(
  key: string,
  value: unknown,
  nodeId: string,
  path: string,
  issues: StudioValidationIssue[],
): void {
  if (key === "direction") {
    if (
      typeof value !== "string" ||
      !(STUDIO_LAYOUT_DIRECTIONS as readonly string[]).includes(value)
    ) {
      issues.push({
        code: "invalid_layout_token_type",
        nodeId,
        path,
        message: `Layout direction on ${nodeId} must be row or column.`,
      });
    }
    return;
  }
  if (key === "columns") {
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > STUDIO_LAYOUT_MAX_COLUMNS
    ) {
      issues.push({
        code: "invalid_layout_token_type",
        nodeId,
        path,
        message: `Layout columns on ${nodeId} must be an integer from 1 to ${STUDIO_LAYOUT_MAX_COLUMNS}.`,
      });
    }
    return;
  }
  if (key === "gap") {
    if (typeof value !== "string" || !(STUDIO_LAYOUT_GAPS as readonly string[]).includes(value)) {
      issues.push({
        code: "invalid_layout_token_type",
        nodeId,
        path,
        message: `Layout gap on ${nodeId} must be none, sm, md or lg.`,
      });
    }
    return;
  }
  if (key === "visible") {
    if (typeof value !== "boolean") {
      issues.push({
        code: "invalid_layout_token_type",
        nodeId,
        path,
        message: `Layout visible on ${nodeId} must be true or false.`,
      });
    }
    return;
  }
  issues.push({
    code: "invalid_layout_token",
    nodeId,
    path,
    message: `Layout token ${key} on ${nodeId} is not supported.`,
  });
}

interface StudioValidationContext {
  readonly seenIds: Set<string>;
  readonly seenSharedKeys: Set<string>;
  readonly seenScriptSlots: Set<string>;
  readonly issues: StudioValidationIssue[];
}

function validateNode(
  node: StudioNode,
  slotParentType: string | null,
  path: string,
  depth: number,
  insideSharedSection: boolean,
  context: StudioValidationContext,
): void {
  const { issues } = context;
  if (depth > 32) {
    issues.push({
      code: "too_deep",
      nodeId: node.id,
      path,
      message: "Design tree exceeds 32 levels.",
    });
    return;
  }
  if (context.seenIds.has(node.id)) {
    issues.push({
      code: "duplicate_node_id",
      nodeId: node.id,
      path,
      message: `Node id ${node.id} is not unique.`,
    });
  }
  context.seenIds.add(node.id);
  const allowedType = STUDIO_COMPONENT_TYPES.includes(node.type as StudioComponentType);
  if (!allowedType) {
    issues.push({
      code: "unknown_node_type",
      nodeId: node.id,
      path,
      message: `Node ${node.id} has unsupported type ${node.type}.`,
    });
    return;
  }
  if (path === "root" && node.type !== "page") {
    issues.push({
      code: "root_type",
      nodeId: node.id,
      path,
      message: "Root node must be a page.",
    });
  }
  if (path !== "root" && node.type === "page") {
    issues.push({
      code: "nested_page",
      nodeId: node.id,
      path,
      message: "Page nodes cannot be nested.",
    });
  }
  if (node.type === "component") {
    if (node.componentKey === undefined) {
      issues.push({
        code: "component_key_missing",
        nodeId: node.id,
        path: `${path}.componentKey`,
        message: `Component node ${node.id} requires a declared componentKey.`,
      });
    } else if (!STUDIO_COMPONENT_KEY_PATTERN.test(node.componentKey)) {
      issues.push({
        code: "invalid_component_key",
        nodeId: node.id,
        path: `${path}.componentKey`,
        message: `Component key ${node.componentKey} on ${node.id} is invalid.`,
      });
    }
    if (node.children.length > 0) {
      issues.push({
        code: "component_children_forbidden",
        nodeId: node.id,
        path: `${path}.children`,
        message: `Restricted component node ${node.id} cannot have children.`,
      });
    }
    const serializedBytes = restrictedPropsBytes(node.props);
    if (serializedBytes > STUDIO_RESTRICTED_PROPS_MAX_BYTES) {
      issues.push({
        code: "restricted_props_too_large",
        nodeId: node.id,
        path: `${path}.props`,
        message: `Restricted props on ${node.id} exceed ${STUDIO_RESTRICTED_PROPS_MAX_BYTES} bytes.`,
      });
    } else {
      validateRestrictedProps(node.props, `${path}.props`, 0, node.id, issues);
    }
  } else if (node.componentKey !== undefined) {
    issues.push({
      code: "component_key_not_allowed",
      nodeId: node.id,
      path: `${path}.componentKey`,
      message: `Component key is only allowed on component nodes, not ${node.type} ${node.id}.`,
    });
  }
  if (node.type === "script_slot") {
    if (node.children.length > 0) {
      issues.push({
        code: "script_slot_children_forbidden",
        nodeId: node.id,
        path: `${path}.children`,
        message: `Script slot node ${node.id} cannot have children.`,
      });
    }
    if (node.bindings && node.bindings.length > 0) {
      issues.push({
        code: "script_slot_bindings_forbidden",
        nodeId: node.id,
        path: `${path}.bindings`,
        message: `Script slot node ${node.id} cannot carry CMS bindings.`,
      });
    }
    if (node.overrides && Object.keys(node.overrides).length > 0) {
      issues.push({
        code: "script_slot_overrides_forbidden",
        nodeId: node.id,
        path: `${path}.overrides`,
        message: `Script slot node ${node.id} cannot carry responsive overrides.`,
      });
    }
    const propKeys = Object.keys(node.props).sort();
    const allowedKeys = [...RESTRICTED_COMPONENT_PROPS].sort();
    if (
      propKeys.length !== allowedKeys.length ||
      propKeys.some((key, index) => key !== allowedKeys[index])
    ) {
      issues.push({
        code: "invalid_script_slot_props",
        nodeId: node.id,
        path: `${path}.props`,
        message: `Script slot node ${node.id} requires only slotKey and scriptId props.`,
      });
    }
    const slotKey = node.props.slotKey;
    if (typeof slotKey !== "string" || !STUDIO_SCRIPT_SLOT_KEY_PATTERN.test(slotKey)) {
      issues.push({
        code: "invalid_script_slot_key",
        nodeId: node.id,
        path: `${path}.props.slotKey`,
        message: `Script slot key on ${node.id} must match the restricted slot key format.`,
      });
    } else {
      if (context.seenScriptSlots.has(slotKey)) {
        issues.push({
          code: "duplicate_script_slot",
          nodeId: node.id,
          path: `${path}.props.slotKey`,
          message: `Script slot key ${slotKey} is used more than once in this tree.`,
        });
      }
      context.seenScriptSlots.add(slotKey);
    }
    const scriptId = node.props.scriptId;
    if (typeof scriptId !== "string" || scriptId.trim().length === 0 || scriptId.length > 120) {
      issues.push({
        code: "invalid_script_slot_script",
        nodeId: node.id,
        path: `${path}.props.scriptId`,
        message: `Script slot ${slotKey ?? node.id} on ${node.id} requires an M62 scriptId.`,
      });
    }
  }
  if (node.scopedCss !== undefined) {
    if (typeof node.scopedCss !== "string") {
      issues.push({
        code: "invalid_scoped_css",
        nodeId: node.id,
        path: `${path}.scopedCss`,
        message: `Scoped CSS on ${node.id} must be a string.`,
      });
    } else {
      const parsedCss = parseScopedCss(node.scopedCss);
      if (!parsedCss.ok) {
        issues.push({
          code: "invalid_scoped_css",
          nodeId: node.id,
          path: `${path}.scopedCss`,
          message: `Scoped CSS on ${node.id} is invalid: ${parsedCss.message}`,
        });
      }
    }
  }
  if (slotParentType !== null) {
    const allowed = STUDIO_ALLOWED_CHILDREN[slotParentType] ?? [];
    if (!allowed.includes(node.type)) {
      issues.push({
        code: "invalid_child_slot",
        nodeId: node.id,
        path,
        message: `Node ${node.id} (${node.type}) is not allowed inside ${slotParentType}.`,
      });
    }
  }
  if (node.sharedRevision !== undefined) {
    if (!Number.isInteger(node.sharedRevision) || node.sharedRevision < 1) {
      issues.push({
        code: "invalid_shared_revision",
        nodeId: node.id,
        path: `${path}.sharedRevision`,
        message: `Shared revision on ${node.id} must be a positive integer.`,
      });
    }
    if (node.sharedKey === undefined) {
      issues.push({
        code: "shared_revision_without_key",
        nodeId: node.id,
        path: `${path}.sharedRevision`,
        message: `Shared revision on ${node.id} requires a shared section key.`,
      });
    }
  }
  let isSharedSection = false;
  if (node.sharedKey !== undefined) {
    if (node.type !== "section") {
      issues.push({
        code: "shared_section_type",
        nodeId: node.id,
        path,
        message: `Shared key ${node.sharedKey} is only allowed on section nodes.`,
      });
    } else {
      if (!STUDIO_SHARED_KEY_PATTERN.test(node.sharedKey)) {
        issues.push({
          code: "invalid_shared_key",
          nodeId: node.id,
          path,
          message: `Shared section key ${node.sharedKey} is invalid.`,
        });
      }
      if (insideSharedSection) {
        issues.push({
          code: "nested_shared_section",
          nodeId: node.id,
          path: `${path}.sharedKey`,
          message: `Shared section ${node.sharedKey} cannot be nested inside another shared section.`,
        });
      }
      if (context.seenSharedKeys.has(node.sharedKey)) {
        issues.push({
          code: "duplicate_shared_section",
          nodeId: node.id,
          path: `${path}.sharedKey`,
          message: `Shared section key ${node.sharedKey} is used more than once in this tree.`,
        });
      }
      context.seenSharedKeys.add(node.sharedKey);
      isSharedSection = true;
    }
  }
  for (const [key, value] of Object.entries(node.props)) {
    if (value === undefined || typeof value === "function" || typeof value === "symbol") {
      issues.push({
        code: "invalid_prop",
        nodeId: node.id,
        path: `${path}.props.${key}`,
        message: `Prop ${key} on ${node.id} is not serializable.`,
      });
    }
  }
  if (node.layout !== undefined) {
    if (!isRecord(node.layout)) {
      issues.push({
        code: "invalid_layout",
        nodeId: node.id,
        path: `${path}.layout`,
        message: `Layout on ${node.id} must be an object.`,
      });
    } else {
      for (const [key, value] of Object.entries(node.layout)) {
        validateLayoutToken(key, value, node.id, `${path}.layout.${key}`, issues);
      }
    }
  }
  const bindingProps = new Set<string>();
  for (const binding of node.bindings ?? []) {
    if (
      typeof binding.prop !== "string" ||
      binding.prop.length === 0 ||
      typeof binding.fieldId !== "string" ||
      binding.fieldId.length === 0 ||
      typeof binding.sourceKey !== "string" ||
      binding.sourceKey.length === 0 ||
      (binding.subfield !== undefined &&
        (typeof binding.subfield !== "string" || binding.subfield.length === 0))
    ) {
      issues.push({
        code: "invalid_binding",
        nodeId: node.id,
        path,
        message: `Node ${node.id} has an invalid field binding.`,
      });
      continue;
    }
    if (isRestrictedPropKey(binding.prop)) {
      issues.push({
        code: "restricted_prop_key",
        nodeId: node.id,
        path: `${path}.bindings.${binding.prop}`,
        message: `Binding prop ${binding.prop} on ${node.id} is a restricted prop key.`,
      });
      continue;
    }
    if (bindingProps.has(binding.prop)) {
      issues.push({
        code: "duplicate_binding_prop",
        nodeId: node.id,
        path,
        message: `Node ${node.id} binds prop ${binding.prop} more than once.`,
      });
    }
    bindingProps.add(binding.prop);
  }
  for (const [breakpoint, override] of Object.entries(node.overrides ?? {})) {
    if (!(STUDIO_BREAKPOINTS as readonly string[]).includes(breakpoint)) {
      issues.push({
        code: "invalid_breakpoint",
        nodeId: node.id,
        path: `${path}.overrides.${breakpoint}`,
        message: `Breakpoint ${breakpoint} is not supported on ${node.id}.`,
      });
      continue;
    }
    if (!isRecord(override)) {
      issues.push({
        code: "invalid_override",
        nodeId: node.id,
        path: `${path}.overrides.${breakpoint}`,
        message: `Override ${breakpoint} on ${node.id} requires props or layout.`,
      });
      continue;
    }
    if (override.props !== undefined && !isRecord(override.props)) {
      issues.push({
        code: "invalid_override",
        nodeId: node.id,
        path: `${path}.overrides.${breakpoint}`,
        message: `Override ${breakpoint} on ${node.id} requires props.`,
      });
      continue;
    }
    for (const [key, value] of Object.entries(override.props ?? {})) {
      if (!Object.hasOwn(node.props, key)) {
        issues.push({
          code: "invalid_override_prop",
          nodeId: node.id,
          path: `${path}.overrides.${breakpoint}.${key}`,
          message: `Override ${breakpoint}.${key} on ${node.id} has no base prop.`,
        });
        continue;
      }
      const base = node.props[key];
      if (typeof base === "object" && base !== null && typeof value !== typeof base) {
        issues.push({
          code: "invalid_override_type",
          nodeId: node.id,
          path: `${path}.overrides.${breakpoint}.${key}`,
          message: `Override ${breakpoint}.${key} on ${node.id} has invalid type.`,
        });
      } else if (
        (typeof base === "string" || typeof base === "number" || typeof base === "boolean") &&
        typeof value !== typeof base
      ) {
        issues.push({
          code: "invalid_override_type",
          nodeId: node.id,
          path: `${path}.overrides.${breakpoint}.${key}`,
          message: `Override ${breakpoint}.${key} on ${node.id} must match base prop type.`,
        });
      }
    }
    if (override.layout !== undefined) {
      if (!isRecord(override.layout)) {
        issues.push({
          code: "invalid_override",
          nodeId: node.id,
          path: `${path}.overrides.${breakpoint}.layout`,
          message: `Override ${breakpoint}.layout on ${node.id} must be an object.`,
        });
        continue;
      }
      for (const [key, value] of Object.entries(override.layout)) {
        const baseLayout = node.layout;
        if (!baseLayout || !Object.hasOwn(baseLayout, key)) {
          issues.push({
            code: "invalid_override_prop",
            nodeId: node.id,
            path: `${path}.overrides.${breakpoint}.layout.${key}`,
            message: `Override ${breakpoint}.layout.${key} on ${node.id} has no base layout token.`,
          });
          continue;
        }
        const baseValue = baseLayout[key];
        if (typeof value !== typeof baseValue) {
          issues.push({
            code: "invalid_override_type",
            nodeId: node.id,
            path: `${path}.overrides.${breakpoint}.layout.${key}`,
            message: `Override ${breakpoint}.layout.${key} on ${node.id} must match base layout token type.`,
          });
          continue;
        }
        validateLayoutToken(
          key,
          value,
          node.id,
          `${path}.overrides.${breakpoint}.layout.${key}`,
          issues,
        );
      }
    }
  }
  for (const child of node.children) {
    validateNode(
      child,
      node.type,
      `${path}.children.${child.id}`,
      depth + 1,
      insideSharedSection || isSharedSection,
      context,
    );
  }
}

export function validateStudioTree(tree: StudioTree): StudioValidationResult {
  const issues: StudioValidationIssue[] = [];
  if (tree.schemaVersion !== STUDIO_SCHEMA_VERSION) {
    issues.push({
      code: "unsupported_schema_version",
      nodeId: null,
      path: "schemaVersion",
      message: `Unsupported design schema version ${tree.schemaVersion}.`,
    });
  }
  validateNode(tree.root, null, "root", 0, false, {
    seenIds: new Set<string>(),
    seenSharedKeys: new Set<string>(),
    seenScriptSlots: new Set<string>(),
    issues,
  });
  return issues.length > 0 ? { ok: false, issues } : { ok: true };
}

export function validateStudioCmsBindings(
  tree: StudioTree,
  lookup: (sourceKey: string) => readonly StudioCmsFieldInfo[] | null | undefined,
): StudioBindingValidationResult {
  const issues: StudioBindingIssue[] = [];
  const bindings: StudioValidatedBinding[] = [];
  const repeatNodeIds: string[] = [];
  const fieldCache = new Map<string, readonly StudioCmsFieldInfo[] | null>();
  const fieldsFor = (sourceKey: string): readonly StudioCmsFieldInfo[] | null => {
    if (!fieldCache.has(sourceKey)) {
      fieldCache.set(sourceKey, lookup(sourceKey) ?? null);
    }
    return fieldCache.get(sourceKey) ?? null;
  };
  interface RepeatScope {
    readonly fieldId: string;
    readonly sourceKey: string;
    readonly nodeId: string;
  }
  const walk = (node: StudioNode, scope: RepeatScope | null): void => {
    let nodeRepeat: RepeatScope | null = null;
    for (const binding of node.bindings ?? []) {
      const field =
        fieldsFor(binding.sourceKey)?.find((candidate) => candidate.id === binding.fieldId) ?? null;
      if (!field) {
        issues.push({
          code: "missing_field",
          nodeId: node.id,
          fieldId: binding.fieldId,
          sourceKey: binding.sourceKey,
          subfield: binding.subfield ?? null,
          message: `Field ${binding.fieldId} in ${binding.sourceKey} is missing on node ${node.id}.`,
        });
        continue;
      }
      if (binding.subfield !== undefined) {
        if (field.type !== "repeater") {
          issues.push({
            code: "invalid_subfield_binding",
            nodeId: node.id,
            fieldId: binding.fieldId,
            sourceKey: binding.sourceKey,
            subfield: binding.subfield,
            message: `Field ${binding.fieldId} in ${binding.sourceKey} is not a repeater for subfield ${binding.subfield} on node ${node.id}.`,
          });
          continue;
        }
        const subfield = field.subfields?.find((candidate) => candidate.key === binding.subfield);
        if (!subfield) {
          issues.push({
            code: "missing_subfield",
            nodeId: node.id,
            fieldId: binding.fieldId,
            sourceKey: binding.sourceKey,
            subfield: binding.subfield,
            message: `Repeater subfield ${binding.subfield} in ${binding.sourceKey}.${binding.fieldId} is missing on node ${node.id}.`,
          });
          continue;
        }
        if (
          scope === null ||
          scope.fieldId !== binding.fieldId ||
          scope.sourceKey !== binding.sourceKey
        ) {
          issues.push({
            code: "binding_scope_missing",
            nodeId: node.id,
            fieldId: binding.fieldId,
            sourceKey: binding.sourceKey,
            subfield: binding.subfield,
            message: `Subfield binding ${binding.subfield} on node ${node.id} requires a repeating ancestor bound to ${binding.sourceKey}.${binding.fieldId}.`,
          });
          continue;
        }
        bindings.push({
          nodeId: node.id,
          prop: binding.prop,
          fieldId: binding.fieldId,
          sourceKey: binding.sourceKey,
          subfield: binding.subfield,
        });
        continue;
      }
      if (field.type === "repeater") {
        if (scope !== null) {
          issues.push({
            code: "nested_repeater",
            nodeId: node.id,
            fieldId: binding.fieldId,
            sourceKey: binding.sourceKey,
            subfield: null,
            message: `Repeating list binding on node ${node.id} cannot nest inside repeating node ${scope.nodeId}.`,
          });
          continue;
        }
        if (nodeRepeat !== null) {
          issues.push({
            code: "duplicate_repeat_binding",
            nodeId: node.id,
            fieldId: binding.fieldId,
            sourceKey: binding.sourceKey,
            subfield: null,
            message: `Node ${node.id} has more than one repeating list binding.`,
          });
          continue;
        }
        nodeRepeat = {
          fieldId: binding.fieldId,
          sourceKey: binding.sourceKey,
          nodeId: node.id,
        };
        repeatNodeIds.push(node.id);
        bindings.push({
          nodeId: node.id,
          prop: binding.prop,
          fieldId: binding.fieldId,
          sourceKey: binding.sourceKey,
        });
        continue;
      }
      bindings.push({
        nodeId: node.id,
        prop: binding.prop,
        fieldId: binding.fieldId,
        sourceKey: binding.sourceKey,
      });
    }
    const childScope = nodeRepeat ?? scope;
    for (const child of node.children) walk(child, childScope);
  };
  walk(tree.root, null);
  return { issues, bindings, repeatNodeIds };
}

export function moveStudioNode(
  tree: StudioTree,
  nodeId: string,
  direction: "up" | "down",
):
  | { readonly ok: true; readonly tree: StudioTree }
  | { readonly ok: false; readonly reason: "not_found" | "root" | "boundary" } {
  if (tree.root.id === nodeId) return { ok: false, reason: "root" };
  const cloned = cloneValue(tree);
  const moveIn = (parent: StudioNode): "moved" | "not_found" | "boundary" => {
    const index = parent.children.findIndex((child) => child.id === nodeId);
    if (index >= 0) {
      const target = direction === "up" ? index - 1 : index + 1;
      if (target < 0 || target >= parent.children.length) return "boundary";
      const children = [...parent.children];
      const current = children[index];
      const swap = children[target];
      if (!current || !swap) return "boundary";
      children[index] = swap;
      children[target] = current;
      (parent as { children: readonly StudioNode[] }).children = children;
      return "moved";
    }
    for (const child of parent.children) {
      const result = moveIn(child);
      if (result !== "not_found") return result;
    }
    return "not_found";
  };
  const result = moveIn(cloned.root);
  if (result === "moved") return { ok: true, tree: cloned };
  return { ok: false, reason: result };
}

export function resolveStudioTreeForBreakpoint(
  tree: StudioTree,
  breakpoint: "desktop" | StudioBreakpoint,
): StudioTree {
  const resolveNode = (node: StudioNode): StudioNode => {
    const override = breakpoint === "desktop" ? undefined : node.overrides?.[breakpoint];
    const props = override
      ? { ...cloneValue(node.props), ...cloneValue(override.props) }
      : cloneValue(node.props);
    const layout = override?.layout
      ? { ...cloneValue(node.layout ?? {}), ...cloneValue(override.layout) }
      : node.layout
        ? cloneValue(node.layout)
        : undefined;
    return {
      id: node.id,
      type: node.type,
      props,
      ...(layout ? { layout } : {}),
      ...(node.sharedKey !== undefined ? { sharedKey: node.sharedKey } : {}),
      ...(node.sharedRevision !== undefined ? { sharedRevision: node.sharedRevision } : {}),
      ...(node.componentKey !== undefined ? { componentKey: node.componentKey } : {}),
      ...(node.scopedCss !== undefined ? { scopedCss: node.scopedCss } : {}),
      ...(node.overrides ? { overrides: cloneValue(node.overrides) } : {}),
      ...(node.bindings ? { bindings: cloneValue(node.bindings) } : {}),
      children: node.children.map(resolveNode),
    };
  };
  return { schemaVersion: tree.schemaVersion, root: resolveNode(tree.root) };
}

export function sharedSectionContentForNode(node: StudioNode): StudioSharedSectionContent {
  return {
    type: "section",
    props: cloneValue(node.props),
    ...(node.layout ? { layout: cloneValue(node.layout) } : {}),
    ...(node.scopedCss !== undefined ? { scopedCss: node.scopedCss } : {}),
    ...(node.overrides ? { overrides: cloneValue(node.overrides) } : {}),
    ...(node.bindings ? { bindings: cloneValue(node.bindings) } : {}),
    children: cloneValue(node.children),
  };
}

export function extractStudioSharedSections(tree: StudioTree): StudioSharedSectionEntry[] {
  const entries: StudioSharedSectionEntry[] = [];
  const seen = new Set<string>();
  const visit = (node: StudioNode): void => {
    if (node.sharedKey !== undefined && !seen.has(node.sharedKey)) {
      seen.add(node.sharedKey);
      entries.push({
        key: node.sharedKey,
        nodeId: node.id,
        ...(node.sharedRevision !== undefined ? { sharedRevision: node.sharedRevision } : {}),
        content: sharedSectionContentForNode(node),
      });
    }
    for (const child of node.children) visit(child);
  };
  visit(tree.root);
  return entries;
}

export function collectStudioSharedKeys(tree: StudioTree): string[] {
  return extractStudioSharedSections(tree)
    .map((entry) => entry.key)
    .sort();
}

export function applyStudioSharedSections(
  tree: StudioTree,
  sections: ReadonlyMap<string, StudioSharedSectionContent>,
  revisions?: ReadonlyMap<string, number>,
): StudioTree {
  const resolveNode = (node: StudioNode): StudioNode => {
    const content = node.sharedKey ? sections.get(node.sharedKey) : undefined;
    if (content && content.type === "section") {
      const resolvedChildren = content.children.map(resolveNode);
      const sharedRevision = node.sharedKey ? revisions?.get(node.sharedKey) : undefined;
      return {
        id: node.id,
        type: node.type,
        props: cloneValue(content.props),
        ...(content.layout ? { layout: cloneValue(content.layout) } : {}),
        ...(node.sharedKey !== undefined ? { sharedKey: node.sharedKey } : {}),
        ...(sharedRevision !== undefined ? { sharedRevision } : {}),
        ...(content.scopedCss !== undefined ? { scopedCss: content.scopedCss } : {}),
        ...(content.overrides ? { overrides: cloneValue(content.overrides) } : {}),
        ...(content.bindings ? { bindings: cloneValue(content.bindings) } : {}),
        children: resolvedChildren,
      };
    }
    return { ...cloneValue(node), children: node.children.map(resolveNode) };
  };
  return { schemaVersion: tree.schemaVersion, root: resolveNode(tree.root) };
}

export function projectStudioBindings(
  tree: StudioTree,
  options: {
    readonly sourceKey: string;
    readonly data: Readonly<Record<string, unknown>>;
    readonly repeaterFieldIds?: ReadonlySet<string> | readonly string[];
  },
): StudioTree {
  const isRepeaterField = (fieldId: string): boolean => {
    if (options.repeaterFieldIds === undefined) {
      return Array.isArray(options.data[fieldId]);
    }
    return Array.isArray(options.repeaterFieldIds)
      ? options.repeaterFieldIds.includes(fieldId)
      : (options.repeaterFieldIds as ReadonlySet<string>).has(fieldId);
  };
  const resolveBindings = (
    node: StudioNode,
    item: Readonly<Record<string, unknown>> | null,
  ): StudioNode => {
    const props: Record<string, unknown> = { ...cloneValue(node.props) };
    for (const binding of node.bindings ?? []) {
      if (binding.sourceKey !== options.sourceKey) continue;
      if (binding.subfield !== undefined) {
        if (item && Object.hasOwn(item, binding.subfield) && item[binding.subfield] !== undefined) {
          props[binding.prop] = item[binding.subfield];
        }
        continue;
      }
      if (isRepeaterField(binding.fieldId)) continue;
      const value = options.data[binding.fieldId];
      if (value !== undefined && value !== null) props[binding.prop] = cloneValue(value);
    }
    return { ...node, props };
  };
  const suffixIds = (node: StudioNode, suffix: string): StudioNode => ({
    ...node,
    id: `${node.id}${suffix}`,
    children: node.children.map((child) => suffixIds(child, suffix)),
  });
  const projectNode = (
    node: StudioNode,
    item: Readonly<Record<string, unknown>> | null,
  ): StudioNode[] => {
    const repeatBinding =
      item === null
        ? (node.bindings ?? []).find(
            (binding) =>
              binding.sourceKey === options.sourceKey &&
              binding.subfield === undefined &&
              isRepeaterField(binding.fieldId),
          )
        : undefined;
    if (repeatBinding) {
      const rawItems = options.data[repeatBinding.fieldId];
      if (!Array.isArray(rawItems) || rawItems.length === 0) return [];
      const expanded: StudioNode[] = [];
      for (const [index, rawItem] of rawItems.entries()) {
        if (!isRecord(rawItem)) continue;
        const cloned = suffixIds(cloneValue(node), `:${index}`);
        const children = cloned.children.flatMap((child) => projectNode(child, rawItem));
        const own = resolveBindings(cloned, rawItem);
        expanded.push({ ...own, children });
      }
      return expanded;
    }
    const cloned = cloneValue(node);
    const children = cloned.children.flatMap((child) => projectNode(child, item));
    const own = resolveBindings(cloned, item);
    return [{ ...own, children }];
  };
  const rootResult = projectNode(tree.root, null)[0];
  return {
    schemaVersion: tree.schemaVersion,
    root: rootResult ?? cloneValue(tree.root),
  };
}

export class StudioHistory {
  private past: StudioTree[] = [];
  private future: StudioTree[] = [];
  private present: StudioTree;

  constructor(initial: StudioTree) {
    this.present = cloneValue(initial);
  }

  current(): StudioTree {
    return this.present;
  }

  move(nodeId: string, direction: "up" | "down"): boolean {
    const result = moveStudioNode(this.present, nodeId, direction);
    if (!result.ok) return false;
    this.past.push(this.present);
    this.present = result.tree;
    this.future = [];
    return true;
  }

  update(next: StudioTree): void {
    this.past.push(this.present);
    this.present = cloneValue(next);
    this.future = [];
  }

  undo(): boolean {
    const previous = this.past.pop();
    if (!previous) return false;
    this.future.unshift(this.present);
    this.present = previous;
    return true;
  }

  redo(): boolean {
    const next = this.future.shift();
    if (!next) return false;
    this.past.push(this.present);
    this.present = next;
    return true;
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }
}
