import { describe, expect, it } from "vitest";
import {
  apiErrorResponseSchema,
  apiVersionResponseSchema,
  connectionRenewRequestSchema,
  connectionSummarySchema,
  designDetailResponseSchema,
  designIssueSchema,
  designPreviewRequestSchema,
  liveResponseSchema,
  presetDefaultCollectionSchema,
  readyResponseSchema,
  searchReindexRequestSchema,
  searchResponseSchema,
  searchScopeSchema,
  setupOverviewResponseSchema,
  studioRenderModelSchema,
} from "../src/index";

const TRACE_ID = "11111111-1111-4111-8111-111111111111";

describe("K01-1 API version contract", () => {
  it("accepts only the exact major version object", () => {
    expect(apiVersionResponseSchema.parse({ apiMajor: 1 })).toEqual({ apiMajor: 1 });
    expect(apiVersionResponseSchema.safeParse({ apiMajor: 2 }).success).toBe(false);
    expect(apiVersionResponseSchema.safeParse({ apiMajor: 1, build: "x" }).success).toBe(false);
    expect(apiVersionResponseSchema.safeParse({}).success).toBe(false);
  });

  it("validates probe payloads without exposing machine details", () => {
    expect(liveResponseSchema.parse({ status: "ok" })).toEqual({ status: "ok" });
    expect(readyResponseSchema.parse({ status: "ready" })).toEqual({ status: "ready" });
    expect(readyResponseSchema.safeParse({ status: "ready", checks: {} }).success).toBe(false);
  });
});

describe("K01-2 typed error contract", () => {
  it("requires code, safe message, uuid trace and retryable flag", () => {
    const parsed = apiErrorResponseSchema.parse({
      code: "NOT_FOUND",
      message: "No API operation exists at this address.",
      traceId: TRACE_ID,
      retryable: false,
    });
    expect(parsed.traceId).toBe(TRACE_ID);
    expect(apiErrorResponseSchema.safeParse({ code: "NOT_FOUND", message: "x" }).success).toBe(
      false,
    );
    expect(
      apiErrorResponseSchema.safeParse({
        code: "NOT_FOUND",
        message: "x",
        traceId: "not-a-uuid",
        retryable: false,
      }).success,
    ).toBe(false);
    expect(
      apiErrorResponseSchema.safeParse({
        code: "NOT_FOUND",
        message: "x",
        traceId: TRACE_ID,
        retryable: false,
        stack: "leak",
      }).success,
    ).toBe(false);
  });
});

describe("M02.B shared contracts", () => {
  it("derives preset default collection fields from the shared CMS field schema", () => {
    const parsed = presetDefaultCollectionSchema.parse({
      key: "treatments",
      fields: [
        { key: "title", label: "Title", type: "text", required: true, unique: false },
        { key: "description", type: "rich_text" },
        {
          key: "items",
          type: "repeater",
          subfields: [
            { key: "name", type: "text", required: true },
            { key: "price", type: "number", min: 0 },
          ],
        },
      ],
    });
    expect(parsed.fields.map((field) => field.type)).toEqual(["text", "rich_text", "repeater"]);
    expect(
      presetDefaultCollectionSchema.safeParse({
        key: "broken",
        fields: [{ key: "items", type: "repeater" }],
      }).success,
    ).toBe(false);
  });

  it("carries subfield issues and affected pages on design responses", () => {
    const issue = designIssueSchema.parse({
      code: "missing_subfield",
      severity: "error",
      nodeId: "item-title",
      fieldId: "f_items",
      sourceKey: "treatments",
      subfield: "name",
      message: "Missing subfield name",
    });
    expect(issue.subfield).toBe("name");
    const detail = designDetailResponseSchema.parse({
      design: {
        id: "d1",
        pageKey: "home",
        locale: "en",
        headRevisionId: null,
        createdAt: 1,
        updatedAt: 1,
        revision: 1,
      },
      headRevision: null,
      revisions: [],
      affectedPages: [{ designId: "d1", pageKey: "home", locale: "en", sharedKeys: ["promo"] }],
    });
    expect(detail.affectedPages[0]?.sharedKeys).toEqual(["promo"]);
  });
});

