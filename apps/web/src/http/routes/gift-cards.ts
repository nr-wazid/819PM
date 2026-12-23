import {
  giftCardApplicationRequestSchema,
  giftCardApplicationResponseSchema,
  giftCardCaptureResponseSchema,
  giftCardIssueRequestSchema,
  giftCardIssueResponseSchema,
  giftCardListResponseSchema,
  giftCardLookupRequestSchema,
  giftCardReleaseResponseSchema,
  giftCardResponseSchema,
  publicGiftCardLookupResponseSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import {
  captureGiftCardHold,
  createGiftCardHold,
  GiftCardError,
  getGiftCard,
  issueGiftCard,
  listGiftCards,
  lookupPublicGiftCard,
  releaseGiftCardHold,
} from "../../gift-cards";
import {
  type ApiDependencies,
  readValidatedJson,
  requestTraceId,
  runtimeForRequest,
  sendError,
  sendKnownError,
  sessionForRequest,
} from "../core";

export function registerGiftCardRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/gift-cards", async (c) => {
    const parsed = await readValidatedJson(
      c,
      giftCardIssueRequestSchema,
      "Provide sourceKey, currency, amountMinor and verified movement or adjustment reason.",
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
          return issueGiftCard(tx, snapshot, session.user.id, parsed.data, at, traceId);
        });
        return c.json(
          giftCardIssueResponseSchema.parse({ card: result.card, code: result.code }),
          result.created ? 201 : 200,
        );
      } catch (error) {
        if (error instanceof GiftCardError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/gift-cards", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const cards = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listGiftCards(tx, snapshot, session.user.id, at);
        });
        return c.json(giftCardListResponseSchema.parse({ cards }), 200);
      } catch (error) {
        if (error instanceof GiftCardError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/gift-cards/:id", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const card = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getGiftCard(tx, snapshot, session.user.id, c.req.param("id"), at);
        });
        return c.json(giftCardResponseSchema.parse({ card }), 200);
      } catch (error) {
        if (error instanceof GiftCardError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/gift-cards/applications", async (c) => {
    const parsed = await readValidatedJson(
      c,
      giftCardApplicationRequestSchema,
      "Provide proof, orderKey and a positive amountMinor.",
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
          return createGiftCardHold(tx, snapshot, session.user.id, parsed.data, at, traceId);
        });
        return c.json(
          giftCardApplicationResponseSchema.parse({
            reservationId: result.reservationId,
            remaining: result.remaining,
            state: result.state,
            replayed: result.replayed,
          }),
          result.replayed ? 200 : 201,
        );
      } catch (error) {
        if (error instanceof GiftCardError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/gift-cards/reservations/:id/capture", async (c) => {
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
          return captureGiftCardHold(tx, snapshot, session.user.id, c.req.param("id"), at, traceId);
        });
        return c.json(
          giftCardCaptureResponseSchema.parse({
            reservationId: result.reservationId,
            entryId: result.entryId,
            card: result.card,
            remaining: result.remaining,
            replayed: result.replayed,
          }),
          200,
        );
      } catch (error) {
        if (error instanceof GiftCardError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/gift-cards/reservations/:id/release", async (c) => {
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
          return releaseGiftCardHold(tx, snapshot, session.user.id, c.req.param("id"), at, traceId);
        });
        return c.json(
          giftCardReleaseResponseSchema.parse({
            reservationId: result.reservationId,
            state: result.state,
            remaining: result.remaining,
            replayed: result.replayed,
          }),
          200,
        );
      } catch (error) {
        if (error instanceof GiftCardError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/public/gift-cards/lookup", async (c) => {
    c.header("Cache-Control", "no-store");
    const parsed = await readValidatedJson(
      c,
      giftCardLookupRequestSchema,
      "Provide the full gift card code as proof.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const card = await runtime.database.transaction(async (tx) =>
          lookupPublicGiftCard(tx, parsed.data.proof, at),
        );
        return c.json(publicGiftCardLookupResponseSchema.parse({ card }), 200);
      } catch (error) {
        if (error instanceof GiftCardError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
