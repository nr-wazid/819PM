import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isActivePortalHref, PORTAL_NAV_ITEMS } from "@/ui/portal-nav";
import {
  brandTokensFromPreview,
  FALLBACK_PUBLIC_BRAND,
  isDarkHexColor,
  publicBrandFontFaceCss,
  publicBrandStyle,
} from "@/ui/public-brand-tokens";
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
  const preview = {
    revision: {
      resolvedTokens: {
        "color.accent": "#0f766e",
        "color.onAccent": "#ffffff",
      },
      components: {
        button: { background: "#b45309", color: "#ffffff" },
        body: { background: "#faf7f2", color: "#1c1917", font: "Cafe Display" },
        heading: { color: "#292524", font: "Cafe Heading" },
      },
    },
    fonts: [{ id: "font-1", family: "Cafe Display", weight: 600 }],
  };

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
    ]);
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
