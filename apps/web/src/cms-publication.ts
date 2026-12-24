import type {
  SiteManifest,
  SiteManifestAsset,
  SiteManifestDependency,
  SiteManifestMenu,
  SiteManifestPage,
} from "@sbp/contracts";
import {
  adaptStudioTree,
  isDynamicSitePath,
  projectStudioBindings,
  type SiteRouteInput,
  validateSiteRoutes,
  validateStudioTree,
} from "@sbp/core";
import type { SiteReleaseRecord, UnitOfWorkContext } from "@sbp/database";
import { recordReleaseAssetUsages } from "./media-usage";
import { evaluateSetupCompletion } from "./setup";
import { buildSiteCandidate, digestManifest, sortManifest } from "./site-build";
import {
  loadStudioRestrictedContext,
  renderStudioPage,
  validateStudioRestrictedTree,
} from "./studio";

export interface CmsTemplatePage {
  readonly page: SiteManifestPage;
  readonly assets: readonly SiteManifestAsset[];
  readonly dependencies: readonly SiteManifestDependency[];
}

export type CmsTemplateLoadResult =
  | { readonly ok: true; readonly template: CmsTemplatePage }
  | { readonly ok: false; readonly code: string; readonly message: string };

export async function loadCmsTemplate(
  tx: UnitOfWorkContext,
  input: { templatePageKey: string; locale: string },
): Promise<CmsTemplateLoadResult> {
  const designs = await tx.studio.listDesigns();
  const design = designs.find(
    (entry) => entry.pageKey === input.templatePageKey && entry.locale === input.locale,
  );
  if (!design) {
    return {
      ok: false,
      code: "template_missing",
      message: `No Studio design exists for template page ${input.templatePageKey} in locale ${input.locale}.`,
    };
  }
  const revisions = await tx.studio.listRevisions(design.id);
  const released = revisions
    .filter((revision) => revision.status === "released")
    .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))[0];
  if (!released) {
    return {
      ok: false,
      code: "template_missing",
      message: `No released Studio revision exists for template page ${input.templatePageKey} in locale ${input.locale}.`,
    };
  }
  const candidate = await buildSiteCandidate(tx, {
    revisionIds: [released.id],
    liveManifest: null,
  });
  if (!candidate.ok) {
    return {
      ok: false,
      code: "template_invalid",
      message: candidate.failure.message,
    };
  }
  const page = candidate.manifest.pages.find(
    (entry) => entry.pageKey === input.templatePageKey && entry.locale === input.locale,
  );
  if (!page) {
    return {
      ok: false,
      code: "template_invalid",
      message: `Template ${input.templatePageKey} could not be resolved for locale ${input.locale}.`,
    };
  }
  if (!isDynamicSitePath(page.path) || !page.path.split("/").includes(":slug")) {
    return {
      ok: false,
      code: "template_not_dynamic",
      message: `Template page ${input.templatePageKey} (${input.locale}) must use a localized dynamic path containing :slug.`,
    };
  }
  return {
    ok: true,
    template: {
      page,
      assets: candidate.manifest.assets,
      dependencies: candidate.manifest.dependencies,
    },
  };
}

export function projectCmsTemplateTree(
  tree: Record<string, unknown>,
  input: {
    collectionKey: string;
    data: Readonly<Record<string, unknown>>;
    fields?: readonly { readonly id: string; readonly type: string }[];
  },
): Record<string, unknown> {
  const adapted = adaptStudioTree(tree);
  if (!adapted.ok) {
    throw new Error(`CMS template tree is invalid: ${adapted.message}`);
  }
  const repeaterFieldIds = input.fields
    ? new Set(input.fields.filter((field) => field.type === "repeater").map((field) => field.id))
    : undefined;
  const projected = projectStudioBindings(adapted.tree, {
    sourceKey: input.collectionKey,
    data: input.data,
    ...(repeaterFieldIds ? { repeaterFieldIds } : {}),
  });
  return projected as unknown as Record<string, unknown>;
}

