import { readFileSync } from "node:fs";
import { brandPreviewResponseSchema } from "@sbp/contracts";
import { describe, expect, it } from "vitest";
import { formatCommaSeparatedOptions, parseCommaSeparatedOptions } from "@/ui/cms-field-options";
import { findActiveHref, findActiveSection, isActiveHref, NAV_SECTIONS } from "@/ui/nav";
import { isActivePortalHref, PORTAL_NAV_ITEMS } from "@/ui/portal-nav";
import {
  convertPropertyRowType,
  createPropertyRowId,
  propertiesFromValue,
  serializeProperties,
} from "@/ui/property-editor-model";
import {
  brandTokensFromPreview,
  FALLBACK_PUBLIC_BRAND,
  isDarkHexColor,
  publicBrandFontFaceCss,
  publicBrandStyle,
} from "@/ui/public-brand-tokens";
import {
  setPendingShellSearch,
  shellSearchScope,
  subscribeShellSearch,
  takePendingShellSearch,
} from "@/ui/search-handoff";
import { buildSearchUrl } from "@/ui/search-url";

describe("UI.2 search URL redaction", () => {
  it("keeps public query terms in the URL", () => {
    expect(buildSearchUrl({ query: " Welcome ", locale: "en", scope: "public" })).toBe(
      "/search?q=Welcome",
    );
    expect(buildSearchUrl({ query: "menu", locale: "fr", scope: "public" })).toBe(
      "/search?q=menu&locale=fr",
    );
  });

  it("never writes staff or portal query terms into the URL", () => {
    expect(buildSearchUrl({ query: "customer passport", locale: "en", scope: "staff" })).toBe(
      "/search?scope=staff",
    );
    expect(buildSearchUrl({ query: "my document", locale: "fr", scope: "portal" })).toBe(
      "/search?locale=fr&scope=portal",
    );
  });

  it("returns the bare search route for empty public defaults", () => {
    expect(buildSearchUrl({ query: "   ", locale: "en", scope: "public" })).toBe("/search");
  });
});

describe("UI.2 public brand scope tokens", () => {
  const preview = brandPreviewResponseSchema.parse({
    revision: {
      id: "rev-1",
      parentId: null,
      tokens: {
        "color.accent": { type: "color", value: "#0f766e" },
        "color.onAccent": { type: "color", value: "#ffffff" },
        "color.background": { type: "color", value: "#faf7f2" },
        "color.text": { type: "color", value: "#1c1917" },
        "button.background": { type: "color", value: "#b45309" },
        "button.textColor": { type: "color", value: "#ffffff" },
        "font.body": { type: "font", value: "Cafe Display" },
        "font.heading": { type: "font", value: "Cafe Heading" },
      },
      resolvedTokens: {
        "color.accent": "#0f766e",
        "color.onAccent": "#ffffff",
      },
      issues: [],
      components: {
        button: { background: "#b45309", color: "#ffffff" },
        body: { background: "#faf7f2", color: "#1c1917", font: "Cafe Display" },
        heading: { color: "#292524", font: "Cafe Heading" },
      },
      logoVersionId: null,
      state: "published",
      createdAt: 0,
      updatedAt: 0,
      publishedAt: 0,
      revision: 1,
    },
    logo: null,
    fonts: [
      {
        id: "font-1",
        family: "Cafe Display",
        weight: 600,
        assetVersionId: "asset-1",
        assetId: "asset-1",
      },
    ],
    icons: [],
  });

  it("derives page-scope tokens from the published snapshot", () => {
    const tokens = brandTokensFromPreview(preview);
    expect(tokens.background).toBe("#faf7f2");
    expect(tokens.text).toBe("#1c1917");
    expect(tokens.accent).toBe("#0f766e");
    expect(tokens.buttonBackground).toBe("#b45309");
    expect(tokens.buttonColor).toBe("#ffffff");
    expect(tokens.bodyFont).toBe("Cafe Display");
    expect(tokens.headingFont).toBe("Cafe Heading");
    expect(tokens.fonts).toEqual([
      {
        family: "Cafe Display",
        weight: 600,
        url: "/api/v1/public/brand/fonts/font-1/content",
      },
    ]);

    const style = publicBrandStyle(tokens);
    expect(style["--background"]).toBe("#faf7f2");
    expect(style["--foreground"]).toBe("#1c1917");
    expect(style["--primary"]).toBe("#0f766e");
    expect(style["--public-button-bg"]).toBe("#b45309");
    expect(style["--public-heading-color"]).toBe("#292524");
    expect(style["--font-operational-sans"]).toContain('"Cafe Display"');
    expect(style.colorScheme).toBe("light");
    expect(Object.keys(style).some((key) => key.startsWith("--brand-"))).toBe(false);
  });

  it("keeps the fallback tokens safe and detects dark backgrounds", () => {
    expect(FALLBACK_PUBLIC_BRAND.background).toBe("#ffffff");
    expect(publicBrandStyle(FALLBACK_PUBLIC_BRAND).colorScheme).toBe("light");
    expect(isDarkHexColor("#111111")).toBe(true);
    expect(isDarkHexColor("#ffffff")).toBe(false);
  });

  it("builds sanitized @font-face rules", () => {
    const css = publicBrandFontFaceCss(brandTokensFromPreview(preview));
    expect(css).toContain('font-family:"Cafe Display"');
    expect(css).toContain('url("/api/v1/public/brand/fonts/font-1/content")');
    expect(css).toContain("font-weight:600");
  });
});

