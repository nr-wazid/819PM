import { createHash } from "node:crypto";
import sharp from "sharp";

export const MEDIA_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type MediaImageContentType = (typeof MEDIA_IMAGE_TYPES)[number];
export const MEDIA_VIDEO_TYPES = ["video/mp4", "video/webm"] as const;
export type MediaVideoContentType = (typeof MEDIA_VIDEO_TYPES)[number];
export const MEDIA_FILE_TYPES = [
  "application/pdf",
  "text/plain",
  "application/zip",
  "font/woff2",
  "font/woff",
  "font/ttf",
] as const;
export type MediaFileContentType = (typeof MEDIA_FILE_TYPES)[number];
export const MEDIA_UPLOAD_TYPES = [
  ...MEDIA_IMAGE_TYPES,
  ...MEDIA_VIDEO_TYPES,
  ...MEDIA_FILE_TYPES,
] as const;
export type MediaUploadContentType = (typeof MEDIA_UPLOAD_TYPES)[number];
export type MediaKind = "image" | "video" | "file";
export const MEDIA_THUMBNAIL_BOX = 256;
export const MEDIA_THUMBNAIL_QUALITY = 80;
export const MEDIA_THUMBNAIL_RECIPE = "thumb:256:webp:80";

export function sha256HexBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function detectImageContentType(bytes: Uint8Array): MediaImageContentType | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function mediaKindForContentType(contentType: string): MediaKind | null {
  if ((MEDIA_IMAGE_TYPES as readonly string[]).includes(contentType)) return "image";
  if ((MEDIA_VIDEO_TYPES as readonly string[]).includes(contentType)) return "video";
  if ((MEDIA_FILE_TYPES as readonly string[]).includes(contentType)) return "file";
  return null;
}

export function mediaContentTypeExtension(contentType: MediaUploadContentType): string {
  if (contentType === "image/png") return "png";
  if (contentType === "image/jpeg") return "jpg";
  if (contentType === "image/webp") return "webp";
  if (contentType === "video/mp4") return "mp4";
  if (contentType === "video/webm") return "webm";
  if (contentType === "application/pdf") return "pdf";
  if (contentType === "application/zip") return "zip";
  if (contentType === "font/woff2") return "woff2";
  if (contentType === "font/woff") return "woff";
  if (contentType === "font/ttf") return "ttf";
  return "txt";
}

export interface InspectedMediaUpload {
  readonly width: number | null;
  readonly height: number | null;
}

function isMp4Box(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  return bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
}

function isWebm(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  );
}

