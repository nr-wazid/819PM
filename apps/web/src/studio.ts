import type { StudioAffectedPage } from "@sbp/contracts";
import { extensionManifestSchema } from "@sbp/contracts";
import {
  applyStudioSharedSections,
  collectStudioSharedKeys,
  extractStudioSharedSections,
  renderStudioDocument,
  type StudioComponentDeclaration,
  type StudioRestrictedContext,
  type StudioRestrictedIssue,
  type StudioScriptDeclaration,
  type StudioSharedSectionContent,
  type StudioTree,
  validateStudioRestrictedContent,
} from "@sbp/core";
import type { DesignIssueRecord, DesignRecord, UnitOfWorkContext } from "@sbp/database";

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function sharedSectionContentEquals(
  left: StudioSharedSectionContent,
  right: StudioSharedSectionContent,
): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

function isEmptySharedContent(content: StudioSharedSectionContent): boolean {
  return (
    Object.keys(content.props).length === 0 &&
    content.layout === undefined &&
    content.scopedCss === undefined &&
    content.overrides === undefined &&
    content.bindings === undefined &&
    content.children.length === 0
  );
}

export async function sharedSectionContentMap(tx: UnitOfWorkContext): Promise<{
  readonly sections: ReadonlyMap<string, StudioSharedSectionContent>;
  readonly revisions: ReadonlyMap<string, number>;
}> {
  const records = await tx.studio.listSharedSections();
  const sections = new Map<string, StudioSharedSectionContent>();
  const revisions = new Map<string, number>();
  for (const record of records) {
    const content = record.content as unknown as StudioSharedSectionContent;
    if (content && content.type === "section") {
      sections.set(record.key, content);
      revisions.set(record.key, record.revision);
    }
  }
  return { sections, revisions };
}

export function resolveSharedTree(
  tree: Record<string, unknown>,
  sections: ReadonlyMap<string, StudioSharedSectionContent>,
  revisions?: ReadonlyMap<string, number>,
): Record<string, unknown> {
  if (sections.size === 0) return tree;
  const resolved = applyStudioSharedSections(tree as unknown as StudioTree, sections, revisions);
  return resolved as unknown as Record<string, unknown>;
}

export async function loadStudioRestrictedContext(
  tx: UnitOfWorkContext,
): Promise<StudioRestrictedContext> {
  const extensions = await tx.developer.listExtensions();
  const components: StudioComponentDeclaration[] = [];
  for (const extension of extensions) {
    const parsed = extensionManifestSchema.safeParse(extension.manifest);
    if (!parsed.success) continue;
    for (const key of parsed.data.components ?? []) {
      components.push({
        key,
        extensionKey: extension.key,
        extensionVersion: extension.version,
        trust: extension.trust === "trusted" ? "trusted" : "untrusted",
        state: extension.state === "disabled" ? "disabled" : "installed",
      });
    }
  }
  const scripts = new Map<string, StudioScriptDeclaration>();
  for (const script of await tx.siteAdmin.listScripts()) {
    scripts.set(script.id, {
      id: script.id,
      provider: script.provider,
      purpose: script.purpose,
      placement: script.placement,
      origin: script.origin,
      digest: script.digest,
      consentCategory: script.consentCategory,
      approved: script.approvedByUserId !== null,
      enabled: script.enabled,
    });
  }
  return { components, scripts };
}

export function activeStudioComponents(context: StudioRestrictedContext): {
  readonly key: string;
  readonly extensionKey: string;
  readonly extensionVersion: string;
}[] {
  const seen = new Set<string>();
  const result: { key: string; extensionKey: string; extensionVersion: string }[] = [];
  for (const component of context.components) {
    if (component.trust !== "trusted" || component.state !== "installed") continue;
    const id = `${component.key}|${component.extensionKey}|${component.extensionVersion}`;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push({
      key: component.key,
      extensionKey: component.extensionKey,
      extensionVersion: component.extensionVersion,
    });
  }
  result.sort(
    (left, right) =>
      left.key.localeCompare(right.key) || left.extensionKey.localeCompare(right.extensionKey),
  );
  return result;
}

