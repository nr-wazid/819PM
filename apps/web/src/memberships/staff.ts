import type { UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import {
  buildMembershipView,
  MembershipError,
  parseMembershipPeriod,
  planView,
  requireMembershipsAbility,
} from "./core";

export async function createMembershipPlanVersion(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly key: string;
    readonly version: number;
    readonly serviceIds: readonly string[];
    readonly units: number;
    readonly period: { readonly kind: "one_time"; readonly validityDays: number };
    readonly priceMinor: number;
    readonly currency: string;
  },
  at: number,
  traceId: string,
) {
  requireMembershipsAbility(snapshot, actorUserId);
  const existing = await tx.memberships.getPlanVersionByKeyVersion(input.key, input.version);
  if (existing) {
    throw new MembershipError(
      "MEMBERSHIP_PLAN_VERSION_EXISTS",
      "That membership plan key and version already exist.",
      409,
    );
  }
  const serviceIds = [...new Set(input.serviceIds)];
  for (const serviceId of serviceIds) {
    const service = await tx.catalog.getService(serviceId);
    if (!service) {
      throw new MembershipError(
        "MEMBERSHIP_PLAN_SERVICE_NOT_FOUND",
        "A service included in the plan does not exist.",
        404,
      );
    }
  }
  const period = { kind: input.period.kind, validityDays: input.period.validityDays };
  const plan = await tx.memberships.createPlanVersion({
    key: input.key,
    version: input.version,
    services: serviceIds,
    units: input.units,
    period,
    priceMinor: input.priceMinor,
    currency: input.currency.toUpperCase(),
    at,
  });
  const view = planView(plan);
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "membership_plan.created",
    targetKey: `membership_plan_version:${plan.id}`,
    outcome: "success",
    change: {
      planId: plan.id,
      planKey: plan.key,
      planVersion: plan.version,
      serviceCount: serviceIds.length,
      units: plan.units,
      validityDays: parseMembershipPeriod(plan).validityDays,
      priceMinor: plan.priceMinor,
      currency: plan.currency,
    },
    trace: traceId,
    at,
  });
  return view;
}

export async function listMembershipPlanVersions(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
) {
  requireMembershipsAbility(snapshot, actorUserId);
  const plans = await tx.memberships.listPlanVersions();
  return plans.map(planView);
}

export async function listMemberships(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  contactId: string | undefined,
  at: number,
) {
  requireMembershipsAbility(snapshot, actorUserId);
  const memberships = await tx.memberships.listMemberships(contactId);
  const views = [];
  for (const membership of memberships) {
    views.push(await buildMembershipView(tx, membership, at));
  }
  return views;
}

export async function getMembership(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  membershipId: string,
  at: number,
) {
  requireMembershipsAbility(snapshot, actorUserId);
  const membership = await tx.memberships.getMembership(membershipId);
  if (!membership) {
    throw new MembershipError("MEMBERSHIP_NOT_FOUND", "That membership does not exist.", 404);
  }
  return buildMembershipView(tx, membership, at);
}

export async function reserveMembershipUsage(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  membershipId: string,
  input: { readonly bookingId: string; readonly units: number },
  at: number,
  traceId: string,
) {
  requireMembershipsAbility(snapshot, actorUserId);
  const booking = await tx.booking.getBookingForUpdate(input.bookingId);
  if (!booking) {
    throw new MembershipError(
      "MEMBERSHIP_USAGE_BOOKING_NOT_FOUND",
      "That booking does not exist.",
      404,
    );
  }
  const existingUsage = await tx.memberships.getUsageByBooking(booking.id);
  if (existingUsage) {
    const existingPeriod = await tx.memberships.getPeriod(existingUsage.periodId);
    const existingMembership = existingPeriod
      ? await tx.memberships.getMembership(existingPeriod.membershipId)
      : null;
    if (
      existingPeriod &&
      existingMembership?.id === membershipId &&
      existingUsage.units === input.units &&
      existingUsage.state !== "released"
    ) {
      const usages = await tx.memberships.listUsagesForPeriod(existingPeriod.id);
      const used = usages
        .filter((usage) => usage.state === "reserved" || usage.state === "consumed")
        .reduce((sum, usage) => sum + usage.units, 0);
      return {
        usageId: existingUsage.id,
        remaining: Math.max(0, existingPeriod.granted - used),
        state: existingUsage.state,
        replayed: true,
      };
    }
    throw new MembershipError(
      "MEMBERSHIP_USAGE_BOOKING_CONFLICT",
      "That booking is already attached to another membership entitlement.",
      409,
    );
  }
  if (booking.status !== "confirmed") {
    throw new MembershipError(
      "MEMBERSHIP_USAGE_BOOKING_INVALID",
      "Only confirmed bookings can reserve membership visits.",
      409,
    );
  }
  const membership = await tx.memberships.getMembershipForUpdate(membershipId);
  if (!membership) {
    throw new MembershipError("MEMBERSHIP_NOT_FOUND", "That membership does not exist.", 404);
  }
  if (membership.state === "active" && membership.paidUntil <= at) {
    await tx.memberships.updateMembership({
      id: membership.id,
      state: "expired",
      at,
    });
    throw new MembershipError("MEMBERSHIP_INACTIVE", "That membership has expired.", 409);
  }
  if (membership.state !== "active") {
    throw new MembershipError("MEMBERSHIP_INACTIVE", "That membership is not active.", 409);
  }
  if (booking.contactId !== membership.contactId) {
    throw new MembershipError(
      "MEMBERSHIP_CONTACT_MISMATCH",
      "The booking contact does not own this membership.",
      409,
    );
  }
  const plan = await tx.memberships.getPlanVersion(membership.planVersionId);
  if (!plan) {
    throw new MembershipError(
      "MEMBERSHIP_PLAN_NOT_FOUND",
      "That membership plan version does not exist.",
      404,
    );
  }
  if (!plan.services.includes(booking.serviceId)) {
    throw new MembershipError(
      "MEMBERSHIP_SERVICE_NOT_INCLUDED",
      "That service is not included in this membership plan.",
      409,
    );
  }
  const periods = await tx.memberships.listPeriods(membership.id);
  const currentPeriod =
    periods
      .filter((period) => period.starts <= at && period.ends > at)
      .sort((a, b) => b.starts - a.starts)[0] ?? null;
  if (!currentPeriod) {
    throw new MembershipError(
      "MEMBERSHIP_NO_ACTIVE_PERIOD",
      "That membership has no active entitlement period.",
      409,
    );
  }
  const usages = await tx.memberships.listUsagesForPeriod(currentPeriod.id);
  const used = usages
    .filter((usage) => usage.state === "reserved" || usage.state === "consumed")
    .reduce((sum, usage) => sum + usage.units, 0);
  const remainingBefore = Math.max(0, currentPeriod.granted - used);
  if (input.units > remainingBefore) {
    throw new MembershipError(
      "MEMBERSHIP_INSUFFICIENT_UNITS",
      "There are not enough remaining membership visits for that reservation.",
      409,
    );
  }
  const usage = await tx.memberships.createUsage({
    periodId: currentPeriod.id,
    bookingId: booking.id,
    units: input.units,
    state: "reserved",
    at,
  });
  const remaining = remainingBefore - input.units;
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "membership.usage_reserved",
    targetKey: `membership:${membership.id}`,
    outcome: "success",
    change: {
      usageId: usage.id,
      membershipId: membership.id,
      periodId: currentPeriod.id,
      bookingId: booking.id,
      units: usage.units,
      remaining,
    },
    trace: traceId,
    at,
  });
  return { usageId: usage.id, remaining, state: usage.state, replayed: false };
}
