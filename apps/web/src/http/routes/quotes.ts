import {
  portalQuotesResponseSchema,
  quoteCreateRequestSchema,
  quoteDecisionRequestSchema,
  quoteDecisionResponseSchema,
  quoteListResponseSchema,
  quoteResponseSchema,
  quoteRevisionCreateRequestSchema,
  quoteSendResponseSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import { PortalError, requirePortalAbility, requirePortalLinks } from "../../portal";
import {
  createQuote,
  createQuoteRevision,
  decideQuoteRevision,
  getQuote,
  listPortalQuotes,
  listQuotes,
  QuoteError,
  sendQuoteRevision,
} from "../../quotes";
import {
  type ApiDependencies,
  readValidatedJson,
  requestTraceId,
  runtimeForRequest,
  sendError,
  sendKnownError,
  sessionForRequest,
} from "../core";

export function registerQuoteRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/quotes", async (c) => {
    const parsed = await readValidatedJson(
      c,
      quoteCreateRequestSchema,
      "Provide a contact, currency, lines, validUntil and terms.",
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
        const quote = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return createQuote(tx, snapshot, session.user.id, parsed.data, at, traceId);
        });
        return c.json(quoteResponseSchema.parse({ quote }), 201);
      } catch (error) {
        if (error instanceof QuoteError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/quotes", async (c) => {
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
        const quotes = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listQuotes(tx, snapshot, session.user.id, contactId ? { contactId } : {}, at);
        });
        return c.json(quoteListResponseSchema.parse({ quotes }), 200);
      } catch (error) {
        if (error instanceof QuoteError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/quotes/:id", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const quote = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getQuote(tx, snapshot, session.user.id, c.req.param("id"), at);
        });
        return c.json(quoteResponseSchema.parse({ quote }), 200);
      } catch (error) {
        if (error instanceof QuoteError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/quotes/:id/revisions", async (c) => {
    const parsed = await readValidatedJson(
      c,
      quoteRevisionCreateRequestSchema,
      "Provide lines, validUntil and terms.",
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
        const quote = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return createQuoteRevision(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(quoteResponseSchema.parse({ quote }), 201);
      } catch (error) {
        if (error instanceof QuoteError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/quotes/:id/revisions/:revisionId/send", async (c) => {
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
          return sendQuoteRevision(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            c.req.param("revisionId"),
            at,
            traceId,
          );
        });
        return c.json(quoteSendResponseSchema.parse(result), 200);
      } catch (error) {
        if (error instanceof QuoteError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/quotes", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const quotes = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return listPortalQuotes(tx, links, at);
        });
        return c.json(portalQuotesResponseSchema.parse({ quotes }), 200);
      } catch (error) {
        if (error instanceof PortalError || error instanceof QuoteError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/quote-revisions/:id/decision", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const parsed = await readValidatedJson(
      c,
      quoteDecisionRequestSchema,
      "Provide outcome accept or decline and optional evidenceId.",
    );
    if (!parsed.ok) return parsed.response;
    const approvalTokenHeader = c.req.header("x-quote-approval-token");
    const approvalToken =
      approvalTokenHeader && approvalTokenHeader.length > 0 ? approvalTokenHeader : undefined;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const result = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return decideQuoteRevision(tx, {
            links,
            userId: session.user.id,
            revisionId: c.req.param("id"),
            outcome: parsed.data.outcome,
            ...(parsed.data.evidenceId !== undefined ? { evidenceId: parsed.data.evidenceId } : {}),
            ...(approvalToken !== undefined ? { approvalToken } : {}),
            at,
            traceId,
          });
        });
        return c.json(quoteDecisionResponseSchema.parse(result), 200);
      } catch (error) {
        if (error instanceof PortalError || error instanceof QuoteError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
