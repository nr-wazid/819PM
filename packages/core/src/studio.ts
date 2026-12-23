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

export interface StudioNodeBinding {
  readonly prop: string;
  readonly fieldId: string;
  readonly sourceKey: string;
}

export interface StudioNodeOverride {
  readonly props: Readonly<Record<string, unknown>>;
}

export interface StudioNode {
  readonly id: string;
  readonly type: string;
  readonly props: Readonly<Record<string, unknown>>;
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

function normalizeOverride(raw: unknown): Readonly<Record<string, StudioNodeOverride>> | undefined {
  if (!isRecord(raw)) return undefined;
  const overrides: Record<string, StudioNodeOverride> = {};
  for (const [breakpoint, value] of Object.entries(raw)) {
    if (!isRecord(value)) continue;
    const props = isRecord(value.props) ? value.props : value;
    overrides[breakpoint] = { props: cloneValue(props) };
  }
  return Object.keys(overrides).length > 0 ? overrides : undefined;
}

function normalizeBindings(raw: unknown): readonly StudioNodeBinding[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const bindings: StudioNodeBinding[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (
      typeof entry.prop !== "string" ||
      typeof entry.fieldId !== "string" ||
      typeof entry.sourceKey !== "string"
    ) {
      continue;
    }
    bindings.push({
      prop: entry.prop,
      fieldId: entry.fieldId,
      sourceKey: entry.sourceKey,
    });
  }
  return bindings.length > 0 ? bindings : undefined;
}

function normalizeCanonicalNode(raw: unknown): StudioNode | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== "string" || raw.id.length === 0) return null;
  if (typeof raw.type !== "string" || raw.type.length === 0) return null;
  const props = isRecord(raw.props) ? cloneValue(raw.props) : {};
  const overrides = normalizeOverride(raw.overrides ?? raw.breakpoints);
  const bindings = normalizeBindings(raw.bindings);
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
    const mapped = canonicalTypeFromPuck(item.type);
    const props = mapped.originalType
      ? { ...rawProps, originalType: mapped.originalType }
      : rawProps;
    const node: StudioNode = {
      id: nodeId,
      type: mapped.type,
      props,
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

function validateNode(
  node: StudioNode,
  slotParentType: string | null,
  path: string,
  seenIds: Set<string>,
  issues: StudioValidationIssue[],
  depth: number,
): void {
  if (depth > 32) {
    issues.push({
      code: "too_deep",
      nodeId: node.id,
      path,
      message: "Design tree exceeds 32 levels.",
    });
    return;
  }
  if (seenIds.has(node.id)) {
    issues.push({
      code: "duplicate_node_id",
      nodeId: node.id,
      path,
      message: `Node id ${node.id} is not unique.`,
    });
  }
  seenIds.add(node.id);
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
  const bindingProps = new Set<string>();
  for (const binding of node.bindings ?? []) {
    if (
      typeof binding.prop !== "string" ||
      binding.prop.length === 0 ||
      typeof binding.fieldId !== "string" ||
      binding.fieldId.length === 0 ||
      typeof binding.sourceKey !== "string" ||
      binding.sourceKey.length === 0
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
    if (!isRecord(override) || !isRecord(override.props)) {
      issues.push({
        code: "invalid_override",
        nodeId: node.id,
        path: `${path}.overrides.${breakpoint}`,
        message: `Override ${breakpoint} on ${node.id} requires props.`,
      });
      continue;
    }
    for (const [key, value] of Object.entries(override.props)) {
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
  }
  for (const child of node.children) {
    validateNode(child, node.type, `${path}.children.${child.id}`, seenIds, issues, depth + 1);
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
  validateNode(tree.root, null, "root", new Set<string>(), issues, 0);
  return issues.length > 0 ? { ok: false, issues } : { ok: true };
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
