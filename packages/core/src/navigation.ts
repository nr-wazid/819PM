export const NAVIGATION_LAYOUTS = ["bar", "dropdown", "mega", "drawer"] as const;
export type NavigationLayout = (typeof NAVIGATION_LAYOUTS)[number];
export const NAVIGATION_MAX_DEPTH = 3;

export type MenuTarget =
  | { readonly kind: "subject"; readonly subject: string }
  | { readonly kind: "collection"; readonly collection: string; readonly entryId: string }
  | { readonly kind: "external"; readonly url: string };

export interface MenuNode {
  readonly id: string;
  readonly label: string;
  readonly target: MenuTarget;
  readonly children: readonly MenuNode[];
}

export interface MenuTree {
  readonly items: readonly MenuNode[];
}

export interface MenuFlatNode {
  readonly id: string;
  readonly label: string;
  readonly target: MenuTarget;
  readonly parentId: string | null;
}

export interface MenuValidationIssue {
  readonly code: string;
  readonly nodeId: string | null;
  readonly path: string;
  readonly message: string;
}

export type MenuValidationResult =
  { readonly ok: true } | { readonly ok: false; readonly issues: readonly MenuValidationIssue[] };

export type MenuAdaptResult =
  | { readonly ok: true; readonly tree: MenuTree; readonly adaptedFrom: "nested" | "flat" }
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

function normalizeTarget(raw: unknown): MenuTarget | null {
  if (!isRecord(raw) || typeof raw.kind !== "string") return null;
  if (raw.kind === "subject" && typeof raw.subject === "string") {
    return { kind: "subject", subject: raw.subject };
  }
  if (
    raw.kind === "collection" &&
    typeof raw.collection === "string" &&
    typeof raw.entryId === "string"
  ) {
    return { kind: "collection", collection: raw.collection, entryId: raw.entryId };
  }
  if (raw.kind === "external" && typeof raw.url === "string") {
    return { kind: "external", url: raw.url };
  }
  if (raw.kind === "action") {
    return raw as unknown as MenuTarget;
  }
  return null;
}

function normalizeNestedNode(raw: unknown): MenuNode | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== "string" || raw.id.length === 0) return null;
  if (typeof raw.label !== "string") return null;
  const target = normalizeTarget(raw.target);
  if (!target) return null;
  const children: MenuNode[] = [];
  if (raw.children !== undefined) {
    if (!Array.isArray(raw.children)) return null;
    for (const child of raw.children) {
      const normalized = normalizeNestedNode(child);
      if (!normalized) return null;
      children.push(normalized);
    }
  }
  return { id: raw.id, label: raw.label, target, children };
}

function adaptNested(input: Record<string, unknown>): MenuAdaptResult {
  if (!Array.isArray(input.items)) {
    return { ok: false, message: "Menu tree requires an items array." };
  }
  const items: MenuNode[] = [];
  for (const raw of input.items) {
    const node = normalizeNestedNode(raw);
    if (!node) return { ok: false, message: "Menu tree contains an invalid node." };
    items.push(node);
  }
  return { ok: true, tree: { items }, adaptedFrom: "nested" };
}

