import type { UnitOfWorkContext } from "@sbp/database";

export type BusinessAlertKind =
  | "business.new_lead"
  | "business.task_due"
  | "business.appointment_changed"
  | "business.invoice_due";

export async function enqueueBusinessAlert(
  tx: UnitOfWorkContext,
  input: {
    readonly kind: BusinessAlertKind;
    readonly sourceKey: string;
    readonly target: string;
    readonly severity: "info" | "warning" | "critical";
    readonly traceId: string;
    readonly at: number;
  },
): Promise<void> {
  await tx.notifications.fanOut({
    sourceKey: input.sourceKey,
    kind: input.kind,
    target: input.target,
    severity: input.severity,
    at: input.at,
    trace: input.traceId,
  });
}
