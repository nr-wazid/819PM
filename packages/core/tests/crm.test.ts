import { describe, expect, it } from "vitest";
import {
  mergeCrmCustomFields,
  normalizeCrmCustomFields,
  normalizeCrmTag,
  normalizeCrmTags,
} from "../src/crm";

describe("M16.C CRM tags and custom fields", () => {
  it("normalizes tag labels and rejects invalid labels", () => {
    expect(normalizeCrmTag("  VIP   Client ")).toEqual({
      label: "VIP Client",
      normalized: "vip client",
    });
    expect(normalizeCrmTag("   ")).toBeNull();
    expect(normalizeCrmTag("x".repeat(41))).toBeNull();
    expect(normalizeCrmTag("bad\u0007tag")).toBeNull();
  });

  it("deduplicates tag lists by normalized label and rejects any invalid tag", () => {
    expect(normalizeCrmTags(["VIP", "vip", " Follow Up "])).toEqual({
      ok: true,
      tags: [
        { label: "VIP", normalized: "vip" },
        { label: "Follow Up", normalized: "follow up" },
      ],
    });
    expect(normalizeCrmTags(["ok", ""])).toEqual({ ok: false });
  });

  it("validates custom field keys and scalar values with null clears", () => {
    expect(
      normalizeCrmCustomFields({
        tier: "gold",
        visits: 3,
        active: true,
        legacy: null,
      }),
    ).toEqual({
      ok: true,
      changes: { tier: "gold", visits: 3, active: true, legacy: null },
    });
    expect(normalizeCrmCustomFields({ BadKey: "x" })).toEqual({ ok: false });
    expect(normalizeCrmCustomFields({ constructor: "x" })).toEqual({ ok: false });
    expect(normalizeCrmCustomFields({ tier: { nested: true } })).toEqual({ ok: false });
    expect(normalizeCrmCustomFields({ tier: ["a"] })).toEqual({ ok: false });
    expect(normalizeCrmCustomFields({ tier: Number.POSITIVE_INFINITY })).toEqual({
      ok: false,
    });
    expect(normalizeCrmCustomFields({ tier: "x".repeat(501) })).toEqual({ ok: false });
    expect(normalizeCrmCustomFields({ tier: "bad\u0000value" })).toEqual({ ok: false });
    const many = Object.fromEntries(
      Array.from({ length: 31 }, (_, index) => [`field_${index}`, "v"]),
    );
    expect(normalizeCrmCustomFields(many)).toEqual({ ok: false });
  });

  it("merges custom fields, removes null entries and reports only changed keys", () => {
    expect(
      mergeCrmCustomFields(
        { tier: "silver", old: "value", keep: "same" },
        { tier: "gold", old: null, missing: null, keep: "same", fresh: false },
      ),
    ).toEqual({
      fields: { tier: "gold", keep: "same", fresh: false },
      changedKeys: ["fresh", "old", "tier"],
    });
    expect(mergeCrmCustomFields({ tier: "gold" }, { tier: "gold", gone: null })).toEqual({
      fields: { tier: "gold" },
      changedKeys: [],
    });
  });
});