describe("UI.2 portal shell navigation", () => {
  it("contains only private customer destinations and no staff terms", () => {
    const hrefs = PORTAL_NAV_ITEMS.map((item) => item.href);
    expect(hrefs).toEqual([
      "/portal",
      "/portal/documents",
      "/portal/quotes",
      "/portal/orders",
      "/portal/invoices",
      "/portal/memberships",
      "/referrals",
      "/book",
      "/portal/help",
    ]);
    expect(hrefs.includes("/portal/help")).toBe(true);
    expect(hrefs.some((href) => href.startsWith("/admin"))).toBe(false);
    for (const item of PORTAL_NAV_ITEMS) {
      expect(item.label.toLowerCase()).not.toMatch(/staff|admin|workspace|operations/);
    }
  });

  it("resolves active portal links without duplicating detail routes", () => {
    expect(isActivePortalHref("/portal", "/portal")).toBe(true);
    expect(isActivePortalHref("/portal/documents", "/portal")).toBe(false);
    expect(isActivePortalHref("/portal/documents", "/portal/documents")).toBe(true);
    expect(isActivePortalHref("/portal/quotes", "/portal/quotes")).toBe(true);
    expect(isActivePortalHref("/book", "/book")).toBe(true);
  });
});

describe("UI.2 structured property model type preservation", () => {
  const sourceProps = {
    code: "123",
    enabled: "true",
    count: 7,
    active: false,
    ratio: 1.5,
    nested: { a: 1 },
    empty: null,
  };
  const sourceOverrideProps = {
    code: "007",
    enabled: "false",
    seats: 4,
    compact: true,
  };

  function roundTrip(source: Record<string, unknown>, prefix: string): Record<string, unknown> {
    const parsed = propertiesFromValue(JSON.stringify(source), prefix);
    expect(parsed.error).toBe("");
    const byKey = new Map(parsed.rows.map((row) => [row.key, row]));
    expect(byKey.get("code")?.valueType).toBe("string");
    expect(byKey.get("code")?.valueText).toBe(String(source.code));
    expect(byKey.get("enabled")?.valueType).toBe("string");
    if ("count" in source) expect(byKey.get("count")?.valueType).toBe("number");
    if ("active" in source) expect(byKey.get("active")?.valueType).toBe("boolean");
    if ("nested" in source) expect(byKey.get("nested")?.valueType).toBe("json");
    if ("empty" in source) expect(byKey.get("empty")?.valueType).toBe("null");
    expect(JSON.parse(serializeProperties(parsed.rows))).toEqual(source);
    return Object.fromEntries(parsed.rows.map((row) => [row.key, row]));
  }

  it("preserves string/number/boolean/null/object types for base and mobile override props", () => {
    const base = roundTrip(sourceProps, "base");
    const override = roundTrip(sourceOverrideProps, "override");
    expect(base.code).toBeDefined();
    expect(override.code).toBeDefined();
  });

  it("editing a string value to digits keeps it a string and does not coerce sibling rows", () => {
    const parsed = propertiesFromValue(JSON.stringify(sourceProps), "edit");
    expect(parsed.error).toBe("");
    const edited = parsed.rows.map((row) =>
      row.key === "code" ? { ...row, valueText: "456789" } : row,
    );
    const serialized = JSON.parse(serializeProperties(edited)) as Record<string, unknown>;
    expect(serialized.code).toBe("456789");
    expect(serialized.enabled).toBe("true");
    expect(serialized.count).toBe(7);
    expect(serialized.active).toBe(false);
    expect(serialized.nested).toEqual({ a: 1 });
    expect(serialized.empty).toBeNull();
  });

  it("adding a row or editing override values preserves existing types", () => {
    const parsed = propertiesFromValue(JSON.stringify(sourceOverrideProps), "override-edit");
    const withNewRow = [
      ...parsed.rows.map((row) => (row.key === "code" ? { ...row, valueText: "00123" } : row)),
      {
        id: createPropertyRowId("override-edit"),
        key: "label",
        valueType: "string" as const,
        valueText: "true",
      },
    ];
    const serialized = JSON.parse(serializeProperties(withNewRow)) as Record<string, unknown>;
    expect(serialized).toEqual({
      code: "00123",
      enabled: "false",
      seats: 4,
      compact: true,
      label: "true",
    });
  });

  it("changes types only when explicitly requested", () => {
    const parsed = propertiesFromValue(JSON.stringify(sourceOverrideProps), "types");
    const enabled = parsed.rows.find((row) => row.key === "enabled");
    expect(enabled).toBeDefined();
    if (!enabled) return;
    const asBoolean = convertPropertyRowType(enabled, "boolean");
    expect(asBoolean.valueType).toBe("boolean");
    expect(asBoolean.valueText).toBe("false");
    const edited = parsed.rows.map((row) => (row.key === "enabled" ? asBoolean : row));
    const serialized = JSON.parse(serializeProperties(edited)) as Record<string, unknown>;
    expect(serialized.enabled).toBe(false);
    expect(serialized.code).toBe("007");
  });
});

