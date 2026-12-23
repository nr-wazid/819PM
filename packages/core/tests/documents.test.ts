import { describe, expect, it } from "vitest";
import {
  DEFAULT_DOCUMENT_ALLOWED_TYPES,
  documentContentDisposition,
  normalizeDocumentAllowedTypes,
  sanitizeDocumentFilename,
  validateDocumentBytes,
} from "../src/index";

describe("M38.A private document validation", () => {
  it("validates document bytes against the declared content type", () => {
    expect(
      validateDocumentBytes(new TextEncoder().encode("%PDF-1.4\nbody"), "application/pdf"),
    ).toEqual({ ok: true });
    expect(
      validateDocumentBytes(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]),
        "image/png",
      ),
    ).toEqual({ ok: true });
    expect(validateDocumentBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg")).toEqual({
      ok: true,
    });
    expect(validateDocumentBytes(new TextEncoder().encode("plain text"), "text/plain")).toEqual({
      ok: true,
    });
    expect(validateDocumentBytes(new TextEncoder().encode("not a pdf"), "application/pdf")).toEqual(
      { ok: false, error: "content_type_mismatch" },
    );
    expect(validateDocumentBytes(new Uint8Array(), "application/pdf")).toEqual({
      ok: false,
      error: "empty_file",
    });
    expect(validateDocumentBytes(new Uint8Array([0x00, 0x01]), "text/plain")).toEqual({
      ok: false,
      error: "invalid_content",
    });
    expect(validateDocumentBytes(new TextEncoder().encode("x"), "application/zip")).toEqual({
      ok: false,
      error: "content_type_not_allowed",
    });
  });

  it("normalizes allowed types and rejects empty or unsupported lists", () => {
    expect(normalizeDocumentAllowedTypes(undefined)).toEqual(DEFAULT_DOCUMENT_ALLOWED_TYPES);
    expect(
      normalizeDocumentAllowedTypes(["application/pdf", "IMAGE/PNG", "application/pdf"]),
    ).toEqual(["application/pdf", "image/png"]);
    expect(normalizeDocumentAllowedTypes([])).toBeNull();
    expect(normalizeDocumentAllowedTypes(["application/zip"])).toBeNull();
  });

  it("sanitizes filenames and emits safe attachment dispositions", () => {
    expect(sanitizeDocumentFilename("  passport.pdf  ")).toBe("passport.pdf");
    expect(sanitizeDocumentFilename("../secret.pdf")).toBeNull();
    expect(sanitizeDocumentFilename("dir/file.pdf")).toBeNull();
    expect(sanitizeDocumentFilename("bad\u0000name.pdf")).toBeNull();
    expect(sanitizeDocumentFilename("")).toBeNull();
    expect(documentContentDisposition("passport.pdf")).toBe(
      "attachment; filename=\"passport.pdf\"; filename*=UTF-8''passport.pdf",
    );
  });
});
