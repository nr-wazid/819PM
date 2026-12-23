import { randomUUID } from "node:crypto";
import { apiErrorCodeSchema, apiErrorResponseSchema } from "@sbp/contracts";
import { createObjectStorage, type ObjectStorage } from "@sbp/core";
import type { Context } from "hono";
import type { QueueError } from "../queue";
import type { AppRuntime } from "../runtime";

export const API_BASE_PATH = "/api/v1";
export const TRACE_HEADER = "x-trace-id";

export interface ApiDependencies {
  readonly getRuntime: () => Promise<AppRuntime>;
}

export interface StorageRuntimeConfig {
  readonly storageEndpoint: string;
  readonly storageRegion: string;
  readonly storageAccessKeyId: string;
  readonly storageSecretAccessKey: string;
  readonly storageBucket: string;
}

export function errorBody(code: string, message: string, retryable: boolean) {
  const parsed = apiErrorCodeSchema.safeParse(code);
  const safeCode = parsed.success ? parsed.data : "INTERNAL_ERROR";
  const traceId = randomUUID();
  const body = apiErrorResponseSchema.parse({
    code: safeCode,
    message,
    traceId,
    retryable,
  });
  return { traceId, body };
}

export function sendError(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 502,
  code: string,
  message: string,
) {
  const { traceId, body } = errorBody(code, message, false);
  c.header(TRACE_HEADER, traceId);
  return c.json(body, status);
}

export function sendQueueError(c: Context, traceId: string, error: QueueError) {
  const { body } = errorBody(error.code, error.message, false);
  c.header(TRACE_HEADER, traceId);
  return c.json(body, error.httpStatus);
}

export function sendKnownError(
  c: Context,
  traceId: string,
  error: {
    readonly code: string;
    readonly message: string;
    readonly httpStatus: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 502;
  },
) {
  const { body } = errorBody(error.code, error.message, false);
  c.header(TRACE_HEADER, traceId);
  return c.json(body, error.httpStatus);
}

export function requestTraceId(c: unknown): string {
  const get = (c as { get?: (key: string) => unknown }).get;
  const value = typeof get === "function" ? get.call(c, "requestTraceId") : undefined;
  return typeof value === "string" && value.length > 0 ? value : randomUUID();
}

export function storageForRuntimeConfig(config: StorageRuntimeConfig): ObjectStorage {
  return createObjectStorage({
    endpoint: config.storageEndpoint,
    region: config.storageRegion,
    accessKeyId: config.storageAccessKeyId,
    secretAccessKey: config.storageSecretAccessKey,
    bucket: config.storageBucket,
  });
}

export async function runtimeForRequest(
  c: Context,
  deps?: Partial<ApiDependencies>,
): Promise<AppRuntime | Response> {
  if (!deps?.getRuntime) {
    return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
  }
  return deps.getRuntime();
}

export type RequestSession = NonNullable<
  Awaited<ReturnType<AppRuntime["auth"]["api"]["getSession"]>>
>;

export async function sessionForRequest(
  c: Context,
  runtime: AppRuntime,
): Promise<RequestSession | Response> {
  const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
  return session;
}

export type BodyReadResult<T> =
  { readonly ok: true; readonly data: T } | { readonly ok: false; readonly response: Response };

export async function readJsonBody(c: Context): Promise<BodyReadResult<unknown>> {
  try {
    return { ok: true, data: await c.req.json() };
  } catch {
    return {
      ok: false,
      response: sendError(c, 400, "INVALID_REQUEST", "Request body must be valid JSON."),
    };
  }
}

export async function readValidatedJson<T>(
  c: Context,
  schema: {
    safeParse(value: unknown): { success: true; data: T } | { success: false; error: unknown };
  },
  invalidMessage: string,
): Promise<BodyReadResult<T>> {
  const parsed = await readJsonBody(c);
  if (!parsed.ok) return parsed;
  const result = schema.safeParse(parsed.data);
  if (!result.success) {
    return { ok: false, response: sendError(c, 400, "INVALID_REQUEST", invalidMessage) };
  }
  return { ok: true, data: result.data };
}
