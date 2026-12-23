import {
  paymentCreateRequestSchema,
  paymentCreateResponseSchema,
  paymentListResponseSchema,
  paymentRefundPreviewRequestSchema,
  paymentRefundPreviewResponseSchema,
  paymentRefundRequestSchema,
  paymentRefundResponseSchema,
  paymentResponseSchema,
  publicPaymentResponseSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import {
  createPayment,
  getPayment,
  getPublicPayment,
  listPayments,
  PaymentError,
  refundPreview,
  requestRefund,
} from "../../payments";
import {
  type ApiDependencies,
  readValidatedJson,
  requestTraceId,
  runtimeForRequest,
  sendError,
  sendKnownError,
  sessionForRequest,
} from "../core";

export function registerPaymentRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/payments", async (c) => {
    const parsed = await readValidatedJson(
      c,
      paymentCreateRequestSchema,
      "Provide sourceKey, purpose and pricingVersion.",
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
          return createPayment(
            tx,
            snapshot,
            session.user.id,
            parsed.data,
            runtime.config.appUrl,
            at,
            traceId,
          );
        });
        return c.json(
          paymentCreateResponseSchema.parse({
            paymentId: result.paymentId,
            state: result.state,
            checkoutUrl: result.checkoutUrl,
          }),
          result.created ? 201 : 200,
        );
      } catch (error) {
        if (error instanceof PaymentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/payments", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const payments = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listPayments(tx, snapshot, session.user.id, at);
        });
        return c.json(paymentListResponseSchema.parse({ payments }), 200);
      } catch (error) {
        if (error instanceof PaymentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/payments/:id", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const payment = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getPayment(tx, snapshot, session.user.id, c.req.param("id"), at);
        });
        return c.json(paymentResponseSchema.parse({ payment }), 200);
      } catch (error) {
        if (error instanceof PaymentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/payments/:id/refund-preview", async (c) => {
    const parsed = await readValidatedJson(
      c,
      paymentRefundPreviewRequestSchema,
      "Provide a positive refund amount.",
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
          return refundPreview(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data.amountMinor,
          );
        });
        return c.json(paymentRefundPreviewResponseSchema.parse(preview), 200);
      } catch (error) {
        if (error instanceof PaymentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/payments/:id/refunds", async (c) => {
    const parsed = await readValidatedJson(
      c,
      paymentRefundRequestSchema,
      "Provide requestKey and a positive refund amount.",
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
          return requestRefund(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(paymentRefundResponseSchema.parse(result), result.replayed ? 200 : 201);
      } catch (error) {
        if (error instanceof PaymentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/public/payments/:token", async (c) => {
    c.header("Cache-Control", "no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const payment = await runtime.database.transaction(async (tx) =>
          getPublicPayment(tx, c.req.param("token"), at),
        );
        return c.json(publicPaymentResponseSchema.parse({ payment }), 200);
      } catch (error) {
        if (error instanceof PaymentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
