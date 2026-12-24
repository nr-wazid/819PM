import { describe, expect, it } from "vitest";
import {
  buildDocumentSearchProjection,
  buildPublicSearchProjection,
  buildSearchSnippet,
  buildServiceSearchProjection,
  buildStaffSearchProjection,
  documentSearchPath,
  documentSearchSubject,
  matchedSearchTerms,
  SEARCH_STAFF_DESTINATIONS,
  scoreSearchProjection,
  serviceSearchPath,
  serviceSearchSubject,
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
  it("builds service projections with safe links and price display without inferring zero", () => {
    const service = buildServiceSearchProjection({
      serviceId: "svc-1",
      title: "Seasonal Cut",
      kind: "service",
      pricing: "starting",
      active: true,
      bookable: true,
      durationMin: 45,
      categoryName: "Hair",
      locationId: "loc-1",
      locationName: "Downtown",
      amount: 4500,
      currency: "USD",
      visible: true,
      locale: "fr",
    });
    expect(service.subject).toBe("service:svc-1");
    expect(service.subject).toBe(serviceSearchSubject("svc-1"));
    expect(service.path).toBe("/catalog?location=loc-1&locale=fr&service=svc-1");
    expect(service.path).toBe(serviceSearchPath("loc-1", "fr", "svc-1"));
    expect(service.title).toBe("Seasonal Cut");
    expect(String(service.body)).toContain("From USD 45.00");
    expect(String(service.body)).toContain("Downtown");
    const quote = buildServiceSearchProjection({
      serviceId: "svc-2",
      title: "Consultation",
      kind: "service",
      pricing: "quote",
      active: true,
      bookable: false,
      durationMin: null,
      categoryName: null,
      locationId: "loc-1",
      locationName: "Downtown",
      amount: null,
      currency: "USD",
      visible: true,
      locale: "en",
    });
    expect(String(quote.body)).toContain("Quote");
    expect(String(quote.body)).not.toContain("USD 0.00");
  });
  it("builds document metadata projections distinct for staff and portal", () => {
    const staffDoc = buildDocumentSearchProjection({
      itemId: "item-1",
      checklistId: "check-1",
      contactId: "contact-1",
      label: "Passport copy",
      required: true,
      itemState: "requested",
      checklistState: "open",
      versions: [{ number: 1, filename: "passport-scan.pdf", state: "ready_for_review" }],
      locale: "en",
      channel: "staff",
    });
    expect(staffDoc.subject).toBe(documentSearchSubject("item-1"));
    expect(staffDoc.path).toBe("/admin/documents?checklist=check-1");
    expect(staffDoc.path).toBe(documentSearchPath("check-1", "staff"));
    expect(String(staffDoc.body)).toContain("passport-scan.pdf");
    expect(JSON.stringify(staffDoc)).not.toContain("digest");
    const portalDoc = buildDocumentSearchProjection({
      itemId: "item-1",
      checklistId: "check-1",
      contactId: "contact-1",
      label: "Passport copy",
      required: true,
      itemState: "requested",
      checklistState: "open",
      versions: [],
      locale: "fr",
      channel: "portal",
    });
    expect(portalDoc.path).toBe("/portal/documents");
    expect(portalDoc.channel).toBe("portal");
    expect(portalDoc.contactId).toBe("contact-1");
  });
});