export function collectCmsTemplateBindings(
  tree: Record<string, unknown>,
  collectionKey: string,
): Array<{ nodeId: string; prop: string; fieldId: string; sourceKey: string }> {
  const bindings: Array<{ nodeId: string; prop: string; fieldId: string; sourceKey: string }> = [];
  const seen = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (value === null || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    if (typeof node.id === "string" && Array.isArray(node.bindings)) {
      for (const rawBinding of node.bindings) {
        if (rawBinding === null || typeof rawBinding !== "object" || Array.isArray(rawBinding)) {
          continue;
        }
        const binding = rawBinding as Record<string, unknown>;
        if (
          binding.sourceKey !== collectionKey ||
          typeof binding.fieldId !== "string" ||
          typeof binding.prop !== "string"
        ) {
          continue;
        }
        const key = `${node.id}\u0000${binding.prop}\u0000${binding.fieldId}\u0000${collectionKey}`;
        if (seen.has(key)) continue;
        seen.add(key);
        bindings.push({
          nodeId: node.id,
          prop: binding.prop,
          fieldId: binding.fieldId,
          sourceKey: collectionKey,
        });
      }
    }
    for (const entry of Object.values(node)) {
      if (entry !== null && typeof entry === "object") visit(entry);
    }
  };
  visit(tree);
  return bindings;
}

export function concreteCmsPage(input: {
  templatePage: SiteManifestPage;
  templatePageKey: string;
  concretePageKey: string;
  path: string;
  tree: Record<string, unknown>;
  render: NonNullable<SiteManifestPage["render"]>;
}): SiteManifestPage {
  return {
    ...input.templatePage,
    pageKey: input.concretePageKey,
    path: input.path,
    tree: input.tree as SiteManifestPage["tree"],
    render: input.render,
  };
}

export type ConcreteCmsPageResult =
  | { readonly ok: true; readonly page: SiteManifestPage }
  | { readonly ok: false; readonly message: string };

export async function buildConcreteCmsPage(
  tx: UnitOfWorkContext,
  input: {
    templatePage: SiteManifestPage;
    templatePageKey: string;
    concretePageKey: string;
    path: string;
    tree: Record<string, unknown>;
  },
): Promise<ConcreteCmsPageResult> {
  const adapted = adaptStudioTree(input.tree);
  if (!adapted.ok) {
    return { ok: false, message: `Projected CMS tree is invalid: ${adapted.message}` };
  }
  const structural = validateStudioTree(adapted.tree);
  if (!structural.ok) {
    const first = structural.issues[0];
    return {
      ok: false,
      message:
        `Projected CMS tree failed validation at ${first?.path ?? "tree"} (${first?.code ?? "invalid"}): ${first?.message ?? "invalid projected tree"}`.slice(
          0,
          480,
        ),
    };
  }
  const context = await loadStudioRestrictedContext(tx);
  const restrictedIssues = validateStudioRestrictedTree(adapted.tree, context);
  if (restrictedIssues.length > 0) {
    const first = restrictedIssues[0];
    return {
      ok: false,
      message:
        `Projected CMS restricted content failed validation at node ${first?.nodeId ?? "unknown"} (${first?.code ?? "invalid"}): ${first?.message ?? "invalid restricted content"}`.slice(
          0,
          480,
        ),
    };
  }
  const render = renderStudioPage(adapted.tree, context);
  return {
    ok: true,
    page: concreteCmsPage({
      templatePage: input.templatePage,
      templatePageKey: input.templatePageKey,
      concretePageKey: input.concretePageKey,
      path: input.path,
      tree: adapted.tree as unknown as Record<string, unknown>,
      render,
    }),
  };
}

export type CmsManifestBuildResult =
  | { readonly ok: true; readonly manifest: SiteManifest; readonly digest: string }
  | { readonly ok: false; readonly code: string; readonly message: string };

