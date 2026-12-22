import { randomUUID } from "node:crypto";
import { apiErrorResponseSchema, apiVersionResponseSchema } from "@sbp/contracts";
import { Hono } from "hono";

export const API_BASE_PATH = "/api/v1";
export const TRACE_HEADER = "x-trace-id";

function errorBody(code: "INTERNAL_ERROR" | "NOT_FOUND", message: string, retryable: boolean) {
  const traceId = randomUUID();
  const body = apiErrorResponseSchema.parse({ code, message, traceId, retryable });
  return { traceId, body };
}

export function createApiApp() {
  const app = new Hono().basePath(API_BASE_PATH);

  app.use("*", async (c, next) => {
    c.header("cache-control", "no-store");
    await next();
  });

  app.get("/version", (c) => {
    const body = apiVersionResponseSchema.parse({ apiMajor: 1 });
    return c.json(body, 200);
  });

  app.notFound((c) => {
    const { traceId, body } = errorBody(
      "NOT_FOUND",
      "No API operation exists at this address.",
      false,
    );
    c.header(TRACE_HEADER, traceId);
    return c.json(body, 404);
  });

  app.onError((_error, c) => {
    const { traceId, body } = errorBody(
      "INTERNAL_ERROR",
      "The request could not be completed.",
      false,
    );
    c.header(TRACE_HEADER, traceId);
    return c.json(body, 500);
  });

  return app;
}
