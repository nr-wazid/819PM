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

export const apiErrorCodeSchema = z.enum(["NOT_FOUND", "INTERNAL_ERROR"]);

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
