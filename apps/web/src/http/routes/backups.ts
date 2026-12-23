import { randomUUID } from "node:crypto";
import {
  backupCopyCreateRequestSchema,
  backupCopyListResponseSchema,
  backupCopyResponseSchema,
  backupCopyVerifyResponseSchema,
  backupCreateRequestSchema,
  backupCreateResponseSchema,
  backupDetailResponseSchema,
  backupListResponseSchema,
  backupOffsitePolicyResponseSchema,
  backupOffsitePolicyUpdateRequestSchema,
  restoreCreateRequestSchema,
  restoreCutoverRequestSchema,
  restoreListResponseSchema,
  restoreResponseSchema,
} from "@sbp/contracts";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY } from "@sbp/permissions";
import type { Hono } from "hono";
import {
  BackupFailure,
  performBackup,
  performCutover,
  performOffsiteCopy,
  performRestore,
  verifyOffsiteCopy,
} from "../../backup";
import { type ApiDependencies, errorBody, requestTraceId, sendError, TRACE_HEADER } from "../core";

function backupFailureBody(error: BackupFailure): {
  status: number;
  code: string;
  message: string;
} {
  if (error.code === "backup_not_found") {
    return { status: 404, code: "BACKUP_NOT_FOUND", message: "That backup does not exist." };
  }
  if (error.code === "backup_copy_not_found") {
    return {
      status: 404,
      code: "BACKUP_COPY_NOT_FOUND",
      message: "That off-host backup copy does not exist.",
    };
  }
  if (error.code === "backup_copy_failed" || error.code === "backup_not_copyable") {
    return {
      status: 409,
      code: "BACKUP_COPY_FAILED",
      message: `The off-host backup copy could not be completed (${error.code}). Previous good copies were kept.`,
    };
  }
  if (error.code === "restore_not_found") {
    return { status: 404, code: "RESTORE_NOT_FOUND", message: "That restore does not exist." };
  }
  if (error.code === "backup_destination_exists") {
    return {
      status: 409,
      code: "BACKUP_DESTINATION_EXISTS",
      message: "That backup destination already exists.",
    };
  }
  if (error.code === "restore_not_verified") {
    return {
      status: 409,
      code: "RESTORE_NOT_VERIFIED",
      message: "That restore is not verified and cannot cut over.",
    };
  }
  if (error.code === "restore_checklist_required") {
    return {
      status: 400,
      code: "RESTORE_CHECKLIST_REQUIRED",
      message: "Reconcile deletions, external effects and permissions before cutover.",
    };
  }
  if (error.code === "restore_target_mismatch") {
    return {
      status: 409,
      code: "RESTORE_TARGET_MISMATCH",
      message: "Cutover must explicitly name the verified restore target.",
    };
  }
  if (
    error.code === "backup_invalid_destination" ||
    error.code === "restore_invalid_target" ||
    error.code === "restore_invalid_bucket"
  ) {
    return { status: 400, code: "INVALID_REQUEST", message: "Check the target reference." };
  }
  if (
    error.code.startsWith("restore_") ||
    error.code.startsWith("backup_verification") ||
    error.code.startsWith("backup_object_") ||
    error.code.startsWith("backup_database_") ||
    error.code.startsWith("backup_manifest_") ||
    error.code === "recovery_key_unavailable"
  ) {
    return {
      status: 409,
      code: "BACKUP_VERIFICATION_FAILED",
      message: `The backup could not be verified (${error.code}). Live data was not changed.`,
    };
  }
  return {
    status: 500,
    code: "BACKUP_FAILED",
    message: `The backup or restore could not be completed (${error.code}).`,
  };
}

