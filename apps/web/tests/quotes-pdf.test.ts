import type { QuoteRecord, QuoteRevisionRecord } from "@sbp/database";
import { describe, expect, it } from "vitest";
import { buildQuotePdf } from "../src/quotes/pdf";

function revision(overrides: Partial<QuoteRevisionRecord> = {}): QuoteRevisionRecord {
  return {
    id: "revision-1",
    quoteId: "quote-1",
    number: 1,
    lines: [
      {
        serviceId: null,
        locationId: null,
        description: "Advisory (phase 1)",
        quantity: 2,
        unitPriceMinor: 150_000,
        adjustmentMinor: -5_000,
        amountMinor: 295_000,
      },
    ],
    currency: "USD",
    totalMinor: 295_000,
    validUntil: Date.UTC(2026, 11, 31),
    terms: "Payment due within 14 days.",
    state: "sent",
    contentDigest: "a".repeat(64),
    sentAt: Date.UTC(2026, 10, 1),
    approvalTokenHash: null,
    templateId: "template-1",
    templateSnapshot: {
      id: "template-1",
      version: 2,
      name: "Advisory Proposal",
      title: "Advisory Proposal",
      intro: "Prepared for your engagement.",
      footer: "Confidential proposal.",
    },
    approvalRequirement: "document_evidence",
    createdAt: Date.UTC(2026, 10, 1),
    updatedAt: Date.UTC(2026, 10, 1),
    revision: 1,
    ...overrides,
  };
}

const quote: QuoteRecord = {
  id: "quote-1",
  contactId: "contact-1",
  currency: "USD",
  createdByUserId: "user-1",
  status: "sent",
  currentRevisionId: "revision-1",
  createdAt: Date.UTC(2026, 10, 1),
  updatedAt: Date.UTC(2026, 10, 1),
  revision: 1,
};

describe("M34.B private quote PDF rendering", () => {
  it("renders deterministic proposal content with frozen template and digest", () => {
    const bytes = buildQuotePdf({
      quote,
      revision: revision(),
      contactDisplay: "Proposal Client (A)",
    });
    const text = new TextDecoder().decode(bytes);
    const again = buildQuotePdf({
      quote,
      revision: revision(),
      contactDisplay: "Proposal Client (A)",
    });
    expect(Array.from(bytes)).toEqual(Array.from(again));
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.endsWith("%%EOF\n")).toBe(true);
    expect(text).toContain("Advisory Proposal");
    expect(text).toContain("Prepared for your engagement.");
    expect(text).toContain("Confidential proposal.");
    expect(text).toContain("Advisory \\(phase 1\\)");
    expect(text).toContain("Total: 2950.00 USD");
    expect(text).toContain(`Revision content digest: ${"a".repeat(64)}`);
    expect(text).toContain("Approval requirement: document_evidence");
  });

  it("paginates long terms and rejects invalid approval requirement text", () => {
    const bytes = buildQuotePdf({
      quote,
      revision: revision({
        terms: Array.from({ length: 260 }, (_, index) => `Term ${index + 1} applies.`).join(" "),
        approvalRequirement: "signed_document_evidence",
      }),
      contactDisplay: null,
    });
    const text = new TextDecoder().decode(bytes);
    expect(text).toMatch(/\/Count [2-9][0-9]*/);
    expect(text).toContain("Term 260 applies.");
    expect(text).toContain("Accepted document evidence with a customer signature required");
  });
});
