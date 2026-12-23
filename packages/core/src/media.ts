import { createHash } from "node:crypto";

export const MEDIA_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type MediaImageContentType = (typeof MEDIA_IMAGE_TYPES)[number];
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

export function mediaContentTypeExtension(contentType: MediaImageContentType): string {
  if (contentType === "image/png") return "png";
  if (contentType === "image/jpeg") return "jpg";
  return "webp";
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
