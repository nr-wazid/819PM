import type { PaymentRecord, ServiceOrderRecord, UnitOfWorkContext } from "@sbp/database";
import { LoyaltyError, parseExpiry, qualificationIfCompleted } from "./core";

export async function awardOrderCompletion(
  tx: UnitOfWorkContext,
  order: ServiceOrderRecord,
  at: number,
  traceId: string,
) {
  const program = await tx.loyalty.getActiveProgram();
  const evaluation = qualificationIfCompleted(order, program);
  if (!evaluation.qualifies || !program) {
    await tx.audit.append({
      actorKey: "system:loyalty",
      action: "loyalty.award_skipped",
      targetKey: `order:${order.id}`,
      outcome: "success",
      change: {
        orderId: order.id,
        reason: evaluation.reason,
        points: 0,
        programVersion: evaluation.programVersion,
      },
      trace: traceId,
      at,
    });
    return { awarded: false, reason: evaluation.reason, points: 0, entryId: null };
  }
  const sourceKey = `order_completed:${order.id}`;
  const existing = await tx.loyalty.getPointsBySourceKey(sourceKey);
  if (existing) {
    return {
      awarded: false,
      reason: "duplicate" as const,
      points: 0,
      entryId: existing.id,
    };
  }
  await tx.loyalty.ensureAccount(order.contactId, at);
  const before = (await tx.loyalty.listPoints(order.contactId)).reduce(
    (sum, entry) => sum + entry.change,
    0,
  );
  const expiry = parseExpiry(program);
  const expiresAt =
    expiry.mode === "days" && expiry.days !== null ? at + expiry.days * 24 * 60 * 60_000 : null;
  const entry = await tx.loyalty.createPoints({
    contactId: order.contactId,
    programId: program.id,
    change: evaluation.points,
    kind: "earn",
    sourceKey,
    expiresAt,
    reversesId: null,
    rewardId: null,
    reason: null,
    at,
  });
  const balanceAfter = before + evaluation.points;
  await tx.audit.append({
    actorKey: "system:loyalty",
    action: "loyalty.points_earned",
    targetKey: `contact:${order.contactId}`,
    outcome: "success",
    change: {
      entryId: entry.id,
      orderId: order.id,
      contactId: order.contactId,
      programId: program.id,
      programVersion: program.version,
      points: evaluation.points,
      balanceAfter,
    },
    trace: traceId,
    at,
  });
  return {
    awarded: true,
    reason: "qualifies" as const,
    points: evaluation.points,
    entryId: entry.id,
  };
}

export async function reverseOrderEarningForRefund(
  tx: UnitOfWorkContext,
  input: {
    readonly payment: PaymentRecord;
    readonly state: string;
    readonly refundId: string;
    readonly movementId: string;
  },
  at: number,
  traceId: string,
) {
  if (input.state !== "refunded") return null;
  if (!input.payment.purpose.startsWith("order_payment:")) return null;
  const orderId = input.payment.purpose.slice("order_payment:".length);
  if (!orderId) return null;
  const sourceKey = `order_refund:${input.payment.id}`;
  const existing = await tx.loyalty.getPointsBySourceKey(sourceKey);
  if (existing) return { reversed: false, duplicate: true, entryId: existing.id };
  const earn = await tx.loyalty.getPointsBySourceKey(`order_completed:${orderId}`);
  if (!earn || earn.kind !== "earn") return null;
  const existingEntries = await tx.loyalty.listPoints(earn.contactId);
  if (existingEntries.some((entry) => entry.kind === "reverse" && entry.reversesId === earn.id)) {
    return { reversed: false, duplicate: true, entryId: null };
  }
  await tx.loyalty.ensureAccount(earn.contactId, at);
  const before = existingEntries.reduce((sum, entry) => sum + entry.change, 0);
  const entry = await tx.loyalty.createPoints({
    contactId: earn.contactId,
    programId: earn.programId,
    change: -earn.change,
    kind: "reverse",
    sourceKey,
    expiresAt: null,
    reversesId: earn.id,
    rewardId: null,
    reason: "Full payment refund",
    at,
  });
  const balanceAfter = before - earn.change;
  await tx.audit.append({
    actorKey: "provider:payments",
    action: "loyalty.points_reversed",
    targetKey: `contact:${earn.contactId}`,
    outcome: "success",
    change: {
      entryId: entry.id,
      originalEntryId: earn.id,
      orderId,
      paymentId: input.payment.id,
      refundId: input.refundId,
      movementId: input.movementId,
      programId: earn.programId,
      points: earn.change,
      balanceAfter,
      deficit: balanceAfter < 0,
    },
    trace: traceId,
    at,
  });
  return { reversed: true, duplicate: false, entryId: entry.id };
}

export async function grantReferralPoints(
  tx: UnitOfWorkContext,
  input: {
    readonly contactId: string;
    readonly programId: string;
    readonly points: number;
    readonly sourceKey: string;
    readonly reason: string;
    readonly at: number;
    readonly traceId: string;
  },
) {
  const existing = await tx.loyalty.getPointsBySourceKey(input.sourceKey);
  if (existing) {
    if (
      existing.kind !== "adjust" ||
      existing.contactId !== input.contactId ||
      existing.change !== input.points
    ) {
      throw new LoyaltyError(
        "LOYALTY_SOURCE_CONFLICT",
        "sourceKey already belongs to a different loyalty entry.",
        409,
      );
    }
    return { entry: existing, created: false };
  }
  const program = await tx.loyalty.getProgram(input.programId);
  if (!program) {
    throw new LoyaltyError(
      "LOYALTY_PROGRAM_NOT_FOUND",
      "That loyalty program does not exist.",
      404,
    );
  }
  await tx.loyalty.ensureAccount(input.contactId, input.at);
  const before = (await tx.loyalty.listPoints(input.contactId)).reduce(
    (sum, entry) => sum + entry.change,
    0,
  );
  const entry = await tx.loyalty.createPoints({
    contactId: input.contactId,
    programId: program.id,
    change: input.points,
    kind: "adjust",
    sourceKey: input.sourceKey,
    expiresAt: null,
    reversesId: null,
    rewardId: null,
    reason: input.reason,
    at: input.at,
  });
  const balanceAfter = before + input.points;
  await tx.audit.append({
    actorKey: "system:referrals",
    action: "loyalty.points_granted",
    targetKey: `contact:${input.contactId}`,
    outcome: "success",
    change: {
      entryId: entry.id,
      contactId: input.contactId,
      programId: program.id,
      points: input.points,
      sourceKey: input.sourceKey,
      balanceAfter,
    },
    trace: input.traceId,
    at: input.at,
  });
  return { entry, created: true };
}
