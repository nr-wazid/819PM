export type NavigationRenderLayout = "bar" | "dropdown" | "mega" | "drawer";

export interface RenderedMenuTarget {
  readonly nodeId: string;
  readonly subject: string;
  readonly kind: "subject" | "collection" | "external";
  readonly destination: string | null;
}

export interface RenderAccessibleMenuInput {
  readonly menuKey: string;
  readonly locale: string;
  readonly layout: NavigationRenderLayout;
  readonly tree: unknown;
  readonly targets: readonly RenderedMenuTarget[];
  readonly currentPath: string;
}

interface RenderNode {
  readonly id: string;
  readonly label: string;
  readonly children: readonly RenderNode[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeNodes(raw: unknown): RenderNode[] {
  if (!Array.isArray(raw)) return [];
  const nodes: RenderNode[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const id = typeof entry.id === "string" ? entry.id : "";
    const label = typeof entry.label === "string" ? entry.label : "";
    if (id.length === 0 || label.length === 0) continue;
    nodes.push({ id, label, children: normalizeNodes(entry.children) });
  }
  return nodes;
}

function renderTreeNodes(tree: unknown): RenderNode[] {
  if (!isRecord(tree)) return [];
  return normalizeNodes(tree.items);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function destinationFor(
  nodeId: string,
  targets: ReadonlyMap<string, string | null>,
): string | null {
  if (!targets.has(nodeId)) return null;
  const destination = targets.get(nodeId) ?? null;
  return destination !== null && destination.length > 0 ? destination : null;
}

function renderLabel(
  label: string,
  destination: string | null,
  currentPath: string,
  kind: "link" | "parent",
): string {
  if (destination === null) {
    return `<span class="nav-label" aria-disabled="true">${escapeHtml(label)}</span>`;
  }
  const current = destination === currentPath ? ' aria-current="page"' : "";
  return `<a class="nav-${kind}" href="${escapeHtml(destination)}"${current}>${escapeHtml(label)}</a>`;
}

function renderChildrenList(
  nodes: readonly RenderNode[],
  targets: ReadonlyMap<string, string | null>,
  currentPath: string,
  className: string,
): string {
  if (nodes.length === 0) return "";
  const items = nodes.map((child) => renderListItem(child, targets, currentPath, className));
  return `<ul class="${escapeHtml(className)}">${items.join("")}</ul>`;
}

function renderListItem(
  node: RenderNode,
  targets: ReadonlyMap<string, string | null>,
  currentPath: string,
  className: string,
): string {
  const destination = destinationFor(node.id, targets);
  const label = renderLabel(node.label, destination, currentPath, "link");
  if (node.children.length === 0) {
    return `<li class="nav-item">${label}</li>`;
  }
  const children = renderChildrenList(node.children, targets, currentPath, `${className}--nested`);
  return `<li class="nav-item nav-item--parent">${renderLabel(node.label, destination, currentPath, "parent")}<details class="nav-disclosure"><summary>Show ${escapeHtml(node.label)} submenu</summary>${children}</details></li>`;
}

function renderStandardList(
  input: RenderAccessibleMenuInput,
  nodes: readonly RenderNode[],
  targets: ReadonlyMap<string, string | null>,
  className: string,
): string {
  const items = nodes.map((node) => renderListItem(node, targets, input.currentPath, className));
  return `<ul class="${escapeHtml(className)}">${items.join("")}</ul>`;
}

function renderMegaColumns(
  input: RenderAccessibleMenuInput,
  nodes: readonly RenderNode[],
  targets: ReadonlyMap<string, string | null>,
): string {
  const columns = nodes.map((node) => {
    const destination = destinationFor(node.id, targets);
    const heading =
      destination === null
        ? `<span class="nav-label" aria-disabled="true">${escapeHtml(node.label)}</span>`
        : renderLabel(node.label, destination, input.currentPath, "link");
    const children = renderChildrenList(node.children, targets, input.currentPath, "nav-mega-list");
    return `<section class="nav-mega-column" aria-label="${escapeHtml(node.label)}"><h3>${heading}</h3>${children}</section>`;
  });
  return `<div class="nav-mega-columns">${columns.join("")}</div>`;
}

export function renderAccessibleMenuHtml(input: RenderAccessibleMenuInput): string {
  const targets = new Map<string, string | null>(
    input.targets.map((target) => [target.nodeId, target.destination]),
  );
  const navLabel = `${input.menuKey} navigation`;
  const nodes = renderTreeNodes(input.tree);
  if (input.layout === "drawer") {
    const list = renderStandardList(input, nodes, targets, "nav-drawer-list");
    return `<nav class="nav-menu nav-menu--drawer" aria-label="${escapeHtml(navLabel)}" data-menu-key="${escapeHtml(input.menuKey)}" data-layout="drawer" data-locale="${escapeHtml(input.locale)}"><details class="nav-drawer"><summary>Menu</summary>${list}</details></nav>`;
  }
  if (input.layout === "mega") {
    return `<nav class="nav-menu nav-menu--mega" aria-label="${escapeHtml(navLabel)}" data-menu-key="${escapeHtml(input.menuKey)}" data-layout="mega" data-locale="${escapeHtml(input.locale)}">${renderMegaColumns(input, nodes, targets)}</nav>`;
  }
  const layoutClass = input.layout === "dropdown" ? "nav-dropdown" : "nav-bar";
  return `<nav class="nav-menu ${layoutClass}" aria-label="${escapeHtml(navLabel)}" data-menu-key="${escapeHtml(input.menuKey)}" data-layout="${escapeHtml(input.layout)}" data-locale="${escapeHtml(input.locale)}">${renderStandardList(input, nodes, targets, `${layoutClass}-list`)}</nav>`;
}
