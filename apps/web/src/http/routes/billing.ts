import {
  billingReceiptResponseSchema,
  invoiceAdjustmentRequestSchema,
  invoiceAdjustmentResponseSchema,
  invoiceApplicationRequestSchema,
  invoiceApplicationResponseSchema,
  invoiceCreateRequestSchema,
  invoiceCreditNoteRequestSchema,
  invoiceCreditRequestSchema,
  invoiceCreditResponseSchema,
  invoiceIssueRequestSchema,
  invoiceIssueResponseSchema,
  invoiceListResponseSchema,
  invoiceReminderCreateRequestSchema,
  invoiceReminderMutationResponseSchema,
  invoiceReminderResponseSchema,
  invoiceResponseSchema,
  invoiceVoidRequestSchema,
  portalInvoiceResponseSchema,
  portalInvoicesResponseSchema,
} from "@sbp/contracts";
import type { Hono } from "hono";
import {
  applyInvoiceMovement,
  BillingError,
  cancelInvoiceReminder,
  createAdjustment,
  createCredit,
  createCreditNote,
  createInvoice,
  getInvoice,
  getPortalInvoice,
  getPortalReceipt,
  getReceipt,
  issueInvoice,
  listInvoices,
  listPortalInvoices,
  scheduleInvoiceReminder,
  voidInvoice,
} from "../../billing";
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

