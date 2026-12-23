import { z } from "zod";

export const giftCardStateSchema = z.enum(["active", "empty", "expired", "revoked"]);
export type GiftCardState = z.infer<typeof giftCardStateSchema>;
export const giftCardFundingKindSchema = z.enum(["verified_movement", "adjustment"]);
export type GiftCardFundingKind = z.infer<typeof giftCardFundingKindSchema>;
export const giftCardEntryKindSchema = z.enum(["credit", "debit", "reversal"]);
export type GiftCardEntryKind = z.infer<typeof giftCardEntryKindSchema>;
export const giftCardHoldStateSchema = z.enum(["active", "captured", "released", "expired"]);
export type GiftCardHoldState = z.infer<typeof giftCardHoldStateSchema>;

export const giftCardViewSchema = z
  .object({
    id: z.string().min(1),
    maskedCode: z.string().min(1),
    suffix: z.string().length(4),
    currency: z.string().length(3),
    state: giftCardStateSchema,
    expiresAt: z.number().int().positive().nullable(),
    sourceKey: z.string().min(1),
    fundingKind: giftCardFundingKindSchema,
    balanceMinor: z.number().int().nonnegative(),
    heldMinor: z.number().int().nonnegative(),
    availableMinor: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type GiftCardView = z.infer<typeof giftCardViewSchema>;

export const giftCardEntrySchema = z
  .object({
    id: z.string().min(1),
    cardId: z.string().min(1),
    delta: z.number().int(),
    reference: z.string().min(1),
    kind: giftCardEntryKindSchema,
    at: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const giftCardHoldSchema = z
  .object({
    id: z.string().min(1),
    cardId: z.string().min(1),
    orderKey: z.string().min(1),
    amountMinor: z.number().int().positive(),
    expiresAt: z.number().int().nonnegative(),
    state: giftCardHoldStateSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const giftCardDetailSchema = giftCardViewSchema
  .extend({
    entries: z.array(giftCardEntrySchema),
    holds: z.array(giftCardHoldSchema),
  })
  .strict();

export const giftCardFundingSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("verified_movement"),
      movementId: z.string().min(1).max(120),
    })
    .strict(),
  z
    .object({
      kind: z.literal("adjustment"),
      reason: z.string().trim().min(1).max(500),
    })
    .strict(),
]);
export type GiftCardFunding = z.infer<typeof giftCardFundingSchema>;

export const giftCardIssueRequestSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(200),
    currency: z.string().regex(/^[A-Z]{3}$/),
    amountMinor: z.number().int().positive().max(1_000_000_000_000),
    expiresAt: z.number().int().positive().nullable().optional(),
    funding: giftCardFundingSchema,
  })
  .strict();
export type GiftCardIssueRequest = z.infer<typeof giftCardIssueRequestSchema>;

export const giftCardIssueResponseSchema = z
  .object({
    card: giftCardViewSchema,
    code: z.string().min(16).max(64).nullable(),
  })
  .strict();
export const giftCardListResponseSchema = z.object({ cards: z.array(giftCardViewSchema) }).strict();
export const giftCardResponseSchema = z.object({ card: giftCardDetailSchema }).strict();

export const giftCardApplicationRequestSchema = z
  .object({
    proof: z.string().trim().min(8).max(128),
    orderKey: z.string().trim().min(1).max(200),
    amountMinor: z.number().int().positive().max(1_000_000_000_000),
  })
  .strict();
export type GiftCardApplicationRequest = z.infer<typeof giftCardApplicationRequestSchema>;
export const giftCardApplicationResponseSchema = z
  .object({
    reservationId: z.string().min(1),
    remaining: z.number().int().nonnegative(),
    state: giftCardHoldStateSchema,
    replayed: z.boolean(),
  })
  .strict();
export const giftCardCaptureResponseSchema = z
  .object({
    reservationId: z.string().min(1),
    entryId: z.string().min(1),
    card: giftCardViewSchema,
    remaining: z.number().int().nonnegative(),
    replayed: z.boolean(),
  })
  .strict();
export const giftCardReleaseResponseSchema = z
  .object({
    reservationId: z.string().min(1),
    state: giftCardHoldStateSchema,
    remaining: z.number().int().nonnegative(),
    replayed: z.boolean(),
  })
  .strict();

export const giftCardLookupRequestSchema = z
  .object({ proof: z.string().trim().min(8).max(128) })
  .strict();
export type GiftCardLookupRequest = z.infer<typeof giftCardLookupRequestSchema>;
export const publicGiftCardPreviewSchema = z
  .object({
    maskedCode: z.string().min(1),
    suffix: z.string().length(4),
    currency: z.string().length(3),
    state: giftCardStateSchema,
    expiresAt: z.number().int().positive().nullable(),
    balanceMinor: z.number().int().nonnegative(),
    heldMinor: z.number().int().nonnegative(),
    availableMinor: z.number().int().nonnegative(),
    entries: z.array(
      z
        .object({
          kind: giftCardEntryKindSchema,
          delta: z.number().int(),
          at: z.number().int().nonnegative(),
        })
        .strict(),
    ),
    holds: z.array(
      z
        .object({
          amountMinor: z.number().int().positive(),
          expiresAt: z.number().int().nonnegative(),
          state: giftCardHoldStateSchema,
        })
        .strict(),
    ),
  })
  .strict();
export const publicGiftCardLookupResponseSchema = z
  .object({ card: publicGiftCardPreviewSchema })
  .strict();
