import { z } from "zod";

export const API_MAJOR = 1 as const;

export const apiVersionResponseSchema = z
  .object({
    apiMajor: z.literal(API_MAJOR),
  })
  .strict();

export type ApiVersionResponse = z.infer<typeof apiVersionResponseSchema>;

export const liveResponseSchema = z
  .object({
    status: z.literal("ok"),
  })
  .strict();

export type LiveResponse = z.infer<typeof liveResponseSchema>;

export const readyResponseSchema = z
  .object({
    status: z.literal("ready"),
    checks: z
      .object({
        config: z.literal("ok"),
      })
      .strict(),
  })
  .strict();

export type ReadyResponse = z.infer<typeof readyResponseSchema>;

export const apiErrorCodeSchema = z.enum([
  "NOT_FOUND",
  "INTERNAL_ERROR",
  "INVALID_REQUEST",
  "INVALID_CLAIM_PROOF",
  "CLAIM_CONFLICT",
  "CLAIM_FAILED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
]);

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorResponseSchema = z
  .object({
    code: apiErrorCodeSchema,
    message: z.string().min(1).max(500),
    traceId: z.uuid(),
    retryable: z.boolean(),
  })
  .strict();

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const claimOwnerRequestSchema = z
  .object({
    email: z.email(),
    credential: z.string().min(12).max(128),
    claimProof: z.string().min(1).max(512),
  })
  .strict();

export type ClaimOwnerRequest = z.infer<typeof claimOwnerRequestSchema>;

export const claimOwnerResponseSchema = z
  .object({
    userId: z.string().min(1),
  })
  .strict();

export type ClaimOwnerResponse = z.infer<typeof claimOwnerResponseSchema>;

export const setupStatusResponseSchema = z
  .object({
    claimed: z.boolean(),
    claimInProgress: z.boolean(),
  })
  .strict();

export type SetupStatusResponse = z.infer<typeof setupStatusResponseSchema>;

export const installationResponseSchema = z
  .object({
    installation: z
      .object({
        id: z.string().min(1),
        environmentClass: z.enum(["standalone", "managed", "serverless"]),
        operatingState: z.enum(["installing", "active", "maintenance"]),
        schemaLevel: z.number().int().nonnegative(),
        revision: z.number().int().positive(),
        createdAt: z.number().int().nonnegative(),
        updatedAt: z.number().int().nonnegative(),
      })
      .strict(),
    policyRevision: z.number().int().nonnegative(),
  })
  .strict();

export type InstallationResponse = z.infer<typeof installationResponseSchema>;
