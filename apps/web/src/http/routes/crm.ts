import {
  crmBulkApplyRequestSchema,
  crmBulkApplyResponseSchema,
  crmBulkPreviewRequestSchema,
  crmBulkPreviewResponseSchema,
  crmContactFieldsUpdateRequestSchema,
  crmContactFieldsUpdateResponseSchema,
  crmExportResponseSchema,
  crmImportRequestSchema,
  crmImportResponseSchema,
  crmImportRunResponseSchema,
  crmTagCreateRequestSchema,
  crmTagCreateResponseSchema,
  crmTagDeleteResponseSchema,
  crmTagListResponseSchema,
  crmTagSummaryListResponseSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import { resolveCrmAccess } from "../../crm";
import {
  addCrmContactTag,
  applyCrmBulk,
  exportCrmContacts,
  getCrmImportRun,
  importCrmContacts,
  listCrmContactTags,
  listCrmTagSummaries,
  previewCrmBulk,
  removeCrmContactTag,
  updateCrmContactFields,
} from "../../crm-transfer";
import {
  type ApiDependencies,
  readValidatedJson,
  requestTraceId,
  runtimeForRequest,
  sendError,
  sessionForRequest,
  TRACE_HEADER,
} from "../core";

const CRM_FORBIDDEN_MESSAGE = "You do not have access to manage contacts.";

function decodeTagLabel(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function registerCrmTransferRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/crm/contacts/import", async (c) => {
    const parsed = await readValidatedJson(
      c,
      crmImportRequestSchema,
      "Provide an idempotency key and valid import rows.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return importCrmContacts(tx, {
          snapshot,
          userId: session.user.id,
          request: parsed.data,
          at,
          traceId,
        });
      });
      if (result.status === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", CRM_FORBIDDEN_MESSAGE);
      }
      if (result.status === "conflict") {
        return sendError(
          c,
          409,
          "CRM_IMPORT_CONFLICT",
          "That import idempotency key was already used for different rows.",
        );
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        crmImportResponseSchema.parse(result.response),
        result.response.replayed ? 200 : 201,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/crm/contacts/import-runs/:id", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return getCrmImportRun(tx, {
          snapshot,
          userId: session.user.id,
          runId: c.req.param("id"),
        });
      });
      if (result.status === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", CRM_FORBIDDEN_MESSAGE);
      }
      if (result.status === "missing") {
        return sendError(c, 404, "CRM_IMPORT_NOT_FOUND", "That import run does not exist.");
      }
      c.header(TRACE_HEADER, requestTraceId(c));
      return c.json(crmImportRunResponseSchema.parse({ run: result.run }), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/crm/contacts/export", async (c) => {
    const format = c.req.query("format");
    if (format !== undefined && format !== "json") {
      return sendError(c, 400, "INVALID_REQUEST", "Only the json export format is supported.");
    }
    const tag = c.req.query("tag");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return exportCrmContacts(tx, {
          snapshot,
          userId: session.user.id,
          ...(tag !== undefined ? { tag } : {}),
          at,
          traceId,
        });
      });
      if (result.status === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", CRM_FORBIDDEN_MESSAGE);
      }
      if (result.status === "invalid") {
        return sendError(c, 400, "INVALID_REQUEST", "The tag filter must be a valid tag label.");
      }
      c.header(TRACE_HEADER, traceId);
      c.header("content-disposition", 'attachment; filename="crm-contacts-export.json"');
      c.header("Cache-Control", "private, no-store");
      return c.json(crmExportResponseSchema.parse(result.response), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/crm/contacts/bulk/preview", async (c) => {
    const parsed = await readValidatedJson(
      c,
      crmBulkPreviewRequestSchema,
      "Provide unique target contact ids and at least one valid change.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return previewCrmBulk(tx, {
          snapshot,
          userId: session.user.id,
          request: parsed.data,
        });
      });
      if (result.status === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", CRM_FORBIDDEN_MESSAGE);
      }
      if (result.status === "invalid") {
        return sendError(c, 400, "INVALID_REQUEST", "Check the bulk tag and field changes.");
      }
      c.header(TRACE_HEADER, requestTraceId(c));
      return c.json(crmBulkPreviewResponseSchema.parse(result.response), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/crm/contacts/bulk", async (c) => {
    const parsed = await readValidatedJson(
      c,
      crmBulkApplyRequestSchema,
      "Provide an idempotency key, unique target contact ids and valid changes.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return applyCrmBulk(tx, {
          snapshot,
          userId: session.user.id,
          idempotencyKey: parsed.data.idempotencyKey,
          targetIds: parsed.data.targetIds,
          changes: parsed.data.changes,
          at,
          traceId,
        });
      });
      if (result.status === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", CRM_FORBIDDEN_MESSAGE);
      }
      if (result.status === "invalid") {
        return sendError(c, 400, "INVALID_REQUEST", "Check the bulk tag and field changes.");
      }
      if (result.status === "conflict") {
        return sendError(
          c,
          409,
          "CRM_BULK_CONFLICT",
          "That bulk idempotency key was already used for different changes.",
        );
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmBulkApplyResponseSchema.parse(result.response), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/crm/tags", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        if (!resolveCrmAccess(snapshot, session.user.id).hasAny) return null;
        return listCrmTagSummaries(tx, snapshot, session.user.id);
      });
      if (!result) return sendError(c, 403, "FORBIDDEN", CRM_FORBIDDEN_MESSAGE);
      c.header(TRACE_HEADER, requestTraceId(c));
      return c.json(crmTagSummaryListResponseSchema.parse({ tags: result }), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/contacts/:id/tags", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return listCrmContactTags(tx, {
          snapshot,
          userId: session.user.id,
          contactId: c.req.param("id"),
        });
      });
      if (result.status === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", CRM_FORBIDDEN_MESSAGE);
      }
      if (result.status === "missing") {
        return sendError(c, 404, "CRM_CONTACT_NOT_FOUND", "That contact does not exist.");
      }
      c.header(TRACE_HEADER, requestTraceId(c));
      return c.json(crmTagListResponseSchema.parse({ tags: result.tags }), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/contacts/:id/tags", async (c) => {
    const parsed = await readValidatedJson(
      c,
      crmTagCreateRequestSchema,
      "Provide a valid tag label.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return addCrmContactTag(tx, {
          snapshot,
          userId: session.user.id,
          contactId: c.req.param("id"),
          label: parsed.data.label,
          at,
          traceId,
        });
      });
      if (result.status === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", CRM_FORBIDDEN_MESSAGE);
      }
      if (result.status === "missing") {
        return sendError(c, 404, "CRM_CONTACT_NOT_FOUND", "That contact does not exist.");
      }
      if (result.status === "invalid") {
        return sendError(
          c,
          400,
          "INVALID_REQUEST",
          "Tags must be 1 to 40 characters without control characters.",
        );
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        crmTagCreateResponseSchema.parse({ tag: result.tag, created: result.created }),
        result.created ? 201 : 200,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.delete("/contacts/:id/tags/:label", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return removeCrmContactTag(tx, {
          snapshot,
          userId: session.user.id,
          contactId: c.req.param("id"),
          label: decodeTagLabel(c.req.param("label")),
          at,
          traceId,
        });
      });
      if (result.status === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", CRM_FORBIDDEN_MESSAGE);
      }
      if (result.status === "missing") {
        return sendError(c, 404, "CRM_CONTACT_NOT_FOUND", "That contact does not exist.");
      }
      if (result.status === "invalid") {
        return sendError(c, 400, "INVALID_REQUEST", "Provide a valid tag label.");
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmTagDeleteResponseSchema.parse({ removed: result.removed }), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.patch("/contacts/:id/fields", async (c) => {
    const parsed = await readValidatedJson(
      c,
      crmContactFieldsUpdateRequestSchema,
      "Provide custom field values as strings, numbers, booleans or null.",
    );
    if (!parsed.ok) return parsed.response;
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return updateCrmContactFields(tx, {
          snapshot,
          userId: session.user.id,
          contactId: c.req.param("id"),
          fields: parsed.data.fields,
          at,
          traceId,
        });
      });
      if (result.status === "forbidden") {
        return sendError(c, 403, "FORBIDDEN", CRM_FORBIDDEN_MESSAGE);
      }
      if (result.status === "missing") {
        return sendError(c, 404, "CRM_CONTACT_NOT_FOUND", "That contact does not exist.");
      }
      if (result.status === "invalid") {
        return sendError(c, 400, "INVALID_REQUEST", "Check custom field keys and scalar values.");
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        crmContactFieldsUpdateResponseSchema.parse({
          contactId: result.contactId,
          changedFieldCount: result.changedFieldCount,
          revision: result.revision,
        }),
        200,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