function buildManifestFromParts(input: {
  pages: readonly SiteManifestPage[];
  menus: readonly SiteManifestMenu[];
  assets: readonly SiteManifestAsset[];
  redirects: readonly { locale: string; path: string; targetKey: string }[];
  dependencies: readonly SiteManifestDependency[];
  brand: SiteManifest["brand"];
}): CmsManifestBuildResult {
  const routeInputs: SiteRouteInput[] = input.pages.map((page) => ({
    locale: page.locale,
    path: page.path,
    kind: "page" as const,
    targetKey: `page:${page.pageKey}`,
  }));
  for (const redirect of input.redirects) {
    routeInputs.push({
      locale: redirect.locale,
      path: redirect.path,
      kind: "redirect",
      targetKey: redirect.targetKey,
    });
  }
  const routeValidation = validateSiteRoutes(routeInputs);
  if (!routeValidation.ok) {
    const first = routeValidation.issues[0];
    return {
      ok: false,
      code: first?.code ?? "route_conflict",
      message: first?.message ?? "Site routes failed validation.",
    };
  }
  const manifest = sortManifest({
    pages: input.pages.map((page) => ({ ...page })),
    menus: input.menus.map((menu) => ({ ...menu })),
    routes: routeValidation.routes.map((route) => ({ ...route })),
    assets: input.assets.map((asset) => ({ ...asset })),
    dependencies: input.dependencies.map((dependency) => ({ ...dependency })),
    brand: input.brand,
  });
  return { ok: true, manifest, digest: digestManifest(manifest) };
}

export function buildCmsManifestWithPage(
  liveManifest: SiteManifest | null,
  input: {
    page: SiteManifestPage;
    templatePageKey: string;
    assets: readonly SiteManifestAsset[];
    dependencies: readonly SiteManifestDependency[];
    entrySourceKey: string;
  },
): CmsManifestBuildResult {
  const pages = (liveManifest?.pages ?? []).filter(
    (page) => !(page.pageKey === input.page.pageKey && page.locale === input.page.locale),
  );
  pages.push(input.page);
  const menus = liveManifest?.menus ?? [];
  const assets = [...(liveManifest?.assets ?? [])];
  for (const asset of input.assets) {
    const existing = assets.findIndex((entry) => entry.assetVersionId === asset.assetVersionId);
    if (existing >= 0) assets[existing] = asset;
    else assets.push(asset);
  }
  const redirects = (liveManifest?.routes ?? []).filter((route) => route.kind === "redirect");
  const consumer = `page:${input.page.pageKey}:${input.page.locale}`;
  const templateConsumer = `page:${input.templatePageKey}:${input.page.locale}`;
  const dependencies = [...(liveManifest?.dependencies ?? [])].filter(
    (dependency) => dependency.consumer !== consumer,
  );
  const existingDepKeys = new Set(
    dependencies.map((dependency) => `${dependency.sourceKey}|${dependency.consumer}`),
  );
  const addDependency = (sourceKey: string, targetConsumer: string) => {
    const key = `${sourceKey}|${targetConsumer}`;
    if (existingDepKeys.has(key)) return;
    existingDepKeys.add(key);
    dependencies.push({ sourceKey, consumer: targetConsumer });
  };
  for (const dependency of input.dependencies) {
    addDependency(
      dependency.sourceKey,
      dependency.consumer === templateConsumer ? consumer : dependency.consumer,
    );
  }
  addDependency(input.entrySourceKey, consumer);
  return buildManifestFromParts({
    pages,
    menus,
    assets,
    redirects: redirects.map((route) => ({
      locale: route.locale,
      path: route.path,
      targetKey: route.targetKey,
    })),
    dependencies,
    brand: liveManifest?.brand ?? null,
  });
}

export function removeCmsPageFromManifest(
  liveManifest: SiteManifest | null,
  input: { pageKey: string; locale: string },
): CmsManifestBuildResult & { readonly changed: boolean } {
  if (!liveManifest) {
    return {
      ok: false,
      code: "no_live_manifest",
      message: "No live site manifest exists.",
      changed: false,
    };
  }
  const pages = liveManifest.pages.filter(
    (page) => !(page.pageKey === input.pageKey && page.locale === input.locale),
  );
  const changed = pages.length !== liveManifest.pages.length;
  if (!changed) {
    return {
      ok: true,
      changed: false,
      manifest: liveManifest,
      digest: digestManifest(liveManifest),
    };
  }
  const consumer = `page:${input.pageKey}:${input.locale}`;
  const dependencies = liveManifest.dependencies.filter(
    (dependency) => dependency.consumer !== consumer,
  );
  const redirects = liveManifest.routes.filter((route) => route.kind === "redirect");
  const built = buildManifestFromParts({
    pages,
    menus: liveManifest.menus,
    assets: liveManifest.assets,
    redirects: redirects.map((route) => ({
      locale: route.locale,
      path: route.path,
      targetKey: route.targetKey,
    })),
    dependencies,
    brand: liveManifest.brand,
  });
  if (!built.ok) return { ...built, changed: true };
  return { ...built, changed: true };
}

