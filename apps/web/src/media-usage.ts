import type { SiteManifest } from "@sbp/contracts";
import { collectSiteAssetVersionIds } from "@sbp/core";
import type { UnitOfWorkContext } from "@sbp/database";

export async function recordReleaseAssetUsages(
  tx: UnitOfWorkContext,
  releaseId: string,
  manifest: SiteManifest,
  at: number,
): Promise<void> {
  const usages: Array<{ versionId: string; consumer: string }> = [];
  const seen = new Set<string>();
  const add = (versionId: string, consumer: string) => {
    const key = `${versionId}\u0000${consumer}`;
    if (seen.has(key)) return;
    seen.add(key);
    usages.push({ versionId, consumer });
  };
  for (const page of manifest.pages) {
    const consumer = `site_release:${releaseId}:page:${page.pageKey}:${page.locale}`;
    for (const versionId of collectSiteAssetVersionIds(page.tree)) {
      add(versionId, consumer);
    }
  }
  if (manifest.brand?.logo) {
    add(manifest.brand.logo.versionId, `site_release:${releaseId}:brand:logo`);
  }
  for (const font of manifest.brand?.fonts ?? []) {
    add(font.assetVersionId, `site_release:${releaseId}:brand:font:${font.id}`);
  }
  for (const icon of manifest.brand?.icons ?? []) {
    add(icon.assetVersionId, `site_release:${releaseId}:brand:icon:${icon.key}`);
  }
  for (const usage of usages) {
    await tx.media.recordAssetUsage({
      versionId: usage.versionId,
      consumer: usage.consumer,
      at,
    });
  }
}