export function studioRestrictedIssueRecords(
  issues: readonly StudioRestrictedIssue[],
): DesignIssueRecord[] {
  return issues.map((issue) => ({
    code: issue.code,
    severity: "error" as const,
    nodeId: issue.nodeId,
    fieldId: null,
    sourceKey: null,
    subfield: null,
    message: issue.message,
  }));
}

export function validateStudioRestrictedTree(
  tree: StudioTree,
  context: StudioRestrictedContext,
): DesignIssueRecord[] {
  return studioRestrictedIssueRecords(validateStudioRestrictedContent(tree, context));
}

export function renderStudioPage(tree: StudioTree, context: StudioRestrictedContext) {
  const model = renderStudioDocument(tree, context);
  return {
    scopedCss: model.scopedCss,
    components: [...model.components],
    scriptSlots: [...model.scriptSlots],
  };
}

export function studioRestrictedCounts(tree: StudioTree): {
  readonly componentCount: number;
  readonly scopedCssCount: number;
  readonly scriptSlotCount: number;
} {
  let componentCount = 0;
  let scopedCssCount = 0;
  let scriptSlotCount = 0;
  const visit = (node: StudioTree["root"]): void => {
    if (node.type === "component") componentCount += 1;
    if (node.scopedCss !== undefined && node.scopedCss.trim().length > 0) scopedCssCount += 1;
    if (node.type === "script_slot") scriptSlotCount += 1;
    for (const child of node.children) visit(child);
  };
  visit(tree.root);
  return { componentCount, scopedCssCount, scriptSlotCount };
}

export async function collectAffectedPages(
  tx: UnitOfWorkContext,
  input: {
    readonly sharedKeys: readonly string[];
    readonly currentDesign?: DesignRecord | null;
  },
): Promise<readonly StudioAffectedPage[]> {
  if (input.sharedKeys.length === 0) {
    return input.currentDesign
      ? [
          {
            designId: input.currentDesign.id,
            pageKey: input.currentDesign.pageKey,
            locale: input.currentDesign.locale,
            sharedKeys: [],
          },
        ]
      : [];
  }
  const keySet = new Set(input.sharedKeys);
  const designs = await tx.studio.listDesigns();
  const designById = new Map(designs.map((design) => [design.id, design]));
  const heads = await tx.studio.listHeadRevisions();
  const result: StudioAffectedPage[] = [];
  for (const head of heads) {
    const design = designById.get(head.designId);
    if (!design) continue;
    const matched = collectStudioSharedKeys(head.tree as unknown as StudioTree).filter((key) =>
      keySet.has(key),
    );
    if (matched.length === 0) continue;
    result.push({
      designId: design.id,
      pageKey: design.pageKey,
      locale: design.locale,
      sharedKeys: matched,
    });
  }
  result.sort(
    (left, right) =>
      `${left.locale}:${left.pageKey}`.localeCompare(`${right.locale}:${right.pageKey}`) ||
      left.designId.localeCompare(right.designId),
  );
  return result;
}

export interface SharedSectionWrite {
  readonly kind: "create" | "update";
  readonly key: string;
  readonly content: StudioSharedSectionContent;
  readonly expectedRevision?: number;
}

export interface SharedSectionPlan {
  readonly status: "ok" | "conflict";
  readonly issues: readonly DesignIssueRecord[];
  readonly sharedKeys: readonly string[];
  readonly resolvedTree: StudioTree;
  readonly writes: readonly SharedSectionWrite[];
  readonly conflict?: { readonly key: string; readonly currentRevision: number };
}

