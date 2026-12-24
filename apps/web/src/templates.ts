import {
  type TemplateApplyResponse,
  type TemplateMissingDependency,
  type TemplatePreviewResponse,
  type TemplateSummary,
  type TemplateVersion,
  templateApplyResponseSchema,
  templatePreviewResponseSchema,
  templateVersionSchema,
} from "@sbp/contracts";
import {
  collectTemplateAssetVersionIds,
  collectTemplateComponentTypes,
  instantiateTemplateNode,
  newId,
  scanTemplateForbiddenData,
  templateComponentSupported,
  validateStudioTree,
  validateTemplateSectionNode,
} from "@sbp/core";
import type { TemplateRecord, TemplateVersionRecord, UnitOfWorkContext } from "@sbp/database";

interface TemplateContentInput {
  readonly schemaVersion: number;
  readonly node: Record<string, unknown>;
}

interface TemplateRequiresInput {
  readonly schemaVersion: number;
  readonly components?: readonly string[];
  readonly collections?: readonly string[];
  readonly assets?: readonly { readonly assetVersionId: string; readonly path?: string }[];
}

function contentFromVersion(version: TemplateVersionRecord): TemplateContentInput {
  const content = version.content as unknown as Record<string, unknown>;
  const node = content.node;
  return {
    schemaVersion: typeof content.schemaVersion === "number" ? content.schemaVersion : 0,
    node:
      node !== null && typeof node === "object" && !Array.isArray(node)
        ? (node as Record<string, unknown>)
        : {},
  };
}

function requiresFromVersion(version: TemplateVersionRecord): TemplateRequiresInput {
  return version.requires as unknown as TemplateRequiresInput;
}

export function versionToContract(record: TemplateVersionRecord): TemplateVersion {
  return templateVersionSchema.parse({
    id: record.id,
    templateId: record.templateId,
    number: record.number,
    content: record.content,
    requires: record.requires,
    rights: record.rights,
    createdByUserId: record.createdByUserId,
    createdAt: record.createdAt,
  });
}

export async function templateSummaryFromRecord(
  tx: UnitOfWorkContext,
  record: TemplateRecord,
): Promise<TemplateSummary> {
  const versions = await tx.templates.listVersions(record.id);
  const latest = versions[versions.length - 1] ?? null;
  return {
    id: record.id,
    key: record.key,
    kind: record.kind,
    title: record.title,
    purpose: record.purpose,
    industry: record.industry,
    ownerUserId: record.ownerUserId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
    latestVersion: latest ? versionToContract(latest) : null,
    versionCount: versions.length,
  };
}