export async function publishCmsSiteManifest(
  tx: UnitOfWorkContext,
  input: {
    baseGeneration: number;
    manifest: SiteManifest;
    digest: string;
    at: number;
    traceId: string;
    actorKey: string;
    appUrl: string;
    searchReason: string;
    auditExtra: Record<string, unknown>;
  },
): Promise<
  | { readonly status: "stale_generation"; readonly currentGeneration: number }
  | { readonly status: "ok"; readonly release: SiteReleaseRecord; readonly generation: number }
> {
  const outcome = await tx.site.createRelease({
    baseGeneration: input.baseGeneration,
    manifest: input.manifest as unknown as Record<string, unknown>,
    digest: input.digest,
    effectiveAt: null,
    mode: "active",
    routes: input.manifest.routes,
    dependencies: input.manifest.dependencies,
    at: input.at,
  });
  if (outcome.status === "stale_generation") {
    return { status: "stale_generation", currentGeneration: outcome.currentGeneration };
  }
  const release = outcome.release;
  await recordReleaseAssetUsages(tx, release.id, input.manifest, input.at);
  const generation = release.generation ?? input.baseGeneration + 1;
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "site.published",
    targetKey: `site_release:${release.id}`,
    outcome: "success",
    change: {
      releaseId: release.id,
      generation,
      baseReleaseId: release.baseReleaseId,
      digest: release.digest,
      pageCount: input.manifest.pages.length,
      routeCount: input.manifest.routes.length,
      assetCount: input.manifest.assets.length,
      dependencyCount: input.manifest.dependencies.length,
      ...input.auditExtra,
    },
    trace: input.traceId,
    at: input.at,
  });
  await tx.outbox.append({
    aggregateType: "site",
    aggregateId: "live",
    streamSequence: generation,
    eventType: "site.published",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { releaseId: release.id, generation },
    availableAt: input.at,
  });
  await tx.jobs.enqueue({
    kind: "search.reindex",
    dedupeKey: `search.reindex:public:site:${release.id}`,
    dueAt: input.at,
    payload: { audience: "public", reason: input.searchReason },
    trace: input.traceId,
    now: input.at,
  });
  await evaluateSetupCompletion(tx, {
    appUrl: input.appUrl,
    at: input.at,
    traceId: input.traceId,
    actorKey: input.actorKey,
    releaseId: release.id,
  });
  return { status: "ok", release, generation };
}

export async function cancelPendingCmsExpirationSchedules(
  tx: UnitOfWorkContext,
  input: {
    pageKey: string;
    locale: string;
    at: number;
    traceId: string;
    actorKey: string;
    reason: string;
  },
): Promise<number> {
  const schedules = (await tx.site.listSchedules()).filter(
    (schedule) =>
      schedule.state === "scheduled" &&
      schedule.action === "expire" &&
      schedule.scope === "page" &&
      schedule.pageKey === input.pageKey &&
      schedule.locale === input.locale,
  );
  for (const schedule of schedules) {
    const cancelled = await tx.site.cancelSchedule({ id: schedule.id, at: input.at });
    if (!cancelled) continue;
    if (cancelled.releaseId) {
      await tx.site.markReleaseFailed({
        releaseId: cancelled.releaseId,
        failureCode: "publication_replaced",
        failureDetail: { scheduleId: cancelled.id, reason: input.reason },
        at: input.at,
      });
    }
    const job = await tx.jobs.getByDedupeKey(`site.schedule:${cancelled.id}`);
    if (job && (job.state === "pending" || job.state === "leased" || job.state === "failed")) {
      await tx.jobs.cancel({ jobId: job.id, at: input.at });
    }
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "site.schedule_cancelled",
      targetKey: `site_schedule:${cancelled.id}`,
      outcome: "success",
      change: {
        scheduleId: cancelled.id,
        action: cancelled.action,
        scope: cancelled.scope,
        pageKey: cancelled.pageKey,
        locale: cancelled.locale,
        releaseId: cancelled.releaseId,
        jobId: job?.id ?? null,
        reason: input.reason,
      },
      trace: input.traceId,
      at: input.at,
    });
  }
  return schedules.length;
}
