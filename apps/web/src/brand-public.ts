import {
  type BrandFontPreview,
  type BrandIconPreview,
  type BrandIssue,
  type BrandPreviewResponse,
  type BrandRevision,
  brandFontFaceSchema,
  brandPreviewResponseSchema,
  brandRevisionSchema,
} from "@sbp/contracts";
import {
  MEDIA_THUMBNAIL_RECIPE,
  mediaAssetDeliveryAllowed,
  uploadPolicyForMediaVisibility,
} from "@sbp/core";
import type {
  BrandIssueRecord,
  BrandRevisionRecord,
  FontFaceRecord,
  UnitOfWorkContext,
} from "@sbp/database";

export const BRAND_FONT_CONTENT_TYPES = new Set(["font/woff2", "font/woff", "font/ttf"]);
export const BRAND_ICON_CONTENT_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export function brandIssueBody(issue: BrandIssueRecord): BrandIssue {
  return {
    code: issue.code,
    severity: issue.severity,
    token: issue.token,
    relatedToken: issue.relatedToken,
    source: [...issue.source],
    fallback: issue.fallback,
    ratio: issue.ratio,
    message: issue.message,
  };
}

export function brandRevisionBody(record: BrandRevisionRecord): BrandRevision {
  return brandRevisionSchema.parse({
    id: record.id,
    parentId: record.parentId,
    tokens: record.tokens,
    resolvedTokens: record.resolvedTokens,
    issues: record.issues.map(brandIssueBody),
    components: record.components,
    logoVersionId: record.logoVersionId,
    state: record.state,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    publishedAt: record.publishedAt,
    revision: record.revision,
  });
}

export async function brandFontFaceBody(tx: UnitOfWorkContext, record: FontFaceRecord) {
  const version = await tx.media.getVersion(record.assetVersionId);
  const asset = version ? await tx.media.getAsset(version.assetId) : null;
  const blob = version ? await tx.media.getBlob(version.blobId) : null;
  const available =
    record.reviewed &&
    record.rightsRef.trim().length > 0 &&
    asset !== null &&
    blob !== null &&
    BRAND_FONT_CONTENT_TYPES.has(blob.contentType) &&
    mediaAssetDeliveryAllowed({
      policy: uploadPolicyForMediaVisibility(asset.visibility),
      assetState: asset.state,
      assetVisibility: asset.visibility,
      blobState: blob.state,
      channel: "public",
    });
  return brandFontFaceSchema.parse({
    id: record.id,
    family: record.family,
    weight: record.weight,
    assetVersionId: record.assetVersionId,
    assetId: version?.assetId ?? record.assetVersionId,
    rightsRef: record.rightsRef,
    reviewed: record.reviewed,
    available,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });
}

export async function brandPreviewExtras(tx: UnitOfWorkContext): Promise<{
  readonly fonts: BrandFontPreview[];
  readonly icons: BrandIconPreview[];
}> {
  const fonts: BrandFontPreview[] = [];
  for (const record of await tx.brand.listFontFaces()) {
    const body = await brandFontFaceBody(tx, record);
    if (!body.available) continue;
    fonts.push({
      id: body.id,
      family: body.family,
      weight: body.weight,
      assetVersionId: body.assetVersionId,
      assetId: body.assetId,
    });
  }
  const icons: BrandIconPreview[] = [];
  for (const record of await tx.brand.listIcons()) {
    const version = await tx.media.getVersion(record.assetVersionId);
    const asset = version ? await tx.media.getAsset(version.assetId) : null;
    const blob = version ? await tx.media.getBlob(version.blobId) : null;
    if (
      !version ||
      !asset ||
      !blob ||
      !BRAND_ICON_CONTENT_TYPES.has(blob.contentType) ||
      !mediaAssetDeliveryAllowed({
        policy: uploadPolicyForMediaVisibility(asset.visibility),
        assetState: asset.state,
        assetVisibility: asset.visibility,
        blobState: blob.state,
        channel: "public",
      })
    ) {
      continue;
    }
    icons.push({
      key: record.key,
      assetVersionId: record.assetVersionId,
      assetId: version.assetId,
      title: asset.title,
      alt: asset.alt,
    });
  }
  return { fonts, icons };
}

export async function buildBrandPublicSnapshot(
  tx: UnitOfWorkContext,
  published: BrandRevisionRecord | null,
): Promise<BrandPreviewResponse | null> {
  if (!published) return null;
  let logo: BrandPreviewResponse["logo"] = null;
  if (published.logoVersionId) {
    const version = await tx.media.getVersion(published.logoVersionId);
    const asset = version ? await tx.media.getAsset(version.assetId) : null;
    const blob = version ? await tx.media.getBlob(version.blobId) : null;
    if (
      version &&
      asset &&
      blob &&
      mediaAssetDeliveryAllowed({
        policy: uploadPolicyForMediaVisibility(asset.visibility),
        assetState: asset.state,
        assetVisibility: asset.visibility,
        blobState: blob.state,
        channel: "public",
      })
    ) {
      logo = {
        versionId: version.id,
        assetId: asset.id,
        title: asset.title,
        alt: asset.alt,
        recipe: MEDIA_THUMBNAIL_RECIPE,
      };
    }
  }
  const extras = await brandPreviewExtras(tx);
  return brandPreviewResponseSchema.parse({
    revision: brandRevisionBody(published),
    logo,
    fonts: extras.fonts,
    icons: extras.icons,
  });
}