export function registerBillingRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/invoices", async (c) => {
    const parsed = await readValidatedJson(
      c,
      invoiceCreateRequestSchema,
      "Provide sourceKey, contactId, currency, dueDate and at least one line.",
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
          return createInvoice(tx, snapshot, session.user.id, parsed.data, at, traceId);
        });
        return c.json(
          invoiceResponseSchema.parse({ invoice: result.invoice }),
          result.created ? 201 : 200,
        );
      } catch (error) {
        if (error instanceof BillingError || error instanceof PortalError)
          return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/invoices", async (c) => {
    const contactId = c.req.query("contactId");
    const state = c.req.query("state");
    const states = ["draft", "issued", "partial", "paid", "credited", "void", "overdue"];
    if (contactId !== undefined && (contactId.length === 0 || contactId.length > 120)) {
      return sendError(c, 400, "INVALID_REQUEST", "contactId is invalid.");
    }
    if (state !== undefined && !states.includes(state)) {
      return sendError(c, 400, "INVALID_REQUEST", "state is invalid.");
    }
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const invoices = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return listInvoices(
            tx,
            snapshot,
            session.user.id,
            {
              ...(contactId ? { contactId } : {}),
              ...(state
                ? {
                    state: state as
                      | "draft"
                      | "issued"
                      | "partial"
                      | "paid"
                      | "overdue"
                      | "credited"
                      | "void",
                  }
                : {}),
            },
            at,
          );
        });
        return c.json(invoiceListResponseSchema.parse({ invoices }), 200);
      } catch (error) {
        if (error instanceof BillingError || error instanceof PortalError)
          return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/invoices/:id", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const invoice = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getInvoice(tx, snapshot, session.user.id, c.req.param("id"), at);
        });
        return c.json(invoiceResponseSchema.parse({ invoice }), 200);
      } catch (error) {
        if (error instanceof BillingError || error instanceof PortalError)
          return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/invoices/:id/issue", async (c) => {
    const parsed = await readValidatedJson(
      c,
      invoiceIssueRequestSchema,
      "Provide the expected invoice total.",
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
          return issueInvoice(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data.expectedTotal,
            at,
            traceId,
          );
        });
        return c.json(
          invoiceIssueResponseSchema.parse({ number: result.number, balance: result.balance }),
          200,
        );
      } catch (error) {
        if (error instanceof BillingError || error instanceof PortalError)
          return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/invoices/:id/void", async (c) => {
    const parsed = await readValidatedJson(
      c,
      invoiceVoidRequestSchema,
      "Provide a reason for voiding the unpaid invoice.",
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
          return voidInvoice(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data.reason,
            at,
            traceId,
          );
        });
        return c.json(invoiceResponseSchema.parse({ invoice: result.invoice }), 200);
      } catch (error) {
        if (error instanceof BillingError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/invoices/:id/applications", async (c) => {
    const parsed = await readValidatedJson(
      c,
      invoiceApplicationRequestSchema,
      "Provide a movementId to apply.",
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
          return applyInvoiceMovement(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data.movementId,
            at,
            traceId,
          );
        });
        return c.json(
          invoiceApplicationResponseSchema.parse({
            invoice: result.invoice,
            application: result.application,
            receipt: result.receipt,
          }),
          result.replayed ? 200 : 201,
        );
      } catch (error) {
        if (error instanceof BillingError || error instanceof PortalError)
          return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/invoices/:id/credits", async (c) => {
    const parsed = await readValidatedJson(
      c,
      invoiceCreditRequestSchema,
      "Provide a positive credit amount and reason.",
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
          return createCredit(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(invoiceCreditResponseSchema.parse(result), 201);
      } catch (error) {
        if (error instanceof BillingError || error instanceof PortalError)
          return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/invoices/:id/credit-notes", async (c) => {
    const parsed = await readValidatedJson(
      c,
      invoiceCreditNoteRequestSchema,
      "Provide a positive credit note amount, reason and optional matching payment refund.",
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
          return createCreditNote(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            parsed.data,
            at,
            traceId,
          );
        });
        return c.json(invoiceCreditResponseSchema.parse(result), 201);
      } catch (error) {
        if (error instanceof BillingError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/invoices/:id/adjustments", async (c) => {
    const parsed = await readValidatedJson(
      c,
      invoiceAdjustmentRequestSchema,
      "Provide sourceKey, a non-zero signed amountMinor and reason.",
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
          return createAdjustment(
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
          invoiceAdjustmentResponseSchema.parse({
            invoice: result.invoice,
            adjustment: result.adjustment,
          }),
          result.replayed ? 200 : 201,
        );
      } catch (error) {
        if (error instanceof BillingError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/invoices/:id/reminders", async (c) => {
    const parsed = await readValidatedJson(
      c,
      invoiceReminderCreateRequestSchema,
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
          return scheduleInvoiceReminder(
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
          invoiceReminderMutationResponseSchema.parse(result),
          result.replayed ? 200 : 201,
        );
      } catch (error) {
        if (error instanceof BillingError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/invoices/:id/reminders/:reminderId/cancel", async (c) => {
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
          return cancelInvoiceReminder(
            tx,
            snapshot,
            session.user.id,
            c.req.param("id"),
            c.req.param("reminderId"),
            at,
            traceId,
          );
        });
        return c.json(invoiceReminderResponseSchema.parse(result), 200);
      } catch (error) {
        if (error instanceof BillingError) return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/billing/receipts/:id", async (c) => {
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const receipt = await runtime.database.transaction(async (tx) => {
          const snapshot = await tx.policy.getSnapshot();
          return getReceipt(tx, snapshot, session.user.id, c.req.param("id"));
        });
        return c.json(billingReceiptResponseSchema.parse({ receipt }), 200);
      } catch (error) {
        if (error instanceof BillingError || error instanceof PortalError)
          return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/invoices", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const invoices = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return listPortalInvoices(tx, links, at);
        });
        return c.json(portalInvoicesResponseSchema.parse({ invoices }), 200);
      } catch (error) {
        if (error instanceof BillingError || error instanceof PortalError)
          return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/invoices/:id", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      try {
        const invoice = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return getPortalInvoice(tx, links, c.req.param("id"), at);
        });
        return c.json(portalInvoiceResponseSchema.parse({ invoice }), 200);
      } catch (error) {
        if (error instanceof BillingError || error instanceof PortalError)
          return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/receipts/:id", async (c) => {
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await runtimeForRequest(c, deps);
      if (runtime instanceof Response) return runtime;
      const session = await sessionForRequest(c, runtime);
      if (session instanceof Response) return session;
      const traceId = requestTraceId(c);
      try {
        const receipt = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return getPortalReceipt(tx, links, c.req.param("id"));
        });
        return c.json(billingReceiptResponseSchema.parse({ receipt }), 200);
      } catch (error) {
        if (error instanceof BillingError || error instanceof PortalError)
          return sendKnownError(c, traceId, error);
        throw error;
      }
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
