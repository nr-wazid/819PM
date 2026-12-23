import { describe, expect, it } from "vitest";
import {
  runSiteDiagnostics,
  SITE_DIAGNOSTIC_LARGE_ASSET_BYTES,
  SITE_DIAGNOSTIC_MAX_PAGE_NODES,
  SITE_MANUAL_CHECKS,
} from "../src/site-diagnostics";

describe("site diagnostics", () => {
  it("reports low contrast, missing alt, focus issues and performance issues", () => {
    const textNodes = Array.from({ length: SITE_DIAGNOSTIC_MAX_PAGE_NODES }, (_, index) => ({
      id: `text-${index + 1}`,
      type: "text",
      props: { text: `Copy ${index + 1}` },
      children: [],
    }));
    const tree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "Home" },
        children: [
          {
            id: "sec",
            type: "section",
            props: { title: "Hero" },
            children: [
              ...textNodes,
              { id: "img-missing", type: "image", props: { assetVersionId: "v1" }, children: [] },
              {
                id: "img-decorative",
                type: "image",
                props: { decorative: true },
                children: [],
              },
              { id: "img-ok", type: "image", props: { alt: "Tea cup" }, children: [] },
              { id: "btn-missing", type: "button", props: {}, children: [] },
              {
                id: "btn-tab",
                type: "button",
                props: { label: "Order", tabIndex: 2 },
                children: [],
              },
            ],
          },
        ],
      },
    };
    const outcome = runSiteDiagnostics({
      pages: [{ pageKey: "home", locale: "en", path: "/home", tree }],
      assets: [
        {
          assetVersionId: "large-no-variants",
          size: SITE_DIAGNOSTIC_LARGE_ASSET_BYTES + 10,
          variants: [],
        },
        { assetVersionId: "ok", size: 1000, variants: [{ recipe: "thumb" }] },
      ],
      brand: {
        components: {
          button: { background: "#dddddd", color: "#ffffff" },
          body: { background: "#ffffff", color: "#111111" },
        },
      },
    });
    const rules = outcome.findings.map((finding) => `${finding.category}:${finding.rule}`);
    expect(rules).toContain("contrast:contrast_low");
    expect(rules).toContain("alt_text:image_alt_missing");
    expect(rules).toContain("focus:interactive_name_missing");
    expect(rules).toContain("focus:positive_tabindex");
    expect(rules).toContain("performance:large_page_tree");
    expect(rules).toContain("performance:large_asset");
    expect(rules).toContain("performance:asset_variants_missing");
    expect(rules.filter((rule) => rule === "alt_text:image_alt_missing")).toHaveLength(1);
    expect(outcome.findings.find((finding) => finding.rule === "image_alt_missing")?.nodeId).toBe(
      "img-missing",
    );
    expect(outcome.summary.byCategory.contrast).toBe(1);
    expect(outcome.summary.byCategory.alt_text).toBe(1);
    expect(outcome.summary.byCategory.focus).toBe(2);
    expect(outcome.summary.byCategory.performance).toBe(3);
    expect(outcome.summary.total).toBe(7);
    expect(SITE_MANUAL_CHECKS.every((check) => check.label.length > 0)).toBe(true);
  });

  it("returns no findings for a clean manifest", () => {
    const outcome = runSiteDiagnostics({
      pages: [
        {
          pageKey: "home",
          locale: "en",
          path: "/home",
          tree: {
            schemaVersion: 1,
            root: {
              id: "root",
              type: "page",
              props: { title: "Home" },
              children: [
                {
                  id: "card",
                  type: "card",
                  props: { title: "Card" },
                  children: [
                    { id: "img", type: "image", props: { alt: "Tea" }, children: [] },
                    { id: "btn", type: "button", props: { label: "Book" }, children: [] },
                  ],
                },
              ],
            },
          },
        },
      ],
      assets: [{ assetVersionId: "ok", size: 500, variants: [{ recipe: "thumb" }] }],
      brand: {
        components: {
          button: { background: "#2563eb", color: "#ffffff" },
          body: { background: "#ffffff", color: "#111111" },
        },
      },
    });
    expect(outcome.findings).toEqual([]);
    expect(outcome.summary).toEqual({
      total: 0,
      errors: 0,
      warnings: 0,
      infos: 0,
      byCategory: { contrast: 0, alt_text: 0, focus: 0, performance: 0 },
    });
  });
});
