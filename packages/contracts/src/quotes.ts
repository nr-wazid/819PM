import { z } from "zod";

export const quoteCurrencySchema = z.string().regex(/^[A-Z]{3}$/);
export const quoteStatusSchema = z.enum(["draft", "sent", "expired", "accepted", "declined"]);
export type QuoteStatus = z.infer<typeof quoteStatusSchema>;
export const quoteRevisionStateSchema = z.enum([
  "draft",
  "sent",
  "expired",
  "superseded",
  "accepted",
  "declined",
]);
export type QuoteRevisionState = z.infer<typeof quoteRevisionStateSchema>;
export const quoteDecisionOutcomeSchema = z.enum(["accepted", "declined"]);
export const quoteApprovalRequirementSchema = z.enum([
  "none",
  "document_evidence",
  "signed_document_evidence",
]);
export type QuoteApprovalRequirement = z.infer<typeof quoteApprovalRequirementSchema>;
export const quoteTemplateSnapshotSchema = z
  .object({
    id: z.string().min(1),
    version: z.number().int().positive(),
    name: z.string().min(1).max(120),
    title: z.string().min(1).max(200),
    intro: z.string().max(3000),
    footer: z.string().max(1000),
  })
  .strict();
export type QuoteTemplateSnapshot = z.infer<typeof quoteTemplateSnapshotSchema>;
export const quoteTemplateSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).max(120),
    title: z.string().min(1).max(200),
    intro: z.string().max(3000),
    footer: z.string().max(1000),
    defaultTerms: z.string().min(1).max(5000),
    validityDays: z.number().int().min(1).max(365),
    approvalRequirement: quoteApprovalRequirementSchema,
    version: z.number().int().positive(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type QuoteTemplate = z.infer<typeof quoteTemplateSchema>;
export const quoteTemplateUpsertRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(200),
    intro: z.string().trim().max(3000).optional(),
    footer: z.string().trim().max(1000).optional(),
    defaultTerms: z.string().trim().min(1).max(5000),
    validityDays: z.number().int().min(1).max(365),
    approvalRequirement: quoteApprovalRequirementSchema.optional(),
  })
  .strict();
export type QuoteTemplateUpsertRequest = z.infer<typeof quoteTemplateUpsertRequestSchema>;
export const quoteTemplateResponseSchema = z.object({ template: quoteTemplateSchema }).strict();
export const quoteTemplateListResponseSchema = z
  .object({ templates: z.array(quoteTemplateSchema) })
  .strict();

export const quoteLineInputSchema = z
  .object({
    serviceId: z.string().min(1).max(120).optional(),
    locationId: z.string().min(1).max(120).optional(),
    description: z.string().trim().min(1).max(300).optional(),
    quantity: z.number().int().min(1).max(1000),
    unitPriceMinor: z.number().int().min(0).max(1_000_000_000).optional(),
    adjustmentMinor: z.number().int().min(-1_000_000_000).max(1_000_000_000).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.serviceId !== undefined || value.locationId !== undefined) {
      if (!value.serviceId || !value.locationId) {
        ctx.addIssue({
          code: "custom",
          path: ["serviceId"],
          message: "Catalog quote lines require serviceId and locationId.",
        });
      }
      return;
    }
    if (!value.description || value.unitPriceMinor === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["description"],
        message: "Custom quote lines require description and unitPriceMinor.",
      });
    }
  });
export type QuoteLineInput = z.infer<typeof quoteLineInputSchema>;

export const quoteLineSchema = z
  .object({
    serviceId: z.string().min(1).max(120).nullable(),
    locationId: z.string().min(1).max(120).nullable(),
    description: z.string().min(1).max(300),
    quantity: z.number().int().min(1).max(1000),
    unitPriceMinor: z.number().int().nonnegative(),
    adjustmentMinor: z.number().int(),
    amountMinor: z.number().int().nonnegative(),
  })
  .strict();
export type QuoteLine = z.infer<typeof quoteLineSchema>;

export const quoteDecisionSchema = z
  .object({
    revisionId: z.string().min(1),
    quoteId: z.string().min(1),
    actorKey: z.string().min(1).max(160),
    outcome: quoteDecisionOutcomeSchema,
    evidenceId: z.string().min(1).max(120).nullable(),
    revisionDigest: z.string().regex(/^[0-9a-f]{64}$/),
    at: z.number().int().nonnegative(),
  })
  .strict();