function adaptFlatSafe(input: Record<string, unknown>): MenuAdaptResult {
  if (!Array.isArray(input.nodes)) {
    return { ok: false, message: "Flat menu input requires a nodes array." };
  }
  interface FlatInput {
    id: string;
    label: string;
    target: MenuTarget;
    parentId: string | null;
    order: number;
  }
  const list: FlatInput[] = [];
  const byId = new Map<string, FlatInput>();
  for (let index = 0; index < input.nodes.length; index += 1) {
    const raw = input.nodes[index];
    if (!isRecord(raw) || typeof raw.id !== "string" || raw.id.length === 0) {
      return { ok: false, message: `Flat menu node at position ${index + 1} requires an id.` };
    }
    const target = normalizeTarget(raw.target);
    if (!target || typeof raw.label !== "string") {
      return { ok: false, message: `Flat menu node ${raw.id} requires label and target.` };
    }
    if (raw.parentId !== undefined && raw.parentId !== null && typeof raw.parentId !== "string") {
      return { ok: false, message: `Flat menu node ${raw.id} has invalid parentId.` };
    }
    if (byId.has(raw.id)) {
      return { ok: false, message: `Duplicate menu node id ${raw.id}.` };
    }
    const entry: FlatInput = {
      id: raw.id,
      label: raw.label,
      target,
      parentId: typeof raw.parentId === "string" ? raw.parentId : null,
      order: index,
    };
    list.push(entry);
    byId.set(raw.id, entry);
  }
  for (const entry of list) {
    const chain: string[] = [];
    let currentId: string | null = entry.id;
    while (currentId !== null) {
      const cycleIndex = chain.indexOf(currentId);
      if (cycleIndex >= 0) {
        const path = [...chain.slice(cycleIndex), currentId].join(" -> ");
        return { ok: false, message: `Menu parent cycle: ${path}.` };
      }
      chain.push(currentId);
      const current = byId.get(currentId);
      if (!current) {
        return { ok: false, message: `Menu parent ${currentId} does not exist.` };
      }
      if (current.parentId !== null && !byId.has(current.parentId)) {
        return { ok: false, message: `Menu parent ${current.parentId} does not exist.` };
      }
      currentId = current.parentId;
    }
  }
  const childrenByParent = new Map<string | null, FlatInput[]>();
  for (const entry of list) {
    const bucket = childrenByParent.get(entry.parentId) ?? [];
    bucket.push(entry);
    childrenByParent.set(entry.parentId, bucket);
  }
  const build = (
    parentId: string | null,
    depth: number,
  ): { nodes: MenuNode[] } | { error: string } => {
    if (depth > NAVIGATION_MAX_DEPTH) {
      return { error: `Menu depth exceeds ${NAVIGATION_MAX_DEPTH} levels.` };
    }
    const bucket = childrenByParent.get(parentId) ?? [];
    const nodes: MenuNode[] = [];
    for (const entry of bucket) {
      const result = build(entry.id, depth + 1);
      if ("error" in result) return result;
      nodes.push({
        id: entry.id,
        label: entry.label,
        target: entry.target,
        children: result.nodes,
      });
    }
    return { nodes };
  };
  const root = build(null, 1);
  if ("error" in root) return { ok: false, message: root.error };
  return { ok: true, tree: { items: root.nodes }, adaptedFrom: "flat" };
}

export function adaptMenuTree(input: unknown): MenuAdaptResult {
  if (!isRecord(input)) return { ok: false, message: "Menu tree must be an object." };
  if (Array.isArray(input.items) || Object.hasOwn(input, "items")) return adaptNested(input);
  if (Array.isArray(input.nodes)) return adaptFlatSafe(input);
  return { ok: false, message: "Provide a nested items array or flat nodes with parentId." };
}

export function flattenMenuTree(tree: MenuTree): MenuFlatNode[] {
  const result: MenuFlatNode[] = [];
  const visit = (node: MenuNode, parentId: string | null) => {
    result.push({ id: node.id, label: node.label, target: cloneValue(node.target), parentId });
    for (const child of node.children) visit(child, node.id);
  };
  for (const node of tree.items) visit(node, null);
  return result;
}