export async function planSharedSections(
  tx: UnitOfWorkContext,
  input: {
    readonly tree: StudioTree;
  },
): Promise<SharedSectionPlan> {
  const entries = extractStudioSharedSections(input.tree);
  const sharedKeys = entries.map((entry) => entry.key).sort();
  if (entries.length === 0) {
    return {
      status: "ok",
      issues: [],
      sharedKeys: [],
      resolvedTree: input.tree,
      writes: [],
    };
  }
  const { sections: currentSections, revisions: currentRevisions } =
    await sharedSectionContentMap(tx);
  const issues: DesignIssueRecord[] = [];
  const writes: SharedSectionWrite[] = [];
  const planned = new Map<string, StudioSharedSectionContent>();
  const plannedRevisions = new Map<string, number>(currentRevisions);
  for (const entry of entries) {
    const canonical = currentSections.get(entry.key);
    const submitted = entry.content;
    const isEmptySubmitted = isEmptySharedContent(submitted);
    // A marker-less empty shared node is always reference-only: it attaches to
    // the existing canonical section (or records a missing-section issue) and
    // never clears canonical content. Explicit clear/update must carry the
    // current sharedRevision from a resolved tree.
    if (isEmptySubmitted && entry.sharedRevision === undefined) {
      if (!canonical) {
        issues.push({
          code: "shared_section_missing",
          severity: "error",
          nodeId: entry.nodeId,
          fieldId: null,
          sourceKey: null,
          subfield: null,
          message: `Shared section ${entry.key} does not exist on node ${entry.nodeId}.`,
        });
      }
      continue;
    }
    if (!canonical) {
      if (isEmptySubmitted) {
        issues.push({
          code: "shared_section_missing",
          severity: "error",
          nodeId: entry.nodeId,
          fieldId: null,
          sourceKey: null,
          subfield: null,
          message: `Shared section ${entry.key} does not exist on node ${entry.nodeId}.`,
        });
        continue;
      }
      writes.push({ kind: "create", key: entry.key, content: submitted });
      planned.set(entry.key, submitted);
      plannedRevisions.set(entry.key, 1);
      continue;
    }
    const currentRevision = currentRevisions.get(entry.key) ?? 1;
    if (entry.sharedRevision === undefined) {
      if (sharedSectionContentEquals(canonical, submitted)) continue;
      return {
        status: "conflict",
        issues,
        sharedKeys,
        resolvedTree: input.tree,
        writes: [],
        conflict: { key: entry.key, currentRevision },
      };
    }
    if (entry.sharedRevision !== currentRevision) {
      return {
        status: "conflict",
        issues,
        sharedKeys,
        resolvedTree: input.tree,
        writes: [],
        conflict: { key: entry.key, currentRevision },
      };
    }
    if (sharedSectionContentEquals(canonical, submitted)) continue;
    writes.push({
      kind: "update",
      key: entry.key,
      content: submitted,
      expectedRevision: currentRevision,
    });
    planned.set(entry.key, submitted);
    plannedRevisions.set(entry.key, currentRevision + 1);
  }
  const merged = new Map(currentSections);
  for (const [key, content] of planned) merged.set(key, content);
  const resolvedTree = applyStudioSharedSections(input.tree, merged, plannedRevisions);
  return {
    status: "ok",
    issues,
    sharedKeys,
    resolvedTree,
    writes,
  };
}

export type SharedSectionWriteResult =
  | { readonly status: "ok" }
  | { readonly status: "conflict"; readonly key: string; readonly currentRevision: number };

export async function applySharedSectionWrites(
  tx: UnitOfWorkContext,
  writes: readonly SharedSectionWrite[],
  input: { readonly userId: string; readonly at: number },
): Promise<SharedSectionWriteResult> {
  for (const write of writes) {
    if (write.kind === "create") {
      const created = await tx.studio.createSharedSection({
        key: write.key,
        content: write.content as unknown as Record<string, unknown>,
        userId: input.userId,
        at: input.at,
      });
      if (!created) {
        const current = await tx.studio.getSharedSection(write.key);
        return {
          status: "conflict",
          key: write.key,
          currentRevision: current?.revision ?? 1,
        };
      }
    } else {
      const updated = await tx.studio.updateSharedSection({
        key: write.key,
        content: write.content as unknown as Record<string, unknown>,
        userId: input.userId,
        at: input.at,
        expectedRevision: write.expectedRevision ?? 1,
      });
      if (!updated) {
        const current = await tx.studio.getSharedSection(write.key);
        return {
          status: "conflict",
          key: write.key,
          currentRevision: current?.revision ?? write.expectedRevision ?? 1,
        };
      }
    }
  }
  return { status: "ok" };
}