describe("UI.2 CMS field options parsing", () => {
  it("parses comma-separated options without losing multiple entries", () => {
    expect(parseCommaSeparatedOptions("Red, Blue, Green")).toEqual(["Red", "Blue", "Green"]);
    expect(parseCommaSeparatedOptions("Red,")).toEqual(["Red"]);
    expect(parseCommaSeparatedOptions(" , Red ,, Blue , ")).toEqual(["Red", "Blue"]);
    expect(formatCommaSeparatedOptions(["Red", "Blue"])).toBe("Red, Blue");
  });
});

describe("UI.2 navigation active ownership", () => {
  it("keeps every navigation destination owned by a single section", () => {
    const seen = new Map<string, string>();
    for (const section of NAV_SECTIONS) {
      for (const href of [section.href, ...section.links.map((link) => link.href)]) {
        expect(seen.has(href), `duplicate nav destination ${href}`).toBe(false);
        seen.set(href, section.id);
      }
    }
  });

  it("resolves a single owner-aware active destination", () => {
    expect(findActiveSection("/admin/business")?.id).toBe("settings");
    expect(findActiveHref("/admin/business")).toBe("/admin/business");
    expect(isActiveHref("/admin/business", "/admin")).toBe(false);
    expect(isActiveHref("/admin/business", "/admin/business")).toBe(true);
    expect(isActiveHref("/admin/business", "/admin/catalog")).toBe(false);
    expect(findActiveSection("/admin")?.id).toBe("overview");
    expect(findActiveSection("/admin/jobs")?.id).toBe("automation");
    expect(findActiveSection("/admin/templates")?.id).toBe("communications");
    expect(findActiveSection("/notices")?.id).toBe("overview");
    expect(findActiveSection("/admin/cms")?.id).toBe("website");
    expect(findActiveSection("/portal/documents")?.id).toBe("customers");
    expect(findActiveSection("/account/mfa")?.id).toBe("overview");
    const activeLinks = NAV_SECTIONS.flatMap((section) => [
      section.href,
      ...section.links.map((link) => link.href),
    ]).filter((href) => isActiveHref("/admin/business", href));
    expect(activeLinks).toEqual(["/admin/business"]);
  });
});

