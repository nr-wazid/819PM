import { describe, expect, it } from "vitest";
import {
  detectImageContentType,
  inspectMediaUpload,
  MEDIA_THUMBNAIL_RECIPE,
  MEDIA_UPLOAD_TYPES,
  mediaContentTypeExtension,
  mediaKindForContentType,
  sha256HexBytes,
} from "../src/index";

describe("M04.A media helpers", () => {
  it("detects supported image signatures and rejects mismatched bytes", () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
    const webp = new TextEncoder().encode("RIFF1234WEBPxxxx");
    expect(detectImageContentType(png)).toBe("image/png");
    expect(detectImageContentType(jpeg)).toBe("image/jpeg");
    expect(detectImageContentType(webp)).toBe("image/webp");
    expect(detectImageContentType(new TextEncoder().encode("plain text"))).toBeNull();
    expect(mediaContentTypeExtension("image/png")).toBe("png");
    expect(mediaContentTypeExtension("image/jpeg")).toBe("jpg");
    expect(mediaContentTypeExtension("image/webp")).toBe("webp");
    expect(MEDIA_THUMBNAIL_RECIPE).toBe("thumb:256:webp:80");
  });

  it("classifies upload kinds and validates video/file signatures", async () => {
    expect(MEDIA_UPLOAD_TYPES.length).toBe(11);
    expect(mediaKindForContentType("image/webp")).toBe("image");
    expect(mediaKindForContentType("video/mp4")).toBe("video");
    expect(mediaKindForContentType("application/pdf")).toBe("file");
    expect(mediaKindForContentType("text/html")).toBeNull();
    expect(mediaContentTypeExtension("video/webm")).toBe("webm");
    expect(mediaContentTypeExtension("application/pdf")).toBe("pdf");
    expect(
      await inspectMediaUpload(
        Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
        "video/mp4",
      ),
    ).toEqual({ width: null, height: null });
    expect(
      await inspectMediaUpload(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42]), "video/webm"),
    ).toEqual({ width: null, height: null });
    expect(
      await inspectMediaUpload(new TextEncoder().encode("%PDF-1.7"), "application/pdf"),
    ).toEqual({ width: null, height: null });
    expect(
      await inspectMediaUpload(new TextEncoder().encode("PK\u0003\u0004zip"), "application/zip"),
    ).toEqual({ width: null, height: null });
    expect(await inspectMediaUpload(new TextEncoder().encode("plain text"), "text/plain")).toEqual({
      width: null,
      height: null,
    });
    expect(await inspectMediaUpload(Uint8Array.from([0x00, 0xff]), "text/plain")).toBeNull();
    expect(
      await inspectMediaUpload(new TextEncoder().encode("not pdf"), "application/pdf"),
    ).toBeNull();
    expect(mediaKindForContentType("font/woff2")).toBe("file");
    expect(mediaContentTypeExtension("font/woff2")).toBe("woff2");
    expect(await inspectMediaUpload(new TextEncoder().encode("wOF2xxxx"), "font/woff2")).toEqual({
      width: null,
      height: null,
    });
    expect(await inspectMediaUpload(new TextEncoder().encode("wOFFxxxx"), "font/woff")).toEqual({
      width: null,
      height: null,
    });
    expect(await inspectMediaUpload(Uint8Array.from([0, 1, 0, 0, 4]), "font/ttf")).toEqual({
      width: null,
      height: null,
    });
    expect(await inspectMediaUpload(new TextEncoder().encode("not font"), "font/woff2")).toBeNull();
    expect(await inspectMediaUpload(new TextEncoder().encode("not mp4"), "video/mp4")).toBeNull();
  });

  it("computes stable sha256 digests", () => {
    expect(sha256HexBytes(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
