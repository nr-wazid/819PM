import {
  loyaltyAdjustmentRequestSchema,
  loyaltyAdjustmentResponseSchema,
  loyaltyLedgerResponseSchema,
  loyaltyProgramCreateRequestSchema,
  loyaltyProgramListResponseSchema,
  loyaltyProgramResponseSchema,
  loyaltyQualificationPreviewRequestSchema,
  loyaltyQualificationPreviewSchema,
  loyaltyRedeemRequestSchema,
  loyaltyRedeemResponseSchema,
  loyaltyRewardCreateRequestSchema,
  loyaltyRewardListResponseSchema,
  loyaltyRewardResponseSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import {
  activateLoyaltyProgram,
  createLoyaltyAdjustment,
  createLoyaltyProgram,
  createLoyaltyReward,
  getLoyaltyLedger,
  LoyaltyError,
  listLoyaltyPrograms,
  listLoyaltyRewards,
  previewOrderQualification,
  redeemLoyaltyReward,
} from "../../loyalty";
import {
  type ApiDependencies,
  readValidatedJson,
  requestTraceId,
  runtimeForRequest,
  sendError,
  sendKnownError,
  sessionForRequest,
} from "../core";

export function registerLoyaltyRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/loyalty/programs", async (c) => {
    const parsed = await readValidatedJson(
      c,
      loyaltyProgramCreateRequestSchema,
      "Provide version, earnRules and expiry policy.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const program = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return createLoyaltyProgram(tx, snapshot, session.user.id, parsed.data, at, traceId);
        });
        return c.json(loyaltyProgramResponseSchema.parse({ program }), 201);
      } catch (error) {
        if (error instanceof LoyaltyError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/loyalty/programs", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const programs = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listLoyaltyPrograms(tx, snapshot, session.user.id);
        });
        return c.json(loyaltyProgramListResponseSchema.parse({ programs }), 200);
      } catch (error) {
        if (error instanceof LoyaltyError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/loyalty/programs/:id/activate", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const program = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return activateLoyaltyProgram(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            at,
            traceId,
          );
        });
        return c.json(loyaltyProgramResponseSchema.parse({ program }), 200);
      } catch (error) {
        if (error instanceof LoyaltyError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/loyalty/rewards", async (c) => {
    const parsed = await readValidatedJson(
      c,
      loyaltyRewardCreateRequestSchema,
      "Provide programId, positive cost and reward benefit.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const reward = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return createLoyaltyReward(tx, snapshot, session.user.id, parsed.data, at, traceId);
        });
        return c.json(loyaltyRewardResponseSchema.parse({ reward }), 201);
      } catch (error) {
        if (error instanceof LoyaltyError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/loyalty/rewards", async (c) => {
    const programId = c.req.query("programId");
    if (programId !== undefined && (programId.length === 0 || programId.length > 120)) {
      return sendError(c, 400, "INVALID_REQUEST", "programId is invalid.");
    }
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const rewards = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listLoyaltyRewards(tx, snapshot, session.user.id, programId);
        });
        return c.json(loyaltyRewardListResponseSchema.parse({ rewards }), 200);
      } catch (error) {
        if (error instanceof LoyaltyError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/loyalty/contacts/:contactId", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const ledger = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getLoyaltyLedger(tx, snapshot, session.user.id, c.req.param("contactId"), at);
        });
        return c.json(loyaltyLedgerResponseSchema.parse(ledger), 200);
      } catch (error) {
        if (error instanceof LoyaltyError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/loyalty/contacts/:contactId/adjustments", async (c) => {
    const parsed = await readValidatedJson(
      c,
      loyaltyAdjustmentRequestSchema,
      "Provide sourceKey, a non-zero points change and a reason.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const result = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return createLoyaltyAdjustment(
            tx,
            snapshot,
            session.user.id,
            c.req.param("contactId"),
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(loyaltyAdjustmentResponseSchema.parse(result), result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof LoyaltyError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/loyalty/rewards/:id/redeem", async (c) => {
    const parsed = await readValidatedJson(
      c,
      loyaltyRedeemRequestSchema,
      "Provide contactId and an idempotent sourceKey.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const result = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return redeemLoyaltyReward(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(loyaltyRedeemResponseSchema.parse(result), result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof LoyaltyError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/loyalty/qualification-preview", async (c) => {
    const parsed = await readValidatedJson(
      c,
      loyaltyQualificationPreviewRequestSchema,
      "Provide orderId to explain qualification.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const preview = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return previewOrderQualification(tx, snapshot, session.user.id, parsed.data.orderId);
        });
        return c.json(loyaltyQualificationPreviewSchema.parse(preview), 200);
      } catch (error) {
        if (error instanceof LoyaltyError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
