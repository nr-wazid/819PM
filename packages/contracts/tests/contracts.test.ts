import { describe, expect, it } from "vitest";
import {
  apiErrorResponseSchema,
  apiVersionResponseSchema,
  liveResponseSchema,
  readyResponseSchema,
} from "../src/index";

const TRACE_ID = "11111111-1111-4111-8111-111111111111";

describe("K01-1 API version contract", () => {
  it("accepts only the exact major version object", () => {
    expect(apiVersionResponseSchema.parse({ apiMajor: 1 })).toEqual({ apiMajor: 1 });
    expect(apiVersionResponseSchema.safeParse({ apiMajor: 2 }).success).toBe(false);
    expect(apiVersionResponseSchema.safeParse({ apiMajor: 1, build: "x" }).success).toBe(false);
    expect(apiVersionResponseSchema.safeParse({}).success).toBe(false);
  });

  it("validates probe payloads without exposing machine details", () => {
    expect(liveResponseSchema.parse({ status: "ok" })).toEqual({ status: "ok" });
    expect(readyResponseSchema.parse({ status: "ready", checks: { config: "ok" } })).toEqual({
      status: "ready",
      checks: { config: "ok" },
    });
    expect(readyResponseSchema.safeParse({ status: "ready", checks: {} }).success).toBe(false);
  });
});

describe("K01-2 typed error contract", () => {
  it("requires code, safe message, uuid trace and retryable flag", () => {
    const parsed = apiErrorResponseSchema.parse({
      code: "NOT_FOUND",
      message: "No API operation exists at this address.",
      traceId: TRACE_ID,
      retryable: false,
    });
    expect(parsed.traceId).toBe(TRACE_ID);
    expect(apiErrorResponseSchema.safeParse({ code: "NOT_FOUND", message: "x" }).success).toBe(
      false,
    );
    expect(
      apiErrorResponseSchema.safeParse({
        code: "NOT_FOUND",
        message: "x",
        traceId: "not-a-uuid",
        retryable: false,
      }).success,
    ).toBe(false);
    expect(
      apiErrorResponseSchema.safeParse({
        code: "NOT_FOUND",
        message: "x",
        traceId: TRACE_ID,
        retryable: false,
        stack: "leak",
      }).success,
    ).toBe(false);
  });
});
