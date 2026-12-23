import { describe, expect, it } from "vitest";
import {
  detectFallbackCycle,
  normalizeLocalPath,
  resolveFallbackChain,
  resolveLocalizedFields,
} from "../src/index";

describe("M08.A localization rules", () => {
  it("normalizes paths and distinguishes collisions from independent locales", () => {
    expect(normalizeLocalPath(" /Menu/ ")).toBe("/menu");
    expect(normalizeLocalPath("about//team")).toBe("/about/team");
    expect(normalizeLocalPath("/À-propos/")).toBe("/à-propos");
    expect(normalizeLocalPath("/bad path")).toBeNull();
    expect(normalizeLocalPath("/a/../b")).toBeNull();
    expect(normalizeLocalPath("/path?x=1")).toBeNull();
    expect(normalizeLocalPath("")).toBeNull();
  });

  it("detects fallback cycles and resolves explicit chains", () => {
    expect(
      detectFallbackCycle(
        [
          { tag: "en", fallback: null },
          { tag: "fr", fallback: "de" },
          { tag: "de", fallback: "fr" },
        ],
        "fr",
      ),
    ).toBe("fr -> de -> fr");
    expect(
      detectFallbackCycle(
        [
          { tag: "en", fallback: null },
          { tag: "fr", fallback: "en" },
        ],
        "fr",
      ),
    ).toBeNull();
    expect(
      resolveFallbackChain(
        [
          { tag: "en", fallback: null },
          { tag: "fr", fallback: "de" },
          { tag: "de", fallback: "en" },
        ],
        "fr",
      ),
    ).toEqual(["fr", "de", "en"]);
  });

  it("uses explicit fallback for descriptive fields only", () => {
    const source = {
      version: 2,
      fields: { heading: "Welcome", legalNotice: "Terms apply" },
      requiredFields: ["legalNotice"],
    };
    const locales = [
      { tag: "en", fallback: null },
      { tag: "fr", fallback: "de" },
      { tag: "de", fallback: "en" },
    ];
    const noFallback = resolveLocalizedFields({
      source,
      locales,
      requestedLocale: "fr",
      defaultLocale: "en",
      translations: [
        {
          locale: "fr",
          field: "legalNotice",
          value: "Conditions applicables",
          sourceVersion: 2,
          state: "approved",
        },
      ],
    });
    expect(noFallback).toEqual({
      ok: true,
      fields: { legalNotice: "Conditions applicables", heading: "Welcome" },
      fallbackFields: [{ field: "heading", fromLocale: "en" }],
      usedFallback: true,
    });
    const missingLegal = resolveLocalizedFields({
      source,
      locales,
      requestedLocale: "fr",
      defaultLocale: "en",
      translations: [],
    });
    expect(missingLegal.ok).toBe(false);
    if (!missingLegal.ok) expect(missingLegal.missingRequired).toEqual(["legalNotice"]);
    const approvedDescriptive = resolveLocalizedFields({
      source,
      locales,
      requestedLocale: "fr",
      defaultLocale: "en",
      translations: [
        {
          locale: "fr",
          field: "legalNotice",
          value: "Conditions applicables",
          sourceVersion: 2,
          state: "approved",
        },
        {
          locale: "fr",
          field: "heading",
          value: "Bienvenue",
          sourceVersion: 2,
          state: "approved",
        },
      ],
    });
    expect(approvedDescriptive).toEqual({
      ok: true,
      fields: { heading: "Bienvenue", legalNotice: "Conditions applicables" },
      fallbackFields: [],
      usedFallback: false,
    });
  });
});
