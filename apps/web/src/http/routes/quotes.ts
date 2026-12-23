import {
  portalQuotesResponseSchema,
  quoteCreateRequestSchema,
  quoteDecisionRequestSchema,
  quoteDecisionResponseSchema,
  quoteListResponseSchema,
  quoteResponseSchema,
  quoteRevisionCreateRequestSchema,
  quoteSendResponseSchema,
  quoteTemplateListResponseSchema,
  quoteTemplateResponseSchema,
  quoteTemplateUpsertRequestSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import { PortalError, requirePortalAbility, requirePortalLinks } from "../../portal";
import {
  createQuote,
  createQuoteRevision,
  createQuoteTemplate,
  decideQuoteRevision,
  exportQuoteRevisionPdf,
  getQuote,
  listPortalQuotes,
  listQuotes,
  listQuoteTemplates,
  QuoteError,
  readPortalQuoteRevisionPdf,
  sendQuoteRevision,
  updateQuoteTemplate,
} from "../../quotes";
import {
  type ApiDependencies,
  readValidatedJson,
  requestTraceId,
  runtimeForRequest,
  sendError,
  sendKnownError,
  sessionForRequest,
  storageForRuntimeConfig,
  TRACE_HEADER,
} from "../core";

function quotePdfResponse(
  result: {
    readonly bytes: Uint8Array;
    readonly disposition: string;
    readonly revision: { readonly contentDigest: string };
    readonly pdf: { readonly digest: string };
  },
  traceId: string,
): Response {
  return new Response(result.bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-length": String(result.bytes.byteLength),
      "content-disposition": result.disposition,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      etag: `"sha256:${result.pdf.digest}"`,
      "x-quote-revision-digest": result.revision.contentDigest,
      "x-quote-pdf-digest": result.pdf.digest,
      [TRACE_HEADER]: traceId,
    },
  });
}

export function registerQuoteRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/quote-templates", async (c) => {
    const parsed = await readValidatedJson(
      c,
      quoteTemplateUpsertRequestSchema,
      "Provide a valid proposal template.",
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
        const template = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return createQuoteTemplate(tx, snapshot, session.user.id, parsed.data, at, traceId);
        });
        return c.json(quoteTemplateResponseSchema.parse({ template }), 201);
      } catch (error) {
        if (error instanceof QuoteError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/quote-templates", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const templates = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listQuoteTemplates(tx, snapshot, session.user.id);
        });
        return c.json(quoteTemplateListResponseSchema.parse({ templates }), 200);
      } catch (error) {
        if (error instanceof QuoteError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.put("/quote-templates/:id", async (c) => {
    const parsed = await readValidatedJson(
      c,
      quoteTemplateUpsertRequestSchema,
      "Provide a valid proposal template.",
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
        const template = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return updateQuoteTemplate(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(quoteTemplateResponseSchema.parse({ template }), 200);
      } catch (error) {
        if (error instanceof QuoteError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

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

  app.get("/quotes/:id/revisions/:revisionId/pdf", async (c) => {
    c.header("Cache-Control", "private, no-store");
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
          return exportQuoteRevisionPdf(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            c.req.param("revisionId"),
            storageForRuntimeConfig(runtime.config),
            at,
            traceId,
          );
        });
        return quotePdfResponse(result, traceId);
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

  app.get("/portal/quote-revisions/:id/pdf", async (c) => {
    c.header("Cache-Control", "private, no-store");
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
          return readPortalQuoteRevisionPdf(tx, {
            links,
            userId: session.user.id,
            revisionId: c.req.param("id"),
            storage: storageForRuntimeConfig(runtime.config),
            at,
            traceId,
          });
        });
        return quotePdfResponse(result, traceId);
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