describe("M02.C restricted render contracts", () => {
  it("parses the shared render model and isolated script slot descriptors", () => {
    const render = studioRenderModelSchema.parse({
      scopedCss: '[data-studio-node="promo"] { color: #112233; }',
      components: [
        {
          nodeId: "promo",
          componentKey: "studio.promo",
          extensionKey: "promo-ext",
          extensionVersion: "1.0.0",
          props: { title: "Promo" },
        },
      ],
      scriptSlots: [
        {
          nodeId: "slot",
          slotKey: "analytics-slot",
          scriptId: "script-1",
          provider: "analytics",
          purpose: "Visit measurement",
          placement: "head",
          origin: "https://analytics.example.test",
          digest: "a".repeat(64),
          consentCategory: "analytics",
          isolated: true,
        },
      ],
    });
    expect(render.scriptSlots[0]?.isolated).toBe(true);
    expect(
      studioRenderModelSchema.safeParse({
        scopedCss: "",
        components: [],
        scriptSlots: [{ ...render.scriptSlots[0], isolated: false }],
      }).success,
    ).toBe(false);
    expect(designPreviewRequestSchema.parse({}).revisionId).toBeUndefined();
    expect(designPreviewRequestSchema.safeParse({ revisionId: "r1" }).success).toBe(true);
  });
});

describe("M07.B search scope contracts", () => {
  it("accepts portal scope and service/document alternatives while rejecting unknown scopes", () => {
    expect(searchScopeSchema.parse("portal")).toBe("portal");
    expect(searchScopeSchema.safeParse("other").success).toBe(false);
    expect(searchReindexRequestSchema.parse({ audience: "portal" }).audience).toBe("portal");
    const response = searchResponseSchema.parse({
      items: [
        {
          subject: "service:svc-1",
          audience: "public",
          locale: "en",
          path: "/catalog?location=loc-1&locale=en",
          title: "Seasonal Cut",
          snippet: "service fixed USD 45.00",
          matchedTerms: ["seasonal"],
        },
      ],
      next: null,
      suggestions: [],
      alternatives: [
        { label: "Seasonal Cut", path: "/catalog?location=loc-1&locale=en", kind: "service" },
        { label: "Passport copy", path: "/portal/documents", kind: "document" },
      ],
    });
    expect(response.alternatives.map((entry) => entry.kind)).toEqual(["service", "document"]);
  });
});

describe("M47.C provider expiry contracts", () => {
  it("accepts renewal input while requiring at least one recovery field", () => {
    expect(connectionRenewRequestSchema.parse({ expiresAt: 1_800_000_000_000 }).expiresAt).toBe(
      1_800_000_000_000,
    );
    expect(connectionRenewRequestSchema.parse({ secret: "new-provider-secret" }).secret).toBe(
      "new-provider-secret",
    );
    expect(connectionRenewRequestSchema.parse({ expiresAt: null }).expiresAt).toBeNull();
    expect(connectionRenewRequestSchema.safeParse({}).success).toBe(false);
    expect(connectionRenewRequestSchema.safeParse({ expiresAt: 0 }).success).toBe(false);
  });

  it("exposes provider expiry state and reopened readiness in setup overview", () => {
    const connection = connectionSummarySchema.parse({
      id: "conn-1",
      kind: "payments",
      provider: "test",
      label: "Local payments",
      config: { paymentAccount: "acct_1" },
      scopes: [],
      state: "connected",
      capabilities: ["payments.charge"],
      checkedAt: 100,
      expiresAt: 200,
      lastErrorCode: null,
      createdAt: 50,
      updatedAt: 100,
    });
    expect(connection.expiresAt).toBe(200);
    const step = {
      key: "connections",
      label: "External connections",
      required: true,
      status: "pending",
      why: "Required provider expired.",
      fix: "Renew and test.",
      href: "/admin/setup#provider-recovery",
    };
    const overview = setupOverviewResponseSchema.parse({
      setup: {
        presetKey: "cafe",
        presetNumber: 1,
        step: "connections",
        version: 2,
        completed: false,
        reopened: true,
        completedAt: 150,
      },
      steps: [step],
      next: step,
      blocking: [
        {
          step: "connections",
          severity: "blocking",
          why: "Required provider expired.",
          fix: "Renew and test.",
          href: "/admin/setup#provider-recovery",
        },
      ],
      warnings: [],
      domains: [],
      providers: [
        {
          connectionId: "conn-1",
          kind: "payments",
          provider: "test",
          label: "Local payments",
          required: true,
          state: "expired",
          expiresAt: 200,
          checkedAt: 100,
          lastErrorCode: null,
          recovery: "Renew the provider credential or expiry and test the connection.",
          href: "/admin/setup#provider-recovery",
        },
      ],
      siteAddress: "http://localhost:3000",
      live: { active: true, releaseId: "rel-1", generation: 1 },
    });
    expect(overview.setup.reopened).toBe(true);
    expect(overview.providers[0]?.state).toBe("expired");
    expect(
      setupOverviewResponseSchema.safeParse({
        ...overview,
        providers: [{ ...overview.providers[0], state: "new-unknown-state" }],
      }).success,
    ).toBe(false);
  });
});
