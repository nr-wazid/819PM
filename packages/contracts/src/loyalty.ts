import { z } from "zod";

export const loyaltyEarnRulesSchema = z
  .object({
    spendMinor: z.number().int().positive().max(1_000_000_000_000),
    points: z.number().int().positive().max(1_000_000),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .optional(),
  })
  .strict();
export type LoyaltyEarnRules = z.infer<typeof loyaltyEarnRulesSchema>;
export const loyaltyExpirySchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("never") }).strict(),
  z.object({ mode: z.literal("days"), days: z.number().int().positive().max(3650) }).strict(),
]);
export type LoyaltyExpiry = z.infer<typeof loyaltyExpirySchema>;

export const loyaltyProgramSchema = z
  .object({
    id: z.string().min(1),
    version: z.number().int().positive(),
    earnRules: loyaltyEarnRulesSchema,
    expiry: loyaltyExpirySchema,
    active: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type LoyaltyProgramView = z.infer<typeof loyaltyProgramSchema>;
export const loyaltyProgramCreateRequestSchema = z
  .object({
    version: z.number().int().positive().max(1_000_000),
    earnRules: loyaltyEarnRulesSchema,
    expiry: loyaltyExpirySchema,
  })
  .strict();
export type LoyaltyProgramCreateRequest = z.infer<typeof loyaltyProgramCreateRequestSchema>;
export const loyaltyProgramResponseSchema = z.object({ program: loyaltyProgramSchema }).strict();
export const loyaltyProgramListResponseSchema = z
  .object({ programs: z.array(loyaltyProgramSchema) })
  .strict();

export const loyaltyRewardBenefitSchema = z
  .object({
    label: z.string().trim().min(1).max(160),
    description: z.string().trim().max(1000).optional(),
  })
  .strict();
export type LoyaltyRewardBenefit = z.infer<typeof loyaltyRewardBenefitSchema>;
export const loyaltyRewardSchema = z
  .object({
    id: z.string().min(1),
    programId: z.string().min(1),
    cost: z.number().int().positive(),
    benefit: loyaltyRewardBenefitSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type LoyaltyRewardView = z.infer<typeof loyaltyRewardSchema>;
export const loyaltyRewardCreateRequestSchema = z
  .object({
    programId: z.string().min(1).max(120),
    cost: z.number().int().positive().max(1_000_000),
    benefit: loyaltyRewardBenefitSchema,
  })
  .strict();
export type LoyaltyRewardCreateRequest = z.infer<typeof loyaltyRewardCreateRequestSchema>;
export const loyaltyRewardResponseSchema = z.object({ reward: loyaltyRewardSchema }).strict();
export const loyaltyRewardListResponseSchema = z
  .object({ rewards: z.array(loyaltyRewardSchema) })
  .strict();

export const loyaltyPointsKindSchema = z.enum(["earn", "redeem", "reverse", "adjust"]);
export type LoyaltyPointsKind = z.infer<typeof loyaltyPointsKindSchema>;
export const loyaltyPointsEntrySchema = z
  .object({
    id: z.string().min(1),
    contactId: z.string().min(1),
    programId: z.string().min(1),
    programVersion: z.number().int().positive(),
    change: z.number().int(),
    kind: loyaltyPointsKindSchema,
    sourceKey: z.string().min(1),
    expiresAt: z.number().int().positive().nullable(),
    reversesId: z.string().min(1).nullable(),
    rewardId: z.string().min(1).nullable(),
    reason: z.string().max(500).nullable(),
    at: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    balanceAfter: z.number().int(),
  })
  .strict();
export type LoyaltyPointsEntryView = z.infer<typeof loyaltyPointsEntrySchema>;

export const loyaltyLedgerResponseSchema = z
  .object({
    contactId: z.string().min(1),
    contactDisplay: z.string().min(1),
    activeProgram: loyaltyProgramSchema.nullable(),
    balance: z.number().int(),
    earnedPoints: z.number().int().nonnegative(),
    redeemedPoints: z.number().int().nonnegative(),
    reversedPoints: z.number().int().nonnegative(),
    adjustedPoints: z.number().int(),
    expiringPoints: z.number().int().nonnegative(),
    availablePoints: z.number().int().nonnegative(),
    deficit: z.boolean(),
    entries: z.array(loyaltyPointsEntrySchema),
    rewards: z.array(loyaltyRewardSchema),
  })
  .strict();
export type LoyaltyLedgerResponse = z.infer<typeof loyaltyLedgerResponseSchema>;

export const loyaltyAdjustmentRequestSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(200),
    points: z
      .number()
      .int()
      .min(-1_000_000_000)
      .max(1_000_000_000)
      .refine((value) => value !== 0, {
        message: "points must not be zero",
      }),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type LoyaltyAdjustmentRequest = z.infer<typeof loyaltyAdjustmentRequestSchema>;
export const loyaltyAdjustmentResponseSchema = z
  .object({
    contactId: z.string().min(1),
    entry: loyaltyPointsEntrySchema,
    balance: z.number().int(),
    deficit: z.boolean(),
    replayed: z.boolean(),
  })
  .strict();

export const loyaltyRedeemRequestSchema = z
  .object({
    contactId: z.string().min(1).max(120),
    sourceKey: z.string().trim().min(1).max(200),
  })
  .strict();
export type LoyaltyRedeemRequest = z.infer<typeof loyaltyRedeemRequestSchema>;
export const loyaltyRedeemResponseSchema = z
  .object({
    contactId: z.string().min(1),
    entry: loyaltyPointsEntrySchema,
    balance: z.number().int(),
    deficit: z.boolean(),
    replayed: z.boolean(),
  })
  .strict();

export const loyaltyQualificationReasonSchema = z.enum([
  "qualifies",
  "order_not_completed",
  "no_active_program",
  "missing_order_total",
  "invalid_order_terms",
  "currency_mismatch",
  "below_threshold",
]);
export type LoyaltyQualificationReason = z.infer<typeof loyaltyQualificationReasonSchema>;
export const loyaltyQualificationPreviewRequestSchema = z
  .object({ orderId: z.string().min(1).max(120) })
  .strict();
export const loyaltyQualificationPreviewSchema = z
  .object({
    orderId: z.string().min(1),
    qualifies: z.boolean(),
    reason: loyaltyQualificationReasonSchema,
    points: z.number().int().nonnegative(),
    programVersion: z.number().int().positive().nullable(),
  })
  .strict();
