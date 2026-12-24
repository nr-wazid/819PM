import { connectionRenewRequestSchema } from "@sbp/contracts";
import {
  connectionConfigWithExpiry,
  isValidConnectionExpiresAt,
  readConnectionExpiresAt,
} from "@sbp/core";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY } from "@sbp/permissions";
import type { Hono } from "hono";
import { connectionSummaryFromRecord, encryptSecret, getProviderAdapter } from "../../integrations";
import {
  type ApiDependencies,
  readValidatedJson,
  requestTraceId,
  runtimeForRequest,
  sendError,
  sessionForRequest,
} from "../core";

export function registerProviderRecoveryRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/connections/:id/renew", async (c) => {
    const parsed = await readValidatedJson(
      c,
      connectionRenewRequestSchema,
      "Provide config, secret or expiresAt to renew the provider connection.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.integrations.getConnection(id);
        if (!existing) return { kind: "missing" as const };
        const adapter = getProviderAdapter(existing.provider);
        if (!adapter) return { kind: "unknown_provider" as const };
        if (adapter.requiresSecret && !parsed.data.secret && !existing.secretRef) {
          return { kind: "missing_secret" as const };
        }
        const mergedConfig: Record<string, unknown> = parsed.data.config
          ? { ...existing.config, ...parsed.data.config }
          : { ...existing.config };
        const configuredExpiry = mergedConfig.expiresAt;
        if (
          configuredExpiry !== undefined &&
          configuredExpiry !== null &&
          !isValidConnectionExpiresAt(configuredExpiry)
        ) {
          return { kind: "invalid_expiry" as const };
        }
        const nextConfig =
          parsed.data.expiresAt !== undefined
            ? connectionConfigWithExpiry(mergedConfig, parsed.data.expiresAt)
            : mergedConfig;
        const updated = await tx.integrations.renewConnection({
          id,
          config: nextConfig,
          ...(parsed.data.secret
            ? { secret: encryptSecret(runtime.config.betterAuthSecret, parsed.data.secret) }
            : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "integration.renewed",
          targetKey: `connection:${id}`,
          outcome: "success",
          change: {
            connectionId: id,
            provider: existing.provider,
            kind: existing.kind,
            expiresAt: readConnectionExpiresAt(nextConfig),
            authReplaced: Boolean(parsed.data.secret),
            configChanged: Boolean(parsed.data.config),
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, connection: updated };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to manage integrations.");
      }
      if (result.kind === "missing") {
        return sendError(c, 404, "CONNECTION_NOT_FOUND", "That connection does not exist.");
      }
      if (result.kind === "unknown_provider") {
        return sendError(c, 400, "UNKNOWN_PROVIDER", "That provider is not supported.");
      }
      if (result.kind === "missing_secret") {
        return sendError(c, 400, "INVALID_REQUEST", "A credential is required for this provider.");
      }
      if (result.kind === "invalid_expiry") {
        return sendError(
          c,
          400,
          "INVALID_REQUEST",
          "expiresAt must be a positive integer timestamp in milliseconds.",
        );
      }
      c.header("x-trace-id", traceId);
      return c.json(connectionSummaryFromRecord(result.connection), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
