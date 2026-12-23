import {
  membershipListResponseSchema,
  membershipPlanCreateRequestSchema,
  membershipPlanListResponseSchema,
  membershipPlanResponseSchema,
  membershipResponseSchema,
  membershipUsageRequestSchema,
  membershipUsageResponseSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import {
  buildMembershipView,
  createMembershipPlanVersion,
  getMembership,
  listMembershipPlanVersions,
  listMemberships,
  MembershipError,
  reserveMembershipUsage,
} from "../../memberships";
import { PortalError, requirePortalAbility, requirePortalLinks } from "../../portal";
import {
  type ApiDependencies,
  readValidatedJson,
  requestTraceId,
  runtimeForRequest,
  sendError,
  sendKnownError,
  sessionForRequest,
} from "../core";

export function registerMembershipRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/memberships/plans", async (c) => {
    const parsed = await readValidatedJson(
      c,
      membershipPlanCreateRequestSchema,
      "Provide plan key, version, included services, units, one-time validity, price and currency.",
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
        const plan = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return createMembershipPlanVersion(
            tx,
            snapshot,
            session.user.id,
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(membershipPlanResponseSchema.parse({ plan }), 201);
      } catch (error) {
        if (error instanceof MembershipError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/memberships/plans", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const plans = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listMembershipPlanVersions(tx, snapshot, session.user.id);
        });
        return c.json(membershipPlanListResponseSchema.parse({ plans }), 200);
      } catch (error) {
        if (error instanceof MembershipError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/memberships", async (c) => {
    const contactId = c.req.query("contactId");
    if (contactId !== undefined && (contactId.length === 0 || contactId.length > 120)) {
      return sendError(c, 400, "INVALID_REQUEST", "contactId is invalid.");
    }
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const memberships = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listMemberships(tx, snapshot, session.user.id, contactId, at);
        });
        return c.json(membershipListResponseSchema.parse({ memberships }), 200);
      } catch (error) {
        if (error instanceof MembershipError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/memberships/:id", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const membership = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getMembership(tx, snapshot, session.user.id, c.req.param("id"), at);
        });
        return c.json(membershipResponseSchema.parse({ membership }), 200);
      } catch (error) {
        if (error instanceof MembershipError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/memberships/:id/usage", async (c) => {
    const parsed = await readValidatedJson(
      c,
      membershipUsageRequestSchema,
      "Provide a bookingId and positive whole units.",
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
          return reserveMembershipUsage(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(
          membershipUsageResponseSchema.parse({
            usageId: result.usageId,
            remaining: result.remaining,
            state: result.state,
            replayed: result.replayed,
          }),
          result.replayed ? 200 : 201,
        );
      } catch (error) {
        if (error instanceof MembershipError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/memberships", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const memberships = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          const contactIds = new Set(links.map((link) => link.contactId));
          const records = await tx.memberships.listMemberships();
          const views = [];
          for (const record of records) {
            if (!contactIds.has(record.contactId)) continue;
            views.push(await buildMembershipView(tx, record, at));
          }
          return views;
        });
        return c.json(membershipListResponseSchema.parse({ memberships }), 200);
      } catch (error) {
        if (error instanceof MembershipError || error instanceof PortalError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
