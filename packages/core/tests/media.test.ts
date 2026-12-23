import { describe, expect, it } from "vitest";
import {
  detectImageContentType,
  MEDIA_THUMBNAIL_RECIPE,
  mediaContentTypeExtension,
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

  it("computes stable sha256 digests", () => {
    expect(sha256HexBytes(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
