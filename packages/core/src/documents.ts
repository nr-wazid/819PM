export const DOCUMENT_CONTENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "text/plain",
] as const;
export type DocumentContentType = (typeof DOCUMENT_CONTENT_TYPES)[number];
export const DEFAULT_DOCUMENT_ALLOWED_TYPES: readonly DocumentContentType[] = [
  "application/pdf",
  "image/jpeg",
  "image/png",
];

export type DocumentValidationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly error:
        | "empty_file"
        | "content_type_not_allowed"
        | "content_type_mismatch"
        | "invalid_content";
    };

export function isDocumentContentType(value: string): value is DocumentContentType {
  return (DOCUMENT_CONTENT_TYPES as readonly string[]).includes(value);
}

export function normalizeDocumentAllowedTypes(
  input: readonly string[] | undefined,
): readonly DocumentContentType[] | null {
  const source = input === undefined ? DEFAULT_DOCUMENT_ALLOWED_TYPES : input;
  if (source.length === 0 || source.length > DOCUMENT_CONTENT_TYPES.length) return null;
  const unique: DocumentContentType[] = [];
  for (const raw of source) {
    const value = raw.trim().toLowerCase();
    if (!isDocumentContentType(value)) return null;
    if (!unique.includes(value)) unique.push(value);
  }
  return unique;
}

function startsWithBytes(bytes: Uint8Array, expected: readonly number[]): boolean {
  if (bytes.length < expected.length) return false;
  return expected.every((value, index) => bytes[index] === value);
}

export function validateDocumentBytes(
  bytes: Uint8Array,
  contentType: string,
): DocumentValidationResult {
  if (!isDocumentContentType(contentType)) {
    return { ok: false, error: "content_type_not_allowed" };
  }
  if (bytes.byteLength === 0) return { ok: false, error: "empty_file" };
  if (contentType === "application/pdf") {
    const ascii = Array.from(bytes.subarray(0, 5), (byte) => String.fromCharCode(byte)).join("");
    return ascii === "%PDF-" ? { ok: true } : { ok: false, error: "content_type_mismatch" };
  }
  if (contentType === "image/jpeg") {
    return startsWithBytes(bytes, [0xff, 0xd8, 0xff])
      ? { ok: true }
      : { ok: false, error: "content_type_mismatch" };
  }
  if (contentType === "image/png") {
    return startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      ? { ok: true }
      : { ok: false, error: "content_type_mismatch" };
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\u0000")) return { ok: false, error: "invalid_content" };
    return { ok: true };
  } catch {
    return { ok: false, error: "invalid_content" };
  }
}

export function sanitizeDocumentFilename(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 200) return null;
  for (let index = 0; index < trimmed.length; index += 1) {
    const code = trimmed.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || code === 0x2f || code === 0x5c) return null;
  }
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) return null;
  return trimmed;
}

export function documentContentDisposition(filename: string): string {
  const safe = sanitizeDocumentFilename(filename) ?? "document";
  const fallback = safe.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(safe).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