export function validateMenuTree(
  tree: MenuTree,
  maxDepth: number = NAVIGATION_MAX_DEPTH,
): MenuValidationResult {
  const issues: MenuValidationIssue[] = [];
  const seen = new Set<string>();
  const validateNode = (node: MenuNode, depth: number, path: string) => {
    if (seen.has(node.id)) {
      issues.push({
        code: "duplicate_node_id",
        nodeId: node.id,
        path,
        message: `Menu node id ${node.id} is not unique.`,
      });
    }
    seen.add(node.id);
    if (depth > maxDepth) {
      issues.push({
        code: "depth_exceeded",
        nodeId: node.id,
        path,
        message: `Menu node ${node.id} exceeds the maximum ${maxDepth} nesting levels.`,
      });
    }
    if (node.label.trim().length === 0) {
      issues.push({
        code: "invalid_label",
        nodeId: node.id,
        path,
        message: `Menu node ${node.id} requires a label.`,
      });
    }
    const target = node.target as unknown as Record<string, unknown>;
    if (target.kind === "action") {
      issues.push({
        code: "inaccessible_action",
        nodeId: node.id,
        path,
        message: `Menu node ${node.id} uses an inaccessible action target.`,
      });
    } else if (target.kind === "subject") {
      const subject = target.subject;
      if (typeof subject !== "string" || subject.trim().length === 0) {
        issues.push({
          code: "invalid_target",
          nodeId: node.id,
          path,
          message: `Menu node ${node.id} requires a subject target.`,
        });
      }
    } else if (target.kind === "collection") {
      const collection = target.collection;
      const entryId = target.entryId;
      if (
        typeof collection !== "string" ||
        collection.trim().length === 0 ||
        typeof entryId !== "string" ||
        entryId.trim().length === 0
      ) {
        issues.push({
          code: "invalid_target",
          nodeId: node.id,
          path,
          message: `Menu node ${node.id} requires collection and entryId targets.`,
        });
      }
    } else if (target.kind === "external") {
      const targetUrl = target.url;
      if (typeof targetUrl !== "string" || targetUrl.trim().length === 0) {
        issues.push({
          code: "invalid_target",
          nodeId: node.id,
          path,
          message: `Menu node ${node.id} requires an external URL.`,
        });
      } else {
        try {
          const url = new URL(targetUrl);
          if (url.protocol !== "http:" && url.protocol !== "https:") {
            issues.push({
              code: "inaccessible_action",
              nodeId: node.id,
              path,
              message: `Menu node ${node.id} external URL must use http or https.`,
            });
          }
        } catch {
          issues.push({
            code: "invalid_target",
            nodeId: node.id,
            path,
            message: `Menu node ${node.id} has an invalid URL.`,
          });
        }
      }
    } else {
      issues.push({
        code: "invalid_target",
        nodeId: node.id,
        path,
        message: `Menu node ${node.id} has an unsupported target kind.`,
      });
    }
    node.children.forEach((child, index) => {
      validateNode(child, depth + 1, `${path}.children.${index}.${child.id}`);
    });
  };
  tree.items.forEach((node, index) => {
    validateNode(node, 1, `items.${index}.${node.id}`);
  });
  return issues.length > 0 ? { ok: false, issues } : { ok: true };
}

export function moveMenuItem(
  tree: MenuTree,
  itemId: string,
  direction: "up" | "down",
):
  | { readonly ok: true; readonly tree: MenuTree }
  | { readonly ok: false; readonly reason: "not_found" | "boundary" } {
  const cloned = cloneValue(tree);
  const moveIn = (siblings: MenuNode[]): "moved" | "not_found" | "boundary" => {
    const index = siblings.findIndex((node) => node.id === itemId);
    if (index >= 0) {
      const target = direction === "up" ? index - 1 : index + 1;
      if (target < 0 || target >= siblings.length) return "boundary";
      const current = siblings[index];
      const swap = siblings[target];
      if (!current || !swap) return "boundary";
      siblings[index] = swap;
      siblings[target] = current;
      return "moved";
    }
    for (const node of siblings) {
      const result = moveIn(node.children as MenuNode[]);
      if (result !== "not_found") return result;
    }
    return "not_found";
  };
  const result = moveIn(cloned.items as MenuNode[]);
  if (result === "moved") return { ok: true, tree: cloned };
  return { ok: false, reason: result };
}