describe("UI.2 shell search handoff", () => {
  it("uses staff scope for admin/account paths and public scope elsewhere", () => {
    expect(shellSearchScope("/admin")).toBe("staff");
    expect(shellSearchScope("/admin/business")).toBe("staff");
    expect(shellSearchScope("/account")).toBe("staff");
    expect(shellSearchScope("/account/mfa")).toBe("staff");
    expect(shellSearchScope("/search", "staff")).toBe("staff");
    expect(shellSearchScope("/search", "portal")).toBe("portal");
    expect(shellSearchScope("/search", "public")).toBe("public");
    expect(shellSearchScope("/search", null)).toBe("public");
    expect(shellSearchScope("/portal")).toBe("portal");
    expect(shellSearchScope("/portal/documents")).toBe("portal");
    expect(shellSearchScope("/")).toBe("public");
    expect(shellSearchScope("/catalog")).toBe("public");
    expect(shellSearchScope("/business")).toBe("public");
  });

  it("consumes a one-shot pending shell query", () => {
    expect(takePendingShellSearch()).toBeNull();
    setPendingShellSearch({ query: "sensitive staff term", locale: "en", scope: "staff" });
    expect(takePendingShellSearch()).toEqual({
      query: "sensitive staff term",
      locale: "en",
      scope: "staff",
    });
    expect(takePendingShellSearch()).toBeNull();
  });

  it("delivers repeated submissions to mounted listeners and clears pending exactly once", () => {
    const received: Array<{ query: string; scope: string }> = [];
    const unsubscribe = subscribeShellSearch((value) => {
      received.push({ query: value.query, scope: value.scope });
    });
    setPendingShellSearch({ query: "SecretA", locale: "en", scope: "staff" });
    setPendingShellSearch({ query: "SecretB", locale: "en", scope: "staff" });
    setPendingShellSearch({ query: "PortalSecret", locale: "en", scope: "portal" });
    expect(received).toEqual([
      { query: "SecretA", scope: "staff" },
      { query: "SecretB", scope: "staff" },
      { query: "PortalSecret", scope: "portal" },
    ]);
    expect(takePendingShellSearch()).toBeNull();
    unsubscribe();
    setPendingShellSearch({ query: "NextMount", locale: "en", scope: "staff" });
    expect(takePendingShellSearch()).toEqual({
      query: "NextMount",
      locale: "en",
      scope: "staff",
    });
    expect(takePendingShellSearch()).toBeNull();
  });
});

describe("UI.2 base typography restoration", () => {
  it("restores heading, paragraph and list hierarchy without brand token aliases", () => {
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
    expect(css).toContain("font-size: 1.875rem");
    expect(css).toContain("margin-block: 0.5rem");
    expect(css).toContain("list-style: disc");
    expect(css).toContain(".public-brand-scope");
    expect(css).not.toMatch(/--brand-/);
  });
});
