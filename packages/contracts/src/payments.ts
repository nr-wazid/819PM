import { z } from "zod";

export const paymentStateSchema = z.enum([
  "pending",
  "requires_action",
  "settled",
  "partially_refunded",
  "refunded",
  "failed",
  "unknown",
  "disputed",
  "late",
]);
export type PaymentState = z.infer<typeof paymentStateSchema>;
export const paymentMovementKindSchema = z.enum(["charge", "refund"]);
export const paymentRefundStateSchema = z.enum(["pending", "succeeded", "failed", "cancelled"]);
export const paymentAttemptSchema = z
  .object({
    id: z.string().min(1),
    paymentId: z.string().min(1),
    connectionId: z.string().min(1),
    key: z.string().min(1),
    providerRef: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const paymentMovementSchema = z
  .object({
    id: z.string().min(1),
    paymentId: z.string().min(1),
    externalKey: z.string().min(1),
    kind: paymentMovementKindSchema,
    amountMinor: z.number().int(),
    postedAt: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const paymentRefundSchema = z
  .object({
    id: z.string().min(1),
    paymentId: z.string().min(1),
    requestKey: z.string().min(1).max(120),
    amountMinor: z.number().int().positive(),
    state: paymentRefundStateSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const paymentDisputeSchema = z
  .object({
    id: z.string().min(1),
    paymentId: z.string().min(1),
    providerDisputeId: z.string().min(1),
    amountMinor: z.number().int().positive(),
    currency: z.string().length(3),
    state: z.enum(["opened", "won", "lost"]),
    reason: z.string().max(300).nullable(),
    openedAt: z.number().int().nonnegative(),
    resolvedAt: z.number().int().nonnegative().nullable(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type PaymentDisputeView = z.infer<typeof paymentDisputeSchema>;
export const paymentSchema = z
  .object({
    id: z.string().min(1),
    sourceKey: z.string().min(1).max(200),
    purpose: z.string().min(1).max(300),
    pricingVersion: z.string().min(1).max(160),
    amountMinor: z.number().int().positive(),
    currency: z.string().length(3),
    state: paymentStateSchema,
    reconciliationReason: z.string().min(1).max(120).nullable(),
    checkoutExpiresAt: z.number().int().nonnegative(),
    checkoutExpired: z.boolean(),
    version: z.number().int().positive(),
    attempts: z.array(paymentAttemptSchema),
    movements: z.array(paymentMovementSchema),
    refunds: z.array(paymentRefundSchema),
    disputes: z.array(paymentDisputeSchema),
    netMinor: z.number().int(),
    refundableMinor: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type PaymentView = z.infer<typeof paymentSchema>;
export const paymentCreateRequestSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(200),
    purpose: z.string().trim().min(1).max(300),
    pricingVersion: z.string().trim().min(1).max(160),
    ttlSeconds: z.number().int().min(1).max(3600).optional(),
  })
  .strict();
export type PaymentCreateRequest = z.infer<typeof paymentCreateRequestSchema>;
export const paymentCreateResponseSchema = z
  .object({
    paymentId: z.string().min(1),
    state: paymentStateSchema,
    checkoutUrl: z.string().min(1).nullable(),
  })
  .strict();
export const paymentResponseSchema = z.object({ payment: paymentSchema }).strict();
export const paymentListResponseSchema = z.object({ payments: z.array(paymentSchema) }).strict();
export const publicPaymentSchema = z
  .object({
    paymentId: z.string().min(1),
    purpose: z.string().min(1).max(300),
    amountMinor: z.number().int().positive(),
    currency: z.string().length(3),
    state: paymentStateSchema,
    expiresAt: z.number().int().nonnegative(),
    expired: z.boolean(),
    reconciliationReason: z.string().min(1).max(120).nullable(),
  })
  .strict();
export const publicPaymentResponseSchema = z.object({ payment: publicPaymentSchema }).strict();
export const paymentRefundPreviewRequestSchema = z
  .object({ amountMinor: z.number().int().positive().max(1_000_000_000_000) })
  .strict();
export const paymentRefundPreviewResponseSchema = z
  .object({
    paymentId: z.string().min(1),
    amountMinor: z.number().int().positive(),
    refundableMinor: z.number().int().nonnegative(),
    allowed: z.boolean(),
    reason: z.string().min(1).max(120).nullable(),
  })
  .strict();
export const paymentRefundRequestSchema = z
  .object({
    requestKey: z.string().trim().min(1).max(120),
    amountMinor: z.number().int().positive().max(1_000_000_000_000),
  })
  .strict();
export const paymentRefundResponseSchema = z
  .object({
    refund: paymentRefundSchema,
    refundableMinor: z.number().int().nonnegative(),
    replayed: z.boolean(),
  })
  .strict();
