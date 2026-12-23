import type { PaymentRecord, UnitOfWorkContext } from "@sbp/database";
import { parseMembershipPeriod } from "./core";

export async function activateMembershipFromPayment(
  tx: UnitOfWorkContext,
  input: {
    readonly payment: PaymentRecord;
    readonly movementId: string;
    readonly at: number;
    readonly traceId: string;
  },
) {
  if (!input.payment.purpose.startsWith("membership:")) return null;
  const parts = input.payment.purpose.slice("membership:".length).split(":");
  const planVersionId = parts.shift() ?? "";
  const contactId = parts.join(":");
  if (!planVersionId || !contactId) return null;
  const plan = await tx.memberships.getPlanVersion(planVersionId);
  if (!plan) return null;
  if (plan.priceMinor !== input.payment.amountMinor || plan.currency !== input.payment.currency) {
    return null;
  }
  const periodSpec = parseMembershipPeriod(plan);
  const duration = periodSpec.validityDays * 24 * 60 * 60_000;
  const sourceKey = `payment:${input.payment.id}`;
  const existingPeriod = await tx.memberships.getPeriodBySourceKey(sourceKey);
  if (existingPeriod) {
    return {
      membershipId: existingPeriod.membershipId,
      periodId: existingPeriod.id,
      replayed: true,
    };
  }
  const contact = await tx.crm.getContact(contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) return null;
  let membership = await tx.memberships.getMembershipByContactPlan(contact.id, plan.id);
  const renewal = membership !== null;
  if (membership) {
    membership = (await tx.memberships.getMembershipForUpdate(membership.id)) ?? membership;
    const rechecked = await tx.memberships.getPeriodBySourceKey(sourceKey);
    if (rechecked) {
      return {
        membershipId: rechecked.membershipId,
        periodId: rechecked.id,
        replayed: true,
      };
    }
  }
  const starts = membership ? Math.max(input.at, membership.paidUntil) : input.at;
  const ends = starts + duration;
  if (!membership) {
    membership = await tx.memberships.createMembership({
      contactId: contact.id,
      planVersionId: plan.id,
      providerRef: input.payment.id,
      state: "active",
      paidUntil: ends,
      at: input.at,
    });
  } else {
    membership =
      (await tx.memberships.updateMembership({
        id: membership.id,
        state: "active",
        paidUntil: ends,
        providerRef: input.payment.id,
        at: input.at,
      })) ?? membership;
  }
  const period = await tx.memberships.createPeriod({
    membershipId: membership.id,
    sourceKey,
    starts,
    ends,
    granted: plan.units,
    at: input.at,
  });
  await tx.audit.append({
    actorKey: "provider:payments",
    action: renewal ? "membership.renewed" : "membership.activated",
    targetKey: `membership:${membership.id}`,
    outcome: "success",
    change: {
      membershipId: membership.id,
      contactId: contact.id,
      planVersionId: plan.id,
      planKey: plan.key,
      planVersion: plan.version,
      providerRef: input.payment.id,
      movementId: input.movementId,
      periodId: period.id,
      granted: period.granted,
      starts: period.starts,
      ends: period.ends,
      paidUntil: membership.paidUntil,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("membership", membership.id);
  await tx.outbox.append({
    aggregateType: "membership",
    aggregateId: membership.id,
    streamSequence,
    eventType: "membership.renewed",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { membershipId: membership.id, periodId: period.id },
    availableAt: input.at,
  });
  return {
    membershipId: membership.id,
    periodId: period.id,
    replayed: false,
  };
}

export async function releaseMembershipUsageForBooking(
  tx: UnitOfWorkContext,
  bookingId: string,
  at: number,
  traceId: string,
  actorKey: string,
) {
  const existing = await tx.memberships.getUsageByBooking(bookingId);
  if (!existing || existing.state !== "reserved") return null;
  const period = await tx.memberships.getPeriod(existing.periodId);
  if (!period) return null;
  const membership = await tx.memberships.getMembershipForUpdate(period.membershipId);
  if (!membership) return null;
  const usage = (await tx.memberships.getUsageForUpdate(existing.id)) ?? existing;
  if (usage.state !== "reserved") return null;
  await tx.memberships.updateUsageState({ id: usage.id, state: "released", at });
  const usages = await tx.memberships.listUsagesForPeriod(period.id);
  const used = usages
    .filter((item) => item.state === "reserved" || item.state === "consumed")
    .reduce((sum, item) => sum + item.units, 0);
  const remaining = Math.max(0, period.granted - used);
  await tx.audit.append({
    actorKey,
    action: "membership.usage_released",
    targetKey: `membership:${membership.id}`,
    outcome: "success",
    change: {
      usageId: usage.id,
      membershipId: membership.id,
      periodId: period.id,
      bookingId,
      units: usage.units,
      remaining,
    },
    trace: traceId,
    at,
  });
  return { usageId: usage.id, remaining, state: "released" as const };
}

export async function consumeMembershipUsageForBooking(
  tx: UnitOfWorkContext,
  bookingId: string,
  bookingStatus: string,
  at: number,
  traceId: string,
  actorKey: string,
) {
  if (bookingStatus !== "completed" && bookingStatus !== "no_show") return null;
  const existing = await tx.memberships.getUsageByBooking(bookingId);
  if (!existing || existing.state !== "reserved") return null;
  const period = await tx.memberships.getPeriod(existing.periodId);
  if (!period) return null;
  const membership = await tx.memberships.getMembershipForUpdate(period.membershipId);
  if (!membership) return null;
  const usage = (await tx.memberships.getUsageForUpdate(existing.id)) ?? existing;
  if (usage.state !== "reserved") return null;
  await tx.memberships.updateUsageState({ id: usage.id, state: "consumed", at });
  const usages = await tx.memberships.listUsagesForPeriod(period.id);
  const used = usages
    .filter((item) => item.state === "reserved" || item.state === "consumed")
    .reduce((sum, item) => sum + item.units, 0);
  const remaining = Math.max(0, period.granted - used);
  await tx.audit.append({
    actorKey,
    action: "membership.usage_consumed",
    targetKey: `membership:${membership.id}`,
    outcome: "success",
    change: {
      usageId: usage.id,
      membershipId: membership.id,
      periodId: period.id,
      bookingId,
      units: usage.units,
      bookingStatus,
      remaining,
    },
    trace: traceId,
    at,
  });
  return { usageId: usage.id, remaining, state: "consumed" as const };
}
