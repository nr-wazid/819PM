import { DOCUMENT_CONTENT_TYPES } from "./documents";
import {
  MEDIA_UPLOAD_TYPES,
  type MediaUploadContentType,
  mediaContentTypeExtension,
} from "./media";

export const UPLOAD_POLICY_CLASSES = [
  "media_public",
  "media_restricted",
  "document_private",
] as const;
export type UploadPolicyClass = (typeof UPLOAD_POLICY_CLASSES)[number];
export type MediaVisibilityValue = "public" | "restricted";

export const UPLOAD_QUARANTINE_NAMESPACE = "quarantine";

export const UPLOAD_POLICY_ALLOWED_TYPES: Readonly<Record<UploadPolicyClass, readonly string[]>> = {
  media_public: MEDIA_UPLOAD_TYPES,
  media_restricted: MEDIA_UPLOAD_TYPES,
  document_private: DOCUMENT_CONTENT_TYPES,
};

export const UPLOAD_POLICY_NAMESPACES: Readonly<Record<UploadPolicyClass, string>> = {
  media_public: "media/public",
  media_restricted: "media/restricted",
  document_private: "documents",
};

export const EXECUTABLE_STORAGE_EXTENSIONS = [
  "html",
  "htm",
  "xhtml",
  "shtml",
  "svg",
  "js",
  "mjs",
  "cjs",
  "xml",
  "xsl",
  "swf",
  "wasm",
  "exe",
  "dll",
  "com",
  "bat",
  "cmd",
  "ps1",
  "sh",
  "bash",
  "zsh",
  "php",
  "phtml",
  "jsp",
  "jspx",
  "asp",
  "aspx",
  "cgi",
  "pl",
  "py",
  "rb",
  "jar",
  "msi",
  "scr",
  "vbs",
  "hta",
] as const;

export type UploadPolicyDenialReason = "content_type_not_allowed" | "empty_file" | "file_too_large";

export type UploadPolicyDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: UploadPolicyDenialReason };

export function uploadPolicyForMediaVisibility(
  visibility: MediaVisibilityValue,
): UploadPolicyClass {
  return visibility === "public" ? "media_public" : "media_restricted";
}

export function uploadPolicyForDocument(): UploadPolicyClass {
  return "document_private";
}

export function uploadPolicyAllowsContentType(
  policy: UploadPolicyClass,
  contentType: string,
): boolean {
  return UPLOAD_POLICY_ALLOWED_TYPES[policy].includes(contentType);
}

export function isExecutableStorageExtension(extension: string): boolean {
  const normalized = extension.trim().toLowerCase().replace(/^\./, "");
  return (EXECUTABLE_STORAGE_EXTENSIONS as readonly string[]).includes(normalized);
}

export function evaluateUploadPolicy(input: {
  readonly policy: UploadPolicyClass;
  readonly contentType: string;
  readonly declaredSize: number;
  readonly maxBytes: number;
}): UploadPolicyDecision {
  if (!uploadPolicyAllowsContentType(input.policy, input.contentType)) {
    return { allowed: false, reason: "content_type_not_allowed" };
  }
  if (!Number.isSafeInteger(input.declaredSize) || input.declaredSize <= 0) {
    return { allowed: false, reason: "empty_file" };
  }
  if (
    !Number.isSafeInteger(input.maxBytes) ||
    input.maxBytes <= 0 ||
    input.declaredSize > input.maxBytes
  ) {
    return { allowed: false, reason: "file_too_large" };
  }
  return { allowed: true };
}