export type TemplateValidationOutcome =
  | {
      readonly ok: true;
      readonly node: Record<string, unknown>;
      readonly componentTypes: readonly string[];
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

export function validateTemplatePayload(
  content: { schemaVersion: number; node: Record<string, unknown> },
  requires: Record<string, unknown>,
): TemplateValidationOutcome {
  if (content.schemaVersion !== 1) {
    return {
      ok: false,
      code: "TEMPLATE_UNSUPPORTED_VERSION",
      message: `Unsupported template content schemaVersion ${content.schemaVersion}; expected 1.`,
    };
  }
  if (requires.schemaVersion !== 1) {
    return {
      ok: false,
      code: "TEMPLATE_UNSUPPORTED_VERSION",
      message: `Unsupported template requires schemaVersion ${String(requires.schemaVersion)}; expected 1.`,
    };
  }
  const contentForbidden = scanTemplateForbiddenData(content, "content");
  if (contentForbidden) {
    return {
      ok: false,
      code: "TEMPLATE_FORBIDDEN_CONTENT",
      message: `Template content rejected at ${contentForbidden.path}: ${contentForbidden.message}`,
    };
  }
  const requiresForbidden = scanTemplateForbiddenData(requires, "requires");
  if (requiresForbidden) {
    return {
      ok: false,
      code: "TEMPLATE_FORBIDDEN_CONTENT",
      message: `Template requirements rejected at ${requiresForbidden.path}: ${requiresForbidden.message}`,
    };
  }
  const node = validateTemplateSectionNode(content.node);
  if (!node.ok) {
    const first = node.issues[0];
    return {
      ok: false,
      code: "TEMPLATE_INVALID",
      message: `Template section is invalid at ${first?.path ?? "content.node"} (${first?.code ?? "invalid"}): ${first?.message ?? "invalid section tree"}`,
    };
  }
  return { ok: true, node: node.node, componentTypes: node.componentTypes };
}

function collectBindings(
  node: unknown,
  out: { nodeId: string; prop: string; fieldId: string; sourceKey: string }[],
): void {
  if (node === null || typeof node !== "object" || Array.isArray(node)) return;
  const record = node as Record<string, unknown>;
  if (Array.isArray(record.bindings)) {
    for (const binding of record.bindings) {
      if (
        binding !== null &&
        typeof binding === "object" &&
        !Array.isArray(binding) &&
        typeof (binding as Record<string, unknown>).prop === "string" &&
        typeof (binding as Record<string, unknown>).fieldId === "string" &&
        typeof (binding as Record<string, unknown>).sourceKey === "string"
      ) {
        out.push({
          nodeId: typeof record.id === "string" ? record.id : "",
          prop: String((binding as Record<string, unknown>).prop),
          fieldId: String((binding as Record<string, unknown>).fieldId),
          sourceKey: String((binding as Record<string, unknown>).sourceKey),
        });
      }
    }
  }
  if (Array.isArray(record.children)) {
    for (const child of record.children) collectBindings(child, out);
  }
}

export interface TemplateDependencyResolution {
  readonly missing: readonly TemplateMissingDependency[];
  readonly counts: {
    readonly components: number;
    readonly collections: number;
    readonly assets: number;
  };
  readonly assetIds: readonly string[];
}

export async function resolveTemplateDependencies(
  tx: UnitOfWorkContext,
  version: {
    content: TemplateContentInput;
    requires: TemplateRequiresInput;
  },
): Promise<TemplateDependencyResolution> {
  const missing: TemplateMissingDependency[] = [];
  const componentTypes = collectTemplateComponentTypes(version.content.node);
  const explicitComponents = version.requires.components ?? [];
  for (const [index, type] of explicitComponents.entries()) {
    if (!templateComponentSupported(type)) {
      missing.push({
        kind: "component",
        path: `requires.components[${index}]`,
        key: type,
      });
    }
  }
  for (const type of componentTypes) {
    if (!templateComponentSupported(type)) {
      missing.push({ kind: "component", path: "content.node.type", key: type });
    }
  }
  const collections = version.requires.collections ?? [];
  for (const [index, key] of collections.entries()) {
    const found = await tx.cms.getCollection(key);
    if (!found) {
      missing.push({
        kind: "schema",
        path: `requires.collections[${index}]`,
        key,
      });
    }
  }
  const bindings: { nodeId: string; prop: string; fieldId: string; sourceKey: string }[] = [];
  collectBindings(version.content.node, bindings);
  for (const [index, binding] of bindings.entries()) {
    if (!collections.includes(binding.sourceKey)) continue;
    const schemas = await tx.cms.listSchemas(binding.sourceKey);
    const knownField = schemas.some((schema) =>
      schema.fields.some((field) => field.id === binding.fieldId),
    );
    if (!knownField) {
      missing.push({
        kind: "schema",
        path: `content.node.bindings[${index}].fieldId`,
        key: `${binding.sourceKey}:${binding.fieldId}`,
      });
    }
  }
  const requiredAssets = version.requires.assets ?? [];
  const checkedAssetIds = new Set<string>();
  const assetIds: string[] = [];
  const checkAsset = async (assetVersionId: string, path: string): Promise<void> => {
    if (checkedAssetIds.has(assetVersionId)) return;
    checkedAssetIds.add(assetVersionId);
    assetIds.push(assetVersionId);
    const assetVersion = await tx.media.getVersion(assetVersionId);
    if (!assetVersion) {
      missing.push({ kind: "asset", path, key: assetVersionId });
      return;
    }
    const asset = await tx.media.getAsset(assetVersion.assetId);
    const blob = await tx.media.getBlob(assetVersion.blobId);
    const variants = await tx.media.listVariants(assetVersion.id);
    if (
      !asset ||
      asset.state !== "ready" ||
      !blob ||
      blob.state !== "clean" ||
      variants.length === 0
    ) {
      missing.push({
        kind: "asset",
        path,
        key: assetVersionId,
      });
    }
  };
  for (const [index, entry] of requiredAssets.entries()) {
    await checkAsset(entry.assetVersionId, `requires.assets[${index}]`);
  }
  for (const assetVersionId of collectTemplateAssetVersionIds(version.content.node)) {
    if (!requiredAssets.some((entry) => entry.assetVersionId === assetVersionId)) {
      await checkAsset(assetVersionId, "content.node.assetVersionId");
    }
  }
  return {
    missing,
    counts: {
      components: new Set([...componentTypes, ...explicitComponents]).size,
      collections: collections.length,
      assets: assetIds.length,
    },
    assetIds,
  };
}

export async function buildTemplatePreview(
  tx: UnitOfWorkContext,
  template: TemplateRecord,
  version: TemplateVersionRecord,
): Promise<TemplatePreviewResponse> {
  const content = contentFromVersion(version);
  const requires = requiresFromVersion(version);
  const validated = validateTemplatePayload(
    content,
    version.requires as unknown as Record<string, unknown>,
  );
  let missing: readonly TemplateMissingDependency[] = [];
  if (validated.ok) {
    const resolution = await resolveTemplateDependencies(tx, { content, requires });
    missing = resolution.missing;
  }
  const brand = await tx.brand.getPublishedRevision();
  return templatePreviewResponseSchema.parse({
    template: await templateSummaryFromRecord(tx, template),
    version: versionToContract(version),
    brand: {
      revisionId: brand?.id ?? null,
      resolvedTokens: brand ? { ...brand.resolvedTokens } : {},
      components: brand ? { ...brand.components } : null,
    },
    missing,
    modes: {
      copy: "Editable independent copy with fresh node identifiers and remapped @node references.",
      linked:
        "Linked section keeps a templateLink marker pointing at this immutable template version.",
    },
    valid: validated.ok && missing.length === 0,
  });
}

export type TemplateApplyOutcome =
  | {
      readonly status: "ok";
      readonly response: TemplateApplyResponse;
      readonly mappings: readonly { source: string; destination: string }[];
      readonly revisionId: string;
      readonly designId: string;
    }
  | { readonly status: "invalid"; readonly code: string; readonly message: string }
  | {
      readonly status: "missing";
      readonly missing: readonly TemplateMissingDependency[];
    }
  | { readonly status: "target_missing" }
  | { readonly status: "conflict" }
  | { readonly status: "apply_failed"; readonly message: string };

export async function applyTemplateInstantiation(
  tx: UnitOfWorkContext,
  input: {
    readonly template: TemplateRecord;
    readonly version: TemplateVersionRecord;
    readonly mode: "copy" | "linked";
    readonly target: string;
    readonly runId: string;
    readonly userId: string;
    readonly at: number;
    readonly resetTree?: boolean;
  },
): Promise<TemplateApplyOutcome> {
  const content = contentFromVersion(input.version);
  const requires = requiresFromVersion(input.version);
  const validated = validateTemplatePayload(
    content,
    input.version.requires as unknown as Record<string, unknown>,
  );
  if (!validated.ok) {
    return { status: "invalid", code: validated.code, message: validated.message };
  }
  const resolution = await resolveTemplateDependencies(tx, { content, requires });
  if (resolution.missing.length > 0) {
    return { status: "missing", missing: resolution.missing };
  }
  const design = await tx.studio.getDesign(input.target);
  if (!design) return { status: "target_missing" };
  const head =
    input.resetTree === true || !design.headRevisionId
      ? null
      : await tx.studio.getRevision(design.headRevisionId);
  const baseTree = head
    ? (JSON.parse(JSON.stringify(head.tree)) as Record<string, unknown>)
    : {
        schemaVersion: 1,
        root: {
          id: "root",
          type: "page",
          props: { title: "Template target" },
          children: [],
        },
      };
  const instantiated = instantiateTemplateNode({
    node: validated.node,
    generateId: () => `tpl_${newId()}`,
    ...(input.mode === "linked"
      ? {
          templateLink: {
            templateId: input.template.id,
            templateVersionId: input.version.id,
            versionNumber: input.version.number,
            linked: true,
          },
        }
      : {}),
  });
  const root =
    baseTree.root !== null && typeof baseTree.root === "object"
      ? (baseTree.root as Record<string, unknown>)
      : { id: "root", type: "page", props: {}, children: [] };
  const children = Array.isArray(root.children) ? [...root.children] : [];
  children.push(instantiated.node);
  root.children = children;
  baseTree.root = root;
  const treeValidation = validateStudioTree(
    baseTree as unknown as Parameters<typeof validateStudioTree>[0],
  );
  if (!treeValidation.ok) {
    const first = treeValidation.issues[0];
    return {
      status: "apply_failed",
      message: `Imported tree failed validation at ${first?.path ?? "tree"}: ${first?.message ?? "invalid tree"}`,
    };
  }
  const bindings: { nodeId: string; prop: string; fieldId: string; sourceKey: string }[] = [];
  collectBindings(root, bindings);
  const created = await tx.studio.createRevision({
    designId: design.id,
    baseRevisionId: design.headRevisionId,
    schemaVersion: 1,
    tree: baseTree,
    authorUserId: input.userId,
    issues: [],
    bindings,
    at: input.at,
  });
  if (created.status === "design_missing") return { status: "target_missing" };
  if (created.status === "conflict") return { status: "conflict" };
  const revisionId = created.revision.id;
  const linkedNodeIds = input.mode === "linked" ? [instantiated.nodeIds[0] ?? ""] : [];
  const report = {
    templateId: input.template.id,
    templateKey: input.template.key,
    versionId: input.version.id,
    versionNumber: input.version.number,
    target: input.target,
    mode: input.mode,
    designId: design.id,
    revisionId,
    draftIds: [revisionId],
    nodeIds: [...instantiated.nodeIds],
    copiedNodeCount: instantiated.nodeIds.length,
    linkedNodeIds,
    dependencies: {
      components: resolution.counts.components,
      collections: resolution.counts.collections,
      assets: resolution.counts.assets,
    },
    runId: input.runId,
  };
  const response = templateApplyResponseSchema.parse({
    draftIds: [revisionId],
    report,
  });
  const mappings: { source: string; destination: string }[] = [];
  for (const [oldId, newId] of instantiated.mapping) {
    mappings.push({ source: `node:${oldId}`, destination: newId });
  }
  const collectionKeys = requires.collections ?? [];
  for (const key of [...new Set(collectionKeys)]) {
    mappings.push({ source: `collection:${key}`, destination: key });
  }
  for (const assetId of resolution.assetIds) {
    mappings.push({ source: `asset:${assetId}`, destination: assetId });
  }
  return {
    status: "ok",
    response,
    mappings,
    revisionId,
    designId: design.id,
  };
}
