"use client";

import {
  adaptMenuTree,
  flattenMenuTree,
  type MenuNode,
  type MenuTarget,
  type MenuTree,
  moveMenuItem,
  validateMenuTree,
} from "@sbp/core/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

type NavigationLayout = "bar" | "dropdown" | "mega" | "drawer";

interface MenuRecord {
  id: string;
  key: string;
  locale: string;
  headRevisionId: string | null;
  revision: number;
}

interface MenuUnresolved {
  nodeId: string;
  code: "missing_target" | "missing_translation";
  targetKind: "subject" | "collection" | "external";
  targetKey: string;
  message: string;
}

interface MenuTargetInfo {
  nodeId: string;
  subject: string;
  kind: "subject" | "collection" | "external";
  destination: string | null;
}

interface MenuRevisionRecord {
  id: string;
  menuId: string;
  baseRevisionId: string | null;
  layout: NavigationLayout;
  tree: MenuTree;
  unresolved: MenuUnresolved[];
  targets: MenuTargetInfo[];
  status: "draft" | "published" | "superseded";
  publishedAt: number | null;
  createdAt: number;
}

interface MenuDetail {
  menu: MenuRecord;
  headRevision: MenuRevisionRecord | null;
  revisions: MenuRevisionRecord[];
}

function targetLine(target: MenuTarget): string {
  if (target.kind === "subject") return `subject:${target.subject}`;
  if (target.kind === "collection") return `collection:${target.collection}:${target.entryId}`;
  return `external:${target.url}`;
}