export function registerBackupRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/backups", async (c) => {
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
    const parsed = backupCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check backup destinationRef and kind.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const allowed = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        }).allowed;
      });
      if (!allowed) {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      const backup = await performBackup({
        config: runtime.config,
        database: runtime.database,
        destinationRef: parsed.data.destinationRef,
        kind: parsed.data.kind,
        actorKey: `user:${session.user.id}`,
        traceId,
        at,
      });
      c.header(TRACE_HEADER, traceId);
      return c.json(
        backupCreateResponseSchema.parse({ backupId: backup.id, state: backup.state }),
        201,
      );
    } catch (error) {
      if (error instanceof BackupFailure) {
        const failure = backupFailureBody(error);
        const { traceId, body } = errorBody(failure.code, failure.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, failure.status as 400 | 404 | 409 | 500);
      }
      const { traceId, body } = errorBody(
        "BACKUP_FAILED",
        "The backup could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/backups", async (c) => {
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
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return {
          backups: await tx.backup.listBackups(),
          latestVerifiedRestore: await tx.backup.latestVerifiedRestore(),
        };
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(backupListResponseSchema.parse(result), 200);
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

  app.get("/backups/offsite-policy", async (c) => {
    if (!deps?.getRuntime) {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const policy = await tx.backup.getBackupCopyPolicy();
        return {
          kind: "ok" as const,
          policy: policy ?? {
            enabled: false,
            intervalMinutes: runtime.config.backupCopyScheduleMinutes,
            keep: runtime.config.backupRetentionKeep,
            scheduleId: null,
            updatedAt: 0,
            revision: 1,
          },
        };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to off-host backup policy.");
      }
      return c.json(backupOffsitePolicyResponseSchema.parse({ policy: result.policy }), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.put("/backups/offsite-policy", async (c) => {
    if (!deps?.getRuntime) {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return sendError(c, 400, "INVALID_REQUEST", "Request body must be valid JSON.");
    }
    const parsed = backupOffsitePolicyUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return sendError(c, 400, "INVALID_REQUEST", "Check enabled, intervalMinutes and keep.");
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.backup.getBackupCopyPolicy();
        const intervalMinutes =
          parsed.data.intervalMinutes ??
          existing?.intervalMinutes ??
          runtime.config.backupCopyScheduleMinutes;
        const keep = parsed.data.keep ?? existing?.keep ?? runtime.config.backupRetentionKeep;
        if (existing?.scheduleId) {
          await tx.schedules.cancel(existing.scheduleId, at);
        }
        let scheduleId: string | null = null;
        if (parsed.data.enabled) {
          const schedule = await tx.schedules.create({
            name: `backup.offsite.${randomUUID()}`,
            kind: "backup.copy",
            rule: { type: "interval", everyMs: intervalMinutes * 60_000 },
            zone: "UTC",
            payload: {},
            priority: 0,
            catchUpPolicy: "run_once",
            nextAt: at + intervalMinutes * 60_000,
            enabled: true,
            timeoutMs: null,
            concurrencyKey: null,
            concurrencyLimit: null,
            at,
          });
          if (!schedule) throw new Error("Backup offsite schedule could not be created.");
          scheduleId = schedule.id;
        }
        const policy = await tx.backup.upsertBackupCopyPolicy({
          enabled: parsed.data.enabled,
          intervalMinutes,
          keep,
          scheduleId,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "backup.offsite_policy_updated",
          targetKey: "backup_copy_policy:singleton",
          outcome: "success",
          change: {
            enabled: policy.enabled,
            intervalMinutes: policy.intervalMinutes,
            keep: policy.keep,
            scheduleId: policy.scheduleId,
            revision: policy.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, policy };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to off-host backup policy.");
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(backupOffsitePolicyResponseSchema.parse({ policy: result.policy }), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/backups/:id/copies", async (c) => {
    if (!deps?.getRuntime) {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
    let payload: unknown = {};
    try {
      const raw = await c.req.text();
      payload = raw.trim().length > 0 ? JSON.parse(raw) : {};
    } catch {
      return sendError(c, 400, "INVALID_REQUEST", "Request body must be valid JSON.");
    }
    if (!backupCopyCreateRequestSchema.safeParse(payload).success) {
      return sendError(c, 400, "INVALID_REQUEST", "Unexpected fields in copy request.");
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const snapshotAllowed = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        }).allowed;
      });
      if (!snapshotAllowed) {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to off-host backup copies.");
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const copy = await performOffsiteCopy({
          config: runtime.config,
          database: runtime.database,
          backupId: c.req.param("id"),
          actorKey: `user:${session.user.id}`,
          traceId,
          at,
        });
        c.header(TRACE_HEADER, traceId);
        return c.json(backupCopyResponseSchema.parse({ copy }), 201);
      } catch (error) {
        if (error instanceof BackupFailure) {
          const mapped = backupFailureBody(error);
          c.header(TRACE_HEADER, traceId);
          return c.json(
            errorBody(mapped.code, mapped.message, false).body,
            mapped.status as 400 | 401 | 403 | 404 | 409 | 500,
          );
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/backups/copies", async (c) => {
    if (!deps?.getRuntime) {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.backup.listBackupCopies();
      });
      if (!result) {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to off-host backup copies.");
      }
      return c.json(backupCopyListResponseSchema.parse({ copies: result }), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/backups/:id/copies", async (c) => {
    if (!deps?.getRuntime) {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const backup = await tx.backup.getBackup(c.req.param("id"));
        if (!backup) return { kind: "missing" as const };
        return { kind: "ok" as const, copies: await tx.backup.listBackupCopies(backup.id) };
      });
      if (result.kind === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to off-host backup copies.");
      }
      if (result.kind === "missing") {
        return sendError(c, 404, "BACKUP_NOT_FOUND", "That backup does not exist.");
      }
      return c.json(backupCopyListResponseSchema.parse({ copies: result.copies }), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/backups/:id/copies/:copyId/verify", async (c) => {
    if (!deps?.getRuntime) {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const snapshotAllowed = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        }).allowed;
      });
      if (!snapshotAllowed) {
        return sendError(c, 403, "FORBIDDEN", "You do not have access to off-host backup copies.");
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const copy = await verifyOffsiteCopy({
          config: runtime.config,
          database: runtime.database,
          backupId: c.req.param("id"),
          copyId: c.req.param("copyId"),
          actorKey: `user:${session.user.id}`,
          traceId,
          at,
        });
        c.header(TRACE_HEADER, traceId);
        return c.json(backupCopyVerifyResponseSchema.parse({ valid: true, copy }), 200);
      } catch (error) {
        if (error instanceof BackupFailure) {
          const mapped = backupFailureBody(error);
          c.header(TRACE_HEADER, traceId);
          return c.json(
            errorBody(mapped.code, mapped.message, false).body,
            mapped.status as 400 | 401 | 403 | 404 | 409 | 500,
          );
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/backups/:id", async (c) => {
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
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const backup = await tx.backup.getBackup(c.req.param("id"));
        if (!backup) return { kind: "missing" as const };
        const objects = await tx.backup.listBackupObjects(backup.id);
        return { kind: "ok" as const, backup, objects };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "BACKUP_NOT_FOUND",
          "That backup does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        backupDetailResponseSchema.parse({ backup: result.backup, objects: result.objects }),
        200,
      );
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

  app.get("/restores", async (c) => {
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
      const restores = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.backup.listRestores();
      });
      if (!restores) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(restoreListResponseSchema.parse({ restores }), 200);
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

  app.get("/restores/:id", async (c) => {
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
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const restore = await tx.backup.getRestore(c.req.param("id"));
        if (!restore) return { kind: "missing" as const };
        return { kind: "ok" as const, restore };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "RESTORE_NOT_FOUND",
          "That restore does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(restoreResponseSchema.parse({ restore: result.restore }), 200);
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

  app.post("/backups/:id/restores", async (c) => {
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
    const parsed = restoreCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check targetRef and targetStorageBucket.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const allowed = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        }).allowed;
      });
      if (!allowed) {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      const restore = await performRestore({
        config: runtime.config,
        database: runtime.database,
        backupId: c.req.param("id"),
        targetRef: parsed.data.targetRef,
        targetStorageBucket: parsed.data.targetStorageBucket,
        actorKey: `user:${session.user.id}`,
        traceId,
        at,
      });
      c.header(TRACE_HEADER, traceId);
      return c.json(restoreResponseSchema.parse({ restore }), 201);
    } catch (error) {
      if (error instanceof BackupFailure) {
        const failure = backupFailureBody(error);
        const { traceId, body } = errorBody(failure.code, failure.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, failure.status as 400 | 404 | 409 | 500);
      }
      const { traceId, body } = errorBody(
        "BACKUP_FAILED",
        "The restore could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/restores/:id/cutover", async (c) => {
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
    const parsed = restoreCutoverRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Name the target and confirm the cutover checklist.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const allowed = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        }).allowed;
      });
      if (!allowed) {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      const restore = await performCutover({
        config: runtime.config,
        database: runtime.database,
        restoreId: c.req.param("id"),
        confirmTarget: parsed.data.confirmTarget,
        deletionsReconciled: parsed.data.deletionsReconciled,
        externalEffectsReconciled: parsed.data.externalEffectsReconciled,
        permissionsReconciled: parsed.data.permissionsReconciled,
        actorKey: `user:${session.user.id}`,
        traceId,
        at,
      });
      c.header(TRACE_HEADER, traceId);
      return c.json(restoreResponseSchema.parse({ restore }), 200);
    } catch (error) {
      if (error instanceof BackupFailure) {
        const failure = backupFailureBody(error);
        const { traceId, body } = errorBody(failure.code, failure.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, failure.status as 400 | 404 | 409 | 500);
      }
      const { traceId, body } = errorBody(
        "BACKUP_FAILED",
        "The cutover could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });
}
