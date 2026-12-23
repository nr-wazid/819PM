import type { OrderState } from "@sbp/contracts";
import {
  orderAssignRequestSchema,
  orderCreateRequestSchema,
  orderFollowUpCompleteRequestSchema,
  orderFollowUpCreateRequestSchema,
  orderFollowUpMutationResponseSchema,
  orderListResponseSchema,
  orderProgressRequestSchema,
  orderProgressResponseSchema,
  orderResponseSchema,
  orderTransitionRequestSchema,
  orderTransitionResponseSchema,
  portalOrderResponseSchema,
  portalOrdersResponseSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import {
  addOrderProgress,
  assignOrder,
  completeOrderFollowUp,
  completeOrderMilestone,
  createDirectOrder,
  createOrderFollowUp,
  getOrder,
  getPortalOrder,
  listOrders,
  listPortalOrders,
  OrderError,
  transitionOrder,
} from "../../orders";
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

const STATES: readonly OrderState[] = ["planned", "active", "waiting", "completed", "cancelled"];

export function registerOrderRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/orders", async (c) => {
    const parsed = await readValidatedJson(
      c,
      orderCreateRequestSchema,
      "Provide sourceKey, contactId, assignedUserId and valid optional agreement/milestones.",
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
          return createDirectOrder(tx, snapshot, session.user.id, parsed.data, at, traceId);
        });
        return c.json(
          orderResponseSchema.parse({ order: result.order }),
          result.created ? 201 : 200,
        );
      } catch (error) {
        if (error instanceof OrderError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/orders", async (c) => {
    const contactId = c.req.query("contactId");
    const stateParam = c.req.query("state");
    if (contactId !== undefined && (contactId.length === 0 || contactId.length > 120)) {
      return sendError(c, 400, "INVALID_REQUEST", "contactId is invalid.");
    }
    if (stateParam !== undefined && !(STATES as readonly string[]).includes(stateParam)) {
      return sendError(c, 400, "INVALID_REQUEST", "state is invalid.");
    }
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const orders = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listOrders(tx, snapshot, session.user.id, {
            ...(contactId ? { contactId } : {}),
            ...(stateParam ? { state: stateParam as OrderState } : {}),
          });
        });
        return c.json(orderListResponseSchema.parse({ orders }), 200);
      } catch (error) {
        if (error instanceof OrderError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/orders/:id", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const order = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getOrder(tx, snapshot, session.user.id, c.req.param("id"));
        });
        return c.json(orderResponseSchema.parse({ order }), 200);
      } catch (error) {
        if (error instanceof OrderError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/orders/:id/assign", async (c) => {
    const parsed = await readValidatedJson(
      c,
      orderAssignRequestSchema,
      "Provide assigneeUserId and an optional reason.",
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
          return assignOrder(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(orderResponseSchema.parse({ order: result.order }), 200);
      } catch (error) {
        if (error instanceof OrderError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/orders/:id/follow-ups", async (c) => {
    const parsed = await readValidatedJson(
      c,
      orderFollowUpCreateRequestSchema,
      "Provide sourceKey, title, assigneeUserId and optional dueAt/priority/reason.",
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
          return createOrderFollowUp(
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
          orderFollowUpMutationResponseSchema.parse(result),
          result.replayed ? 200 : 201,
        );
      } catch (error) {
        if (error instanceof OrderError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/orders/:id/follow-ups/:followUpId/complete", async (c) => {
    const parsed = await readValidatedJson(
      c,
      orderFollowUpCompleteRequestSchema,
      "Provide an optional completion reason.",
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
          return completeOrderFollowUp(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            c.req.param("followUpId"),
            parsed.data.reason,
            at,
            traceId,
          );
        });
        return c.json(orderFollowUpMutationResponseSchema.parse(result), 200);
      } catch (error) {
        if (error instanceof OrderError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/orders/:id/milestones/:milestoneId/complete", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const order = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return completeOrderMilestone(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            c.req.param("milestoneId"),
            at,
            traceId,
          );
        });
        return c.json(orderResponseSchema.parse({ order }), 200);
      } catch (error) {
        if (error instanceof OrderError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/orders/:id/progress", async (c) => {
    const parsed = await readValidatedJson(
      c,
      orderProgressRequestSchema,
      "Provide a progress summary and optional public flag.",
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
        const fact = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return addOrderProgress(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            { summary: parsed.data.summary, public: parsed.data.public ?? false },
            at,
            traceId,
          );
        });
        return c.json(orderProgressResponseSchema.parse({ fact }), 201);
      } catch (error) {
        if (error instanceof OrderError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/orders/:id/transitions", async (c) => {
    const parsed = await readValidatedJson(
      c,
      orderTransitionRequestSchema,
      "Provide a valid target state and optional reason.",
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
          return transitionOrder(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data.target,
            parsed.data.reason,
            at,
            traceId,
          );
        });
        return c.json(orderTransitionResponseSchema.parse(result), 200);
      } catch (error) {
        if (error instanceof OrderError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/orders", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const orders = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return listPortalOrders(tx, links);
        });
        return c.json(portalOrdersResponseSchema.parse({ orders }), 200);
      } catch (error) {
        if (error instanceof PortalError || error instanceof OrderError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/orders/:id", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const order = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return getPortalOrder(tx, links, c.req.param("id"));
        });
        return c.json(portalOrderResponseSchema.parse({ order }), 200);
      } catch (error) {
        if (error instanceof PortalError || error instanceof OrderError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
