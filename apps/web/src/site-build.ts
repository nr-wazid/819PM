import { createHash } from "node:crypto";
import type {
  SiteManifest,
  SiteManifestAsset,
  SiteManifestDependency,
  SiteManifestMenu,
  SiteManifestPage,
} from "@sbp/contracts";
import {
  collectSiteAssetVersionIds,
  normalizeSitePath,
  resolveSiteLayoutChain,
  type SiteRouteInput,
  type StudioTree,
  validateSiteRoutes,
} from "@sbp/core";
import type { UnitOfWorkContext } from "@sbp/database";
import { buildBrandPublicSnapshot } from "./brand-public";
import {
  loadStudioRestrictedContext,
  renderStudioPage,
  resolveSharedTree,
  sharedSectionContentMap,
  validateStudioRestrictedTree,
} from "./studio";

export interface SiteCandidateFailure {
  readonly code: string;
  readonly message: string;
  readonly detail?: Record<string, unknown>;
}

export type SiteCandidateResult =
  | { readonly ok: true; readonly manifest: SiteManifest; readonly digest: string }
  | { readonly ok: false; readonly failure: SiteCandidateFailure };

export function digestManifest(manifest: SiteManifest): string {
  return createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
}

export function sortManifest(manifest: SiteManifest): SiteManifest {
  return {
    pages: [...manifest.pages].sort((a, b) =>
      `${a.locale}:${a.pageKey}`.localeCompare(`${b.locale}:${b.pageKey}`),
    ),
    menus: [...manifest.menus].sort((a, b) =>
      `${a.locale}:${a.menuKey}`.localeCompare(`${b.locale}:${b.menuKey}`),
    ),
    routes: [...manifest.routes].sort((a, b) =>
      `${a.locale}:${a.path}`.localeCompare(`${b.locale}:${b.path}`),
    ),
    assets: [...manifest.assets].sort((a, b) => a.assetVersionId.localeCompare(b.assetVersionId)),
    dependencies: [...manifest.dependencies].sort((a, b) =>
      `${a.sourceKey}|${a.consumer}`.localeCompare(`${b.sourceKey}|${b.consumer}`),
    ),
    brand: manifest.brand,
  };
}

