import {
  designCreateRequestSchema,
  designDetailResponseSchema,
  designIssueSchema,
  designListResponseSchema,
  designPreviewRequestSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateRequestSchema,
  designRevisionCreateResponseSchema,
  designRevisionSchema,
  designSchema,
  type StudioAffectedPage,
  sitePreviewResponseSchema,
  studioDeveloperComponentListResponseSchema,
  studioSharedSectionListResponseSchema,
} from "@sbp/contracts";
import {
  adaptStudioTree,
  collectStudioSharedKeys,
  type StudioBindingIssue,
  type StudioCmsFieldInfo,
  type StudioTree,
  validateStudioCmsBindings,
  validateStudioTree,
} from "@sbp/core";
import type {
  DesignIssueRecord,
  DesignRecord,
  DesignRevisionRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY } from "@sbp/permissions";
import type { Hono } from "hono";
import { buildSiteCandidate } from "../../site-build";
import {
  activeStudioComponents,
  applySharedSectionWrites,
  collectAffectedPages,
  loadStudioRestrictedContext,
  planSharedSections,
  resolveSharedTree,
  sharedSectionContentMap,
  studioRestrictedCounts,
  validateStudioRestrictedTree,
} from "../../studio";
import {
  type ApiDependencies,
  readValidatedJson,
  requestTraceId,
  sendError,
  sessionForRequest,
  TRACE_HEADER,
} from "../core";

function designIssueBody(issue: DesignIssueRecord) {
  return designIssueSchema.parse({
    code: issue.code,
    severity: issue.severity,
    nodeId: issue.nodeId,
    fieldId: issue.fieldId,
    sourceKey: issue.sourceKey,
    subfield: issue.subfield,
    message: issue.message,
  });
}

