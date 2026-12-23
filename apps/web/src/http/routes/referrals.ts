import {
  referralAttributionResponseSchema,
  referralConversionRequestSchema,
  referralCreateRequestSchema,
  referralCreateResponseSchema,
  referralMeResponseSchema,
  referralOverviewResponseSchema,
  referralRuleResponseSchema,
  referralRuleUpdateRequestSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import {
  configureReferralRule,
  convertReferral,
  createReferralInvite,
  getMyReferralSummary,
  getReferralRule,
  listReferralOverview,
  ReferralError,
  releaseReferralRewards,
} from "../../referrals";
import {
  type ApiDependencies,
  readValidatedJson,
  requestTraceId,
  runtimeForRequest,
  sendError,
  sendKnownError,
  sessionForRequest,
} from "../core";

export function registerReferralRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/referrals", async (c) => {
    const parsed = await readValidatedJson(
      c,
      referralCreateRequestSchema,
      "Provide the loyalty program ID for the referral link.",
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
          return createReferralInvite(
            tx,
            snapshot,
            session.user.id,
            session.user.id,
            parsed.data.programId,
            runtime.config.appUrl,
            at,
            traceId,
          );
        });
        return c.json(referralCreateResponseSchema.parse(result), 201);
      } catch (error) {
        if (error instanceof ReferralError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/referrals/me", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const summary = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getMyReferralSummary(
            tx,
            snapshot,
            session.user.id,
            session.user.id,
            runtime.config.appUrl,
            at,
          );
        });
        return c.json(referralMeResponseSchema.parse(summary), 200);
      } catch (error) {
        if (error instanceof ReferralError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/referrals", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const overview = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listReferralOverview(tx, snapshot, session.user.id, runtime.config.appUrl, at);
        });
        return c.json(referralOverviewResponseSchema.parse(overview), 200);
      } catch (error) {
        if (error instanceof ReferralError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/referrals/programs/:programId/rule", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const rule = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getReferralRule(tx, snapshot, session.user.id, c.req.param("programId"));
        });
        return c.json(referralRuleResponseSchema.parse({ rule }), 200);
      } catch (error) {
        if (error instanceof ReferralError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.put("/referrals/programs/:programId/rule", async (c) => {
    const parsed = await readValidatedJson(
      c,
      referralRuleUpdateRequestSchema,
      "Provide referral points, holdDays, newCustomerOnly and expiresDays.",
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
        const rule = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return configureReferralRule(
            tx,
            snapshot,
            session.user.id,
            c.req.param("programId"),
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(referralRuleResponseSchema.parse({ rule }), 200);
      } catch (error) {
        if (error instanceof ReferralError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/referrals/conversions", async (c) => {
    const parsed = await readValidatedJson(
      c,
      referralConversionRequestSchema,
      "Provide inviteId, referredContactId and qualifying order or payment.",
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
          return convertReferral(tx, snapshot, session.user.id, parsed.data, at, traceId);
        });
        return c.json(referralAttributionResponseSchema.parse(result), result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof ReferralError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/referrals/attributions/:id/release", async (c) => {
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
          return releaseReferralRewards(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            at,
            traceId,
          );
        });
        return c.json(referralAttributionResponseSchema.parse(result), 200);
      } catch (error) {
        if (error instanceof ReferralError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
