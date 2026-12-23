import { z } from "zod";

export const membershipPlanPeriodSchema = z
  .object({
    kind: z.literal("one_time"),
    validityDays: z.number().int().positive().max(3650),
  })
  .strict();
export type MembershipPlanPeriod = z.infer<typeof membershipPlanPeriodSchema>;
export const membershipPlanSchema = z
  .object({
    id: z.string().min(1),
    key: z.string().min(1),
    version: z.number().int().positive(),
    billingMode: z.literal("one_time"),
    serviceIds: z.array(z.string().min(1)).min(1),
    units: z.number().int().positive(),
    period: membershipPlanPeriodSchema,
    priceMinor: z.number().int().positive(),
    currency: z.string().length(3),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type MembershipPlanView = z.infer<typeof membershipPlanSchema>;
export const membershipPlanCreateRequestSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(2)
      .max(60)
      .regex(/^[a-z][a-z0-9_-]*$/),
    version: z.number().int().positive().max(100000),
    serviceIds: z.array(z.string().min(1).max(120)).min(1).max(100),
    units: z.number().int().positive().max(10000),
    period: membershipPlanPeriodSchema,
    priceMinor: z.number().int().positive().max(1_000_000_000_000),
    currency: z.string().regex(/^[A-Z]{3}$/),
  })
  .strict();
export type MembershipPlanCreateRequest = z.infer<typeof membershipPlanCreateRequestSchema>;
export const membershipPlanResponseSchema = z.object({ plan: membershipPlanSchema }).strict();
export const membershipPlanListResponseSchema = z
  .object({ plans: z.array(membershipPlanSchema) })
  .strict();

export const membershipUsageSchema = z
  .object({
    id: z.string().min(1),
    periodId: z.string().min(1),
    bookingId: z.string().min(1),
    units: z.number().int().positive(),
    state: z.enum(["reserved", "consumed", "released"]),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type MembershipUsageView = z.infer<typeof membershipUsageSchema>;
export const membershipPeriodSchema = z
  .object({
    id: z.string().min(1),
    membershipId: z.string().min(1),
    sourceKey: z.string().min(1),
    starts: z.number().int().nonnegative(),
    ends: z.number().int().positive(),
    granted: z.number().int().positive(),
    usedUnits: z.number().int().nonnegative(),
    remainingUnits: z.number().int().nonnegative(),
    active: z.boolean(),
    usages: z.array(membershipUsageSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type MembershipPeriodView = z.infer<typeof membershipPeriodSchema>;
export const membershipSchema = z
  .object({
    id: z.string().min(1),
    contactId: z.string().min(1),
    contactDisplay: z.string().min(1),
    plan: membershipPlanSchema,
    providerRef: z.string().min(1).nullable(),
    state: z.enum(["active", "expired", "cancelled"]),
    paidUntil: z.number().int().positive(),
    periods: z.array(membershipPeriodSchema),
    currentRemainingUnits: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type MembershipView = z.infer<typeof membershipSchema>;
export const membershipResponseSchema = z.object({ membership: membershipSchema }).strict();
export const membershipListResponseSchema = z
  .object({ memberships: z.array(membershipSchema) })
  .strict();

export const membershipUsageRequestSchema = z
  .object({
    bookingId: z.string().min(1).max(120),
    units: z.number().int().positive().max(1000),
  })
  .strict();
export type MembershipUsageRequest = z.infer<typeof membershipUsageRequestSchema>;
export const membershipUsageResponseSchema = z
  .object({
    usageId: z.string().min(1),
    remaining: z.number().int().nonnegative(),
    state: z.enum(["reserved", "consumed", "released"]),
    replayed: z.boolean(),
  })
  .strict();
