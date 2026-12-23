import type { PortalLinkRecord, UnitOfWorkContext } from "@sbp/database";
import { BillingError, buildPortalInvoiceView, computeInvoiceBalance, receiptView } from "./core";

export async function listPortalInvoices(
  tx: UnitOfWorkContext,
  links: readonly PortalLinkRecord[],
  now: number,
) {
  const views = [];
  for (const link of links) {
    const contact = await tx.crm.getContact(link.contactId);
    if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
    const rows = await tx.billing.listInvoices({ contactId: contact.id });
    for (const invoice of rows) {
      if (invoice.state === "draft" || invoice.state === "void") continue;
      const balance = await computeInvoiceBalance(tx, invoice);
      views.push(buildPortalInvoiceView(invoice, balance, now));
    }
  }
  return views;
}
export async function getPortalInvoice(
  tx: UnitOfWorkContext,
  links: readonly PortalLinkRecord[],
  invoiceId: string,
  now: number,
) {
  const invoice = await tx.billing.getInvoice(invoiceId);
  if (!invoice || invoice.state === "draft" || invoice.state === "void") {
    throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  }
  if (!links.some((link) => link.contactId === invoice.contactId)) {
    throw new BillingError("INVOICE_NOT_FOUND", "That invoice does not exist.", 404);
  }
  const balance = await computeInvoiceBalance(tx, invoice);
  return buildPortalInvoiceView(invoice, balance, now);
}
export async function getPortalReceipt(
  tx: UnitOfWorkContext,
  links: readonly PortalLinkRecord[],
  receiptId: string,
) {
  const receipt = await tx.billing.getReceipt(receiptId);
  if (!receipt) throw new BillingError("RECEIPT_NOT_FOUND", "That receipt does not exist.", 404);
  const invoice = await tx.billing.getInvoice(receipt.invoiceId);
  if (!invoice || !links.some((link) => link.contactId === invoice.contactId)) {
    throw new BillingError("RECEIPT_NOT_FOUND", "That receipt does not exist.", 404);
  }
  return receiptView(receipt);
}
