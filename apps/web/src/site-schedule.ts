import type { SiteManifest, SiteManifestPage } from "@sbp/contracts";
import { collectSiteAssetVersionIds, type SiteRouteInput, validateSiteRoutes } from "@sbp/core";
import { digestManifest, sortManifest } from "./site-build";

export type SiteRemovalManifestResult =
  | { readonly ok: true; readonly manifest: SiteManifest; readonly digest: string }
  | { readonly ok: false; readonly code: string; readonly message: string };

export function buildSiteRemovalManifest(
  liveManifest: SiteManifest,
  input: {
    scope: "page" | "site";
    pageKey?: string;
    locale?: string;
  },
): SiteRemovalManifestResult {
  if (input.scope === "site") {
    const empty = sortManifest({
      pages: [],
      menus: [],
      routes: [],
      assets: [],
      dependencies: [],
      brand: liveManifest.brand,
    });
    return { ok: true, manifest: empty, digest: digestManifest(empty) };
  }
  const pageKey = input.pageKey;
  if (!pageKey) {
    return { ok: false, code: "target_missing", message: "Page scope requires a pageKey." };
  }
  const removedPages = liveManifest.pages.filter(
    (page) =>
      page.pageKey === pageKey && (input.locale === undefined || page.locale === input.locale),
  );
  if (removedPages.length === 0) {
    return {
      ok: false,
      code: "target_missing",
      message: `No live page matches ${pageKey}${input.locale ? ` in locale ${input.locale}` : ""}.`,
    };
  }
  const removedKeys = new Set(removedPages.map((page) => `${page.locale}:${page.path}`));
  const remainingPages = liveManifest.pages.filter(
    (page) => !removedKeys.has(`${page.locale}:${page.path}`),
  );
  const routeInputs: SiteRouteInput[] = remainingPages.map((page) => ({
    locale: page.locale,
    path: page.path,
    kind: "page" as const,
    targetKey: `page:${page.pageKey}`,
  }));
  for (const route of liveManifest.routes) {
    if (route.kind === "redirect") {
      routeInputs.push({
        locale: route.locale,
        path: route.path,
        kind: "redirect" as const,
        targetKey: route.targetKey,
      });
    }
  }
  const routeValidation = validateSiteRoutes(routeInputs);
  if (!routeValidation.ok) {
    const first = routeValidation.issues[0];
    return {
      ok: false,
      code: first?.code ?? "route_conflict",
      message: first?.message ?? "Remaining site routes failed validation.",
    };
  }
  const referencedAssets = new Set<string>();
  for (const page of remainingPages) {
    for (const id of collectSiteAssetVersionIds(page.tree)) referencedAssets.add(id);
  }
  const remainingAssets = liveManifest.assets.filter((asset) =>
    referencedAssets.has(asset.assetVersionId),
  );
  const remainingMenus = liveManifest.menus;
  const remainingDependencies = liveManifest.dependencies.filter((dependency) => {
    if (!dependency.consumer.startsWith("page:")) return true;
    const [, consumerKey, consumerLocale] = dependency.consumer.split(":");
    return !(
      consumerKey === pageKey &&
      (input.locale === undefined || consumerLocale === input.locale)
    );
  });
  const manifest = sortManifest({
    pages: remainingPages.map((page) => ({ ...page })),
    menus: remainingMenus.map((menu) => ({ ...menu })),
    routes: routeValidation.routes.map((route) => ({ ...route })),
    assets: remainingAssets.map((asset) => ({ ...asset })),
    dependencies: remainingDependencies.map((dependency) => ({ ...dependency })),
    brand: liveManifest.brand,
  });
  return { ok: true, manifest, digest: digestManifest(manifest) };
}

function pageSignature(page: SiteManifestPage): string {
  return JSON.stringify(page);
}

export function validateScheduledPagePublish(
  liveManifest: SiteManifest | null,
  candidate: SiteManifest,
  input: { scope: "page" | "site"; pageKey?: string; locale?: string },
): string | null {
  if (input.scope === "site") return null;
  const pageKey = input.pageKey;
  if (!pageKey) return "Page scope requires a pageKey.";
  const targetExists = candidate.pages.some(
    (page) =>
      page.pageKey === pageKey && (input.locale === undefined || page.locale === input.locale),
  );
  if (!targetExists) {
    return `Scheduled page publish has no page ${pageKey}${input.locale ? ` in locale ${input.locale}` : ""}.`;
  }
  const liveByKey = new Map(
    (liveManifest?.pages ?? []).map((page) => [`${page.locale}:${page.pageKey}`, page]),
  );
  for (const page of candidate.pages) {
    const existing = liveByKey.get(`${page.locale}:${page.pageKey}`);
    if (existing && pageSignature(existing) === pageSignature(page)) continue;
    if (page.pageKey !== pageKey) {
      return `Scheduled page publish cannot change page ${page.pageKey}.`;
    }
    if (input.locale !== undefined && page.locale !== input.locale) {
      return `Scheduled page publish cannot change locale ${page.locale}.`;
    }
  }
  return null;
}
