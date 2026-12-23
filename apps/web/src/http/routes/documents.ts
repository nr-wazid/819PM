import {
  documentChecklistCreateRequestSchema,
  documentChecklistCreateResponseSchema,
  documentChecklistListResponseSchema,
  documentChecklistResponseSchema,
  documentGrantCreateRequestSchema,
  documentGrantCreateResponseSchema,
  documentGrantRevokeResponseSchema,
  documentReminderCreateRequestSchema,
  documentReminderMutationResponseSchema,
  documentReminderResponseSchema,
  documentSignatureCreateRequestSchema,
  documentSignatureCreateResponseSchema,
  documentSignatureListResponseSchema,
  documentVersionReviewRequestSchema,
  documentVersionReviewResponseSchema,
  portalDocumentsResponseSchema,
  portalDocumentUploadResponseSchema,
  portalSharedDocumentsResponseSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import {
  cancelDocumentReminder,
  createDocumentChecklist,
  createDocumentGrant,
  DocumentError,
  getDocumentChecklist,
  listDocumentChecklists,
  listDocumentVersionSignatures,
  portalDocumentsView,
  portalSharedDocumentsView,
  readPortalDocumentVersion,
  readStaffDocumentVersion,
  reviewDocumentVersion,
  revokeDocumentGrant,
  scheduleDocumentReminder,
  signPortalDocumentVersion,
  uploadPortalDocumentVersion,
} from "../../documents";
import { PortalError, requirePortalAbility, requirePortalLinks } from "../../portal";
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

function documentFileResponse(
  result: {
    readonly bytes: Uint8Array;
    readonly version: { readonly contentType: string };
    readonly disposition: string;
  },
  traceId: string,
): Response {
  return new Response(result.bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      "content-type": result.version.contentType,
      "content-length": String(result.bytes.byteLength),
      "content-disposition": result.disposition,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      [TRACE_HEADER]: traceId,
    },
  });
}

