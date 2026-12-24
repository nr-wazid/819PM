import { describe, expect, it } from "vitest";
import {
  documentObjectKey,
  documentVersionDeliveryAllowed,
  evaluateUploadPolicy,
  isExecutableStorageExtension,
  isQuarantineObjectKey,
  isSafeUploadObjectKey,
  mediaAssetDeliveryAllowed,
  mediaOriginalObjectKey,
  mediaVariantDeliveryAllowed,
  mediaVariantObjectKey,
  publicMediaContentPath,
  publicMediaVariantPath,
  quarantineObjectKey,
  resolvePublicMediaUrls,
  UPLOAD_POLICY_ALLOWED_TYPES,
  uploadPolicyAllowsContentType,
  uploadPolicyForDocument,
  uploadPolicyForMediaVisibility,
} from "../src/index";

const DIGEST = "a".repeat(64);
const OTHER_DIGEST = "b".repeat(64);

describe("M53.C upload policy", () => {
  it("separates media and private document upload classes with explicit allowlists", () => {
    expect(uploadPolicyForMediaVisibility("public")).toBe("media_public");
    expect(uploadPolicyForMediaVisibility("restricted")).toBe("media_restricted");
    expect(uploadPolicyForDocument()).toBe("document_private");
    expect(UPLOAD_POLICY_ALLOWED_TYPES.media_public).toContain("image/png");
    expect(UPLOAD_POLICY_ALLOWED_TYPES.media_public).toContain("application/zip");
    expect(UPLOAD_POLICY_ALLOWED_TYPES.document_private).toEqual([
      "application/pdf",
      "image/jpeg",
      "image/png",
      "text/plain",
    ]);
    expect(uploadPolicyAllowsContentType("media_public", "text/html")).toBe(false);
    expect(uploadPolicyAllowsContentType("media_public", "image/svg+xml")).toBe(false);
    expect(uploadPolicyAllowsContentType("document_private", "application/zip")).toBe(false);
    expect(uploadPolicyAllowsContentType("document_private", "text/html")).toBe(false);
    expect(isExecutableStorageExtension("html")).toBe(true);
    expect(isExecutableStorageExtension(".SVG")).toBe(true);
    expect(isExecutableStorageExtension("webp")).toBe(false);
    expect(isExecutableStorageExtension("pdf")).toBe(false);
  });

  it("evaluates allowlist, empty and configured size limit decisions", () => {
    expect(
      evaluateUploadPolicy({
        policy: "media_public",
        contentType: "image/png",
        declaredSize: 100,
        maxBytes: 100,
      }),
    ).toEqual({ allowed: true });
    expect(
      evaluateUploadPolicy({
        policy: "media_public",
        contentType: "text/html",
        declaredSize: 10,
        maxBytes: 100,
      }),
    ).toEqual({ allowed: false, reason: "content_type_not_allowed" });
    expect(
      evaluateUploadPolicy({
        policy: "media_public",
        contentType: "image/png",
        declaredSize: 0,
        maxBytes: 100,
      }),
    ).toEqual({ allowed: false, reason: "empty_file" });
    expect(
      evaluateUploadPolicy({
        policy: "media_public",
        contentType: "image/png",
        declaredSize: 101,
        maxBytes: 100,
      }),
    ).toEqual({ allowed: false, reason: "file_too_large" });
    expect(
      evaluateUploadPolicy({
        policy: "document_private",
        contentType: "application/pdf",
        declaredSize: 50,
        maxBytes: 100,
      }),
    ).toEqual({ allowed: true });
    expect(
      evaluateUploadPolicy({
        policy: "document_private",
        contentType: "application/pdf",
        declaredSize: 101,
        maxBytes: 100,
      }),
    ).toEqual({ allowed: false, reason: "file_too_large" });
  });

  it("derives content-addressed, namespace-isolated and non-executable storage keys", () => {
    expect(quarantineObjectKey("upload-123")).toBe("quarantine/upload-123");
    expect(isQuarantineObjectKey("quarantine/upload-123")).toBe(true);
    expect(isQuarantineObjectKey("quarantine/../secret")).toBe(false);
    expect(isQuarantineObjectKey("media/public/original/file.png")).toBe(false);

    const publicOriginal = mediaOriginalObjectKey({
      policy: "media_public",
      digest: DIGEST,
      contentType: "image/png",
    });
    const restrictedOriginal = mediaOriginalObjectKey({
      policy: "media_restricted",
      digest: DIGEST,
      contentType: "image/png",
    });
    expect(publicOriginal).toBe(`media/public/original/${DIGEST}.png`);
    expect(restrictedOriginal).toBe(`media/restricted/original/${DIGEST}.png`);
    const variant = mediaVariantObjectKey({
      policy: "media_public",
      recipe: "thumb:256:webp:80",
      digest: OTHER_DIGEST,
    });
    expect(variant).toBe(`media/public/variants/thumb-256-webp-80/${OTHER_DIGEST}.webp`);
    const documentKey = documentObjectKey("version-1", DIGEST);
    expect(documentKey).toBe(`documents/version-1/${DIGEST}`);
    expect(isSafeUploadObjectKey("media_public", publicOriginal)).toBe(true);
    expect(isSafeUploadObjectKey("media_restricted", publicOriginal)).toBe(false);
    expect(isSafeUploadObjectKey("media_public", variant)).toBe(true);
    expect(isSafeUploadObjectKey("document_private", documentKey)).toBe(true);
    expect(isSafeUploadObjectKey("document_private", "documents/a/evil.html")).toBe(false);
    expect(isSafeUploadObjectKey("media_public", `media/public/original/${DIGEST}.html`)).toBe(
      false,
    );
    expect(isSafeUploadObjectKey("media_public", "../media/public/original/a.png")).toBe(false);
    expect(() => quarantineObjectKey("../escape")).toThrow();
    expect(() => documentObjectKey("bad/id", DIGEST)).toThrow();
    expect(() => documentObjectKey("version-1", "not-a-digest")).toThrow();
    expect(() =>
      mediaOriginalObjectKey({
        policy: "document_private",
        digest: DIGEST,
        contentType: "image/png",
      }),
    ).toThrow();
  });

  it("denies public and staff delivery for quarantined media and allows only clean visibility-matched content", () => {
    expect(
      mediaAssetDeliveryAllowed({
        policy: "media_public",
        assetState: "ready",
        assetVisibility: "public",
        blobState: "quarantined",
        channel: "public",
      }),
    ).toBe(false);
    expect(
      mediaAssetDeliveryAllowed({
        policy: "media_public",
        assetState: "processing",
        assetVisibility: "public",
        blobState: "clean",
        channel: "public",
      }),
    ).toBe(false);
    expect(
      mediaAssetDeliveryAllowed({
        policy: "media_restricted",
        assetState: "ready",
        assetVisibility: "restricted",
        blobState: "clean",
        channel: "public",
      }),
    ).toBe(false);
    expect(
      mediaAssetDeliveryAllowed({
        policy: "media_public",
        assetState: "ready",
        assetVisibility: "public",
        blobState: "clean",
        channel: "public",
      }),
    ).toBe(true);
    expect(
      mediaAssetDeliveryAllowed({
        policy: "media_restricted",
        assetState: "ready",
        assetVisibility: "restricted",
        blobState: "clean",
        channel: "staff",
      }),
    ).toBe(true);
    expect(
      mediaAssetDeliveryAllowed({
        policy: "media_restricted",
        assetState: "processing",
        assetVisibility: "restricted",
        blobState: "quarantined",
        channel: "staff",
      }),
    ).toBe(false);
    expect(
      mediaVariantDeliveryAllowed({
        policy: "media_public",
        assetState: "ready",
        assetVisibility: "public",
        versionBlobState: "quarantined",
        variantBlobState: "clean",
        channel: "public",
      }),
    ).toBe(false);
    expect(
      mediaVariantDeliveryAllowed({
        policy: "media_public",
        assetState: "ready",
        assetVisibility: "public",
        versionBlobState: "clean",
        variantBlobState: "clean",
        channel: "public",
      }),
    ).toBe(true);
  });

  it("centres public URLs and previews on clean delivered assets only", () => {
    expect(publicMediaContentPath("asset-1")).toBe("/api/v1/public/assets/asset-1/content");
    expect(publicMediaContentPath("asset-1", "v1")).toBe(
      "/api/v1/public/assets/asset-1/content?versionId=v1",
    );
    expect(publicMediaVariantPath("asset-1", "thumb:256:webp:80")).toBe(
      "/api/v1/public/assets/asset-1/variants/thumb%3A256%3Awebp%3A80/content",
    );
    expect(publicMediaVariantPath("asset-1", "thumb:256:webp:80", "v1")).toBe(
      "/api/v1/public/assets/asset-1/variants/thumb%3A256%3Awebp%3A80/content?versionId=v1",
    );
    expect(
      resolvePublicMediaUrls({
        assetId: "asset-1",
        assetState: "ready",
        assetVisibility: "public",
        versionBlobState: "quarantined",
        variants: [{ recipe: "thumb:256:webp:80", blobState: "clean" }],
      }),
    ).toBeNull();
    expect(
      resolvePublicMediaUrls({
        assetId: "asset-1",
        assetState: "processing",
        assetVisibility: "public",
        versionBlobState: "clean",
        variants: [],
      }),
    ).toBeNull();
    expect(
      resolvePublicMediaUrls({
        assetId: "asset-1",
        assetState: "ready",
        assetVisibility: "restricted",
        versionBlobState: "clean",
        variants: [],
      }),
    ).toBeNull();
    expect(
      resolvePublicMediaUrls({
        assetId: "asset-1",
        assetState: "ready",
        assetVisibility: "public",
        versionBlobState: "clean",
        variants: [
          { recipe: "thumb:256:webp:80", blobState: "clean" },
          { recipe: "responsive:320:webp:80", blobState: "quarantined" },
        ],
      }),
    ).toEqual({
      contentPath: "/api/v1/public/assets/asset-1/content",
      variants: [
        {
          recipe: "thumb:256:webp:80",
          contentPath: "/api/v1/public/assets/asset-1/variants/thumb%3A256%3Awebp%3A80/content",
        },
      ],
    });
  });

  it("never gives quarantined or public private documents a delivery or preview path", () => {
    expect(documentVersionDeliveryAllowed({ versionState: "quarantined", channel: "staff" })).toBe(
      false,
    );
    expect(documentVersionDeliveryAllowed({ versionState: "quarantined", channel: "portal" })).toBe(
      false,
    );
    expect(documentVersionDeliveryAllowed({ versionState: "quarantined", channel: "public" })).toBe(
      false,
    );
    expect(
      documentVersionDeliveryAllowed({ versionState: "ready_for_review", channel: "staff" }),
    ).toBe(true);
    expect(documentVersionDeliveryAllowed({ versionState: "accepted", channel: "portal" })).toBe(
      true,
    );
    expect(
      documentVersionDeliveryAllowed({ versionState: "needs_changes", channel: "staff" }),
    ).toBe(true);
    expect(
      documentVersionDeliveryAllowed({ versionState: "ready_for_review", channel: "public" }),
    ).toBe(false);
    expect(
      documentVersionDeliveryAllowed({
        policy: "media_public",
        versionState: "accepted",
        channel: "portal",
      }),
    ).toBe(false);
  });
});
