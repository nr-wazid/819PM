"use client";

import { StudioHistory, type StudioNode, type StudioTree } from "@sbp/core/studio";
import { useCallback, useEffect, useState } from "react";
import { AdvancedJson } from "@/ui/advanced-json";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { LinkButton } from "@/ui/link-button";
import { PageHeader } from "@/ui/page-header";
import { StatusMessage } from "@/ui/status-message";
import { Textarea } from "@/ui/textarea";
import HelpSidePanel from "./help-panel";
import { BindingsEditor, LayoutEditor, PropertyEditor } from "./inspector-editors";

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
  const selected = selectedId === node.id;
  return (
    <li className="m-0">
      <div
        className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-background/40 px-2 py-1.5"
        style={{ marginLeft: depth * 12 }}
      >
        <Button
          type="button"
          variant={selected ? "secondary" : "outline"}
          size="sm"
          className="min-h-11 sm:min-h-9"
          onClick={() => onSelect(node.id)}
          aria-pressed={selected}
        >
          {node.id} · {node.type}
          {node.componentKey ? ` · component ${node.componentKey}` : ""}
          {node.scopedCss ? " · scoped css" : ""}
          {node.sharedKey ? ` · shared ${node.sharedKey}` : ""}
          {node.overrides?.mobile ? " · mobile override" : ""}
          {node.bindings && node.bindings.length > 0
            ? ` · ${node.bindings.length} binding${node.bindings.length === 1 ? "" : "s"}`
            : ""}
        </Button>
        <span className="ml-auto flex flex-wrap gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-9"
            onClick={() => onMove(node.id, "up")}
          >
            Move up
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11 sm:min-h-9"
            onClick={() => onMove(node.id, "down")}
          >
            Move down
          </Button>
        </span>
      </div>
      {node.children.length > 0 ? (
        <ul className="m-0 mt-1 grid list-none gap-1 p-0">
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
      <div className="mx-auto max-w-5xl space-y-6">
        <PageHeader
          title="Studio designs"
          description="Editor controls stay isolated from scoped CSS and script slots."
        />
        <HelpSidePanel context="publish:path_unresolved" />
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading Studio designs…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Studio designs"
        description={
          <>
            Editor controls stay isolated from scoped CSS and script slots. Signed in as{" "}
            <strong>{email}</strong>.
          </>
        }
        actions={
          <LinkButton href="/account" variant="outline">
            Back to account
          </LinkButton>
        }
      />
      <HelpSidePanel context="publish:path_unresolved" />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Studio action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <StatusMessage tone="success" title="Studio updated">
          {message}
        </StatusMessage>
      ) : null}

      <section aria-labelledby="designs-heading">
        <Card>
          <CardHeader>
            <CardTitle id="designs-heading">Designs</CardTitle>
            <CardDescription>
              Choose a page design, locale and revision working copy.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void loadDesigns()}
              >
                Reload designs
              </Button>
            </div>
            {designs.length === 0 ? (
              <p className="my-0 text-sm text-muted-foreground">No designs yet.</p>
            ) : (
              <ul className="m-0 grid list-none gap-2 p-0">
                {designs.map((design) => (
                  <li
                    key={design.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 p-3 text-sm"
                  >
                    <span>
                      <strong>{design.pageKey}</strong> ({design.locale}) · head:{" "}
                      {design.headRevisionId ?? "none"}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11 sm:min-h-9"
                      onClick={() => {
                        setSelectedId(design.id);
                        void loadDesign(design.id);
                      }}
                    >
                      Open design
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <div className="space-y-3 border-t border-border pt-4">
              <h3 className="m-0 text-base font-semibold">Create or open a design</h3>
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end">
                <Field label="Page key" htmlFor="studio-page-key">
                  <Input
                    id="studio-page-key"
                    type="text"
                    value={newDesign.pageKey}
                    onChange={(event) =>
                      setNewDesign((current) => ({ ...current, pageKey: event.target.value }))
                    }
                  />
                </Field>
                <Field label="Locale" htmlFor="studio-locale">
                  <Input
                    id="studio-locale"
                    type="text"
                    value={newDesign.locale}
                    onChange={(event) =>
                      setNewDesign((current) => ({ ...current, locale: event.target.value }))
                    }
                  />
                </Field>
                <Button type="button" disabled={busy} onClick={() => void createDesign()}>
                  Create / open design
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="shared-sections-heading">
        <Card>
          <CardHeader>
            <CardTitle id="shared-sections-heading">Shared sections</CardTitle>
            <CardDescription>
              Shared sections are linked by key across pages. Insert a reference here, save, then
              edit the section on any page; affected pages lists every design whose head references
              it.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {sharedSections.length === 0 ? (
              <p className="my-0 text-sm text-muted-foreground">
                No shared sections have been saved yet.
              </p>
            ) : (
              <ul className="m-0 grid list-none gap-2 p-0">
                {sharedSections.map((section) => (
                  <li
                    key={section.key}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 p-3 text-sm"
                  >
                    <span>
                      <strong>{section.key}</strong> · revision {section.revision}
                    </span>
                    {detail ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 sm:min-h-9"
                        onClick={() => insertSharedSection(section.key)}
                      >
                        Insert shared section reference
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      {detail && selectedId ? (
        <section aria-labelledby="editor-heading" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle id="editor-heading">
                  Editor for {detail.design.pageKey} ({detail.design.locale})
                </CardTitle>
                <Badge variant={dirty ? "warning" : "success"}>
                  {dirty ? "unsaved changes" : "saved"}
                </Badge>
              </div>
              <CardDescription>
                Save status: {dirty ? "unsaved changes" : "saved"} · Head:{" "}
                {detail.design.headRevisionId ?? "none"} · Base in editor:{" "}
                {detail.design.headRevisionId ?? "none"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!history.canUndo()}
                  onClick={undo}
                >
                  Undo
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!history.canRedo()}
                  onClick={redo}
                >
                  Redo
                </Button>
                <Button type="button" variant="outline" onClick={addSection}>
                  Add section
                </Button>
                <Button type="button" variant="outline" onClick={addCard}>
                  Add card
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={availableComponents.length === 0}
                  onClick={addDeveloperComponent}
                >
                  Add developer component
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={availableScripts.length === 0}
                  onClick={addScriptSlot}
                >
                  Add isolated script slot
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={previewBusy || !detail.design.headRevisionId}
                  onClick={() => void previewHead()}
                >
                  Preview head (isolated)
                </Button>
                <Button type="button" disabled={busy} onClick={() => void saveRevision()}>
                  {busy ? "Saving…" : "Save revision"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || !detail.design.headRevisionId}
                  onClick={() => void releaseHead()}
                >
                  Release head
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void loadDesign(detail.design.id)}
                >
                  Reload design head
                </Button>
              </div>

              {issues.length > 0 ? (
                <Alert variant="warning" role="alert">
                  <AlertTitle>Revision issues</AlertTitle>
                  <AlertDescription>
                    <ul className="my-1 grid list-disc gap-1 pl-5">
                      {issues.map((issue) => (
                        <li
                          key={`${issue.code}-${issue.nodeId ?? "none"}-${issue.fieldId ?? "none"}-${issue.subfield ?? "none"}`}
                        >
                          <strong>{issue.severity}</strong> {issue.code} · node{" "}
                          {issue.nodeId ?? "none"} · field {issue.fieldId ?? "none"}
                          {issue.subfield ? ` · subfield ${issue.subfield}` : ""} in{" "}
                          {issue.sourceKey ?? "none"}: {issue.message}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : null}
            </CardContent>
          </Card>

          <section aria-labelledby="affected-pages-heading">
            <Card>
              <CardHeader>
                <CardTitle id="affected-pages-heading">Affected pages</CardTitle>
                <CardDescription>
                  Saving a shared section shows every page that references it in its current head.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {affectedPages.length === 0 ? (
                  <p className="my-0 text-sm text-muted-foreground">
                    No saved head references a shared section yet.
                  </p>
                ) : (
                  <ul className="m-0 grid list-none gap-2 p-0 text-sm">
                    {affectedPages.map((page) => (
                      <li
                        key={page.designId}
                        className="rounded-lg border border-border bg-background/40 p-2"
                      >
                        <strong>{page.pageKey}</strong> ({page.locale}) ·{" "}
                        {page.sharedKeys.length > 0
                          ? `shared: ${page.sharedKeys.join(", ")}`
                          : "owned page"}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="outline-heading">
            <Card>
              <CardHeader>
                <CardTitle id="outline-heading">Outline</CardTitle>
                <CardDescription>
                  Select a node to inspect it, or reorder nodes with Move up and Move down.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="m-0 grid list-none gap-1 p-0">
                  <OutlineNode
                    node={tree.root}
                    depth={0}
                    selectedId={selectedNodeId}
                    onSelect={selectNode}
                    onMove={applyHistoryMove}
                  />
                </ul>
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="inspector-heading">
            <Card>
              <CardHeader>
                <CardTitle id="inspector-heading">Inspector for {selectedNodeId}</CardTitle>
                <CardDescription>
                  Edit structured layout, props, overrides and bindings; advanced JSON remains
                  available for full fidelity.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="space-y-2">
                  <h3 className="m-0 text-base font-semibold">Base layout</h3>
                  <LayoutEditor
                    idPrefix="studio-layout"
                    value={layoutJson}
                    onChange={setLayoutJson}
                    hint="Layout tokens: direction (row/column), columns (1–12), gap (none/sm/md/lg), visible (true/false). Section nodes may also carry a shared section key."
                  />
                  <AdvancedJson title="base layout">
                    <Field label="Base layout JSON" htmlFor="studio-layout">
                      <Textarea
                        id="studio-layout"
                        rows={3}
                        className="font-mono text-xs"
                        value={layoutJson}
                        onChange={(event) => setLayoutJson(event.target.value)}
                      />
                    </Field>
                  </AdvancedJson>
                </div>

                <div className="space-y-2 border-t border-border pt-4">
                  <h3 className="m-0 text-base font-semibold">Props</h3>
                  <PropertyEditor
                    idPrefix="studio-props"
                    value={propsJson}
                    onChange={setPropsJson}
                    itemLabel="property"
                  />
                  <AdvancedJson title="props">
                    <Field label="Props JSON" htmlFor="studio-props">
                      <Textarea
                        id="studio-props"
                        rows={5}
                        className="font-mono text-xs"
                        value={propsJson}
                        onChange={(event) => setPropsJson(event.target.value)}
                      />
                    </Field>
                  </AdvancedJson>
                </div>

                <div className="space-y-2 border-t border-border pt-4">
                  <h3 className="m-0 text-base font-semibold">Mobile overrides</h3>
                  <p className="my-0 text-xs text-muted-foreground">
                    Mobile overrides merge over the base tokens at render time; the desktop base
                    props and layout remain unchanged.
                  </p>
                  <LayoutEditor
                    idPrefix="studio-override-layout"
                    value={overrideLayoutJson}
                    onChange={setOverrideLayoutJson}
                  />
                  <AdvancedJson title="mobile layout override">
                    <Field label="Mobile layout override JSON" htmlFor="studio-override-layout">
                      <Textarea
                        id="studio-override-layout"
                        rows={3}
                        className="font-mono text-xs"
                        value={overrideLayoutJson}
                        onChange={(event) => setOverrideLayoutJson(event.target.value)}
                      />
                    </Field>
                  </AdvancedJson>
                  <PropertyEditor
                    idPrefix="studio-override"
                    value={overrideJson}
                    onChange={setOverrideJson}
                    itemLabel="override property"
                  />
                  <AdvancedJson title="mobile override props">
                    <Field label="Mobile override props JSON" htmlFor="studio-override">
                      <Textarea
                        id="studio-override"
                        rows={4}
                        className="font-mono text-xs"
                        value={overrideJson}
                        onChange={(event) => setOverrideJson(event.target.value)}
                      />
                    </Field>
                  </AdvancedJson>
                </div>

                <div className="space-y-3 border-t border-border pt-4">
                  <Field
                    label="Developer component key"
                    htmlFor="studio-component-key"
                    hint="Only components declared by installed, trusted M60.C extensions are accepted; untrusted or undeclared keys block release."
                  >
                    <Input
                      id="studio-component-key"
                      type="text"
                      value={componentKey}
                      list="studio-component-options"
                      placeholder={availableComponents[0]?.key ?? "declared.extension.component"}
                      onChange={(event) => setComponentKey(event.target.value)}
                    />
                  </Field>
                  <datalist id="studio-component-options">
                    {availableComponents.map((component) => (
                      <option
                        key={`${component.key}:${component.extensionKey}`}
                        value={component.key}
                      />
                    ))}
                  </datalist>

                  <Field
                    label="Scoped CSS"
                    htmlFor="studio-scoped-css"
                    hint="Rules are validated separately and compiled only under [data-studio-node=…]. At-rules, urls, scripts and global selectors are rejected. Editor controls never inject this CSS."
                  >
                    <Textarea
                      id="studio-scoped-css"
                      rows={5}
                      className="font-mono text-xs"
                      value={scopedCss}
                      placeholder={"color: #112233;\n& .title { font-weight: 700; }"}
                      onChange={(event) => setScopedCss(event.target.value)}
                    />
                  </Field>

                  <Field label="Shared section key" htmlFor="studio-shared-key">
                    <Input
                      id="studio-shared-key"
                      type="text"
                      value={sharedKey}
                      placeholder="promo"
                      onChange={(event) => setSharedKey(event.target.value)}
                    />
                  </Field>

                  <div className="space-y-2">
                    <h3 className="m-0 text-base font-semibold">Bindings</h3>
                    <BindingsEditor
                      idPrefix="studio-bindings"
                      value={bindingsJson}
                      onChange={setBindingsJson}
                    />
                    <p className="my-0 break-words text-xs leading-relaxed text-muted-foreground">
                      Bind a repeating list by binding a card/cart prop to a repeater field id, then
                      bind its child props with the same field id plus a subfield key, for example{" "}
                      <code className="break-all">
                        {`{"prop":"text","fieldId":"…","sourceKey":"treatments","subfield":"name"}`}
                      </code>
                      .
                    </p>
                    <AdvancedJson title="bindings">
                      <Field label="Bindings JSON" htmlFor="studio-bindings">
                        <Textarea
                          id="studio-bindings"
                          rows={4}
                          className="font-mono text-xs"
                          value={bindingsJson}
                          onChange={(event) => setBindingsJson(event.target.value)}
                        />
                      </Field>
                    </AdvancedJson>
                  </div>
                </div>

                <div className="border-t border-border pt-4">
                  <Button type="button" onClick={applyInspector}>
                    Apply inspector
                  </Button>
                </div>
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="studio-preview-heading">
            <Card>
              <CardHeader>
                <CardTitle id="studio-preview-heading">Isolated preview</CardTitle>
                <CardDescription>
                  Preview uses the same deterministic render model as the public site, but scoped
                  CSS, component props and script slots are shown as text only and are never
                  injected into editor controls.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {preview === null ? (
                  <p className="my-0 text-sm text-muted-foreground">No preview rendered yet.</p>
                ) : preview.valid && preview.page ? (
                  <div className="space-y-3">
                    <p className="my-0 text-sm">
                      Preview for {preview.page.pageKey} ({preview.page.locale}) at{" "}
                      {preview.page.path}.
                    </p>
                    <div>
                      <h4 className="my-1 text-sm font-semibold">Components</h4>
                      <pre className="overflow-x-auto rounded-lg border border-border bg-background/40 p-3 font-mono text-xs">
                        {JSON.stringify(preview.page.render?.components ?? [], null, 2)}
                      </pre>
                    </div>
                    <div>
                      <h4 className="my-1 text-sm font-semibold">Scoped CSS</h4>
                      <pre className="overflow-x-auto rounded-lg border border-border bg-background/40 p-3 font-mono text-xs">
                        {preview.page.render?.scopedCss ?? ""}
                      </pre>
                    </div>
                    <div>
                      <h4 className="my-1 text-sm font-semibold">Isolated script slots</h4>
                      <pre className="overflow-x-auto rounded-lg border border-border bg-background/40 p-3 font-mono text-xs">
                        {JSON.stringify(preview.page.render?.scriptSlots ?? [], null, 2)}
                      </pre>
                    </div>
                  </div>
                ) : (
                  <Alert variant="destructive" role="alert">
                    <AlertTitle>Preview failed</AlertTitle>
                    <AlertDescription>
                      {preview.failureCode ?? "preview_failed"}:{" "}
                      {preview.message ?? "Preview failed."}
                    </AlertDescription>
                  </Alert>
                )}
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="revision-history-heading">
            <Card>
              <CardHeader>
                <CardTitle id="revision-history-heading">Revision history</CardTitle>
                <CardDescription>
                  Load a historical revision into the editor as a working copy.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <ul className="m-0 grid list-none gap-2 p-0">
                  {detail.revisions.map((revision) => (
                    <li
                      key={revision.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 p-3 text-sm"
                    >
                      <span>
                        <strong className="font-mono">{revision.id}</strong> · {revision.status} ·
                        base: {revision.baseRevisionId ?? "none"} · issues: {revision.issues.length}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 sm:min-h-9"
                        onClick={() => loadHistoricalRevision(revision)}
                      >
                        Load revision
                      </Button>
                    </li>
                  ))}
                </ul>
                <p className="my-0 text-sm text-muted-foreground">
                  Keyboard users can use the Move up/Move down buttons on each outline item, then
                  Undo or Redo to step through gestures while keeping the selected node.
                </p>
                <p className="my-0 text-sm text-muted-foreground">
                  Competing tab recovery: saving with an old base returns a conflict without
                  overwriting the head; the local tree stays intact. Use Reload design head to
                  inspect the current head, then save again from it.
                </p>
              </CardContent>
            </Card>
          </section>
        </section>
      ) : null}
    </div>
  );
}