function isPdf(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

function isZip(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  const third = bytes[2];
  const fourth = bytes[3];
  return (
    (third === 0x03 && fourth === 0x04) ||
    (third === 0x05 && fourth === 0x06) ||
    (third === 0x07 && fourth === 0x08)
  );
}

function matchesAscii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

function isTtf(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return (
    (bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) ||
    matchesAscii(bytes, 0, "true") ||
    matchesAscii(bytes, 0, "OTTO")
  );
}

function isUtf8Text(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte === 0) return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export async function inspectMediaUpload(
  bytes: Uint8Array,
  contentType: MediaUploadContentType,
): Promise<InspectedMediaUpload | null> {
  const kind = mediaKindForContentType(contentType);
  if (!kind) return null;
  if (kind === "image") {
    if (detectImageContentType(bytes) !== contentType) return null;
    const meta = await inspectImageBytes(bytes);
    return meta ? { width: meta.width, height: meta.height } : null;
  }
  if (contentType === "video/mp4") {
    return isMp4Box(bytes) ? { width: null, height: null } : null;
  }
  if (contentType === "video/webm") {
    return isWebm(bytes) ? { width: null, height: null } : null;
  }
  if (contentType === "application/pdf") {
    return isPdf(bytes) ? { width: null, height: null } : null;
  }
  if (contentType === "application/zip") {
    return isZip(bytes) ? { width: null, height: null } : null;
  }
  if (contentType === "font/woff2") {
    return matchesAscii(bytes, 0, "wOF2") ? { width: null, height: null } : null;
  }
  if (contentType === "font/woff") {
    return matchesAscii(bytes, 0, "wOFF") ? { width: null, height: null } : null;
  }
  if (contentType === "font/ttf") {
    return isTtf(bytes) ? { width: null, height: null } : null;
  }
  return isUtf8Text(bytes) ? { width: null, height: null } : null;
}

interface BunImageInstance {
  metadata(): Promise<{ width: number; height: number; format: string }>;
  resize(width: number, height: number): BunImageInstance;
  webp(quality?: number): BunImageInstance;
  toBuffer(): Promise<Uint8Array>;
}
interface BunImageConstructor {
  new (bytes: Uint8Array): BunImageInstance;
}
function bunImageConstructor(): BunImageConstructor | null {
  const runtime = (globalThis as { Bun?: { Image?: BunImageConstructor } }).Bun;
  return runtime?.Image ?? null;
}

export interface InspectedImage {
  readonly width: number;
  readonly height: number;
  readonly format: string;
}

export async function inspectImageBytes(bytes: Uint8Array): Promise<InspectedImage | null> {
  const ImageCtor = bunImageConstructor();
  if (!ImageCtor) return null;
  try {
    const image = new ImageCtor(bytes);
    const meta = await image.metadata();
    if (
      !Number.isInteger(meta.width) ||
      !Number.isInteger(meta.height) ||
      meta.width < 1 ||
      meta.height < 1
    ) {
      return null;
    }
    return { width: meta.width, height: meta.height, format: meta.format };
  } catch {
    return null;
  }
}

export interface GeneratedThumbnail {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly recipe: string;
  readonly contentType: "image/webp";
}

export async function createMediaThumbnail(
  bytes: Uint8Array,
  boxPx: number = MEDIA_THUMBNAIL_BOX,
): Promise<GeneratedThumbnail> {
  const ImageCtor = bunImageConstructor();
  if (!ImageCtor) throw new Error("Image runtime unavailable");
  const source = await inspectImageBytes(bytes);
  if (!source) throw new Error("Invalid image bytes");
  const scale = Math.min(1, boxPx / source.width, boxPx / source.height);
  const targetWidth = Math.max(1, Math.round(source.width * scale));
  const targetHeight = Math.max(1, Math.round(source.height * scale));
  const image = new ImageCtor(bytes);
  const output = await image
    .resize(targetWidth, targetHeight)
    .webp(MEDIA_THUMBNAIL_QUALITY)
    .toBuffer();
  const outputBytes = new Uint8Array(output);
  const verified = await inspectImageBytes(outputBytes);
  if (!verified) throw new Error("Thumbnail verification failed");
  return {
    bytes: outputBytes,
    width: verified.width,
    height: verified.height,
    recipe:
      boxPx === MEDIA_THUMBNAIL_BOX
        ? MEDIA_THUMBNAIL_RECIPE
        : `thumb:${boxPx}:webp:${MEDIA_THUMBNAIL_QUALITY}`,
    contentType: "image/webp",
  };
}

export interface MediaImageCrop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MediaImageProcessingOptions {
  readonly crop?: MediaImageCrop | null;
  readonly quality?: number;
  readonly responsiveWidths?: readonly number[];
}

export interface GeneratedImageVariant {
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly recipe: string;
  readonly contentType: "image/webp";
}

export async function createMediaImageVariants(
  bytes: Uint8Array,
  options: MediaImageProcessingOptions = {},
): Promise<GeneratedImageVariant[]> {
  const quality = options.quality ?? MEDIA_THUMBNAIL_QUALITY;
  const responsiveWidths = options.responsiveWidths ?? [];
  const crop = options.crop ?? null;
  if (crop === null && quality === MEDIA_THUMBNAIL_QUALITY && responsiveWidths.length === 0) {
    const thumbnail = await createMediaThumbnail(bytes);
    return [{ ...thumbnail }];
  }
  const source = await sharp(bytes).metadata();
  const sourceWidth = source.width ?? 0;
  const sourceHeight = source.height ?? 0;
  if (sourceWidth < 1 || sourceHeight < 1) throw new Error("Invalid image dimensions");
  let left = 0;
  let top = 0;
  let cropWidth = sourceWidth;
  let cropHeight = sourceHeight;
  if (crop !== null) {
    for (const value of [crop.x, crop.y, crop.width, crop.height]) {
      if (!Number.isFinite(value)) throw new Error("Invalid crop coordinates");
    }
    if (
      crop.x < 0 ||
      crop.y < 0 ||
      crop.width <= 0 ||
      crop.height <= 0 ||
      crop.x + crop.width > 1 + 1e-9 ||
      crop.y + crop.height > 1 + 1e-9
    ) {
      throw new Error("Crop rectangle outside image bounds");
    }
    left = Math.min(sourceWidth - 1, Math.round(crop.x * sourceWidth));
    top = Math.min(sourceHeight - 1, Math.round(crop.y * sourceHeight));
    cropWidth = Math.max(1, Math.min(sourceWidth - left, Math.round(crop.width * sourceWidth)));
    cropHeight = Math.max(1, Math.min(sourceHeight - top, Math.round(crop.height * sourceHeight)));
  }
  const render = async (
    maxWidth: number,
    recipePrefix: "thumb" | "responsive",
  ): Promise<GeneratedImageVariant> => {
    const scale = Math.min(1, maxWidth / cropWidth);
    const width = Math.max(1, Math.round(cropWidth * scale));
    const height = Math.max(1, Math.round(cropHeight * scale));
    let pipeline = sharp(bytes);
    if (crop !== null) {
      pipeline = pipeline.extract({ left, top, width: cropWidth, height: cropHeight });
    }
    const output = await pipeline
      .resize(width, height, { fit: "fill" })
      .webp({ quality })
      .toBuffer();
    const outputMeta = await sharp(output).metadata();
    const outputWidth = outputMeta.width ?? 0;
    const outputHeight = outputMeta.height ?? 0;
    if (outputWidth < 1 || outputHeight < 1) throw new Error("Variant verification failed");
    return {
      bytes: new Uint8Array(output),
      width: outputWidth,
      height: outputHeight,
      recipe:
        recipePrefix === "thumb"
          ? `thumb:${MEDIA_THUMBNAIL_BOX}:webp:${quality}`
          : `responsive:${maxWidth}:webp:${quality}`,
      contentType: "image/webp",
    };
  };
  const variants: GeneratedImageVariant[] = [await render(MEDIA_THUMBNAIL_BOX, "thumb")];
  for (const width of [...new Set(responsiveWidths)].sort((a, b) => a - b)) {
    variants.push(await render(width, "responsive"));
  }
  return variants;
}
