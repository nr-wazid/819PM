import { z } from "zod";
import { quoteApprovalRequirementSchema, quoteTemplateSnapshotSchema } from "./quotes";

export const orderStateSchema = z.enum(["planned", "active", "waiting", "completed", "cancelled"]);
export type OrderState = z.infer<typeof orderStateSchema>;
export const orderAgreementSchema = z
  .object({
    type: z.enum(["quote", "direct"]),
    quoteId: z.string().min(1).optional(),
    revisionId: z.string().min(1).optional(),
    revisionNumber: z.number().int().positive().optional(),
    revisionDigest: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    totalMinor: z.number().int().nonnegative().optional(),
    terms: z.string().max(5000).optional(),
    lines: z.array(z.record(z.string(), z.unknown())).optional(),
    description: z.string().max(1000).optional(),
    templateSnapshot: quoteTemplateSnapshotSchema.nullable().optional(),
    approvalRequirement: quoteApprovalRequirementSchema.optional(),
    acceptedAt: z.number().int().nonnegative().optional(),
    decisionEvidenceId: z.string().min(1).nullable().optional(),
  })
  .strict();
export type OrderAgreement = z.infer<typeof orderAgreementSchema>;

export const orderMilestoneSchema = z
  .object({
    id: z.string().min(1),
    orderId: z.string().min(1),
    position: z.number().int().nonnegative(),
    title: z.string().min(1).max(200),
    dueAt: z.number().int().nonnegative().nullable(),
    customerVisible: z.boolean(),
    required: z.boolean(),
    completedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export const orderProgressFactSchema = z
  .object({
    id: z.string().min(1),
    orderId: z.string().min(1),
    seq: z.number().int().positive(),
    summary: z.string().min(1).max(1000),
    public: z.boolean(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const orderHistoryKindSchema = z.enum([
  "created",
  "transitioned",
  "reopened",
  "milestone_completed",
  "progress_added",
]);
export const orderHistorySchema = z
  .object({
    id: z.string().min(1),
    orderId: z.string().min(1),
    seq: z.number().int().positive(),
    kind: orderHistoryKindSchema,
    fromState: orderStateSchema.nullable(),
    toState: orderStateSchema.nullable(),
    reason: z.string().max(500),
    actorUserId: z.string().min(1),
    change: z.record(z.string(), z.unknown()),
    at: z.number().int().nonnegative(),
  })
  .strict();

export const portalOrderMilestoneSchema = z
  .object({
    id: z.string().min(1),
    position: z.number().int().nonnegative(),
    title: z.string().min(1).max(200),
    dueAt: z.number().int().nonnegative().nullable(),
    completedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();
export const portalOrderProgressFactSchema = z
  .object({
    id: z.string().min(1),
    seq: z.number().int().positive(),
    summary: z.string().min(1).max(1000),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const portalOrderQuoteSummarySchema = z
  .object({
    quoteId: z.string().min(1),
    revisionId: z.string().min(1),
    revisionNumber: z.number().int().positive(),
    totalMinor: z.number().int().nonnegative(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    acceptedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type PortalOrderQuoteSummary = z.infer<typeof portalOrderQuoteSummarySchema>;
export const portalOrderSchema = z
  .object({
    id: z.string().min(1),
    state: orderStateSchema,
    version: z.number().int().positive(),
    quote: portalOrderQuoteSummarySchema.nullable(),
    milestones: z.array(portalOrderMilestoneSchema),
    progressFacts: z.array(portalOrderProgressFactSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type PortalOrder = z.infer<typeof portalOrderSchema>;

export const orderAssignmentSchema = z
  .object({
    id: z.string().min(1),
    orderId: z.string().min(1),
    fromUserId: z.string().min(1),
    toUserId: z.string().min(1),
    reason: z.string().max(500),
    actorUserId: z.string().min(1),
    at: z.number().int().nonnegative(),
  })
  .strict();
export type OrderAssignmentView = z.infer<typeof orderAssignmentSchema>;
export const orderFollowUpSchema = z
  .object({
    id: z.string().min(1),
    orderId: z.string().min(1),
    sourceKey: z.string().min(1),
    title: z.string().min(1).max(200),
    assigneeUserId: z.string().min(1),
    dueAt: z.number().int().nonnegative().nullable(),
    priority: z.number().int().min(1).max(5),
    state: z.enum(["open", "done", "cancelled"]),
    taskId: z.string().min(1).nullable(),
    reason: z.string().max(500).nullable(),
    createdByUserId: z.string().min(1),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type OrderFollowUpView = z.infer<typeof orderFollowUpSchema>;
export const orderDocumentBlockerSchema = z
  .object({
    itemId: z.string().min(1),
    label: z.string().min(1).max(200),
    state: z.enum(["requested", "quarantined", "ready_for_review", "accepted", "needs_changes"]),
    required: z.boolean(),
  })
  .strict();
export const orderDocumentReadinessSchema = z
  .object({
    ready: z.boolean(),
    checklistState: z.enum(["open", "completed", "cancelled"]).nullable(),
    requiredTotal: z.number().int().nonnegative(),
    acceptedRequired: z.number().int().nonnegative(),
    blockers: z.array(orderDocumentBlockerSchema),
  })
  .strict();
export type OrderDocumentReadinessView = z.infer<typeof orderDocumentReadinessSchema>;

export const orderSchema = z
  .object({
    id: z.string().min(1),
    sourceKey: z.string().min(1),
    contactId: z.string().min(1),
    contactDisplay: z.string().min(1),
    assignedUserId: z.string().min(1),
    agreement: orderAgreementSchema,
    state: orderStateSchema,
    checklistId: z.string().min(1).nullable(),
    version: z.number().int().positive(),
    milestones: z.array(orderMilestoneSchema),
    progressFacts: z.array(orderProgressFactSchema),
    history: z.array(orderHistorySchema),
    assignments: z.array(orderAssignmentSchema),
    followUps: z.array(orderFollowUpSchema),
    documentReadiness: orderDocumentReadinessSchema,
    portalPreview: portalOrderSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type Order = z.infer<typeof orderSchema>;

export const orderMilestoneInputSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    dueAt: z.number().int().nonnegative().nullable().optional(),
    customerVisible: z.boolean().optional(),
    required: z.boolean().optional(),
  })
  .strict();
export const orderCreateRequestSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(200),
    contactId: z.string().min(1).max(120),
    assignedUserId: z.string().min(1).max(120),
    agreement: orderAgreementSchema.optional(),
    checklistId: z.string().min(1).max(120).nullable().optional(),
    milestones: z.array(orderMilestoneInputSchema).max(50).optional(),
  })
  .strict();
export type OrderCreateRequest = z.infer<typeof orderCreateRequestSchema>;
export const orderResponseSchema = z.object({ order: orderSchema }).strict();
export const orderListResponseSchema = z.object({ orders: z.array(orderSchema) }).strict();
export const orderTransitionRequestSchema = z
  .object({
    target: orderStateSchema,
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export type OrderTransitionRequest = z.infer<typeof orderTransitionRequestSchema>;
export const orderTransitionResponseSchema = z
  .object({
    orderId: z.string().min(1),
    state: orderStateSchema,
    version: z.number().int().positive(),
  })
  .strict();
export const orderProgressRequestSchema = z
  .object({
    summary: z.string().trim().min(1).max(1000),
    public: z.boolean().optional(),
  })
  .strict();
export const orderProgressResponseSchema = z.object({ fact: orderProgressFactSchema }).strict();
export const portalOrdersResponseSchema = z.object({ orders: z.array(portalOrderSchema) }).strict();
export const portalOrderResponseSchema = z.object({ order: portalOrderSchema }).strict();

export const orderAssignRequestSchema = z
  .object({
    assigneeUserId: z.string().min(1).max(120),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export type OrderAssignRequest = z.infer<typeof orderAssignRequestSchema>;
export const orderFollowUpCreateRequestSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(160),
    title: z.string().trim().min(1).max(200),
    assigneeUserId: z.string().min(1).max(120),
    dueAt: z.number().int().nonnegative().nullable().optional(),
    priority: z.number().int().min(1).max(5).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export type OrderFollowUpCreateRequest = z.infer<typeof orderFollowUpCreateRequestSchema>;
export const orderFollowUpCompleteRequestSchema = z
  .object({ reason: z.string().trim().max(500).optional() })
  .strict();
export const orderFollowUpMutationResponseSchema = z
  .object({
    followUp: orderFollowUpSchema,
    order: orderSchema,
    replayed: z.boolean(),
  })
  .strict();
