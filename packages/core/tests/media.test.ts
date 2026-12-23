import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  createMediaImageVariants,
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

  it("creates cropped responsive WebP variants deterministically", async () => {
    const width = 400;
    const height = 300;
    const crc = (bytes: Uint8Array) => {
      let value = 0xffffffff;
      for (const byte of bytes) {
        value ^= byte;
        for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (0xedb88320 & -(value & 1));
      }
      return (value ^ 0xffffffff) >>> 0;
    };
    const chunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(12 + data.length);
      const len = data.length;
      out[0] = (len >>> 24) & 255;
      out[1] = (len >>> 16) & 255;
      out[2] = (len >>> 8) & 255;
      out[3] = len & 255;
      out.set(new TextEncoder().encode(type), 4);
      out.set(data, 8);
      const crcInput = new Uint8Array(4 + data.length);
      crcInput.set(new TextEncoder().encode(type), 0);
      crcInput.set(data, 4);
      const value = crc(crcInput);
      out[8 + data.length] = (value >>> 24) & 255;
      out[9 + data.length] = (value >>> 16) & 255;
      out[10 + data.length] = (value >>> 8) & 255;
      out[11 + data.length] = value & 255;
      return out;
    };
    const ihdr = new Uint8Array(13);
    ihdr[0] = (width >>> 24) & 255;
    ihdr[1] = (width >>> 16) & 255;
    ihdr[2] = (width >>> 8) & 255;
    ihdr[3] = width & 255;
    ihdr[4] = (height >>> 24) & 255;
    ihdr[5] = (height >>> 16) & 255;
    ihdr[6] = (height >>> 8) & 255;
    ihdr[7] = height & 255;
    ihdr[8] = 8;
    ihdr[9] = 2;
    const stride = 1 + width * 3;
    const raw = new Uint8Array(height * stride);
    for (let y = 0; y < height; y += 1) {
      raw[y * stride] = 0;
      for (let x = 0; x < width; x += 1) {
        const offset = y * stride + 1 + x * 3;
        raw[offset] = (x * 37 + 11) % 256;
        raw[offset + 1] = (y * 41 + 7) % 256;
        raw[offset + 2] = (x + y) % 256;
      }
    }
    const chunks = [
      chunk("IHDR", ihdr),
      chunk("IDAT", new Uint8Array(deflateSync(raw))),
      chunk("IEND", new Uint8Array(0)),
    ];
    const total = 8 + chunks.reduce((sum, entry) => sum + entry.length, 0);
    const png = new Uint8Array(total);
    png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
    let offset = 8;
    for (const entry of chunks) {
      png.set(entry, offset);
      offset += entry.length;
    }
    const variants = await createMediaImageVariants(png, {
      crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
      quality: 65,
      responsiveWidths: [320, 200],
    });
    expect(variants.map((variant) => variant.recipe)).toEqual([
      "thumb:256:webp:65",
      "responsive:200:webp:65",
      "responsive:320:webp:65",
    ]);
    expect(variants.map((variant) => [variant.width, variant.height, variant.contentType])).toEqual(
      [
        [256, 192, "image/webp"],
        [200, 150, "image/webp"],
        [320, 240, "image/webp"],
      ],
    );
    expect(variants.every((variant) => variant.bytes.length > 0)).toBe(true);
  });
});
