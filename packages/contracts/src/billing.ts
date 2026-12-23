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
export const invoiceCreditSchema = z
  .object({
    id: z.string().min(1),
    invoiceId: z.string().min(1),
    number: z.string().min(1),
    amountMinor: z.number().int().positive(),
    reason: z.string().min(1).max(500),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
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
    creditsMinor: z.number().int().nonnegative(),
    sellerSnapshot: z.record(z.string(), z.unknown()).nullable(),
    recipientSnapshot: z.record(z.string(), z.unknown()).nullable(),
    issuedAt: z.number().int().nonnegative().nullable(),
    applications: z.array(invoiceApplicationSchema),
    receipts: z.array(billingReceiptSchema),
    credits: z.array(invoiceCreditSchema),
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
    creditsMinor: z.number().int().nonnegative(),
    sellerSnapshot: z.record(z.string(), z.unknown()).nullable(),
    issuedAt: z.number().int().nonnegative().nullable(),
    receipts: z.array(billingReceiptSchema),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export const portalInvoicesResponseSchema = z
  .object({ invoices: z.array(portalInvoiceSchema) })
  .strict();
export const portalInvoiceResponseSchema = z.object({ invoice: portalInvoiceSchema }).strict();
