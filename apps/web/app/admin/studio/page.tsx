"use client";

import { StudioHistory, type StudioNode, type StudioTree } from "@sbp/core/studio";
import { useCallback, useEffect, useState } from "react";
import HelpSidePanel from "./help-panel";

interface Design {
  id: string;
  pageKey: string;
  locale: string;
  headRevisionId: string | null;
  revision: number;
}

interface DesignIssue {
  code: string;
  severity: "warning" | "error";
  nodeId: string | null;
  fieldId: string | null;
  sourceKey: string | null;
  subfield: string | null;
  message: string;
}

interface DesignRevision {
  id: string;
  designId: string;
  baseRevisionId: string | null;
  schemaVersion: number;
  tree: StudioTree;
  authorUserId: string;
  issues: DesignIssue[];
  status: "draft" | "released";
  releasedAt: number | null;
  createdAt: number;
}

interface StudioAffectedPage {
  designId: string;
  pageKey: string;
  locale: string;
  sharedKeys: string[];
}

interface StudioSharedSection {
  key: string;
  content: Record<string, unknown>;
  revision: number;
  updatedAt: number;
}

interface DesignDetail {
  design: Design;
  headRevision: DesignRevision | null;
  revisions: DesignRevision[];
  affectedPages: StudioAffectedPage[];
}

interface AvailableComponent {
  key: string;
  extensionKey: string;
  extensionVersion: string;
}

interface AvailableScript {
  id: string;
  provider: string;
  purpose: string;
  placement: string;
  approved: boolean;
  enabled: boolean;
}

interface StudioPreviewRender {
  scopedCss: string;
  components: Array<{
    nodeId: string;
    componentKey: string;
    extensionKey: string;
    extensionVersion: string;
    props: Record<string, unknown>;
  }>;
  scriptSlots: Array<{
    nodeId: string;
    slotKey: string;
    scriptId: string;
    placement: string;
    origin: string;
    isolated: boolean;
  }>;
}

interface StudioPreviewResponse {
  valid: boolean;
  page: {
    pageKey: string;
    locale: string;
    path: string;
    tree: StudioTree;
    render?: StudioPreviewRender;
  } | null;
  failureCode: string | null;
  message: string | null;
}

function initialTree(): StudioTree {
  return {
    schemaVersion: 1,
    root: { id: "root", type: "page", props: { title: "Home" }, children: [] },
  };
}

function cloneTree(tree: StudioTree): StudioTree {
  return JSON.parse(JSON.stringify(tree)) as StudioTree;
}

function updateNode(
  tree: StudioTree,
  nodeId: string,
  updater: (node: StudioNode) => StudioNode,
): StudioTree {
  const clone = cloneTree(tree);
  const visit = (node: StudioNode): StudioNode => {
    const next = node.id === nodeId ? updater(node) : node;
    return {
      ...next,
      children: next.children.map(visit),
    };
  };
  return { ...clone, root: visit(clone.root) };
}

function findNode(tree: StudioTree, nodeId: string): StudioNode | null {
  if (tree.root.id === nodeId) return tree.root;
  const stack = [...tree.root.children];
  while (stack.length > 0) {
    const node = stack.shift();
    if (!node) continue;
    if (node.id === nodeId) return node;
    stack.push(...node.children);
  }
  return null;
}

function _collectNodes(tree: StudioTree): StudioNode[] {
  const result: StudioNode[] = [];
  const visit = (node: StudioNode, depth: number) => {
    result.push(node);
    for (const child of node.children) visit(child, depth + 1);
  };
  visit(tree.root, 0);
  return result;
}

