import type { PaymentRecord, UnitOfWorkContext } from "@sbp/database";
import { computeInvoiceBalance, invoiceStateForBalance } from "./core";

export async function recordBillingRefundForPaymentRefund(
  tx: UnitOfWorkContext,
  input: {
    readonly payment: PaymentRecord;
    readonly refundId: string;
    readonly movementId: string;
    readonly amountMinor: number;
    readonly currency: string;
  },
  at: number,
  traceId: string,
) {
  const chargeMovements = (await tx.payments.listMovements(input.payment.id)).filter(
    (movement) => movement.kind === "charge",
  );
  let remaining = input.amountMinor;
  for (const charge of chargeMovements) {
    if (remaining <= 0) break;
    const applications = await tx.billing.listApplicationsByMovement(charge.id);
    for (const application of applications) {
      if (remaining <= 0) break;
      const invoice = await tx.billing.getInvoiceForUpdate(application.invoiceId);
      if (!invoice || invoice.state === "draft" || invoice.state === "void") continue;
      if (invoice.currency !== input.currency) continue;
      const existing = await tx.billing.getBillingRefund(input.refundId, application.id);
      if (existing) continue;
      const refunds = await tx.billing.listRefunds(invoice.id);
      const alreadyRefunded = refunds
        .filter((refund) => refund.applicationId === application.id)
        .reduce((sum, refund) => sum + refund.amountMinor, 0);
      const available = application.amountMinor - alreadyRefunded;
      if (available <= 0) continue;
      const allocated = Math.min(remaining, available);
      const billingRefund = await tx.billing.createBillingRefund({
        invoiceId: invoice.id,
        applicationId: application.id,
        refundId: input.refundId,
        movementId: input.movementId,
        amountMinor: allocated,
        currency: invoice.currency,
        at,
      });
      remaining -= allocated;
      const balance = await computeInvoiceBalance(tx, invoice);
      const state = invoiceStateForBalance(invoice, balance);
      const updated = await tx.billing.updateInvoice({ id: invoice.id, state, at });
      if (!updated) continue;
      await tx.audit.append({
        actorKey: "provider:payments",
        action: "invoice.refund_recorded",
        targetKey: `invoice:${invoice.id}`,
        outcome: "success",
        change: {
          invoiceId: invoice.id,
          billingRefundId: billingRefund.id,
          refundId: input.refundId,
          applicationId: application.id,
          movementId: input.movementId,
          amountMinor: allocated,
          currency: invoice.currency,
          refundsMinor: balance.refundsMinor,
          netPaymentsMinor: balance.netPaymentsMinor,
          balanceAfterMinor: balance.balanceMinor,
          state,
        },
        trace: traceId,
        at,
      });
    }
  }
}
