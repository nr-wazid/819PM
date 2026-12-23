import { describe, expect, it } from "vitest";
import {
  collectSiteAssetVersionIds,
  isReservedSitePath,
  normalizeSitePath,
  resolveSiteLayoutChain,
  validateSiteRoutes,
} from "../src/index";

describe("M01.A site routing, layouts and assets", () => {
  it("resolves nested layouts and rejects missing layouts", () => {
    expect(resolveSiteLayoutChain("default/wide")).toEqual(["default", "default/wide"]);
    expect(resolveSiteLayoutChain("default/wide/full")).toEqual([
      "default",
      "default/wide",
      "default/wide/full",
    ]);
    expect(resolveSiteLayoutChain("default/missing")).toBeNull();
    expect(resolveSiteLayoutChain("")).toBeNull();
  });

  it("normalizes paths, rejects reserved prefixes and validates route conflicts/loops", () => {
    expect(normalizeSitePath("/Home/")).toBe("/home");
    expect(isReservedSitePath("/api/v1/page")).toBe(true);
    expect(isReservedSitePath("/admin/site")).toBe(true);
    expect(isReservedSitePath("/live")).toBe(true);
    expect(isReservedSitePath("/home")).toBe(false);
    const conflict = validateSiteRoutes([
      { locale: "en", path: "/home", kind: "page", targetKey: "home" },
      { locale: "en", path: "/Home/", kind: "page", targetKey: "other" },
    ]);
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) {
      expect(conflict.issues.some((issue) => issue.code === "route_conflict")).toBe(true);
    }
    const reserved = validateSiteRoutes([
      { locale: "en", path: "/admin/site", kind: "page", targetKey: "admin" },
    ]);
    expect(reserved.ok).toBe(false);
    if (!reserved.ok) {
      expect(reserved.issues.some((issue) => issue.code === "reserved_path")).toBe(true);
    }
    const loop = validateSiteRoutes([
      { locale: "en", path: "/a", kind: "redirect", targetKey: "/b" },
      { locale: "en", path: "/b", kind: "redirect", targetKey: "/a" },
    ]);
    expect(loop.ok).toBe(false);
    if (!loop.ok) {
      expect(loop.issues.some((issue) => issue.code === "route_loop")).toBe(true);
    }
  });

  it("collects unique asset version references from a tree", () => {
    expect(
      collectSiteAssetVersionIds({
        root: {
          props: { assetVersionId: "v-1" },
          children: [
            { props: { image: { assetVersionId: "v-2" } } },
            { props: { nested: { assetVersionId: "v-1" } } },
          ],
        },
      }),
    ).toEqual(["v-1", "v-2"]);
  });
});