export type QuoteDecision = z.infer<typeof quoteDecisionSchema>;

export const quoteRevisionSchema = z
  .object({
    id: z.string().min(1),
    quoteId: z.string().min(1),
    number: z.number().int().positive(),
    lines: z.array(quoteLineSchema).min(1),
    currency: quoteCurrencySchema,
    totalMinor: z.number().int().nonnegative(),
    validUntil: z.number().int().nonnegative(),
    terms: z.string().min(1).max(5000),
    state: quoteRevisionStateSchema,
    contentDigest: z.string().regex(/^[0-9a-f]{64}$/),
    sentAt: z.number().int().nonnegative().nullable(),
    templateId: z.string().min(1).nullable(),
    templateSnapshot: quoteTemplateSnapshotSchema.nullable(),
    approvalRequirement: quoteApprovalRequirementSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type QuoteRevision = z.infer<typeof quoteRevisionSchema>;

export const quoteSchema = z
  .object({
    id: z.string().min(1),
    contactId: z.string().min(1),
    contactDisplay: z.string().min(1),
    currency: quoteCurrencySchema,
    status: quoteStatusSchema,
    currentRevisionId: z.string().min(1).nullable(),
    currentRevision: quoteRevisionSchema.nullable(),
    revisions: z.array(quoteRevisionSchema),
    decisions: z.array(quoteDecisionSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Quote = z.infer<typeof quoteSchema>;

export const quoteCreateRequestSchema = z
  .object({
    contactId: z.string().min(1).max(120),
    currency: quoteCurrencySchema,
    lines: z.array(quoteLineInputSchema).min(1).max(50),
    validUntil: z.number().int().positive().optional(),
    terms: z.string().trim().min(1).max(5000).optional(),
    templateId: z.string().min(1).max(120).optional(),
    approvalRequirement: quoteApprovalRequirementSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.templateId && (value.validUntil === undefined || value.terms === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["validUntil"],
        message: "Provide validUntil and terms or select a quote template.",
      });
    }
  });
export type QuoteCreateRequest = z.infer<typeof quoteCreateRequestSchema>;

export const quoteRevisionCreateRequestSchema = z
  .object({
    lines: z.array(quoteLineInputSchema).min(1).max(50),
    validUntil: z.number().int().positive().optional(),
    terms: z.string().trim().min(1).max(5000).optional(),
    templateId: z.string().min(1).max(120).optional(),
    approvalRequirement: quoteApprovalRequirementSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.templateId && (value.validUntil === undefined || value.terms === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["validUntil"],
        message: "Provide validUntil and terms or select a quote template.",
      });
    }
  });
export type QuoteRevisionCreateRequest = z.infer<typeof quoteRevisionCreateRequestSchema>;

export const quoteResponseSchema = z.object({ quote: quoteSchema }).strict();
export const quoteListResponseSchema = z.object({ quotes: z.array(quoteSchema) }).strict();
export const quoteSendResponseSchema = z
  .object({
    quote: quoteSchema,
    revision: quoteRevisionSchema,
    approvalToken: z.string().min(16).max(256),
    approvalPath: z.string().min(1).max(300),
  })
  .strict();
export const quoteDecisionRequestSchema = z
  .object({
    outcome: z.enum(["accept", "decline"]),
    evidenceId: z.string().min(1).max(120).optional(),
  })
  .strict();
export type QuoteDecisionRequest = z.infer<typeof quoteDecisionRequestSchema>;
export const quoteDecisionReceiptSchema = z
  .object({
    revisionId: z.string().min(1),
    outcome: quoteDecisionOutcomeSchema,
    actorKey: z.string().min(1).max(160),
    evidenceId: z.string().min(1).max(120).nullable(),
    revisionDigest: z.string().regex(/^[0-9a-f]{64}$/),
    at: z.number().int().nonnegative(),
  })
  .strict();
export const quoteDecisionResponseSchema = z
  .object({
    quoteId: z.string().min(1),
    status: quoteStatusSchema,
    replayed: z.boolean(),
    receipt: quoteDecisionReceiptSchema,
  })
  .strict();
export const portalQuoteSchema = z
  .object({
    id: z.string().min(1),
    currency: quoteCurrencySchema,
    status: quoteStatusSchema,
    revisions: z.array(quoteRevisionSchema),
    decisions: z.array(quoteDecisionSchema),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const portalQuotesResponseSchema = z.object({ quotes: z.array(portalQuoteSchema) }).strict();
