import { z } from "zod";
import { loyaltyProgramSchema } from "./loyalty";

export const referralRuleSchema = z
  .object({
    programId: z.string().min(1),
    referrerPoints: z.number().int().positive(),
    referredPoints: z.number().int().positive(),
    holdSeconds: z.number().int().nonnegative(),
    newCustomerOnly: z.boolean(),
    expiresDays: z.number().int().positive(),
  })
  .strict();
export type ReferralRuleView = z.infer<typeof referralRuleSchema>;
export const referralRuleUpdateRequestSchema = z
  .object({
    referrerPoints: z.number().int().positive().max(1_000_000),
    referredPoints: z.number().int().positive().max(1_000_000),
    holdDays: z.number().min(0).max(365),
    newCustomerOnly: z.boolean(),
    expiresDays: z.number().int().positive().max(365),
  })
  .strict();
export type ReferralRuleUpdateRequest = z.infer<typeof referralRuleUpdateRequestSchema>;
export const referralRuleResponseSchema = z.object({ rule: referralRuleSchema }).strict();

export const referralInviteSchema = z
  .object({
    id: z.string().min(1),
    referrerContactId: z.string().min(1),
    referrerDisplay: z.string().min(1),
    programId: z.string().min(1),
    linkId: z.string().min(1),
    slug: z.string().min(1),
    url: z.string().min(1),
    until: z.number().int().positive(),
    rule: referralRuleSchema,
    active: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type ReferralInviteView = z.infer<typeof referralInviteSchema>;
export const referralCreateRequestSchema = z
  .object({ programId: z.string().min(1).max(120) })
  .strict();
export type ReferralCreateRequest = z.infer<typeof referralCreateRequestSchema>;
export const referralCreateResponseSchema = z
  .object({
    inviteId: z.string().min(1),
    url: z.string().min(1),
    invite: referralInviteSchema,
  })
  .strict();

export const referralMeResponseSchema = z
  .object({
    contactId: z.string().min(1),
    contactDisplay: z.string().min(1),
    activeProgram: loyaltyProgramSchema.nullable(),
    rule: referralRuleSchema.nullable(),
    invites: z.array(referralInviteSchema),
    pendingPoints: z.number().int().nonnegative(),
    grantedPoints: z.number().int().nonnegative(),
  })
  .strict();
export type ReferralMeResponse = z.infer<typeof referralMeResponseSchema>;

export const referralRewardSchema = z
  .object({
    id: z.string().min(1),
    attributionId: z.string().min(1),
    side: z.enum(["referrer", "referred"]),
    points: z.number().int().positive(),
    state: z.enum(["held", "granted", "reversed"]),
    pointsEntryId: z.string().min(1).nullable(),
    releaseAt: z.number().int().nonnegative().nullable(),
    grantedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type ReferralRewardView = z.infer<typeof referralRewardSchema>;

export const referralAttributionSchema = z
  .object({
    id: z.string().min(1),
    inviteId: z.string().min(1),
    referrerContactId: z.string().min(1),
    referrerDisplay: z.string().min(1),
    referredContactId: z.string().min(1),
    referredDisplay: z.string().min(1),
    campaignKey: z.string().min(1),
    state: z.enum(["qualified", "rejected", "reversed"]),
    conflictReason: z.enum(["self_referral", "existing_customer", "invite_expired"]).nullable(),
    qualifyingKind: z.enum(["order", "payment"]),
    qualifyingId: z.string().min(1),
    rewards: z.array(referralRewardSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type ReferralAttributionView = z.infer<typeof referralAttributionSchema>;

export const referralConversionRequestSchema = z
  .object({
    inviteId: z.string().min(1).max(120),
    referredContactId: z.string().min(1).max(120),
    qualifying: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("order"), orderId: z.string().min(1).max(120) }).strict(),
      z.object({ kind: z.literal("payment"), paymentId: z.string().min(1).max(120) }).strict(),
    ]),
  })
  .strict();
export type ReferralConversionRequest = z.infer<typeof referralConversionRequestSchema>;
export const referralAttributionResponseSchema = z
  .object({
    attribution: referralAttributionSchema,
    rewards: z.array(referralRewardSchema),
    replayed: z.boolean(),
  })
  .strict();
export const referralOverviewResponseSchema = z
  .object({
    invites: z.array(referralInviteSchema),
    attributions: z.array(referralAttributionSchema),
  })
  .strict();
