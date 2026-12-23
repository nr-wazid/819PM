import { z } from "zod";

export const invoiceStateSchema = z.enum([
  "draft",
  "issued",
  "partial",
  "paid",
  "overdue",
  "credited",
  "void",
]);
export type InvoiceState = z.infer<typeof invoiceStateSchema>;
export const invoiceLineInputSchema = z
  .object({
    description: z.string().trim().min(1).max(300),
    quantity: z.number().int().min(1).max(10000),
    unitPriceMinor: z.number().int().min(0).max(1_000_000_000_000),
  })
  .strict();
export type InvoiceLineInput = z.infer<typeof invoiceLineInputSchema>;
export const invoiceLineSchema = z
  .object({
    description: z.string().min(1).max(300),
    quantity: z.number().int().positive(),
    unitPriceMinor: z.number().int().nonnegative(),
    amountMinor: z.number().int().nonnegative(),
  })
  .strict();
export const invoiceCreateRequestSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(200),
    contactId: z.string().min(1).max(120),
    currency: z.string().regex(/^[A-Z]{3}$/),
    lines: z.array(invoiceLineInputSchema).min(1).max(100),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();
export type InvoiceCreateRequest = z.infer<typeof invoiceCreateRequestSchema>;
export const invoiceApplicationSchema = z
  .object({
    id: z.string().min(1),
    invoiceId: z.string().min(1),
    movementId: z.string().min(1),
    amountMinor: z.number().int().positive(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const billingReceiptSchema = z
  .object({
    id: z.string().min(1),
    movementId: z.string().min(1),
    invoiceId: z.string().min(1),
    number: z.string().min(1),
    snapshot: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const invoiceCreditKindSchema = z.enum(["credit", "credit_note"]);
export type InvoiceCreditKind = z.infer<typeof invoiceCreditKindSchema>;
export const invoiceCreditSchema = z
  .object({
    id: z.string().min(1),
    invoiceId: z.string().min(1),
    number: z.string().min(1),
    amountMinor: z.number().int().positive(),
    reason: z.string().min(1).max(500),
    kind: invoiceCreditKindSchema,
    paymentRefundId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const billingRefundSchema = z
  .object({
    id: z.string().min(1),
    invoiceId: z.string().min(1),
    applicationId: z.string().min(1),
    refundId: z.string().min(1),
    movementId: z.string().min(1),
    amountMinor: z.number().int().positive(),
    currency: z.string().length(3),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type BillingRefundView = z.infer<typeof billingRefundSchema>;
export const invoiceAdjustmentSchema = z
  .object({
    id: z.string().min(1),
    invoiceId: z.string().min(1),
    sourceKey: z.string().min(1),
    number: z.string().min(1),
    amountMinor: z.number().int(),
    reason: z.string().min(1).max(500),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type InvoiceAdjustmentView = z.infer<typeof invoiceAdjustmentSchema>;
export const invoiceReminderStateSchema = z.enum(["scheduled", "sent", "cancelled"]);
export const invoiceReminderSchema = z
  .object({
    id: z.string().min(1),
    invoiceId: z.string().min(1),
    sourceKey: z.string().min(1),
    scheduledFor: z.number().int().nonnegative(),
    state: invoiceReminderStateSchema,
    note: z.string().max(500).nullable(),
    sentAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type InvoiceReminderView = z.infer<typeof invoiceReminderSchema>;
export const invoiceSchema = z
  .object({
    id: z.string().min(1),
    sourceKey: z.string().min(1),
    number: z.string().min(1).nullable(),
    contactId: z.string().min(1),
    contactDisplay: z.string().min(1),
    currency: z.string().length(3),
    lines: z.array(invoiceLineSchema),
    totalMinor: z.number().int().positive(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    state: invoiceStateSchema,
    balanceMinor: z.number().int().nonnegative(),
    paymentsMinor: z.number().int().nonnegative(),
    netPaymentsMinor: z.number().int().nonnegative(),
    refundsMinor: z.number().int().nonnegative(),
    creditsMinor: z.number().int().nonnegative(),
    adjustmentsMinor: z.number().int(),
    sellerSnapshot: z.record(z.string(), z.unknown()).nullable(),
    recipientSnapshot: z.record(z.string(), z.unknown()).nullable(),
    issuedAt: z.number().int().nonnegative().nullable(),
    applications: z.array(invoiceApplicationSchema),
    receipts: z.array(billingReceiptSchema),
    credits: z.array(invoiceCreditSchema),
    refunds: z.array(billingRefundSchema),
    adjustments: z.array(invoiceAdjustmentSchema),
    reminders: z.array(invoiceReminderSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type InvoiceView = z.infer<typeof invoiceSchema>;
export const invoiceResponseSchema = z.object({ invoice: invoiceSchema }).strict();
export const invoiceListResponseSchema = z.object({ invoices: z.array(invoiceSchema) }).strict();
export const invoiceIssueRequestSchema = z
  .object({ expectedTotal: z.number().int().positive() })
  .strict();
export const invoiceIssueResponseSchema = z
  .object({ number: z.string().min(1), balance: z.number().int().nonnegative() })
  .strict();
export const invoiceVoidRequestSchema = z
  .object({ reason: z.string().trim().min(1).max(500) })
  .strict();
export type InvoiceVoidRequest = z.infer<typeof invoiceVoidRequestSchema>;
export const invoiceVoidResponseSchema = invoiceResponseSchema;
export const invoiceApplicationRequestSchema = z
  .object({ movementId: z.string().min(1).max(120) })
  .strict();
export const invoiceApplicationResponseSchema = z
  .object({
    invoice: invoiceSchema,
    application: invoiceApplicationSchema,
    receipt: billingReceiptSchema,
  })
  .strict();
export const invoiceCreditRequestSchema = z
  .object({
    amountMinor: z.number().int().positive().max(1_000_000_000_000),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export const invoiceCreditResponseSchema = z
  .object({ invoice: invoiceSchema, credit: invoiceCreditSchema })
  .strict();
export const invoiceCreditNoteRequestSchema = z
  .object({
    amountMinor: z.number().int().positive().max(1_000_000_000_000),
    reason: z.string().trim().min(1).max(500),
    paymentId: z.string().min(1).max(120).optional(),
    refundRequestKey: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if ((value.paymentId === undefined) !== (value.refundRequestKey === undefined)) {
      context.addIssue({
        code: "custom",
        path: ["paymentId"],
        message:
          "Provide both paymentId and refundRequestKey when linking a credit note to a refund.",
      });
    }
  });
export type InvoiceCreditNoteRequest = z.infer<typeof invoiceCreditNoteRequestSchema>;
export const invoiceAdjustmentRequestSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(160),
    amountMinor: z
      .number()
      .int()
      .min(-1_000_000_000_000)
      .max(1_000_000_000_000)
      .refine((value) => value !== 0, { message: "amountMinor must not be zero" }),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type InvoiceAdjustmentRequest = z.infer<typeof invoiceAdjustmentRequestSchema>;
export const invoiceAdjustmentResponseSchema = z
  .object({ invoice: invoiceSchema, adjustment: invoiceAdjustmentSchema })
  .strict();
export const invoiceReminderCreateRequestSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(160),
    scheduledFor: z.number().int().nonnegative(),
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export const invoiceReminderMutationResponseSchema = z
  .object({ invoice: invoiceSchema, reminder: invoiceReminderSchema, replayed: z.boolean() })
  .strict();
export const invoiceReminderResponseSchema = z
  .object({ reminder: invoiceReminderSchema, replayed: z.boolean() })
  .strict();
export const billingReceiptResponseSchema = z.object({ receipt: billingReceiptSchema }).strict();
export const portalInvoiceSchema = z
  .object({
    id: z.string().min(1),
    number: z.string().min(1).nullable(),
    currency: z.string().length(3),
    lines: z.array(invoiceLineSchema),
    totalMinor: z.number().int().positive(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    state: invoiceStateSchema,
    balanceMinor: z.number().int().nonnegative(),
    paymentsMinor: z.number().int().nonnegative(),
    netPaymentsMinor: z.number().int().nonnegative(),
    refundsMinor: z.number().int().nonnegative(),
    creditsMinor: z.number().int().nonnegative(),
    adjustmentsMinor: z.number().int(),
    sellerSnapshot: z.record(z.string(), z.unknown()).nullable(),
    issuedAt: z.number().int().nonnegative().nullable(),
    credits: z.array(invoiceCreditSchema),
    refunds: z.array(billingRefundSchema),
    adjustments: z.array(invoiceAdjustmentSchema),
    receipts: z.array(billingReceiptSchema),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export const portalInvoicesResponseSchema = z
  .object({ invoices: z.array(portalInvoiceSchema) })
  .strict();
export const portalInvoiceResponseSchema = z.object({ invoice: portalInvoiceSchema }).strict();
