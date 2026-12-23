import { describe, expect, it } from "vitest";
import {
  CMS_COLLECTION_PRESETS,
  type CmsFieldDefinition,
  matchesCmsFilter,
  normalizeCmsUniqueValue,
  parseCmsFilter,
  validateCmsValues,
} from "../src/index";

const fields: CmsFieldDefinition[] = [
  { id: "f_title", key: "title", label: "Title", type: "text", required: true, unique: false },
  { id: "f_price", key: "price", label: "Price", type: "number", required: true, unique: false },
  { id: "f_slug", key: "slug", label: "Slug", type: "text", required: true, unique: true },
  {
    id: "f_active",
    key: "active",
    label: "Active",
    type: "boolean",
    required: false,
    unique: false,
  },
  {
    id: "f_kind",
    key: "kind",
    label: "Kind",
    type: "select",
    required: false,
    unique: false,
    options: ["basic", "premium"],
  },
];

describe("M03.A CMS validation and filters", () => {
  it("validates typed values, required fields and stable field-id storage", () => {
    const ok = validateCmsValues(fields, {
      title: "Glow facial",
      price: 120,
      slug: "glow",
      active: true,
      kind: "premium",
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.data).toMatchObject({ f_title: "Glow facial", f_price: 120 });
    const bad = validateCmsValues(fields, {
      title: "Bad price",
      price: "120",
      slug: "bad",
      kind: "unknown",
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.map((error) => error.fieldKey).sort()).toEqual(["kind", "price"]);
    }
  });

  it("normalizes unique values and applies typed filters", () => {
    expect(normalizeCmsUniqueValue(fields[2]!, "  Glow  ")).toBe("glow");
    const parsed = parseCmsFilter("price:gte:100");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const matched = matchesCmsFilter(fields[1]!, 120, parsed.filter);
    expect(matched).toEqual({ ok: true, matched: true });
    const notMatched = matchesCmsFilter(fields[1]!, 90, parsed.filter);
    expect(notMatched).toEqual({ ok: true, matched: false });
    expect(CMS_COLLECTION_PRESETS.blog.fields.map((field) => field.key)).toContain("slug");
  });
});
