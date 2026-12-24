import { describe, expect, it } from "vitest";
import {
  apiErrorCodeSchema,
  crmBulkApplyRequestSchema,
  crmBulkApplyResponseSchema,
  crmBulkPreviewResponseSchema,
  crmContactDetailResponseSchema,
  crmContactListResponseSchema,
  crmExportResponseSchema,
  crmImportRequestSchema,
  crmImportResponseSchema,
  crmTagCreateResponseSchema,
  crmTagSummaryListResponseSchema,
} from "../src/index";

describe("M16.C CRM transfer contracts", () => {
  it("validates import requests and rejects invalid envelopes", () => {
    const parsed = crmImportRequestSchema.parse({
      idempotencyKey: "import-batch-1",
      rows: [
        {
          rowKey: "r1",
          display: "Example",
          channels: [{ kind: "email", value: "a@example.test" }],
          tags: ["VIP"],
          fields: { tier: "gold" },
        },
        { rowKey: "r2", contactId: "c1", tags: ["Follow Up"] },
      ],
    });
    expect(parsed.rows).toHaveLength(2);
    expect(crmImportRequestSchema.safeParse({ idempotencyKey: "x", rows: [] }).success).toBe(false);
    expect(
      crmImportRequestSchema.safeParse({
        idempotencyKey: "bad key!!",
        rows: [{ display: "Example" }],
      }).success,
    ).toBe(false);
    expect(
      crmImportRequestSchema.safeParse({
        idempotencyKey: "import-batch-2",
        rows: [{ extra: true }],
      }).success,
    ).toBe(false);
  });

  it("validates per-row import outcomes and replayed response shape", () => {
    const response = crmImportResponseSchema.parse({
      runId: "run-1",
      idempotencyKey: "import-batch-1",
      replayed: true,
      totalRows: 1,
      created: 1,
      updated: 0,
      candidates: 0,
      skipped: 0,
      errors: 0,
      rows: [
        {
          rowNumber: 1,
          rowKey: "r1",
          outcome: "created",
          reason: null,
          contactId: "c1",
          reviewId: null,
          channelsAdded: 1,
          tagsAdded: 1,
          fieldsChanged: 1,
        },
      ],
    });
    expect(response.rows[0]?.outcome).toBe("created");
    expect(
      crmImportResponseSchema.safeParse({ ...response, rows: [{ outcome: "unknown" }] }).success,
    ).toBe(false);
  });

  it("validates bulk preview/apply contracts and unique targets", () => {
    expect(
      crmBulkApplyRequestSchema.safeParse({
        idempotencyKey: "bulk-1",
        targetIds: ["c1", "c2"],
        changes: { addTags: ["VIP"], removeTags: ["Cold"], fields: { tier: "gold" } },
      }).success,
    ).toBe(true);
    expect(
      crmBulkApplyRequestSchema.safeParse({
        idempotencyKey: "bulk-1",
        targetIds: ["c1", "c1"],
        changes: { addTags: ["VIP"] },
      }).success,
    ).toBe(false);
    const preview = crmBulkPreviewResponseSchema.parse({
      wouldUpdate: 1,
      skipped: 1,
      outcomes: [
        {
          targetId: "c1",
          outcome: "would_update",
          reason: null,
          tagsAdded: 1,
          tagsRemoved: 0,
          fieldsChanged: 0,
        },
        {
          targetId: "c2",
          outcome: "would_skip",
          reason: "contact_unavailable",
          tagsAdded: 0,
          tagsRemoved: 0,
          fieldsChanged: 0,
        },
      ],
    });
    expect(preview.outcomes[1]?.reason).toBe("contact_unavailable");
    const applied = crmBulkApplyResponseSchema.parse({
      runId: "bulk-run-1",
      idempotencyKey: "bulk-1",
      replayed: false,
      updated: 1,
      skipped: 1,
      tagsAdded: 1,
      tagsRemoved: 0,
      fieldsChanged: 0,
      outcomes: [
        {
          targetId: "c1",
          outcome: "updated",
          reason: null,
          contactId: "c1",
          revision: 2,
          tagsAdded: 1,
          tagsRemoved: 0,
          fieldsChanged: 0,
        },
        {
          targetId: "c2",
          outcome: "skipped",
          reason: "contact_unavailable",
          contactId: null,
          revision: null,
          tagsAdded: 0,
          tagsRemoved: 0,
          fieldsChanged: 0,
        },
      ],
    });
    expect(applied.outcomes).toHaveLength(2);
  });

  it("validates export rows, tags, contact responses and new error codes", () => {
    const tag = {
      id: "tag-1",
      contactId: "c1",
      label: "VIP",
      normalized: "vip",
      createdAt: 1,
    };
    expect(crmTagCreateResponseSchema.parse({ tag, created: true }).created).toBe(true);
    expect(
      crmTagSummaryListResponseSchema.parse({
        tags: [{ label: "VIP", normalized: "vip", contactCount: 2 }],
      }).tags[0]?.contactCount,
    ).toBe(2);
    const contact = {
      id: "c1",
      display: "Example",
      ownerUserId: null,
      state: "active",
      mergedIntoId: null,
      fields: { tier: "gold" },
      createdAt: 1,
      updatedAt: 1,
      revision: 1,
    };
    const channels = [
      {
        id: "ch-1",
        contactId: "c1",
        kind: "email",
        normalized: "a@example.test",
        verifiedAt: 1,
        createdAt: 1,
      },
    ];
    expect(
      crmContactListResponseSchema.parse({ contacts: [{ contact, channels, tags: [tag] }] })
        .contacts[0]?.tags[0]?.label,
    ).toBe("VIP");
    expect(
      crmContactDetailResponseSchema.parse({
        contact,
        channels,
        tags: [tag],
        leads: [],
        activities: [],
        notes: [],
      }).tags,
    ).toHaveLength(1);
    expect(
      crmContactListResponseSchema.safeParse({ contacts: [{ contact, channels }] }).success,
    ).toBe(false);
    const exported = crmExportResponseSchema.parse({
      format: "crm.contacts",
      version: 1,
      generatedAt: 5,
      scope: "installation",
      rowCount: 0,
      maskedFields: ["contact:fields.secret"],
      rows: [],
    });
    expect(exported.maskedFields).toEqual(["contact:fields.secret"]);
    expect(apiErrorCodeSchema.safeParse("CRM_IMPORT_CONFLICT").success).toBe(true);
    expect(apiErrorCodeSchema.safeParse("CRM_BULK_CONFLICT").success).toBe(true);
    expect(apiErrorCodeSchema.safeParse("CRM_IMPORT_NOT_FOUND").success).toBe(true);
  });
});