function OutlineNode({
  node,
  depth,
  selectedId,
  onSelect,
  onMove,
}: {
  node: StudioNode;
  depth: number;
  selectedId: string;
  onSelect: (id: string) => void;
  onMove: (id: string, direction: "up" | "down") => void;
}) {
  return (
    <li>
      <span style={{ marginLeft: depth * 16 }}>
        <button
          type="button"
          className="secondary"
          onClick={() => onSelect(node.id)}
          aria-pressed={selectedId === node.id}
        >
          {node.id} · {node.type}
          {node.componentKey ? ` · component ${node.componentKey}` : ""}
          {node.scopedCss ? " · scoped css" : ""}
          {node.sharedKey ? ` · shared ${node.sharedKey}` : ""}
          {node.overrides?.mobile ? " · mobile override" : ""}
          {node.bindings && node.bindings.length > 0
            ? ` · ${node.bindings.length} binding${node.bindings.length === 1 ? "" : "s"}`
            : ""}
        </button>{" "}
        <button type="button" className="secondary" onClick={() => onMove(node.id, "up")}>
          Move up
        </button>{" "}
        <button type="button" className="secondary" onClick={() => onMove(node.id, "down")}>
          Move down
        </button>
      </span>
      {node.children.length > 0 ? (
        <ul>
          {node.children.map((child) => (
            <OutlineNode
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedId={selectedId}
              onSelect={onSelect}
              onMove={onMove}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export default function StudioAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [designs, setDesigns] = useState<Design[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<DesignDetail | null>(null);
  const [tree, setTree] = useState<StudioTree>(initialTree);
  const [history, setHistory] = useState<StudioHistory>(() => new StudioHistory(initialTree()));
  const [selectedNodeId, setSelectedNodeId] = useState("root");
  const [issues, setIssues] = useState<DesignIssue[]>([]);
  const [affectedPages, setAffectedPages] = useState<StudioAffectedPage[]>([]);
  const [sharedSections, setSharedSections] = useState<StudioSharedSection[]>([]);
  const [propsJson, setPropsJson] = useState('{\n  "title": "Home"\n}');
  const [layoutJson, setLayoutJson] = useState("{}");
  const [overrideJson, setOverrideJson] = useState("{}");
  const [overrideLayoutJson, setOverrideLayoutJson] = useState("{}");
  const [sharedKey, setSharedKey] = useState("");
  const [componentKey, setComponentKey] = useState("");
  const [scopedCss, setScopedCss] = useState("");
  const [bindingsJson, setBindingsJson] = useState("[]");
  const [availableComponents, setAvailableComponents] = useState<AvailableComponent[]>([]);
  const [availableScripts, setAvailableScripts] = useState<AvailableScript[]>([]);
  const [preview, setPreview] = useState<StudioPreviewResponse | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [newDesign, setNewDesign] = useState({ pageKey: "home", locale: "en" });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const syncInspector = useCallback((currentTree: StudioTree, nodeId: string) => {
    const node = findNode(currentTree, nodeId);
    setPropsJson(JSON.stringify(node?.props ?? {}, null, 2));
    setLayoutJson(JSON.stringify(node?.layout ?? {}, null, 2));
    setOverrideJson(JSON.stringify(node?.overrides?.mobile?.props ?? {}, null, 2));
    setOverrideLayoutJson(JSON.stringify(node?.overrides?.mobile?.layout ?? {}, null, 2));
    setSharedKey(node?.sharedKey ?? "");
    setComponentKey(node?.componentKey ?? "");
    setScopedCss(node?.scopedCss ?? "");
    setBindingsJson(JSON.stringify(node?.bindings ?? [], null, 2));
  }, []);

  const loadSharedSections = useCallback(async () => {
    const response = await fetch("/api/v1/studio/shared-sections", {
      credentials: "same-origin",
    });
    if (!response.ok) {
      setSharedSections([]);
      return;
    }
    const data = (await response.json()) as { sharedSections: StudioSharedSection[] };
    setSharedSections(data.sharedSections);
  }, []);

  const loadRestrictedOptions = useCallback(async () => {
    try {
      const componentsResponse = await fetch("/api/v1/studio/components", {
        credentials: "same-origin",
      });
      if (componentsResponse.ok) {
        const data = (await componentsResponse.json()) as {
          components: AvailableComponent[];
        };
        setAvailableComponents(data.components);
      } else {
        setAvailableComponents([]);
      }
    } catch {
      setAvailableComponents([]);
    }
    try {
      const scriptsResponse = await fetch("/api/v1/site/scripts", {
        credentials: "same-origin",
      });
      if (scriptsResponse.ok) {
        const data = (await scriptsResponse.json()) as { scripts: AvailableScript[] };
        setAvailableScripts(data.scripts.filter((script) => script.approved && script.enabled));
      } else {
        setAvailableScripts([]);
      }
    } catch {
      setAvailableScripts([]);
    }
  }, []);

  const loadDesign = useCallback(
    async (designId: string, resetEditor = true) => {
      const response = await fetch(`/api/v1/designs/${encodeURIComponent(designId)}`, {
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError("Design could not be loaded.");
        return;
      }
      const data = (await response.json()) as DesignDetail;
      setDetail(data);
      setAffectedPages(data.affectedPages ?? []);
      if (resetEditor) {
        const nextTree = data.headRevision?.tree
          ? cloneTree(data.headRevision.tree)
          : initialTree();
        const nextHistory = new StudioHistory(nextTree);
        setHistory(nextHistory);
        setTree(nextHistory.current());
        setSelectedNodeId(nextTree.root.id);
        setIssues(data.headRevision?.issues ?? []);
        setDirty(false);
        syncInspector(nextTree, nextTree.root.id);
      }
    },
    [syncInspector],
  );

  const loadDesigns = useCallback(async () => {
    const response = await fetch("/api/v1/designs", { credentials: "same-origin" });
    if (!response.ok) {
      setError("Designs could not be loaded.");
      return;
    }
    const data = (await response.json()) as { designs: Design[] };
    setDesigns(data.designs);
    if (data.designs[0]) {
      setSelectedId(data.designs[0].id);
      await loadDesign(data.designs[0].id);
    }
  }, [loadDesign]);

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
        await loadDesigns();
        await loadSharedSections();
        await loadRestrictedOptions();
      } catch {
        setError("Studio could not be loaded. Check the connection and reload.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [loadDesigns, loadSharedSections, loadRestrictedOptions]);

  function applyHistoryMove(nodeId: string, direction: "up" | "down") {
    if (!history.move(nodeId, direction)) return;
    const next = history.current();
    setTree(next);
    setSelectedNodeId(nodeId);
    setDirty(true);
    syncInspector(next, nodeId);
    setMessage(`Moved ${nodeId} ${direction}. Undo available.`);
  }

  function undo() {
    if (!history.undo()) return;
    const next = history.current();
    setTree(next);
    setDirty(true);
    syncInspector(next, selectedNodeId);
  }

  function redo() {
    if (!history.redo()) return;
    const next = history.current();
    setTree(next);
    setDirty(true);
    syncInspector(next, selectedNodeId);
  }

  function selectNode(nodeId: string) {
    setSelectedNodeId(nodeId);
    syncInspector(tree, nodeId);
  }

  function applyInspector() {
    let props: Record<string, unknown>;
    let layout: Record<string, unknown>;
    let overrideProps: Record<string, unknown>;
    let overrideLayout: Record<string, unknown>;
    let bindings: StudioNode["bindings"];
    try {
      props = JSON.parse(propsJson) as Record<string, unknown>;
      layout = JSON.parse(layoutJson) as Record<string, unknown>;
      overrideProps = JSON.parse(overrideJson) as Record<string, unknown>;
      overrideLayout = JSON.parse(overrideLayoutJson) as Record<string, unknown>;
      bindings = JSON.parse(bindingsJson) as StudioNode["bindings"];
      for (const candidate of [props, layout, overrideProps, overrideLayout]) {
        if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
          throw new Error("json must be object");
        }
      }
      if (!Array.isArray(bindings)) throw new Error("bindings must be array");
    } catch {
      setError(
        "Inspector props, layout, mobile overrides and bindings must be valid JSON of the right shape.",
      );
      return;
    }
    const sharedKeyValue = sharedKey.trim();
    const componentKeyValue = componentKey.trim();
    const scopedCssValue = scopedCss.trim();
    const next = updateNode(tree, selectedNodeId, (node) => {
      const nextOverrides: Record<string, NonNullable<StudioNode["overrides"]>[string]> = {
        ...(node.overrides ?? {}),
      };
      if (Object.keys(overrideProps).length > 0 || Object.keys(overrideLayout).length > 0) {
        nextOverrides.mobile = {
          props: overrideProps,
          ...(Object.keys(overrideLayout).length > 0 ? { layout: overrideLayout } : {}),
        };
      } else {
        delete nextOverrides.mobile;
      }
      return {
        ...node,
        props,
        ...(Object.keys(layout).length > 0 ? { layout } : { layout: undefined }),
        ...(sharedKeyValue.length > 0 ? { sharedKey: sharedKeyValue } : { sharedKey: undefined }),
        ...(componentKeyValue.length > 0
          ? { componentKey: componentKeyValue }
          : { componentKey: undefined }),
        ...(scopedCssValue.length > 0 ? { scopedCss: scopedCssValue } : { scopedCss: undefined }),
        overrides: Object.keys(nextOverrides).length > 0 ? nextOverrides : undefined,
        bindings: bindings.length > 0 ? bindings : undefined,
      };
    });
    history.update(next);
    setTree(history.current());
    setDirty(true);
    setPreview(null);
    setMessage(`Updated node ${selectedNodeId}.`);
  }

  function insertSharedSection(keyValue: string) {
    const id = `shared-${keyValue}-${Date.now()}`;
    const next = updateNode(tree, tree.root.id, (root) => ({
      ...root,
      children: [
        ...root.children,
        {
          id,
          type: "section",
          sharedKey: keyValue,
          props: {},
          children: [],
        },
      ],
    }));
    history.update(next);
    setTree(history.current());
    setSelectedNodeId(id);
    syncInspector(history.current(), id);
    setDirty(true);
    setMessage(`Inserted shared section reference ${keyValue}. Save to apply it to this page.`);
  }

  function addSection() {
    const id = `section-${Date.now()}`;
    const next = updateNode(tree, tree.root.id, (root) => ({
      ...root,
      children: [
        ...root.children,
        { id, type: "section", props: { title: "New section" }, children: [] },
      ],
    }));
    history.update(next);
    setTree(history.current());
    setSelectedNodeId(id);
    syncInspector(history.current(), id);
    setDirty(true);
  }

  function addCard() {
    const id = `card-${Date.now()}`;
    const targetSection = tree.root.children[0]?.id ?? "root";
    let next = tree;
    if (!tree.root.children[0]) {
      next = updateNode(next, tree.root.id, (root) => ({
        ...root,
        children: [{ id: "section-1", type: "section", props: { title: "Section" }, children: [] }],
      }));
    }
    const sectionId = tree.root.children[0]?.id ?? "section-1";
    next = updateNode(next, sectionId, (section) => ({
      ...section,
      children: [
        ...section.children,
        { id, type: "card", props: { title: "New card" }, children: [] },
      ],
    }));
    void targetSection;
    history.update(next);
    setTree(history.current());
    setSelectedNodeId(id);
    syncInspector(history.current(), id);
    setDirty(true);
  }

  function addDeveloperComponent() {
    const firstComponent = availableComponents[0];
    if (!firstComponent) {
      setError("Install a trusted M60.C extension declaring a component before adding one.");
      return;
    }
    const id = `component-${Date.now()}`;
    let next = tree;
    if (!tree.root.children[0]) {
      next = updateNode(next, tree.root.id, (root) => ({
        ...root,
        children: [{ id: "section-1", type: "section", props: { title: "Section" }, children: [] }],
      }));
    }
    const sectionId = next.root.children[0]?.id ?? "section-1";
    next = updateNode(next, sectionId, (section) => ({
      ...section,
      children: [
        ...section.children,
        {
          id,
          type: "component",
          componentKey: firstComponent.key,
          props: {},
          children: [],
        },
      ],
    }));
    history.update(next);
    setTree(history.current());
    setSelectedNodeId(id);
    syncInspector(history.current(), id);
    setDirty(true);
    setPreview(null);
    setMessage(`Added restricted developer component ${firstComponent.key}.`);
  }

  function addScriptSlot() {
    const firstScript = availableScripts[0];
    if (!firstScript) {
      setError(
        "Approve and enable an M62 script in Site administration before adding an isolated script slot.",
      );
      return;
    }
    const id = `script-slot-${Date.now()}`;
    const slotKey = `slot-${Date.now()}`;
    let next = tree;
    if (!tree.root.children[0]) {
      next = updateNode(next, tree.root.id, (root) => ({
        ...root,
        children: [{ id: "section-1", type: "section", props: { title: "Section" }, children: [] }],
      }));
    }
    const sectionId = next.root.children[0]?.id ?? "section-1";
    next = updateNode(next, sectionId, (section) => ({
      ...section,
      children: [
        ...section.children,
        {
          id,
          type: "script_slot",
          props: { slotKey, scriptId: firstScript.id },
          children: [],
        },
      ],
    }));
    history.update(next);
    setTree(history.current());
    setSelectedNodeId(id);
    syncInspector(history.current(), id);
    setDirty(true);
    setPreview(null);
    setMessage(`Added isolated script slot ${slotKey} for approved M62 script ${firstScript.id}.`);
  }

  async function previewHead() {
    if (previewBusy || !detail?.design.headRevisionId) return;
    setPreviewBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/designs/${encodeURIComponent(detail.design.id)}/preview`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ revisionId: detail.design.headRevisionId }),
        },
      );
      const data = (await response.json().catch(() => null)) as
        | StudioPreviewResponse
        | { message?: string }
        | null;
      if (!response.ok) {
        setError(
          (data as { message?: string } | null)?.message ?? "Preview could not be rendered.",
        );
        return;
      }
      const parsed = data as StudioPreviewResponse;
      setPreview(parsed);
      setMessage(
        parsed.valid
          ? `Preview rendered isolated for ${parsed.page?.pageKey ?? "page"}.`
          : `Preview failed: ${parsed.failureCode ?? "unknown"} ${parsed.message ?? ""}`.trim(),
      );
    } catch {
      setError("Preview could not be rendered. Check the connection and try again.");
    } finally {
      setPreviewBusy(false);
    }
  }

  async function createDesign() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/designs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          pageKey: newDesign.pageKey.trim(),
          locale: newDesign.locale.trim(),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Design could not be created.");
        return;
      }
      const data = (await response.json()) as { design: Design };
      setSelectedId(data.design.id);
      await loadDesigns();
      await loadDesign(data.design.id);
      setMessage(`Design ${data.design.pageKey} (${data.design.locale}) opened.`);
    } catch {
      setError("Design could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveRevision() {
    if (busy || !detail) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const base = detail.design.headRevisionId;
      const response = await fetch(
        `/api/v1/designs/${encodeURIComponent(detail.design.id)}/revisions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ base, tree }),
        },
      );
      if (response.status === 409) {
        const body = (await response.json().catch(() => null)) as {
          code?: string;
          message?: string;
        } | null;
        setError(
          `${body?.message ?? "Revision conflict."} Your local tree is preserved; reload the head to rebase.`,
        );
        return;
      }
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Revision could not be saved.");
        return;
      }
      const saved = (await response.json()) as {
        revisionId: string;
        issues: DesignIssue[];
        affectedPages: StudioAffectedPage[];
      };
      setIssues(saved.issues);
      setAffectedPages(saved.affectedPages);
      setDirty(false);
      const affectedSummary =
        saved.affectedPages.length > 0
          ? ` Affected pages: ${saved.affectedPages
              .map((page) => `${page.pageKey} (${page.locale})`)
              .join(", ")}.`
          : "";
      setMessage(
        saved.issues.length > 0
          ? `Saved draft ${saved.revisionId} with ${saved.issues.length} issue(s); release is blocked until fixed.${affectedSummary}`
          : `Saved revision ${saved.revisionId}.${affectedSummary}`,
      );
      await loadSharedSections();
      await loadDesign(detail.design.id, true);
    } catch {
      setError("Revision could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function releaseHead() {
    if (busy || !detail?.design.headRevisionId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/designs/${encodeURIComponent(detail.design.id)}/revisions/${encodeURIComponent(detail.design.headRevisionId)}/release`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: "{}",
        },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Release failed.");
        return;
      }
      setMessage("Head revision released.");
      await loadDesign(detail.design.id, false);
    } catch {
      setError("Release failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function loadHistoricalRevision(revision: DesignRevision) {
    const next = cloneTree(revision.tree);
    const nextHistory = new StudioHistory(next);
    setHistory(nextHistory);
    setTree(nextHistory.current());
    setSelectedNodeId(next.root.id);
    setIssues(revision.issues);
    setDirty(true);
    syncInspector(next, next.root.id);
    setMessage(
      `Loaded revision ${revision.id} (${revision.status}) into the editor as a working copy.`,
    );
  }

  if (loading) {
    return (
      <>
        <h1>Studio designs</h1>
        <p>Editor controls stay isolated from scoped CSS and script slots.</p>
        <HelpSidePanel context="publish:path_unresolved" />
        <p role="status">Loading Studio designs…</p>
      </>
    );
  }

  return (
    <>
      <h1>Studio designs</h1>
      <p>
        Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a>
      </p>
      <HelpSidePanel context="publish:path_unresolved" />
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="designs-heading">
        <h2 id="designs-heading">Designs</h2>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void loadDesigns()}
        >
          Reload designs
        </button>
        <ul className="session-list">
          {designs.map((design) => (
            <li key={design.id}>
              <strong>{design.pageKey}</strong> ({design.locale}) · head:{" "}
              {design.headRevisionId ?? "none"}
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setSelectedId(design.id);
                  void loadDesign(design.id);
                }}
              >
                Open design
              </button>
            </li>
          ))}
        </ul>
        <h3>Create or open a design</h3>
        <div>
          <label htmlFor="studio-page-key">Page key</label>
          <input
            id="studio-page-key"
            type="text"
            value={newDesign.pageKey}
            onChange={(event) =>
              setNewDesign((current) => ({ ...current, pageKey: event.target.value }))
            }
          />
          <label htmlFor="studio-locale">Locale</label>
          <input
            id="studio-locale"
            type="text"
            value={newDesign.locale}
            onChange={(event) =>
              setNewDesign((current) => ({ ...current, locale: event.target.value }))
            }
          />
          <button type="button" disabled={busy} onClick={() => void createDesign()}>
            Create / open design
          </button>
        </div>
      </section>

      <section aria-labelledby="shared-sections-heading">
        <h2 id="shared-sections-heading">Shared sections</h2>
        <p>
          Shared sections are linked by key across pages. Insert a reference here, save, then edit
          the section on any page; affected pages lists every design whose head references it.
        </p>
        {sharedSections.length === 0 ? (
          <p>No shared sections have been saved yet.</p>
        ) : (
          <ul className="session-list">
            {sharedSections.map((section) => (
              <li key={section.key}>
                <strong>{section.key}</strong> · revision {section.revision}
                {detail ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => insertSharedSection(section.key)}
                    >
                      Insert shared section reference
                    </button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {detail && selectedId ? (
        <section aria-labelledby="editor-heading">
          <h2 id="editor-heading">
            Editor for {detail.design.pageKey} ({detail.design.locale})
          </h2>
          <p>
            Save status: {dirty ? "unsaved changes" : "saved"} · Head:{" "}
            {detail.design.headRevisionId ?? "none"} · Base in editor:{" "}
            {detail.design.headRevisionId ?? "none"}
          </p>
          <div>
            <button type="button" disabled={!history.canUndo()} onClick={undo}>
              Undo
            </button>{" "}
            <button type="button" disabled={!history.canRedo()} onClick={redo}>
              Redo
            </button>{" "}
            <button type="button" className="secondary" onClick={addSection}>
              Add section
            </button>{" "}
            <button type="button" className="secondary" onClick={addCard}>
              Add card
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={availableComponents.length === 0}
              onClick={addDeveloperComponent}
            >
              Add developer component
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={availableScripts.length === 0}
              onClick={addScriptSlot}
            >
              Add isolated script slot
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={previewBusy || !detail.design.headRevisionId}
              onClick={() => void previewHead()}
            >
              Preview head (isolated)
            </button>{" "}
            <button type="button" disabled={busy} onClick={() => void saveRevision()}>
              Save revision
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={busy || !detail.design.headRevisionId}
              onClick={() => void releaseHead()}
            >
              Release head
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void loadDesign(detail.design.id)}
            >
              Reload design head
            </button>
          </div>

          {issues.length > 0 ? (
            <div role="alert">
              <h3>Revision issues</h3>
              <ul>
                {issues.map((issue) => (
                  <li
                    key={`${issue.code}-${issue.nodeId ?? "none"}-${issue.fieldId ?? "none"}-${issue.subfield ?? "none"}`}
                  >
                    <strong>{issue.severity}</strong> {issue.code} · node {issue.nodeId ?? "none"} ·
                    field {issue.fieldId ?? "none"}
                    {issue.subfield ? ` · subfield ${issue.subfield}` : ""} in{" "}
                    {issue.sourceKey ?? "none"}: {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <section aria-labelledby="affected-pages-heading">
            <h3 id="affected-pages-heading">Affected pages</h3>
            <p>Saving a shared section shows every page that references it in its current head.</p>
            {affectedPages.length === 0 ? (
              <p>No saved head references a shared section yet.</p>
            ) : (
              <ul className="session-list">
                {affectedPages.map((page) => (
                  <li key={page.designId}>
                    <strong>{page.pageKey}</strong> ({page.locale}) ·{" "}
                    {page.sharedKeys.length > 0
                      ? `shared: ${page.sharedKeys.join(", ")}`
                      : "owned page"}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <h3>Outline</h3>
          <ul>
            <OutlineNode
              node={tree.root}
              depth={0}
              selectedId={selectedNodeId}
              onSelect={selectNode}
              onMove={applyHistoryMove}
            />
          </ul>

          <h3>Inspector for {selectedNodeId}</h3>
          <div>
            <label htmlFor="studio-props">Props JSON</label>
            <textarea
              id="studio-props"
              rows={5}
              value={propsJson}
              onChange={(event) => setPropsJson(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="studio-layout">Base layout JSON</label>
            <textarea
              id="studio-layout"
              rows={3}
              value={layoutJson}
              onChange={(event) => setLayoutJson(event.target.value)}
            />
            <p>
              Layout tokens: direction (row/column), columns (1–12), gap (none/sm/md/lg), visible
              (true/false). Section nodes may also carry a shared section key.
            </p>
          </div>
          <div>
            <label htmlFor="studio-override">Mobile override props JSON</label>
            <textarea
              id="studio-override"
              rows={4}
              value={overrideJson}
              onChange={(event) => setOverrideJson(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="studio-override-layout">Mobile layout override JSON</label>
            <textarea
              id="studio-override-layout"
              rows={3}
              value={overrideLayoutJson}
              onChange={(event) => setOverrideLayoutJson(event.target.value)}
            />
            <p>
              Mobile overrides merge over the base tokens at render time; the desktop base props and
              layout remain unchanged.
            </p>
          </div>
          <div>
            <label htmlFor="studio-component-key">Developer component key</label>
            <input
              id="studio-component-key"
              type="text"
              value={componentKey}
              list="studio-component-options"
              placeholder={availableComponents[0]?.key ?? "declared.extension.component"}
              onChange={(event) => setComponentKey(event.target.value)}
            />
            <datalist id="studio-component-options">
              {availableComponents.map((component) => (
                <option key={`${component.key}:${component.extensionKey}`} value={component.key} />
              ))}
            </datalist>
            <p>
              Only components declared by installed, trusted M60.C extensions are accepted;
              untrusted or undeclared keys block release.
            </p>
          </div>
          <div>
            <label htmlFor="studio-scoped-css">Scoped CSS</label>
            <textarea
              id="studio-scoped-css"
              rows={5}
              value={scopedCss}
              placeholder={"color: #112233;\n& .title { font-weight: 700; }"}
              onChange={(event) => setScopedCss(event.target.value)}
            />
            <p>
              Rules are validated separately and compiled only under {`[data-studio-node="…"]`}.
              At-rules, urls, scripts and global selectors are rejected. Editor controls never
              inject this CSS.
            </p>
          </div>
          <div>
            <label htmlFor="studio-shared-key">Shared section key</label>
            <input
              id="studio-shared-key"
              type="text"
              value={sharedKey}
              placeholder="promo"
              onChange={(event) => setSharedKey(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="studio-bindings">Bindings JSON</label>
            <textarea
              id="studio-bindings"
              rows={4}
              value={bindingsJson}
              onChange={(event) => setBindingsJson(event.target.value)}
            />
            <p>
              Bind a repeating list by binding a card/cart prop to a repeater field id, then bind
              its child props with the same field id plus a subfield key, for example{" "}
              {`{"prop":"text","fieldId":"…","sourceKey":"treatments","subfield":"name"}`}.
            </p>
          </div>
          <button type="button" onClick={applyInspector}>
            Apply inspector
          </button>

          <section aria-labelledby="studio-preview-heading">
            <h3 id="studio-preview-heading">Isolated preview</h3>
            <p>
              Preview uses the same deterministic render model as the public site, but scoped CSS,
              component props and script slots are shown as text only and are never injected into
              editor controls.
            </p>
            {preview === null ? (
              <p>No preview rendered yet.</p>
            ) : preview.valid && preview.page ? (
              <div>
                <p>
                  Preview for {preview.page.pageKey} ({preview.page.locale}) at {preview.page.path}.
                </p>
                <h4>Components</h4>
                <pre>{JSON.stringify(preview.page.render?.components ?? [], null, 2)}</pre>
                <h4>Scoped CSS</h4>
                <pre>{preview.page.render?.scopedCss ?? ""}</pre>
                <h4>Isolated script slots</h4>
                <pre>{JSON.stringify(preview.page.render?.scriptSlots ?? [], null, 2)}</pre>
              </div>
            ) : (
              <p role="alert">
                {preview.failureCode ?? "preview_failed"}: {preview.message ?? "Preview failed."}
              </p>
            )}
          </section>

          <h3>Revision history</h3>
          <ul className="session-list">
            {detail.revisions.map((revision) => (
              <li key={revision.id}>
                <strong>{revision.id}</strong> · {revision.status} · base:{" "}
                {revision.baseRevisionId ?? "none"} · issues: {revision.issues.length}
                <button
                  type="button"
                  className="secondary"
                  onClick={() => loadHistoricalRevision(revision)}
                >
                  Load revision
                </button>
              </li>
            ))}
          </ul>
          <p>
            Keyboard users can use the Move up/Move down buttons on each outline item, then Undo or
            Redo to step through gestures while keeping the selected node.
          </p>
          <p>
            Competing tab recovery: saving with an old base returns a conflict without overwriting
            the head; the local tree stays intact. Use Reload design head to inspect the current
            head, then save again from it.
          </p>
        </section>
      ) : null}
    </>
  );
}
