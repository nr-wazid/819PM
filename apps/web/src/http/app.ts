import { randomUUID } from "node:crypto";
import { ClaimError } from "@sbp/auth";
import {
  apiErrorCodeSchema,
  apiErrorResponseSchema,
  apiVersionResponseSchema,
  claimOwnerRequestSchema,
  claimOwnerResponseSchema,
  installationResponseSchema,
  setupStatusResponseSchema,
} from "@sbp/contracts";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY } from "@sbp/permissions";
import { Hono } from "hono";
import type { AppRuntime } from "../runtime";

export const API_BASE_PATH = "/api/v1";
export const TRACE_HEADER = "x-trace-id";

export interface ApiDependencies {
  readonly getRuntime: () => Promise<AppRuntime>;
}

type ApiErrorCode = ReturnType<typeof apiErrorCodeSchema.parse>;

function errorBody(code: string, message: string, retryable: boolean) {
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

export function createApiApp(deps?: Partial<ApiDependencies>) {
  const app = new Hono().basePath(API_BASE_PATH);

  app.use("*", async (c, next) => {
    c.header("cache-control", "no-store");
    await next();
  });

  app.get("/version", (c) => {
    const body = apiVersionResponseSchema.parse({ apiMajor: 1 });
    return c.json(body, 200);
  });

  app.get("/setup/status", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const claim = await runtime.database.transaction(async (tx) => tx.installClaims.get());
      const body = setupStatusResponseSchema.parse({
        claimed: claim?.claimedBy !== null && claim !== null,
        claimInProgress: claim !== null && claim.claimedBy === null && claim.pendingEmail !== null,
      });
      return c.json(body, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/setup/claim", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = claimOwnerRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check the email, credential and setup proof.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.claimOwner({ ...parsed.data, traceId: randomUUID() });
      const body = claimOwnerResponseSchema.parse({ userId: result.userId });
      c.header(TRACE_HEADER, result.traceId);
      return c.json(body, 201);
    } catch (error) {
      if (error instanceof ClaimError) {
        const parsedCode = apiErrorCodeSchema.safeParse(error.code);
        const { traceId, body } = errorBody(
          parsedCode.success ? parsedCode.data : "INTERNAL_ERROR",
          error.message,
          error.retryable,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, error.status as 400 | 401 | 403 | 409 | 500);
      }
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/installation", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "installation.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) {
          return { allowed: false as const };
        }
        const installation = await tx.installations.getSingleton();
        return { allowed: true as const, installation, policyRevision: snapshot.revision };
      });
      if (!result.allowed) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to this installation.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (!result.installation) {
        const { traceId, body } = errorBody("NOT_FOUND", "No installation exists.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const body = installationResponseSchema.parse({
        installation: {
          id: result.installation.id,
          environmentClass: result.installation.environmentClass,
          operatingState: result.installation.operatingState,
          schemaLevel: result.installation.schemaLevel,
          revision: result.installation.revision,
          createdAt: result.installation.createdAt,
          updatedAt: result.installation.updatedAt,
        },
        policyRevision: result.policyRevision,
      });
      return c.json(body, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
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
