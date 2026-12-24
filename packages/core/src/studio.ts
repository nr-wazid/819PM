export const STUDIO_SCHEMA_VERSION = 1 as const;
export const STUDIO_COMPONENT_TYPES = [
  "page",
  "section",
  "heading",
  "text",
  "button",
  "card",
  "image",
] as const;
export type StudioComponentType = (typeof STUDIO_COMPONENT_TYPES)[number];

export const STUDIO_ALLOWED_CHILDREN: Readonly<Record<string, readonly string[]>> = Object.freeze({
  page: ["section"],
  section: ["heading", "text", "button", "card", "image"],
  card: ["heading", "text", "button", "image"],
  heading: [],
  text: [],
  button: [],
  image: [],
});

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
    ...(overrides ? { overrides } : {}),
    ...(bindings ? { bindings } : {}),
    children,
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