export function registerDocumentRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/document-checklists", async (c) => {
    const parsed = await readValidatedJson(
      c,
      documentChecklistCreateRequestSchema,
      "Provide a valid document checklist.",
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
        const checklist = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return createDocumentChecklist(tx, snapshot, session.user.id, parsed.data, at, traceId);
        });
        return c.json(documentChecklistCreateResponseSchema.parse({ checklist }), 201);
      } catch (error) {
        if (error instanceof DocumentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/document-checklists", async (c) => {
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
      try {
        const checklists = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listDocumentChecklists(
            tx,
            snapshot,
            session.user.id,
            contactId ? { contactId } : {},
          );
        });
        return c.json(documentChecklistListResponseSchema.parse({ checklists }), 200);
      } catch (error) {
        if (error instanceof DocumentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/document-checklists/:id", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const checklist = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getDocumentChecklist(tx, snapshot, session.user.id, c.req.param("id"));
        });
        return c.json(documentChecklistResponseSchema.parse({ checklist }), 200);
      } catch (error) {
        if (error instanceof DocumentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/document-versions/:id/review", async (c) => {
    const parsed = await readValidatedJson(
      c,
      documentVersionReviewRequestSchema,
      "Provide a valid review decision and reason.",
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
          return reviewDocumentVersion(
            tx,
            snapshot,
            session.user.id,
            {
              versionId: c.req.param("id"),
              decision: parsed.data.decision,
              ...(parsed.data.reason !== undefined ? { reason: parsed.data.reason } : {}),
            },
            at,
            traceId,
          );
        });
        return c.json(documentVersionReviewResponseSchema.parse(result), 200);
      } catch (error) {
        if (error instanceof DocumentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/document-versions/:id/grants", async (c) => {
    const parsed = await readValidatedJson(
      c,
      documentGrantCreateRequestSchema,
      "Provide a valid grant subject and expiry.",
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
        const grant = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return createDocumentGrant(
            tx,
            snapshot,
            session.user.id,
            {
              versionId: c.req.param("id"),
              subject: parsed.data.subject,
              expiresAt: parsed.data.expiresAt,
              ...(parsed.data.scope ? { scope: parsed.data.scope } : {}),
              ...(parsed.data.note !== undefined ? { note: parsed.data.note } : {}),
            },
            at,
            traceId,
          );
        });
        return c.json(documentGrantCreateResponseSchema.parse({ grant }), 201);
      } catch (error) {
        if (error instanceof DocumentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/document-grants/:id/revoke", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const grant = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return revokeDocumentGrant(tx, snapshot, session.user.id, c.req.param("id"), at, traceId);
        });
        return c.json(documentGrantRevokeResponseSchema.parse({ grant }), 200);
      } catch (error) {
        if (error instanceof DocumentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/document-checklists/:id/reminders", async (c) => {
    const parsed = await readValidatedJson(
      c,
      documentReminderCreateRequestSchema,
      "Provide sourceKey, scheduledFor and optional note.",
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
          return scheduleDocumentReminder(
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
          documentReminderMutationResponseSchema.parse(result),
          result.replayed ? 200 : 201,
        );
      } catch (error) {
        if (error instanceof DocumentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/document-checklists/:id/reminders/:reminderId/cancel", async (c) => {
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
          return cancelDocumentReminder(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            c.req.param("reminderId"),
            at,
            traceId,
          );
        });
        return c.json(documentReminderResponseSchema.parse(result), 200);
      } catch (error) {
        if (error instanceof DocumentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/shared-documents", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const documents = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return portalSharedDocumentsView(tx, links, at);
        });
        return c.json(portalSharedDocumentsResponseSchema.parse({ documents }), 200);
      } catch (error) {
        if (error instanceof PortalError || error instanceof DocumentError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/document-versions/:id/signatures", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const signatures = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listDocumentVersionSignatures(tx, snapshot, session.user.id, c.req.param("id"));
        });
        return c.json(documentSignatureListResponseSchema.parse({ signatures }), 200);
      } catch (error) {
        if (error instanceof DocumentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/document-versions/:id/download", async (c) => {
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
          return readStaffDocumentVersion(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            storageForRuntimeConfig(runtime.config),
            at,
            traceId,
          );
        });
        return documentFileResponse(result, traceId);
      } catch (error) {
        if (error instanceof DocumentError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/documents", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const checklists = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return portalDocumentsView(tx, links, at);
        });
        return c.json(portalDocumentsResponseSchema.parse({ checklists }), 200);
      } catch (error) {
        if (error instanceof PortalError || error instanceof DocumentError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.put("/portal/document-items/:id/versions", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const contentType = (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
    const rawFilename = c.req.header("x-document-filename");
    if (!contentType || rawFilename === undefined) {
      return sendError(
        c,
        400,
        "INVALID_REQUEST",
        "Provide a content type and x-document-filename.",
      );
    }
    let filename: string;
    try {
      filename = decodeURIComponent(rawFilename);
    } catch {
      return sendError(c, 400, "INVALID_REQUEST", "x-document-filename must be URL encoded.");
    }
    try {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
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
          return uploadPortalDocumentVersion(tx, {
            links,
            userId: session.user.id,
            itemId: c.req.param("id"),
            bytes,
            contentType,
            filename,
            maxBytes: runtime.config.mediaMaxUploadBytes,
            storage: storageForRuntimeConfig(runtime.config),
            at,
            traceId,
          });
        });
        return c.json(portalDocumentUploadResponseSchema.parse(result), 201);
      } catch (error) {
        if (error instanceof PortalError || error instanceof DocumentError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/portal/document-versions/:id/signatures", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const parsed = await readValidatedJson(
      c,
      documentSignatureCreateRequestSchema,
      "Provide versionNumber, explicit intent and a signature statement.",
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
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return signPortalDocumentVersion(tx, {
            links,
            userId: session.user.id,
            versionId: c.req.param("id"),
            versionNumber: parsed.data.versionNumber,
            digest: parsed.data.digest,
            intent: parsed.data.intent,
            statement: parsed.data.statement,
            ...(parsed.data.regulated !== undefined ? { regulated: parsed.data.regulated } : {}),
            regulatedReviewRef: runtime.config.documentSignatureRegulatedReviewRef,
            storage: storageForRuntimeConfig(runtime.config),
            at,
            traceId,
          });
        });
        return c.json(
          documentSignatureCreateResponseSchema.parse(result),
          result.replayed ? 200 : 201,
        );
      } catch (error) {
        if (error instanceof PortalError || error instanceof DocumentError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/document-versions/:id/download", async (c) => {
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
          return readPortalDocumentVersion(tx, {
            links,
            userId: session.user.id,
            versionId: c.req.param("id"),
            storage: storageForRuntimeConfig(runtime.config),
            at,
            traceId,
          });
        });
        return documentFileResponse(result, traceId);
      } catch (error) {
        if (error instanceof PortalError || error instanceof DocumentError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