export async function buildSiteCandidate(
  tx: UnitOfWorkContext,
  input: {
    revisionIds: readonly string[];
    liveManifest: SiteManifest | null;
    allowUnreleased?: boolean;
    redirects?: readonly {
      readonly locale: string;
      readonly from: string;
      readonly to: string;
    }[];
  },
): Promise<SiteCandidateResult> {
  const live = input.liveManifest;
  let pages: SiteManifestPage[] = live ? [...live.pages] : [];
  let menus: SiteManifestMenu[] = live ? [...live.menus] : [];
  let assets: SiteManifestAsset[] = live ? [...live.assets] : [];
  const dependencies: SiteManifestDependency[] = live ? [...live.dependencies] : [];
  let sharedSections: Awaited<ReturnType<typeof sharedSectionContentMap>> | null = null;
  const loadSharedSections = async () => {
    if (!sharedSections) {
      sharedSections = await sharedSectionContentMap(tx);
    }
    return sharedSections;
  };
  let studioRestricted: Awaited<ReturnType<typeof loadStudioRestrictedContext>> | null = null;
  const loadRestrictedContext = async () => {
    if (!studioRestricted) {
      studioRestricted = await loadStudioRestrictedContext(tx);
    }
    return studioRestricted;
  };

  let failure: SiteCandidateFailure | null = null;
  const addDependency = (sourceKey: string, consumer: string) => {
    if (
      !dependencies.some((entry) => entry.sourceKey === sourceKey && entry.consumer === consumer)
    ) {
      dependencies.push({ sourceKey, consumer });
    }
  };
  const removeDependencies = (
    predicate: (dependency: (typeof dependencies)[number]) => boolean,
  ) => {
    for (let index = dependencies.length - 1; index >= 0; index -= 1) {
      const dependency = dependencies[index];
      if (dependency && predicate(dependency)) dependencies.splice(index, 1);
    }
  };

  for (const revisionId of input.revisionIds) {
    if (failure) break;
    const designRevision = await tx.studio.getRevision(revisionId);
    if (designRevision) {
      if (designRevision.status !== "released" && !input.allowUnreleased) {
        failure = {
          code: "revision_not_released",
          message: `Design revision ${revisionId} must be released before site publication.`,
          detail: { revisionId },
        };
        break;
      }
      const design = await tx.studio.getDesign(designRevision.designId);
      if (!design) {
        failure = {
          code: "dependency_missing",
          message: `Design for revision ${revisionId} is missing.`,
          detail: { revisionId },
        };
        break;
      }
      const pageConfig = (await tx.site.getPage(design.pageKey)) ?? {
        key: design.pageKey,
        access: "public" as const,
        layoutKey: "default",
        passwordHash: null,
      };
      const layouts = resolveSiteLayoutChain(pageConfig.layoutKey);
      if (!layouts) {
        failure = {
          code: "layout_unresolved",
          message: `Layout ${pageConfig.layoutKey} for page ${design.pageKey} does not resolve.`,
          detail: { revisionId, pageKey: design.pageKey, layoutKey: pageConfig.layoutKey },
        };
        break;
      }
      const source = await tx.localization.getSource(design.pageKey);
      const localPath = await tx.localization.getLocalPathForSubject(design.pageKey, design.locale);
      if (!source || !localPath) {
        failure = {
          code: "path_unresolved",
          message: `No localized path exists for page ${design.pageKey} in locale ${design.locale}.`,
          detail: { revisionId, pageKey: design.pageKey, locale: design.locale },
        };
        break;
      }
      const path = normalizeSitePath(localPath.path);
      if (path === null) {
        failure = {
          code: "path_unresolved",
          message: `Localized path ${localPath.path} is invalid after normalization.`,
          detail: { revisionId, pageKey: design.pageKey, locale: design.locale },
        };
        break;
      }
      const consumer = `page:${design.pageKey}:${design.locale}`;
      removeDependencies((dependency) => dependency.consumer === consumer);
      addDependency(`design_revision:${designRevision.id}`, consumer);
      addDependency(`layout:${pageConfig.layoutKey}`, consumer);
      addDependency(`local_path:${design.locale}:${path}`, consumer);
      const { sections, revisions } = await loadSharedSections();
      const resolvedTree = resolveSharedTree(designRevision.tree, sections, revisions);
      const restrictedContext = await loadRestrictedContext();
      const restrictedIssues = validateStudioRestrictedTree(
        resolvedTree as unknown as StudioTree,
        restrictedContext,
      );
      if (restrictedIssues.length > 0) {
        const first = restrictedIssues[0];
        failure = {
          code: "restricted_content_invalid",
          message:
            `Design revision ${revisionId} contains invalid restricted content: ${first?.code ?? "issue"} at node ${first?.nodeId ?? "unknown"}: ${first?.message ?? "Invalid restricted content"}`.slice(
              0,
              500,
            ),
          detail: {
            revisionId,
            issueCount: restrictedIssues.length,
            firstCode: first?.code ?? null,
            nodeId: first?.nodeId ?? null,
          },
        };
        break;
      }
      const render = renderStudioPage(resolvedTree as unknown as StudioTree, restrictedContext);
      const assetVersionIds = collectSiteAssetVersionIds(resolvedTree);
      const pageAssets: SiteManifestAsset[] = [];
      for (const assetVersionId of assetVersionIds) {
        const version = await tx.media.getVersion(assetVersionId);
        if (!version) {
          failure = {
            code: "asset_render_failed",
            message: `Asset version ${assetVersionId} referenced by ${design.pageKey} is missing.`,
            detail: { revisionId, pageKey: design.pageKey, assetVersionId },
          };
          break;
        }
        const asset = await tx.media.getAsset(version.assetId);
        const blob = await tx.media.getBlob(version.blobId);
        const variants = await tx.media.listVariants(version.id);
        if (
          !asset ||
          asset.state !== "ready" ||
          !blob ||
          blob.state !== "clean" ||
          variants.length === 0
        ) {
          failure = {
            code: "asset_render_failed",
            message: `Asset version ${assetVersionId} on ${design.pageKey} is not ready to render.`,
            detail: {
              revisionId,
              pageKey: design.pageKey,
              assetVersionId,
              assetState: asset?.state ?? "missing",
              blobState: blob?.state ?? "missing",
              variantCount: variants.length,
            },
          };
          break;
        }
        const manifestAsset: SiteManifestAsset = {
          assetVersionId,
          assetId: asset.id,
          digest: version.digest,
          blobKey: blob.blobKey,
          size: blob.size,
          contentType: blob.contentType as SiteManifestAsset["contentType"],
          width: blob.width,
          height: blob.height,
          variants: variants.map((variant) => ({
            recipe: variant.recipe,
            blobKey: variant.blobKey,
            digest: variant.digest,
            size: variant.size,
            contentType: variant.contentType as SiteManifestAsset["contentType"],
            width: variant.width,
            height: variant.height,
          })),
        };
        pageAssets.push(manifestAsset);
        addDependency(`asset:${assetVersionId}`, consumer);
      }
      if (failure) break;
      for (const pageAsset of pageAssets) {
        assets = assets.filter((entry) => entry.assetVersionId !== pageAsset.assetVersionId);
        assets.push(pageAsset);
      }
      pages = pages.filter(
        (page) => !(page.pageKey === design.pageKey && page.locale === design.locale),
      );
      pages.push({
        pageKey: design.pageKey,
        locale: design.locale,
        path,
        designRevisionId: designRevision.id,
        access: pageConfig.access,
        layoutKey: pageConfig.layoutKey,
        layouts,
        passwordHash: pageConfig.passwordHash ?? null,
        tree: resolvedTree as SiteManifestPage["tree"],
        render,
      });
      continue;
    }
    const menuRevision = await tx.navigation.getRevision(revisionId);
    if (menuRevision) {
      if (menuRevision.status !== "published" && !input.allowUnreleased) {
        failure = {
          code: "menu_not_published",
          message: `Menu revision ${revisionId} must be published before site publication.`,
          detail: { revisionId },
        };
        break;
      }
      if (menuRevision.unresolved.length > 0 && !input.allowUnreleased) {
        failure = {
          code: "menu_unresolved",
          message: `Menu revision ${revisionId} has unresolved targets.`,
          detail: { revisionId, unresolved: menuRevision.unresolved.length },
        };
        break;
      }
      const menu = await tx.navigation.getMenu(menuRevision.menuId);
      if (!menu) {
        failure = {
          code: "dependency_missing",
          message: `Menu for revision ${revisionId} is missing.`,
          detail: { revisionId },
        };
        break;
      }
      const targets = await tx.navigation.listTargets(menuRevision.id);
      const menuConsumer = `menu:${menu.key}:${menu.locale}`;
      removeDependencies((dependency) => dependency.consumer === menuConsumer);
      menus = menus.filter(
        (entry) => !(entry.menuKey === menu.key && entry.locale === menu.locale),
      );
      menus.push({
        menuKey: menu.key,
        locale: menu.locale,
        revisionId: menuRevision.id,
        layout: menuRevision.layout,
        tree: menuRevision.tree as SiteManifestMenu["tree"],
        targets: targets.map((target) => ({
          nodeId: target.nodeId,
          subject: target.subject,
          kind: target.kind,
          destination: target.destination,
        })),
      });
      addDependency(`menu_revision:${menuRevision.id}`, `menu:${menu.key}:${menu.locale}`);
      continue;
    }
    failure = {
      code: "dependency_missing",
      message: `Revision ${revisionId} was not found.`,
      detail: { revisionId },
    };
    break;
  }

  if (failure) return { ok: false, failure };

  const referencedAssets = new Set<string>();
  for (const page of pages) {
    for (const assetVersionId of collectSiteAssetVersionIds(page.tree)) {
      referencedAssets.add(assetVersionId);
    }
  }
  assets = assets.filter((asset) => referencedAssets.has(asset.assetVersionId));

  // Re-resolve menu subject targets against current M08 localized paths so page
  // renames and both header/footer menus converge in the same immutable release.
  removeDependencies(
    (dependency) =>
      dependency.consumer.startsWith("menu:") && dependency.sourceKey.startsWith("local_path:"),
  );
  const resolvedMenus: SiteManifestMenu[] = [];
  for (const menu of menus) {
    const resolvedTargets: SiteManifestMenu["targets"][number][] = [];
    for (const target of menu.targets) {
      if (target.kind !== "subject") {
        resolvedTargets.push({ ...target });
        continue;
      }
      const subject = target.subject.startsWith("subject:")
        ? target.subject.slice("subject:".length)
        : target.subject;
      const pathRecord = await tx.localization.getLocalPathForSubject(subject, menu.locale);
      const normalizedPath = pathRecord ? normalizeSitePath(pathRecord.path) : null;
      if (normalizedPath === null) {
        failure = {
          code: "menu_target_unresolved",
          message: `Menu ${menu.menuKey} (${menu.locale}) target ${subject} has no localized path.`,
          detail: {
            menuKey: menu.menuKey,
            locale: menu.locale,
            nodeId: target.nodeId,
            subject,
          },
        };
        break;
      }
      resolvedTargets.push({ ...target, destination: normalizedPath });
      addDependency(
        `local_path:${menu.locale}:${normalizedPath}`,
        `menu:${menu.menuKey}:${menu.locale}`,
      );
    }
    if (failure) break;
    resolvedMenus.push({ ...menu, targets: resolvedTargets });
  }
  if (failure) return { ok: false, failure };
  menus = resolvedMenus;

  const routeInputs: SiteRouteInput[] = pages.map((page) => ({
    locale: page.locale,
    path: page.path,
    kind: "page" as const,
    targetKey: `page:${page.pageKey}`,
  }));
  for (const redirect of input.redirects ?? []) {
    routeInputs.push({
      locale: redirect.locale,
      path: redirect.from,
      kind: "redirect" as const,
      targetKey: redirect.to,
    });
  }
  const routeValidation = validateSiteRoutes(routeInputs);
  if (!routeValidation.ok) {
    const first = routeValidation.issues[0];
    return {
      ok: false,
      failure: {
        code: first?.code ?? "route_conflict",
        message: first?.message ?? "Site routes failed validation.",
        detail: { issues: routeValidation.issues as unknown as Record<string, unknown>[] },
      },
    };
  }
  const publishedBrandRevision = await tx.brand.getPublishedRevision();
  const brand = await buildBrandPublicSnapshot(tx, publishedBrandRevision);
  removeDependencies(
    (dependency) =>
      dependency.consumer === "brand" && dependency.sourceKey.startsWith("brand_revision:"),
  );
  if (publishedBrandRevision) {
    addDependency(`brand_revision:${publishedBrandRevision.id}`, "brand");
  }
  const sorted = sortManifest({
    pages,
    menus,
    routes: [...routeValidation.routes],
    assets,
    dependencies,
    brand,
  });
  return { ok: true, manifest: sorted, digest: digestManifest(sorted) };
}