function PreviewItem({
  node,
  allTargets,
  allUnresolved,
  currentPath,
}: {
  node: MenuNode;
  allTargets: readonly MenuTargetInfo[];
  allUnresolved: readonly MenuUnresolved[];
  currentPath: string;
}) {
  const destination = allTargets.find((target) => target.nodeId === node.id)?.destination ?? null;
  const unresolved = allUnresolved.find((item) => item.nodeId === node.id) ?? null;
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const hasChildren = node.children.length > 0;
  return (
    <li>
      {hasChildren ? (
        <button
          ref={openerRef}
          type="button"
          aria-expanded={open}
          aria-haspopup="true"
          onClick={() => setOpen((current) => !current)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && open) {
              event.preventDefault();
              setOpen(false);
              openerRef.current?.focus();
            }
          }}
        >
          {node.label} {open ? "▲" : "▼"}
        </button>
      ) : destination ? (
        <a
          href={destination}
          aria-current={destination === currentPath ? "page" : undefined}
          onClick={(event) => event.preventDefault()}
        >
          {node.label}
          {destination === currentPath ? " (current page)" : ""}
        </a>
      ) : (
        <span aria-disabled="true">{node.label}</span>
      )}
      {unresolved ? (
        <span role="alert"> — {unresolved.message}</span>
      ) : !destination && !hasChildren ? (
        <span> — target not resolved yet</span>
      ) : null}
      {hasChildren && open ? (
        <ul aria-label={`${node.label} submenu`}>
          {node.children.map((child) => (
            <PreviewItem
              key={child.id}
              node={child}
              allTargets={allTargets}
              allUnresolved={allUnresolved}
              currentPath={currentPath}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export default function NavigationAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [menus, setMenus] = useState<MenuRecord[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<MenuDetail | null>(null);
  const [tree, setTree] = useState<MenuTree>({ items: [] });
  const [treeJson, setTreeJson] = useState('{\n  "items": []\n}');
  const [layout, setLayout] = useState<NavigationLayout>("bar");
  const [unresolved, setUnresolved] = useState<MenuUnresolved[]>([]);
  const [targets, setTargets] = useState<MenuTargetInfo[]>([]);
  const [currentPath, setCurrentPath] = useState("/home");
  const [newMenu, setNewMenu] = useState({ key: "header", locale: "en" });
  const [newItem, setNewItem] = useState({
    id: "home",
    label: "Home",
    kind: "subject",
    value: "home",
  });
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const syncTree = useCallback((next: MenuTree) => {
    setTree(next);
    setTreeJson(JSON.stringify(next, null, 2));
  }, []);

  const loadDetail = useCallback(
    async (menuId: string, resetEditor: boolean) => {
      const response = await fetch(`/api/v1/menus/${encodeURIComponent(menuId)}`, {
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError("Menu could not be loaded.");
        return;
      }
      const data = (await response.json()) as MenuDetail;
      setDetail(data);
      if (resetEditor) {
        const head = data.headRevision;
        const nextTree: MenuTree = head ? JSON.parse(JSON.stringify(head.tree)) : { items: [] };
        syncTree(nextTree);
        setLayout(head?.layout ?? "bar");
        setUnresolved(head?.unresolved ?? []);
        setTargets(head?.targets ?? []);
      }
    },
    [syncTree],
  );

  const loadMenus = useCallback(
    async (preferredId?: string) => {
      const response = await fetch("/api/v1/menus", { credentials: "same-origin" });
      if (!response.ok) {
        setError("Menus could not be loaded.");
        return;
      }
      const data = (await response.json()) as { menus: MenuRecord[] };
      setMenus(data.menus);
      const target =
        preferredId && data.menus.some((menu) => menu.id === preferredId)
          ? preferredId
          : (data.menus[0]?.id ?? "");
      if (target) {
        setSelectedId(target);
        await loadDetail(target, true);
      }
    },
    [loadDetail],
  );

  useEffect(() => {
    async function load() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: { email?: string };
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        setEmail(session.user.email ?? "");
        await loadMenus();
      } catch {
        setError("Navigation could not be loaded. Check the connection and reload.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [loadMenus]);

  async function createMenu() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/menus", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ key: newMenu.key.trim(), locale: newMenu.locale.trim() }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Menu could not be created.");
        return;
      }
      const data = (await response.json()) as { menu: MenuRecord };
      await loadMenus(data.menu.id);
      await loadDetail(data.menu.id, true);
      setMessage(`Menu ${data.menu.key} (${data.menu.locale}) opened.`);
    } catch {
      setError("Menu could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function applyTree(next: MenuTree, note?: string) {
    syncTree(next);
    if (note) setMessage(note);
  }

  function moveItem(nodeId: string, direction: "up" | "down") {
    const result = moveMenuItem(tree, nodeId, direction);
    if (!result.ok) {
      setError(`Cannot move ${nodeId} ${direction}: ${result.reason}.`);
      return;
    }
    setError("");
    applyTree(result.tree, `Moved ${nodeId} ${direction}.`);
  }

  function applyTreeJson() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(treeJson);
    } catch {
      setError("Menu tree JSON is invalid.");
      return;
    }
    const adapted = adaptMenuTree(parsed);
    if (!adapted.ok) {
      setError(adapted.message);
      return;
    }
    const validation = validateMenuTree(adapted.tree);
    if (!validation.ok) {
      setError(
        validation.issues
          .map((issue) => `${issue.code} ${issue.nodeId ?? ""}: ${issue.message}`)
          .join("; "),
      );
      return;
    }
    setError("");
    applyTree(adapted.tree, "Menu tree JSON applied.");
  }

  function addTopLevelItem() {
    let target: MenuTarget;
    if (newItem.kind === "subject") {
      target = { kind: "subject", subject: newItem.value.trim() };
    } else if (newItem.kind === "external") {
      target = { kind: "external", url: newItem.value.trim() };
    } else {
      const separator = newItem.value.indexOf(":");
      if (separator <= 0 || separator === newItem.value.length - 1) {
        setError("Collection target value must use collection:entryId syntax.");
        return;
      }
      target = {
        kind: "collection",
        collection: newItem.value.slice(0, separator).trim(),
        entryId: newItem.value.slice(separator + 1).trim(),
      };
    }
    const candidate: MenuTree = {
      items: [
        ...tree.items,
        { id: newItem.id.trim(), label: newItem.label.trim(), target, children: [] },
      ],
    };
    const adapted = adaptMenuTree({ items: candidate.items });
    if (!adapted.ok) {
      setError(adapted.message);
      return;
    }
    const validation = validateMenuTree(adapted.tree);
    if (!validation.ok) {
      setError(validation.issues.map((issue) => `${issue.code}: ${issue.message}`).join("; "));
      return;
    }
    setError("");
    applyTree(adapted.tree, `Added top-level item ${newItem.id}.`);
  }

  function dropOnto(targetId: string) {
    if (!draggedId || draggedId === targetId) return;
    const flat = flattenMenuTree(tree).map((node) =>
      node.id === draggedId ? { ...node, parentId: targetId } : node,
    );
    const adapted = adaptMenuTree({ nodes: flat });
    if (!adapted.ok) {
      setError(adapted.message);
      return;
    }
    const validation = validateMenuTree(adapted.tree);
    if (!validation.ok) {
      setError(
        validation.issues
          .map((issue) => `${issue.code} ${issue.nodeId ?? ""}: ${issue.message}`)
          .join("; "),
      );
      return;
    }
    setError("");
    applyTree(adapted.tree, `Moved ${draggedId} under ${targetId}.`);
  }

  async function saveRevision() {
    if (busy || !detail) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/menus/${encodeURIComponent(detail.menu.id)}/revisions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            base: detail.menu.headRevisionId,
            tree,
            layout,
          }),
        },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Menu revision could not be saved.");
        return;
      }
      const saved = (await response.json()) as {
        revisionId: string;
        unresolved: MenuUnresolved[];
      };
      setUnresolved(saved.unresolved);
      setMessage(
        saved.unresolved.length > 0
          ? `Saved draft ${saved.revisionId} with ${saved.unresolved.length} unresolved target(s); publication is blocked for this menu only.`
          : `Saved revision ${saved.revisionId}.`,
      );
      await loadDetail(detail.menu.id, false);
    } catch {
      setError("Menu revision could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function publishHead() {
    if (busy || !detail?.menu.headRevisionId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/menus/${encodeURIComponent(detail.menu.id)}/revisions/${encodeURIComponent(detail.menu.headRevisionId)}/publish`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: "{}",
        },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Menu publication failed.");
        return;
      }
      setMessage("Menu revision published.");
      await loadDetail(detail.menu.id, false);
    } catch {
      setError("Menu publication failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function renderOutline(nodes: readonly MenuNode[], depth: number, parentId: string | null) {
    return (
      <ul>
        {nodes.map((node) => {
          const unresolvedItem = unresolved.find((item) => item.nodeId === node.id);
          const targetInfo = targets.find((target) => target.nodeId === node.id);
          return (
            <li key={node.id}>
              <div style={{ marginLeft: depth * 18 }}>
                <button
                  type="button"
                  className="secondary"
                  draggable
                  aria-label={`Drag or drop ${node.id}`}
                  onDragStart={() => setDraggedId(node.id)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    dropOnto(node.id);
                  }}
                >
                  Drag {node.id}
                </button>{" "}
                <strong>{node.label}</strong> ({node.id}) · {targetLine(node.target)}
                {targetInfo?.destination ? ` → ${targetInfo.destination}` : ""}
                {unresolvedItem ? ` · ${unresolvedItem.code}` : ""}
                {parentId ? null : " · top level"}
                <button type="button" className="secondary" onClick={() => moveItem(node.id, "up")}>
                  Move up {node.id}
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => moveItem(node.id, "down")}
                >
                  Move down {node.id}
                </button>
              </div>
              {node.children.length > 0 ? renderOutline(node.children, depth + 1, node.id) : null}
            </li>
          );
        })}
      </ul>
    );
  }

  if (loading) {
    return (
      <>
        <h1>Navigation menus</h1>
        <p role="status">Loading navigation menus…</p>
      </>
    );
  }

  return (
    <>
      <h1>Navigation menus</h1>
      <p>
        Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="menus-heading">
        <h2 id="menus-heading">Menus</h2>
        <ul className="session-list">
          {menus.map((menu) => (
            <li key={menu.id}>
              <strong>{menu.key}</strong> ({menu.locale}) · head: {menu.headRevisionId ?? "none"}
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setSelectedId(menu.id);
                  void loadDetail(menu.id, true);
                }}
              >
                Open menu
              </button>
            </li>
          ))}
        </ul>
        <h3>Create or open a menu</h3>
        <div>
          <label htmlFor="nav-key">Menu key</label>
          <input
            id="nav-key"
            type="text"
            value={newMenu.key}
            onChange={(event) => setNewMenu((current) => ({ ...current, key: event.target.value }))}
          />
          <label htmlFor="nav-locale">Locale</label>
          <input
            id="nav-locale"
            type="text"
            value={newMenu.locale}
            onChange={(event) =>
              setNewMenu((current) => ({ ...current, locale: event.target.value }))
            }
          />
          <button type="button" disabled={busy} onClick={() => void createMenu()}>
            Create / open menu
          </button>
        </div>
      </section>

      {detail && selectedId ? (
        <section aria-labelledby="editor-heading">
          <h2 id="editor-heading">
            Editor for {detail.menu.key} ({detail.menu.locale})
          </h2>
          <p>
            Head: {detail.menu.headRevisionId ?? "none"} · Status:{" "}
            {detail.headRevision?.status ?? "none"}
          </p>
          <div>
            <label htmlFor="nav-layout">Layout</label>
            <select
              id="nav-layout"
              value={layout}
              onChange={(event) => setLayout(event.target.value as NavigationLayout)}
            >
              <option value="bar">bar</option>
              <option value="dropdown">dropdown</option>
              <option value="mega">mega</option>
              <option value="drawer">drawer</option>
            </select>
            <button type="button" disabled={busy} onClick={() => void saveRevision()}>
              Save revision
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={busy || !detail.menu.headRevisionId}
              onClick={() => void publishHead()}
            >
              Publish head
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void loadDetail(detail.menu.id, true)}
            >
              Reload menu head
            </button>
          </div>

          {unresolved.length > 0 ? (
            <div role="alert">
              <h3>Unresolved targets blocking publication</h3>
              <ul>
                {unresolved.map((item) => (
                  <li key={`${item.nodeId}-${item.code}`}>
                    node {item.nodeId}: {item.code} ({item.message})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <h3>Outline (drag a parent onto its child to see cycle rejection)</h3>
          {tree.items.length === 0 ? <p>No menu items yet.</p> : renderOutline(tree.items, 0, null)}

          <h3>Add top-level item</h3>
          <div>
            <label htmlFor="nav-item-id">Item id</label>
            <input
              id="nav-item-id"
              type="text"
              value={newItem.id}
              onChange={(event) =>
                setNewItem((current) => ({ ...current, id: event.target.value }))
              }
            />
            <label htmlFor="nav-item-label">Label</label>
            <input
              id="nav-item-label"
              type="text"
              value={newItem.label}
              onChange={(event) =>
                setNewItem((current) => ({ ...current, label: event.target.value }))
              }
            />
            <label htmlFor="nav-item-kind">Target kind</label>
            <select
              id="nav-item-kind"
              value={newItem.kind}
              onChange={(event) =>
                setNewItem((current) => ({ ...current, kind: event.target.value }))
              }
            >
              <option value="subject">subject</option>
              <option value="collection">collection (collection:entryId)</option>
              <option value="external">external (http/https URL)</option>
            </select>
            <label htmlFor="nav-item-value">Target value</label>
            <input
              id="nav-item-value"
              type="text"
              value={newItem.value}
              onChange={(event) =>
                setNewItem((current) => ({ ...current, value: event.target.value }))
              }
            />
            <button type="button" onClick={addTopLevelItem}>
              Add item
            </button>
          </div>

          <h3>Tree JSON (nested items or flat nodes with parentId)</h3>
          <textarea
            rows={12}
            value={treeJson}
            onChange={(event) => setTreeJson(event.target.value)}
          />
          <div>
            <button type="button" className="secondary" onClick={applyTreeJson}>
              Apply tree JSON
            </button>
          </div>

          <h3>Mobile preview</h3>
          <div>
            <label htmlFor="nav-current-path">Current page path</label>
            <input
              id="nav-current-path"
              type="text"
              value={currentPath}
              onChange={(event) => setCurrentPath(event.target.value)}
            />
          </div>
          <nav aria-label="Mobile menu preview">
            <ul>
              {tree.items.map((node) => (
                <PreviewItem
                  key={node.id}
                  node={node}
                  allTargets={targets}
                  allUnresolved={unresolved}
                  currentPath={currentPath}
                />
              ))}
            </ul>
          </nav>
          <p>
            Keyboard: Tab moves through links and submenu openers; Enter opens a submenu; Escape
            closes the current level and restores focus to its opener. Unresolved targets explain
            the missing translation inline.
          </p>

          <h3>Revision history</h3>
          <ul>
            {detail.revisions.map((revision) => (
              <li key={revision.id}>
                {revision.id} · {revision.status} · {revision.layout} · unresolved:{" "}
                {revision.unresolved.length}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
