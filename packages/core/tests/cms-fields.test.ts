import { describe, expect, it } from "vitest";
import {
  type CmsFieldDefinition,
  deriveCmsFields,
  evaluateCmsFormula,
  matchesCmsFilter,
  sanitizeRichText,
  validateCmsFormula,
  validateCmsValues,
} from "../src/index";

const fields: readonly CmsFieldDefinition[] = [
  { id: "f-title", key: "title", label: "Title", type: "text", required: true, unique: false },
  { id: "f-body", key: "body", label: "Body", type: "rich_text", required: false, unique: false },
  {
    id: "f-list",
    key: "items",
    label: "Items",
    type: "repeater",
    required: false,
    unique: false,
    subfields: [
      { key: "label", label: "Label", type: "text", required: true },
      { key: "count", label: "Count", type: "number", required: true, min: 1, max: 10 },
    ],
  },
  { id: "f-media", key: "image", label: "Image", type: "media", required: false, unique: false },
  {
    id: "f-rel",
    key: "related",
    label: "Related",
    type: "relation",
    required: false,
    unique: false,
    targetCollection: "authors",
    multiple: true,
  },
  {
    id: "f-price",
    key: "price",
    label: "Price",
    type: "number",
    required: true,
    unique: false,
    min: 0,
    max: 1000,
  },
  {
    id: "f-secret",
    key: "secret",
    label: "Secret",
    type: "number",
    required: false,
    unique: false,
    readAbility: "cms.private.read",
    writeAbility: "cms.private.write",
  },
  {
    id: "f-total",
    key: "total",
    label: "Total",
    type: "computed",
    required: false,
    unique: false,
    formula: "sum(price, secret)",
  },
  {
    id: "f-label",
    key: "label",
    label: "Label",
    type: "computed",
    required: false,
    unique: false,
    formula: "concat(title, price)",
  },
];

describe("M03.B CMS field types", () => {
  it("sanitizes rich text and rejects unsafe markup", () => {
    const safe = sanitizeRichText(
      '<p>Hello <strong>world</strong> <a href="https://example.test">link</a></p>',
    );
    expect(safe).toEqual({
      ok: true,
      html: '<p>Hello <strong>world</strong> <a href="https://example.test" rel="noopener noreferrer">link</a></p>',
    });
    expect(sanitizeRichText("<script>alert(1)</script>").ok).toBe(false);
    expect(sanitizeRichText('<p onclick="x">no</p>').ok).toBe(false);
    expect(sanitizeRichText('<a href="javascript:alert(1)">no</a>').ok).toBe(false);
    expect(sanitizeRichText("<p>Hi <span>there</span></p>")).toEqual({
      ok: true,
      html: "<p>Hi there</p>",
    });
  });

  it("validates rich text, media, repeaters, relations, custom bounds and write policy", () => {
    const valid = validateCmsValues(
      fields,
      {
        title: "Facial",
        body: "<p>Body</p>",
        items: [{ label: "A", count: 2 }],
        image: "assetv-1",
        related: ["author-1", "author-2"],
        price: 50,
        secret: 7,
      },
      { canWrite: (field) => field.writeAbility !== "cms.private.write" },
    );
    expect(valid.ok).toBe(false);
    if (!valid.ok) {
      expect(valid.errors.some((error) => error.fieldKey === "secret")).toBe(true);
    }
    const allowed = validateCmsValues(fields, {
      title: "Facial",
      body: "<p>Body</p>",
      items: [{ label: "A", count: 2 }],
      image: "assetv-1",
      related: ["author-1"],
      price: 50,
    });
    expect(allowed.ok).toBe(true);
    const invalid = validateCmsValues(fields, {
      title: "Facial",
      items: [{ label: "A", count: 0 }],
      price: 2000,
      total: 99,
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      const keys = invalid.errors.map((error) => error.fieldKey);
      expect(keys).toContain("items[0].count");
      expect(keys).toContain("price");
      expect(keys).toContain("total");
    }
  });

  it("evaluates bounded formulas and omits computed values with denied dependencies", () => {
    expect(validateCmsFormula("sum(price, tax)").ok).toBe(true);
    expect(validateCmsFormula("__proto__ + 1").ok).toBe(false);
    expect(
      evaluateCmsFormula("price * 2", (name) => ({ ok: true, value: name === "price" ? 21 : 0 })),
    ).toEqual({
      ok: true,
      value: 42,
    });
    const owner = deriveCmsFields(
      fields,
      { "f-title": "Facial", "f-price": 50, "f-secret": 7 },
      {
        readable: (field) => field.readAbility !== "cms.private.read",
      },
    );
    expect(owner["f-total"]).toBeUndefined();
    expect(owner["f-label"]).toBe("Facial50");
    const reader = deriveCmsFields(fields, { "f-title": "Facial", "f-price": 50, "f-secret": 7 });
    expect(reader["f-total"]).toBe(57);
  });

  it("filters new field types without allowing repeater filters", () => {
    const rich = fields.find((field) => field.key === "body");
    const media = fields.find((field) => field.key === "image");
    const relation = fields.find((field) => field.key === "related");
    const repeater = fields.find((field) => field.key === "items");
    const computed = fields.find((field) => field.key === "total");
    expect(
      rich &&
        matchesCmsFilter(rich, "<p>Hello world</p>", {
          field: "body",
          op: "contains",
          value: "world",
        }),
    ).toEqual({ ok: true, matched: true });
    expect(
      media && matchesCmsFilter(media, "assetv-1", { field: "image", op: "eq", value: "assetv-1" }),
    ).toEqual({
      ok: true,
      matched: true,
    });
    expect(
      relation &&
        matchesCmsFilter(relation, ["author-1"], {
          field: "related",
          op: "contains",
          value: "author",
        }),
    ).toEqual({ ok: true, matched: true });
    expect(
      repeater && matchesCmsFilter(repeater, [], { field: "items", op: "contains", value: "x" }),
    ).toEqual({ ok: false, message: "Repeater fields cannot be filtered." });
    expect(
      computed && matchesCmsFilter(computed, 57, { field: "total", op: "gte", value: "50" }),
    ).toEqual({
      ok: true,
      matched: true,
    });
  });
});
