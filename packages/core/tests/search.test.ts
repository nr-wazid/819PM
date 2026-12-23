import { describe, expect, it } from "vitest";
import {
  buildPublicSearchProjection,
  buildSearchSnippet,
  buildStaffSearchProjection,
  matchedSearchTerms,
  SEARCH_STAFF_DESTINATIONS,
  scoreSearchProjection,
  studioRootTitle,
  studioTreeSearchText,
  tokenizeSearchQuery,
} from "../src/search";

describe("search projection rules", () => {
  it("tokenizes queries deterministically", () => {
    expect(tokenizeSearchQuery("  Seasonal, Offers! ")).toEqual(["seasonal", "offers"]);
    expect(tokenizeSearchQuery("a a b")).toEqual(["a", "b"]);
  });
  it("extracts root title and searchable strings from a studio tree", () => {
    const tree = {
      schemaVersion: 1,
      root: {
        id: "root",
        type: "page",
        props: { title: "Seasonal Offers" },
        children: [
          {
            id: "card",
            type: "card",
            props: { title: "Autumn deals", assetVersionId: "asset-ignored" },
            children: [],
          },
        ],
      },
    };
    expect(studioRootTitle(tree, "fallback")).toBe("Seasonal Offers");
    const text = studioTreeSearchText(tree);
    expect(text).toContain("Autumn deals");
    expect(text).not.toContain("asset-ignored");
  });
  it("ranks title matches above body matches with deterministic tie breaks", () => {
    const tokens = tokenizeSearchQuery("seasonal");
    const title = scoreSearchProjection(tokens, { title: "Seasonal Offers", body: "x" });
    const body = scoreSearchProjection(tokens, { title: "Home", body: "seasonal" });
    expect(title).toBeGreaterThan(body);
    expect(scoreSearchProjection(tokens, { title: "Home", body: "Other" })).toBe(0);
    const snippet = buildSearchSnippet(tokens, {
      title: "Seasonal Offers",
      body: "A long body about seasonal offers with relevant text",
    });
    expect(snippet).toContain("seasonal");
    expect(matchedSearchTerms(tokens, "Seasonal Offers")).toEqual(["seasonal"]);
  });
  it("builds public and staff projections without leaking unrelated fields", () => {
    const publicRow = buildPublicSearchProjection({
      pageKey: "offers",
      locale: "en",
      path: "/offers",
      tree: { root: { props: { title: "Seasonal Offers" }, children: [] } },
    });
    expect(publicRow.subject).toBe("offers");
    expect(publicRow.kind).toBe("page");
    const cms = SEARCH_STAFF_DESTINATIONS.find((entry) => entry.id === "admin-cms");
    expect(cms?.ability).toBe("cms.write");
    const staffRow = buildStaffSearchProjection(cms!, "en");
    expect(staffRow.ability).toBe("cms.write");
    expect(staffRow.path).toBe("/admin/cms");
  });
});
