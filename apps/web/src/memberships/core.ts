import type {
  MembershipPeriodRecord,
  MembershipPlanVersionRecord,
  MembershipRecord,
  MembershipUsageRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY, type PolicySnapshot } from "@sbp/permissions";

export class MembershipError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 401 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 401 | 403 | 404 | 409) {
    super(message);
    this.name = "MembershipError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function requireMembershipsAbility(snapshot: PolicySnapshot, userId: string): void {
  if (
    !evaluatePolicy(snapshot, {
      userId,
      ability: "memberships.reserve",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    }).allowed
  ) {
    throw new MembershipError("FORBIDDEN", "You do not have access to manage memberships.", 403);
  }
}

export function parseMembershipPeriod(plan: MembershipPlanVersionRecord): {
  kind: "one_time";
  validityDays: number;
} {
  const validityDays = Number(plan.period.validityDays);
  if (!Number.isSafeInteger(validityDays) || validityDays <= 0 || validityDays > 3650) {
    throw new MembershipError(
      "MEMBERSHIP_PLAN_NOT_FOUND",
      "The membership plan period is invalid.",
      409,
    );
  }
  return { kind: "one_time", validityDays };
}

export function planView(record: MembershipPlanVersionRecord) {
  const period = parseMembershipPeriod(record);
  return {
    id: record.id,
    key: record.key,
    version: record.version,
    billingMode: "one_time" as const,
    serviceIds: [...record.services],
    units: record.units,
    period,
    priceMinor: record.priceMinor,
    currency: record.currency,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export function usageView(record: MembershipUsageRecord) {
  return {
    id: record.id,
    periodId: record.periodId,
    bookingId: record.bookingId,
    units: record.units,
    state: record.state,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export function periodView(
  record: MembershipPeriodRecord,
  usages: readonly MembershipUsageRecord[],
  at: number,
) {
  const usedUnits = usages
    .filter((usage) => usage.state === "reserved" || usage.state === "consumed")
    .reduce((sum, usage) => sum + usage.units, 0);
  return {
    id: record.id,
    membershipId: record.membershipId,
    sourceKey: record.sourceKey,
    starts: record.starts,
    ends: record.ends,
    granted: record.granted,
    usedUnits,
    remainingUnits: Math.max(0, record.granted - usedUnits),
    active: record.starts <= at && record.ends > at,
    usages: usages.map(usageView),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export async function buildMembershipView(
  tx: UnitOfWorkContext,
  membership: MembershipRecord,
  at: number,
) {
  const plan = await tx.memberships.getPlanVersion(membership.planVersionId);
  if (!plan) {
    throw new MembershipError(
      "MEMBERSHIP_PLAN_NOT_FOUND",
      "That membership plan does not exist.",
      404,
    );
  }
  const contact = await tx.crm.getContact(membership.contactId);
  const periods = await tx.memberships.listPeriods(membership.id);
  const periodViews = [];
  for (const period of periods) {
    const usages = await tx.memberships.listUsagesForPeriod(period.id);
    periodViews.push(periodView(period, usages, at));
  }
  const currentPeriod = periodViews.find((period) => period.active) ?? null;
  const effectiveState =
    membership.state === "active" && membership.paidUntil <= at ? "expired" : membership.state;
  return {
    id: membership.id,
    contactId: membership.contactId,
    contactDisplay: contact?.display ?? membership.contactId,
    plan: planView(plan),
    providerRef: membership.providerRef,
    state: effectiveState,
    paidUntil: membership.paidUntil,
    periods: periodViews,
    currentRemainingUnits: currentPeriod?.remainingUnits ?? 0,
    createdAt: membership.createdAt,
    updatedAt: membership.updatedAt,
    revision: membership.revision,
  };
}

export function membershipPaymentPurpose(planId: string, contactId: string): string {
  return `membership:${planId}:${contactId}`;
}
export function membershipPaymentPricing(priceMinor: number, currency: string): string {
  return `membership:${priceMinor}:${currency}`;
}