function designBody(record: DesignRecord) {
  return designSchema.parse({
    id: record.id,
    pageKey: record.pageKey,
    locale: record.locale,
    headRevisionId: record.headRevisionId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function designRevisionBody(record: DesignRevisionRecord) {
  return designRevisionSchema.parse({
    id: record.id,
    designId: record.designId,
    baseRevisionId: record.baseRevisionId,
    schemaVersion: record.schemaVersion,
    tree: record.tree,
    authorUserId: record.authorUserId,
    issues: record.issues.map(designIssueBody),
    status: record.status,
    releasedAt: record.releasedAt,
    updatedAt: record.updatedAt,
    createdAt: record.createdAt,
    revision: record.revision,
  });
}

function validationMessage(
  issues: readonly { code: string; path: string; nodeId: string | null; message: string }[],
): string {
  if (issues.length === 0) return "Design tree failed validation.";
  return issues
    .slice(0, 3)
    .map(
      (issue) =>
        `${issue.code} at ${issue.path}${issue.nodeId ? ` (node ${issue.nodeId})` : ""}: ${issue.message}`,
    )
    .join("; ")
    .slice(0, 480);
}

function bindingIssueRecords(issues: readonly StudioBindingIssue[]): DesignIssueRecord[] {
  return issues.map((issue) => ({
    code: issue.code,
    severity: "error" as const,
    nodeId: issue.nodeId,
    fieldId: issue.fieldId,
    sourceKey: issue.sourceKey,
    subfield: issue.subfield,
    message: issue.message,
  }));
}

function resolvedBindingMessage(issues: readonly DesignIssueRecord[]): string {
  const first = issues[0];
  if (!first) return "Resolved design bindings failed validation.";
  const subfield = first.subfield ? ` subfield ${first.subfield}` : "";
  return `${first.code} at node ${first.nodeId ?? "unknown"} field ${first.fieldId ?? "unknown"}${subfield} in ${first.sourceKey ?? "unknown"}: ${first.message}`.slice(
    0,
    480,
  );
}

function restrictedIssueMessage(issue: DesignIssueRecord): string {
  return `${issue.code} at node ${issue.nodeId ?? "unknown"}: ${issue.message}`.slice(0, 480);
}

function designIssueKey(issue: DesignIssueRecord): string {
  return [
    issue.code,
    issue.nodeId ?? "",
    issue.fieldId ?? "",
    issue.sourceKey ?? "",
    issue.subfield ?? "",
  ].join("|");
}

async function loadStudioFields(
  tx: UnitOfWorkContext,
  tree: StudioTree,
): Promise<Map<string, readonly StudioCmsFieldInfo[] | null>> {
  const sourceKeys = new Set<string>();
  const visit = (node: StudioTree["root"]): void => {
    for (const binding of node.bindings ?? []) sourceKeys.add(binding.sourceKey);
    for (const child of node.children) visit(child);
  };
  visit(tree.root);
  const fields = new Map<string, readonly StudioCmsFieldInfo[] | null>();
  for (const key of sourceKeys) {
    const loaded = await tx.cms.getCollection(key);
    const active = loaded?.[1] ?? null;
    fields.set(
      key,
      active
        ? active.fields.map((field) => ({
            id: field.id,
            type: field.type,
            ...(field.subfields
              ? {
                  subfields: field.subfields.map((subfield) => ({
                    key: subfield.key,
                    type: subfield.type,
                  })),
                }
              : {}),
          }))
        : null,
    );
  }
  return fields;
}

type StudioSaveOutcome =
  | { readonly kind: "forbidden" }
  | { readonly kind: "design_missing" }
  | {
      readonly kind: "conflict";
      readonly currentHeadRevisionId: string | null;
    }
  | {
      readonly kind: "shared_conflict";
      readonly key: string;
      readonly currentRevision: number;
    }
  | { readonly kind: "invalid"; readonly message: string }
  | {
      readonly kind: "ok";
      readonly revisionId: string;
      readonly issues: readonly DesignIssueRecord[];
      readonly affectedPages: readonly StudioAffectedPage[];
    };

class StudioRollback extends Error {
  constructor(readonly outcome: StudioSaveOutcome) {
    super("studio rollback");
  }
}

export function registerStudioRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/designs", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    const body = await readValidatedJson(
      c,
      designCreateRequestSchema,
      "Check pageKey and optional locale.",
    );
    if (!body.ok) return body.response;
    try {
      const runtime = await deps.getRuntime();
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        const defaultLocale = locales.find((locale) => locale.isDefault) ?? locales[0] ?? null;
        if (!defaultLocale) return { kind: "locale_missing" as const };
        const localeTag = body.data.locale ?? defaultLocale.tag;
        const localeConfig = locales.find((locale) => locale.tag === localeTag);
        if (!localeConfig) return { kind: "locale_missing" as const };
        if (!localeConfig.enabled) return { kind: "locale_disabled" as const };
        const result = await tx.studio.getOrCreateDesign({
          pageKey: body.data.pageKey,
          locale: localeTag,
          at,
        });
        if (result.created) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "design.created",
            targetKey: `design:${result.design.id}`,
            outcome: "success",
            change: {
              designId: result.design.id,
              pageKey: result.design.pageKey,
              locale: result.design.locale,
            },
            trace: traceId,
            at,
          });
        }
        return { kind: "ok" as const, design: result.design, created: result.created };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to edit designs.");
      }
      if (result.kind === "locale_missing") {
        return sendError(c, 404, "LOCALE_NOT_FOUND", "That locale does not exist.");
      }
      if (result.kind === "locale_disabled") {
        return sendError(c, 409, "LOCALE_DISABLED", "That locale is disabled.");
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        designResponseSchema.parse({ design: designBody(result.design) }),
        result.created ? 201 : 200,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/designs", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    try {
      const runtime = await deps.getRuntime();
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const designs = await tx.studio.listDesigns();
        return { kind: "ok" as const, designs };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to edit designs.");
      }
      return c.json(
        designListResponseSchema.parse({ designs: result.designs.map(designBody) }),
        200,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/designs/:id", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    try {
      const runtime = await deps.getRuntime();
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const designId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const design = await tx.studio.getDesign(designId);
        if (!design) return { kind: "missing" as const };
        const revisions = await tx.studio.listRevisions(designId);
        const { sections, revisions: sharedRevisions } = await sharedSectionContentMap(tx);
        const resolvedRevisions = revisions.map((revision) => ({
          ...revision,
          tree: resolveSharedTree(revision.tree, sections, sharedRevisions),
        }));
        const head =
          resolvedRevisions.find((revision) => revision.id === design.headRevisionId) ?? null;
        const rawHead = revisions.find((revision) => revision.id === design.headRevisionId) ?? null;
        const sharedKeys = rawHead
          ? collectStudioSharedKeys(rawHead.tree as unknown as StudioTree)
          : [];
        const affectedPages = await collectAffectedPages(tx, {
          sharedKeys,
          currentDesign: design,
        });
        return {
          kind: "ok" as const,
          design,
          head,
          revisions: resolvedRevisions,
          affectedPages,
        };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to edit designs.");
      }
      if (result.kind === "missing") {
        return sendError(c, 404, "DESIGN_NOT_FOUND", "That design does not exist.");
      }
      return c.json(
        designDetailResponseSchema.parse({
          design: designBody(result.design),
          headRevision: result.head ? designRevisionBody(result.head) : null,
          revisions: result.revisions.map(designRevisionBody),
          affectedPages: result.affectedPages,
        }),
        200,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/studio/shared-sections", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    try {
      const runtime = await deps.getRuntime();
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const sections = await tx.studio.listSharedSections();
        return {
          kind: "ok" as const,
          sharedSections: sections.map((section) => ({
            key: section.key,
            content: section.content,
            revision: section.revision,
            updatedAt: section.updatedAt,
          })),
        };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to edit designs.");
      }
      return c.json(
        studioSharedSectionListResponseSchema.parse({ sharedSections: result.sharedSections }),
        200,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/studio/components", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    try {
      const runtime = await deps.getRuntime();
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const context = await loadStudioRestrictedContext(tx);
        return { kind: "ok" as const, components: activeStudioComponents(context) };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to edit designs.");
      }
      return c.json(
        studioDeveloperComponentListResponseSchema.parse({ components: result.components }),
        200,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/designs/:id/preview", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    const body = await readValidatedJson(
      c,
      designPreviewRequestSchema,
      "Provide an optional revisionId to preview.",
    );
    if (!body.ok) return body.response;
    try {
      const runtime = await deps.getRuntime();
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const designId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const design = await tx.studio.getDesign(designId);
        if (!design) return { kind: "design_missing" as const };
        const targetRevisionId = body.data.revisionId ?? design.headRevisionId;
        if (!targetRevisionId) return { kind: "revision_missing" as const };
        const revision = await tx.studio.getRevision(targetRevisionId);
        if (!revision || revision.designId !== design.id) {
          return { kind: "revision_missing" as const };
        }
        const candidate = await buildSiteCandidate(tx, {
          revisionIds: [revision.id],
          liveManifest: null,
          allowUnreleased: true,
        });
        if (!candidate.ok) {
          return {
            kind: "ok" as const,
            preview: {
              valid: false,
              page: null,
              assets: [],
              dependencies: [],
              failureCode: candidate.failure.code,
              message: candidate.failure.message,
            },
          };
        }
        const page =
          candidate.manifest.pages.find((entry) => entry.designRevisionId === revision.id) ?? null;
        return {
          kind: "ok" as const,
          preview: {
            valid: page !== null,
            page,
            assets: candidate.manifest.assets,
            dependencies: candidate.manifest.dependencies,
            failureCode: page ? null : "path_unresolved",
            message: page ? null : "Preview page could not be resolved.",
          },
        };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to edit designs.");
      }
      if (result.kind === "design_missing") {
        return sendError(c, 404, "DESIGN_NOT_FOUND", "That design does not exist.");
      }
      if (result.kind === "revision_missing") {
        return sendError(c, 404, "REVISION_NOT_FOUND", "That design revision does not exist.");
      }
      c.header("Cache-Control", "no-store");
      return c.json(sitePreviewResponseSchema.parse(result.preview), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/designs/:id/revisions", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    const body = await readValidatedJson(
      c,
      designRevisionCreateRequestSchema,
      "Provide base revision and design tree.",
    );
    if (!body.ok) return body.response;
    const adapted = adaptStudioTree(body.data.tree);
    if (!adapted.ok) {
      return sendError(c, 400, "INVALID_REQUEST", adapted.message);
    }
    const treeValidation = validateStudioTree(adapted.tree);
    if (!treeValidation.ok) {
      return sendError(c, 400, "INVALID_REQUEST", validationMessage(treeValidation.issues));
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const designId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const base = body.data.base ?? null;
      const result = await (async () => {
        try {
          return await runtime.database.transaction(async (tx) => {
            const snapshot = await tx.policy.getSnapshot();
            const decision = evaluatePolicy(snapshot, {
              userId: session.user.id,
              ability: "studio.edit",
              scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
            });
            if (!decision.allowed) return { kind: "forbidden" as const };
            const design = await tx.studio.getDesign(designId);
            if (!design) return { kind: "design_missing" as const };
            if (design.headRevisionId !== base) {
              return {
                kind: "conflict" as const,
                currentHeadRevisionId: design.headRevisionId,
              };
            }
            const plan = await planSharedSections(tx, {
              tree: adapted.tree,
            });
            if (plan.status === "conflict" && plan.conflict) {
              return {
                kind: "shared_conflict" as const,
                key: plan.conflict.key,
                currentRevision: plan.conflict.currentRevision,
              };
            }
            const expandedTree = plan.resolvedTree;
            const expandedValidation = validateStudioTree(expandedTree);
            if (!expandedValidation.ok) {
              return {
                kind: "invalid" as const,
                message: validationMessage(expandedValidation.issues),
              };
            }
            const fields = await loadStudioFields(tx, expandedTree);
            const bindingValidation = validateStudioCmsBindings(expandedTree, (sourceKey) =>
              fields.get(sourceKey),
            );
            const bindingIssues = bindingIssueRecords(bindingValidation.issues);
            const restrictedContext = await loadStudioRestrictedContext(tx);
            const restrictedIssues = validateStudioRestrictedTree(expandedTree, restrictedContext);
            const sharedInvolved = plan.sharedKeys.length > 0;
            const sharedWrites = plan.writes.length > 0;
            const planErrors = plan.issues.filter((issue) => issue.severity === "error");
            if (
              (bindingIssues.length > 0 && sharedInvolved) ||
              (restrictedIssues.length > 0 && sharedInvolved) ||
              (sharedWrites &&
                (bindingIssues.length > 0 || restrictedIssues.length > 0 || planErrors.length > 0))
            ) {
              return {
                kind: "invalid" as const,
                message:
                  bindingIssues.length > 0
                    ? resolvedBindingMessage(bindingIssues)
                    : restrictedIssues.length > 0
                      ? restrictedIssueMessage(restrictedIssues[0] as DesignIssueRecord)
                      : resolvedBindingMessage(planErrors),
              };
            }
            const issues: DesignIssueRecord[] = [
              ...bindingIssues,
              ...restrictedIssues,
              ...plan.issues,
            ];
            const appliedWrites = await applySharedSectionWrites(tx, plan.writes, {
              userId: session.user.id,
              at,
            });
            if (appliedWrites.status === "conflict") {
              throw new StudioRollback({
                kind: "shared_conflict",
                key: appliedWrites.key,
                currentRevision: appliedWrites.currentRevision,
              });
            }
            const outcome = await tx.studio.createRevision({
              designId,
              baseRevisionId: base,
              schemaVersion: adapted.tree.schemaVersion,
              tree: expandedTree as unknown as Record<string, unknown>,
              authorUserId: session.user.id,
              issues,
              bindings: bindingValidation.bindings.map((binding) => ({
                nodeId: binding.nodeId,
                prop: binding.prop,
                fieldId: binding.fieldId,
                sourceKey: binding.sourceKey,
                subfield: binding.subfield ?? null,
              })),
              at,
            });
            if (outcome.status === "design_missing") {
              throw new StudioRollback({ kind: "design_missing" });
            }
            if (outcome.status === "conflict") {
              throw new StudioRollback({
                kind: "conflict",
                currentHeadRevisionId: outcome.currentHeadRevisionId,
              });
            }
            const revision = outcome.revision;
            let nodeCount = 0;
            const countNodes = (node: StudioTree["root"]): void => {
              nodeCount += 1;
              for (const child of node.children) countNodes(child);
            };
            countNodes(expandedTree.root);
            const restrictedCounts = studioRestrictedCounts(expandedTree);
            const affectedPages = await collectAffectedPages(tx, {
              sharedKeys: plan.sharedKeys,
              currentDesign: design,
            });
            await tx.audit.append({
              actorKey: `user:${session.user.id}`,
              action: "design.saved",
              targetKey: `design:${designId}`,
              outcome: "success",
              change: {
                designId,
                revisionId: revision.id,
                baseRevisionId: base,
                schemaVersion: revision.schemaVersion,
                nodeCount,
                issueCount: issues.length,
                bindingCount: bindingValidation.bindings.length,
                subfieldBindingCount: bindingValidation.bindings.filter(
                  (binding) => binding.subfield !== undefined,
                ).length,
                repeatNodeCount: bindingValidation.repeatNodeIds.length,
                sharedSectionCount: plan.sharedKeys.length,
                affectedPageCount: affectedPages.length,
                componentCount: restrictedCounts.componentCount,
                scopedCssCount: restrictedCounts.scopedCssCount,
                scriptSlotCount: restrictedCounts.scriptSlotCount,
                status: revision.status,
              },
              trace: traceId,
              at,
            });
            const streamSequence = await tx.outbox.nextStreamSequence("design", designId);
            await tx.outbox.append({
              aggregateType: "design",
              aggregateId: designId,
              streamSequence,
              eventType: "design.saved",
              eventVersion: 1,
              occurredAt: at,
              trace: traceId,
              payload: { designId, revisionId: revision.id },
              availableAt: at,
            });
            return {
              kind: "ok" as const,
              revisionId: revision.id,
              issues: revision.issues,
              affectedPages,
            };
          });
        } catch (error) {
          if (error instanceof StudioRollback) {
            return error.outcome;
          }
          throw error;
        }
      })();
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to edit designs.");
      }
      if (result.kind === "design_missing") {
        return sendError(c, 404, "DESIGN_NOT_FOUND", "That design does not exist.");
      }
      if (result.kind === "conflict") {
        const currentHead = result.currentHeadRevisionId as string | null | undefined;
        return sendError(
          c,
          409,
          "REVISION_CONFLICT",
          `Design head is ${currentHead ?? "none"}; reload and rebase before saving.`,
        );
      }
      if (result.kind === "shared_conflict") {
        return sendError(
          c,
          409,
          "SHARED_SECTION_CONFLICT",
          `Shared section ${String(result.key)} is at revision ${String(result.currentRevision)}; reload and rebase before saving.`,
        );
      }
      if (result.kind === "invalid") {
        return sendError(c, 400, "INVALID_REQUEST", String(result.message));
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        designRevisionCreateResponseSchema.parse({
          revisionId: result.revisionId,
          issues: result.issues.map(designIssueBody),
          affectedPages: result.affectedPages,
        }),
        201,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/designs/:id/revisions/:revisionId/release", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    try {
      const runtime = await deps.getRuntime();
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const designId = c.req.param("id");
      const revisionId = c.req.param("revisionId");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const design = await tx.studio.getDesign(designId);
        if (!design) return { kind: "design_missing" as const };
        const existing = await tx.studio.getRevision(revisionId);
        if (!existing || existing.designId !== designId) {
          return { kind: "revision_missing" as const };
        }
        const { sections, revisions: sharedRevisions } = await sharedSectionContentMap(tx);
        const resolvedExistingTree = resolveSharedTree(
          existing.tree,
          sections,
          sharedRevisions,
        ) as unknown as StudioTree;
        if (existing.status === "released") {
          return {
            kind: "ok" as const,
            revision: {
              ...existing,
              tree: resolvedExistingTree as unknown as Record<string, unknown>,
            },
          };
        }
        if (design.headRevisionId !== revisionId) {
          return { kind: "not_head" as const, headRevisionId: design.headRevisionId };
        }
        const issueMap = new Map<string, DesignIssueRecord>();
        const addIssue = (issue: DesignIssueRecord): void => {
          const key = designIssueKey(issue);
          if (!issueMap.has(key)) issueMap.set(key, issue);
        };
        for (const issue of existing.issues) addIssue(issue);
        const resolvedValidation = validateStudioTree(resolvedExistingTree);
        if (!resolvedValidation.ok) {
          for (const issue of resolvedValidation.issues) {
            addIssue({
              code: issue.code,
              severity: "error",
              nodeId: issue.nodeId,
              fieldId: null,
              sourceKey: null,
              subfield: null,
              message: issue.message,
            });
          }
        }
        const fields = await loadStudioFields(tx, resolvedExistingTree);
        const resolvedBindings = validateStudioCmsBindings(resolvedExistingTree, (sourceKey) =>
          fields.get(sourceKey),
        );
        for (const issue of bindingIssueRecords(resolvedBindings.issues)) addIssue(issue);
        const restrictedContext = await loadStudioRestrictedContext(tx);
        for (const issue of validateStudioRestrictedTree(resolvedExistingTree, restrictedContext)) {
          addIssue(issue);
        }
        const blockingIssues = [...issueMap.values()].filter((issue) => issue.severity === "error");
        if (blockingIssues.length > 0) {
          return { kind: "blocked" as const, issues: blockingIssues };
        }
        const outcome = await tx.studio.releaseRevision({
          designId,
          revisionId,
          at,
        });
        if (outcome.status === "design_missing") return { kind: "design_missing" as const };
        if (outcome.status === "revision_missing") return { kind: "revision_missing" as const };
        if (outcome.status === "not_head") {
          return { kind: "not_head" as const, headRevisionId: outcome.headRevisionId };
        }
        if (outcome.status === "blocked") {
          return { kind: "blocked" as const, issues: outcome.issues };
        }
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "design.released",
          targetKey: `design:${designId}`,
          outcome: "success",
          change: {
            designId,
            revisionId,
            issueCount: outcome.revision.issues.length,
            status: outcome.revision.status,
          },
          trace: traceId,
          at,
        });
        const streamSequence = await tx.outbox.nextStreamSequence("design", designId);
        await tx.outbox.append({
          aggregateType: "design",
          aggregateId: designId,
          streamSequence,
          eventType: "design.released",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: { designId, revisionId },
          availableAt: at,
        });
        const { sections: latestSections, revisions: latestSharedRevisions } =
          await sharedSectionContentMap(tx);
        return {
          kind: "ok" as const,
          revision: {
            ...outcome.revision,
            tree: resolveSharedTree(outcome.revision.tree, latestSections, latestSharedRevisions),
          },
        };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to edit designs.");
      }
      if (result.kind === "design_missing") {
        return sendError(c, 404, "DESIGN_NOT_FOUND", "That design does not exist.");
      }
      if (result.kind === "revision_missing") {
        return sendError(c, 404, "REVISION_NOT_FOUND", "That design revision does not exist.");
      }
      if (result.kind === "not_head") {
        return sendError(
          c,
          409,
          "REVISION_CONFLICT",
          `Only the current head revision can be released; head is ${result.headRevisionId ?? "none"}.`,
        );
      }
      if (result.kind === "blocked") {
        const brief = result.issues
          .map((issue) => {
            const subfield = issue.subfield ? ` subfield ${issue.subfield}` : "";
            return `node ${issue.nodeId ?? "unknown"} field ${issue.fieldId ?? "unknown"}${subfield} in ${issue.sourceKey ?? "unknown"} (${issue.code})`;
          })
          .join("; ");
        const detailed = result.issues
          .map((issue) => {
            const subfield = issue.subfield ? ` subfield ${issue.subfield}` : "";
            return `node ${issue.nodeId ?? "unknown"} field ${issue.fieldId ?? "unknown"}${subfield} in ${issue.sourceKey ?? "unknown"} (${issue.code}): ${issue.message}`;
          })
          .join("; ");
        const detailedMessage = `Release blocked by issues: ${detailed}.`;
        return sendError(
          c,
          409,
          "DESIGN_ISSUES_BLOCK_RELEASE",
          detailedMessage.length <= 480
            ? detailedMessage
            : `Release blocked by issues: ${brief}.`.slice(0, 480),
        );
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        designReleaseResponseSchema.parse({
          revision: designRevisionBody(result.revision),
        }),
        200,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