function isSafeSegment(value: string): boolean {
  if (value.length === 0 || value.length > 128) return false;
  if (value === "." || value === ".." || value.includes("..")) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

function assertSafeSegment(value: string, field: string): string {
  if (!isSafeSegment(value)) throw new Error(`Invalid ${field} for upload storage`);
  return value;
}

function assertDigest(digest: string): string {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error("Invalid upload digest");
  return digest;
}

function isMediaPolicy(policy: UploadPolicyClass): boolean {
  return policy === "media_public" || policy === "media_restricted";
}

function recipeSegment(recipe: string): string {
  const segment = recipe
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (segment.length === 0 || segment.length > 80) {
    throw new Error("Invalid media variant recipe");
  }
  return segment;
}

export function quarantineObjectKey(uploadId: string): string {
  return `${UPLOAD_QUARANTINE_NAMESPACE}/${assertSafeSegment(uploadId, "uploadId")}`;
}

export function mediaOriginalObjectKey(input: {
  readonly policy: UploadPolicyClass;
  readonly digest: string;
  readonly contentType: MediaUploadContentType;
}): string {
  if (!isMediaPolicy(input.policy)) throw new Error("Media policy required for media storage");
  if (!(MEDIA_UPLOAD_TYPES as readonly string[]).includes(input.contentType)) {
    throw new Error("Unsupported media content type");
  }
  const extension = mediaContentTypeExtension(input.contentType);
  if (isExecutableStorageExtension(extension)) {
    throw new Error("Executable extensions cannot be stored in media storage");
  }
  return `${UPLOAD_POLICY_NAMESPACES[input.policy]}/original/${assertDigest(input.digest)}.${extension}`;
}

export function mediaVariantObjectKey(input: {
  readonly policy: UploadPolicyClass;
  readonly recipe: string;
  readonly digest: string;
}): string {
  if (!isMediaPolicy(input.policy)) throw new Error("Media policy required for media storage");
  if (isExecutableStorageExtension("webp")) {
    throw new Error("Executable extensions cannot be stored in media storage");
  }
  return `${UPLOAD_POLICY_NAMESPACES[input.policy]}/variants/${recipeSegment(input.recipe)}/${assertDigest(input.digest)}.webp`;
}

export function documentObjectKey(versionId: string, digest: string): string {
  return `${UPLOAD_POLICY_NAMESPACES.document_private}/${assertSafeSegment(versionId, "versionId")}/${assertDigest(digest)}`;
}

export function isQuarantineObjectKey(key: string): boolean {
  const parts = key.split("/");
  return (
    parts.length === 2 && parts[0] === UPLOAD_QUARANTINE_NAMESPACE && isSafeSegment(parts[1] ?? "")
  );
}

export function isSafeUploadObjectKey(policy: UploadPolicyClass, key: string): boolean {
  if (key.length === 0 || key.length > 512) return false;
  if (key.startsWith("/") || key.includes("\\") || key.includes("..")) return false;
  const parts = key.split("/");
  if (parts.some((part) => !isSafeSegment(part))) return false;
  const namespace = UPLOAD_POLICY_NAMESPACES[policy];
  if (!key.startsWith(`${namespace}/`)) return false;
  const finalSegment = parts[parts.length - 1] ?? "";
  const dot = finalSegment.lastIndexOf(".");
  if (dot >= 0 && isExecutableStorageExtension(finalSegment.slice(dot + 1))) return false;
  if (isMediaPolicy(policy)) {
    return key.includes("/original/") || key.includes("/variants/");
  }
  return parts.length === 3;
}

export type MediaDeliveryChannel = "public" | "staff";

export function mediaAssetDeliveryAllowed(input: {
  readonly policy: UploadPolicyClass;
  readonly assetState: string;
  readonly assetVisibility: MediaVisibilityValue;
  readonly blobState: string | null | undefined;
  readonly channel: MediaDeliveryChannel;
}): boolean {
  if (!isMediaPolicy(input.policy)) return false;
  if (input.policy !== uploadPolicyForMediaVisibility(input.assetVisibility)) return false;
  if (input.blobState !== "clean") return false;
  if (input.channel === "staff") return true;
  return (
    input.policy === "media_public" &&
    input.assetState === "ready" &&
    input.assetVisibility === "public"
  );
}

export function mediaVariantDeliveryAllowed(input: {
  readonly policy: UploadPolicyClass;
  readonly assetState: string;
  readonly assetVisibility: MediaVisibilityValue;
  readonly versionBlobState: string | null | undefined;
  readonly variantBlobState: string | null | undefined;
  readonly channel: MediaDeliveryChannel;
}): boolean {
  return (
    mediaAssetDeliveryAllowed({
      policy: input.policy,
      assetState: input.assetState,
      assetVisibility: input.assetVisibility,
      blobState: input.versionBlobState,
      channel: input.channel,
    }) &&
    mediaAssetDeliveryAllowed({
      policy: input.policy,
      assetState: input.assetState,
      assetVisibility: input.assetVisibility,
      blobState: input.variantBlobState,
      channel: input.channel,
    })
  );
}

export function publicMediaContentPath(assetId: string, versionId?: string | null): string {
  const base = `/api/v1/public/assets/${encodeURIComponent(assertSafeSegment(assetId, "assetId"))}/content`;
  if (versionId === undefined || versionId === null) return base;
  return `${base}?versionId=${encodeURIComponent(assertSafeSegment(versionId, "versionId"))}`;
}

function publicRecipeSegment(recipe: string): string {
  if (
    recipe.length === 0 ||
    recipe.length > 80 ||
    recipe.includes("/") ||
    recipe.includes("\\") ||
    /\s/.test(recipe)
  ) {
    throw new Error("Invalid media variant recipe");
  }
  return recipe;
}

export function publicMediaVariantPath(
  assetId: string,
  recipe: string,
  versionId?: string | null,
): string {
  const base = `/api/v1/public/assets/${encodeURIComponent(assertSafeSegment(assetId, "assetId"))}/variants/${encodeURIComponent(publicRecipeSegment(recipe))}/content`;
  if (versionId === undefined || versionId === null) return base;
  return `${base}?versionId=${encodeURIComponent(assertSafeSegment(versionId, "versionId"))}`;
}

export interface PublicMediaUrlInput {
  readonly assetId: string;
  readonly assetState: string;
  readonly assetVisibility: MediaVisibilityValue;
  readonly versionBlobState: string | null | undefined;
  readonly variants: readonly {
    readonly recipe: string;
    readonly blobState: string | null | undefined;
  }[];
}

export interface PublicMediaUrls {
  readonly contentPath: string;
  readonly variants: readonly { readonly recipe: string; readonly contentPath: string }[];
}

export function resolvePublicMediaUrls(input: PublicMediaUrlInput): PublicMediaUrls | null {
  const policy = uploadPolicyForMediaVisibility(input.assetVisibility);
  if (
    !mediaAssetDeliveryAllowed({
      policy,
      assetState: input.assetState,
      assetVisibility: input.assetVisibility,
      blobState: input.versionBlobState,
      channel: "public",
    })
  ) {
    return null;
  }
  const variants: { recipe: string; contentPath: string }[] = [];
  for (const variant of input.variants) {
    if (
      mediaAssetDeliveryAllowed({
        policy,
        assetState: input.assetState,
        assetVisibility: input.assetVisibility,
        blobState: variant.blobState,
        channel: "public",
      })
    ) {
      variants.push({
        recipe: variant.recipe,
        contentPath: publicMediaVariantPath(input.assetId, variant.recipe),
      });
    }
  }
  return { contentPath: publicMediaContentPath(input.assetId), variants };
}

export type DocumentDeliveryChannel = "public" | "staff" | "portal";

export function documentVersionDeliveryAllowed(input: {
  readonly policy?: UploadPolicyClass;
  readonly versionState: string;
  readonly channel: DocumentDeliveryChannel;
}): boolean {
  const policy = input.policy ?? uploadPolicyForDocument();
  if (policy !== "document_private") return false;
  if (input.channel === "public") return false;
  return input.versionState !== "quarantined" && input.versionState !== "requested";
}
