import { z } from "zod";

export const documentContentTypeSchema = z.enum([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "text/plain",
]);
export type DocumentContentType = z.infer<typeof documentContentTypeSchema>;
export const documentChecklistStateSchema = z.enum(["open", "completed", "cancelled"]);
export type DocumentChecklistState = z.infer<typeof documentChecklistStateSchema>;
export const documentRequirementItemStateSchema = z.enum([
  "requested",
  "quarantined",
  "ready_for_review",
  "accepted",
  "needs_changes",
]);
export type DocumentRequirementItemState = z.infer<typeof documentRequirementItemStateSchema>;
export const documentVersionStateSchema = z.enum([
  "quarantined",
  "ready_for_review",
  "accepted",
  "needs_changes",
]);
export type DocumentVersionState = z.infer<typeof documentVersionStateSchema>;

export const documentVersionViewSchema = z
  .object({
    id: z.string().min(1),
    itemId: z.string().min(1),
    number: z.number().int().positive(),
    filename: z.string().min(1).max(200),
    contentType: documentContentTypeSchema,
    size: z.number().int().nonnegative(),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    state: documentVersionStateSchema,
    reviewReason: z.string().max(500).nullable(),
    reviewedByUserId: z.string().min(1).nullable(),
    reviewedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type DocumentVersionView = z.infer<typeof documentVersionViewSchema>;

export const documentFileGrantViewSchema = z
  .object({
    id: z.string().min(1),
    versionId: z.string().min(1),
    subject: z.string().min(1).max(160),
    expiresAt: z.number().int().nonnegative(),
    scope: z.string().min(1),
    note: z.string().max(500).nullable(),
    revokedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type DocumentFileGrantView = z.infer<typeof documentFileGrantViewSchema>;
export const documentReminderStateSchema = z.enum(["scheduled", "sent", "cancelled"]);
export const documentReminderSchema = z
  .object({
    id: z.string().min(1),
    checklistId: z.string().min(1),
    sourceKey: z.string().min(1),
    scheduledFor: z.number().int().nonnegative(),
    state: documentReminderStateSchema,
    note: z.string().max(500).nullable(),
    sentAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type DocumentReminderView = z.infer<typeof documentReminderSchema>;
export const documentSignatureSchema = z
  .object({
    id: z.string().min(1),
    versionId: z.string().min(1),
    signerSubject: z.string().min(1).max(200),
    signerUserId: z.string().min(1).max(120),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    statement: z.string().min(1).max(500),
    evidence: z.record(z.string(), z.unknown()),
    signedAt: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type DocumentSignatureView = z.infer<typeof documentSignatureSchema>;
export const documentSignatureCreateRequestSchema = z
  .object({
    versionNumber: z.number().int().positive(),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    intent: z.literal("sign_document"),
    statement: z.string().trim().min(3).max(500),
    regulated: z.boolean().optional(),
  })
  .strict();
export const documentSignatureCreateResponseSchema = z
  .object({ signature: documentSignatureSchema, replayed: z.boolean() })
  .strict();
export const documentSignatureListResponseSchema = z
  .object({ signatures: z.array(documentSignatureSchema) })
  .strict();

export const documentItemViewSchema = z
  .object({
    id: z.string().min(1),
    checklistId: z.string().min(1),
    label: z.string().min(1).max(200),
    required: z.boolean(),
    allowedTypes: z.array(documentContentTypeSchema).min(1),
    state: documentRequirementItemStateSchema,
    versions: z.array(documentVersionViewSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type DocumentItemView = z.infer<typeof documentItemViewSchema>;

export const documentChecklistViewSchema = z
  .object({
    id: z.string().min(1),
    contactId: z.string().min(1),
    contactDisplay: z.string().min(1),
    ownerUserId: z.string().min(1),
    dueAt: z.number().int().nonnegative().nullable(),
    state: documentChecklistStateSchema,
    items: z.array(documentItemViewSchema),
    grants: z.array(documentFileGrantViewSchema),
    reminders: z.array(documentReminderSchema),
    signatures: z.array(documentSignatureSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type DocumentChecklistView = z.infer<typeof documentChecklistViewSchema>;

export const documentChecklistCreateItemSchema = z
  .object({
    label: z.string().trim().min(1).max(200),
    required: z.boolean().optional(),
    allowedTypes: z.array(documentContentTypeSchema).min(1).max(4).optional(),
  })
  .strict();
export const documentChecklistCreateRequestSchema = z
  .object({
    contactId: z.string().min(1).max(120),
    ownerUserId: z.string().min(1).max(120),
    dueAt: z.number().int().nonnegative().nullable().optional(),
    items: z.array(documentChecklistCreateItemSchema).min(1).max(20),
  })
  .strict();
export type DocumentChecklistCreateRequest = z.infer<typeof documentChecklistCreateRequestSchema>;
export const documentChecklistCreateResponseSchema = z
  .object({ checklist: documentChecklistViewSchema })
  .strict();
export const documentChecklistListResponseSchema = z
  .object({ checklists: z.array(documentChecklistViewSchema) })
  .strict();
export const documentChecklistResponseSchema = z
  .object({ checklist: documentChecklistViewSchema })
  .strict();

export const documentVersionReviewRequestSchema = z
  .object({
    decision: z.enum(["accept", "needs_changes"]),
    reason: z.string().trim().max(500).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.decision === "needs_changes" && (value.reason ?? "").length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "A reason is required when requesting changes.",
      });
    }
  });
export type DocumentVersionReviewRequest = z.infer<typeof documentVersionReviewRequestSchema>;
export const documentVersionReviewResponseSchema = z
  .object({
    version: documentVersionViewSchema,
    itemState: documentRequirementItemStateSchema,
    checklistState: documentChecklistStateSchema,
  })
  .strict();
export const documentGrantCreateRequestSchema = z
  .object({
    subject: z
      .string()
      .min(1)
      .max(160)
      .regex(/^contact:[^\s]+$/),
    expiresAt: z.number().int().positive(),
    scope: z.literal("download").optional(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type DocumentGrantCreateRequest = z.infer<typeof documentGrantCreateRequestSchema>;
export const documentGrantCreateResponseSchema = z
  .object({ grant: documentFileGrantViewSchema })
  .strict();
export const documentGrantRevokeResponseSchema = z
  .object({ grant: documentFileGrantViewSchema })
  .strict();

export const portalDocumentVersionSchema = z
  .object({
    id: z.string().min(1),
    itemId: z.string().min(1),
    number: z.number().int().positive(),
    filename: z.string().min(1).max(200),
    contentType: documentContentTypeSchema,
    size: z.number().int().nonnegative(),
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    state: documentVersionStateSchema,
    reviewReason: z.string().max(500).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
    canDownload: z.boolean(),
    canSign: z.boolean(),
    signature: documentSignatureSchema.nullable(),
  })
  .strict();
export const portalDocumentItemSchema = z
  .object({
    id: z.string().min(1),
    checklistId: z.string().min(1),
    label: z.string().min(1).max(200),
    required: z.boolean(),
    allowedTypes: z.array(documentContentTypeSchema).min(1),
    state: documentRequirementItemStateSchema,
    canUpload: z.boolean(),
    versions: z.array(portalDocumentVersionSchema),
  })
  .strict();
export const portalDocumentChecklistSchema = z
  .object({
    id: z.string().min(1),
    state: documentChecklistStateSchema,
    dueAt: z.number().int().nonnegative().nullable(),
    items: z.array(portalDocumentItemSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const portalDocumentsResponseSchema = z
  .object({ checklists: z.array(portalDocumentChecklistSchema) })
  .strict();
export const portalDocumentUploadResponseSchema = z
  .object({
    version: documentVersionViewSchema,
    itemState: documentRequirementItemStateSchema,
  })
  .strict();

export const documentReminderCreateRequestSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(160),
    scheduledFor: z.number().int().nonnegative(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export const documentReminderMutationResponseSchema = z
  .object({
    checklist: documentChecklistViewSchema,
    reminder: documentReminderSchema,
    replayed: z.boolean(),
  })
  .strict();
export const documentReminderResponseSchema = z
  .object({ reminder: documentReminderSchema, replayed: z.boolean() })
  .strict();
export const portalSharedDocumentSchema = z
  .object({
    grantId: z.string().min(1),
    versionId: z.string().min(1),
    checklistId: z.string().min(1),
    itemLabel: z.string().min(1).max(200),
    version: documentVersionViewSchema,
    grant: documentFileGrantViewSchema,
    canDownload: z.boolean(),
  })
  .strict();
export const portalSharedDocumentsResponseSchema = z
  .object({ documents: z.array(portalSharedDocumentSchema) })
  .strict();
