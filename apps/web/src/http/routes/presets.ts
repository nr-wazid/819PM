import {
  presetApplyRequestSchema,
  presetApplyResponseSchema,
  presetKeySchema,
  presetListResponseSchema,
} from "@sbp/contracts";
import { newId } from "@sbp/core";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY } from "@sbp/permissions";
import type { Hono } from "hono";
import {
  applyPresetToConfig,
  listPresetCatalog,
  materializeBuiltInPreset,
  resolvePresetForApply,
} from "../../presets";
import { type ApiDependencies, errorBody, requestTraceId, TRACE_HEADER } from "../core";

export function registerPresetRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.get("/presets", async (c) => {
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
          ability: "presets.apply",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const catalog = await listPresetCatalog(tx);
        return { kind: "ok" as const, catalog };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to browse presets.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        presetListResponseSchema.parse({
          presets: [...result.catalog.presets],
          configurations: [...result.catalog.configurations],
          revisions: [...result.catalog.revisions],
        }),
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

  app.post("/presets/:key/apply", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const keyParsed = presetKeySchema.safeParse(c.req.param("key"));
    if (!keyParsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Preset key is invalid.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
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
    const parsed = presetApplyRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide version and optional choices (runKey and conflict resolutions).",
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
      const key = keyParsed.data;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "presets.apply",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const runKey = parsed.data.choices?.runKey ?? `preset-${newId()}`;
        const existing = await tx.presets.getApplication(runKey);
        if (existing) {
          if (existing.presetKey !== key || existing.presetNumber !== parsed.data.version) {
            return { kind: "run_conflict" as const };
          }
          const replay = presetApplyResponseSchema.safeParse({
            runId: existing.runKey,
            diff: existing.report,
          });
          if (!replay.success) return { kind: "run_conflict" as const };
          return { kind: "replayed" as const, response: replay.data };
        }
        const resolution = await resolvePresetForApply(tx, key, parsed.data.version);
        if (resolution.kind === "preset_missing") return { kind: "preset_missing" as const };
        if (resolution.kind === "version_missing") return { kind: "version_missing" as const };
        const preset = resolution.preset;
        const outcome = await applyPresetToConfig(tx, {
          preset,
          ...(parsed.data.choices !== undefined ? { choices: parsed.data.choices } : {}),
          runId: runKey,
          userId: session.user.id,
          at,
        });
        if (outcome.status === "missing_module") {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "preset.apply.rejected",
            targetKey: `preset:${key}:${parsed.data.version}`,
            outcome: "failure",
            change: {
              presetKey: key,
              presetNumber: parsed.data.version,
              missingCount: outcome.missing.length,
              missingPaths: outcome.missing.map((entry) => entry.path),
              missingKeys: outcome.missing.map((entry) => entry.key),
            },
            trace: traceId,
            at,
          });
          return { kind: "missing_module" as const, missing: outcome.missing };
        }
        if (resolution.builtIn) {
          await materializeBuiltInPreset(tx, preset, at);
        }
        await tx.presets.recordApplication({
          runKey,
          presetKey: key,
          presetNumber: parsed.data.version,
          baseline: outcome.baseline,
          report: outcome.diff as unknown as Record<string, unknown>,
          at,
        });
        const createdPages = outcome.diff.pages.filter((page) => page.status === "created").length;
        const preservedPages = outcome.diff.pages.filter(
          (page) => page.status === "preserved",
        ).length;
        const conflictResolutions = outcome.diff.conflicts.reduce(
          (counts, conflict) => {
            counts[conflict.resolution] += 1;
            return counts;
          },
          { keep: 0, replace: 0, skip: 0 },
        );
        const editedConflicts = outcome.diff.conflicts.filter(
          (conflict) => conflict.modified === true,
        ).length;
        const preserved = outcome.diff.preserved;
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "preset.applied",
          targetKey: `preset:${key}:${parsed.data.version}`,
          outcome: "success",
          change: {
            presetKey: key,
            presetNumber: parsed.data.version,
            runId: runKey,
            modulesActivated: outcome.diff.modules.activated.length,
            templatesCreated: outcome.diff.templates.created.length,
            templatesPreserved: outcome.diff.templates.preserved.length,
            templatesReplaced: outcome.diff.templates.replaced.length,
            collectionsCreated: outcome.diff.collections.created.length,
            collectionsUpdated: outcome.diff.collections.updated?.length ?? 0,
            pagesCreated: createdPages,
            pagesPreserved: preservedPages,
            conflictCount: outcome.diff.conflicts.length,
            editedConflictCount: editedConflicts,
            conflictsKept: conflictResolutions.keep,
            conflictsReplaced: conflictResolutions.replace,
            conflictsSkipped: conflictResolutions.skip,
            appointmentsPreserved: preserved?.appointments.count ?? 0,
            contactsPreserved: preserved?.contacts.count ?? 0,
            servicesPreserved: preserved?.services.count ?? 0,
            cmsEntriesPreserved: preserved?.cmsEntries.count ?? 0,
            bookingHidden: outcome.diff.booking.hidden,
          },
          trace: traceId,
          at,
        });
        const aggregateId = `${key}:${parsed.data.version}`;
        const streamSequence = await tx.outbox.nextStreamSequence("preset", aggregateId);
        await tx.outbox.append({
          aggregateType: "preset",
          aggregateId,
          streamSequence,
          eventType: "preset.applied",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: { runId: runKey, presetKey: key },
          availableAt: at,
        });
        await tx.setup.setPreset({
          presetKey: key,
          presetNumber: parsed.data.version,
          at,
        });
        return {
          kind: "ok" as const,
          response: presetApplyResponseSchema.parse({
            runId: runKey,
            diff: outcome.diff,
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to apply presets.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "run_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "PRESET_RUN_CONFLICT",
          "That runKey was already used for a different preset or version.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "preset_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "PRESET_NOT_FOUND",
          "That preset does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "version_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "PRESET_VERSION_NOT_FOUND",
          "That preset version does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "missing_module") {
        const details = result.missing
          .map((entry) => `${entry.path} (module=${entry.key})`)
          .join(", ");
        const { traceId: errorTrace, body } = errorBody(
          "PRESET_MISSING_MODULE",
          `Missing required preset module: ${details}. Configuration was not changed.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      const response = presetApplyResponseSchema.parse(result.response);
      return c.json(response, result.kind === "replayed" ? 200 : 201);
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
}
