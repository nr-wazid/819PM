import type {
  CrmContactRecord,
  ReferralAttributionRecord,
  ReferralInviteRecord,
  ReferralProgramRuleRecord,
  ReferralRewardRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY, type PolicySnapshot } from "@sbp/permissions";

export const DEFAULT_REFERRAL_POLICY = {
  referrerPoints: 500,
  referredPoints: 250,
  holdSeconds: 7 * 24 * 60 * 60,
  newCustomerOnly: true,
  expiresDays: 30,
} as const;

export class ReferralError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 401 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 401 | 403 | 404 | 409) {
    super(message);
    this.name = "ReferralError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function requireReferralsAbility(snapshot: PolicySnapshot, userId: string): void {
  if (
    !evaluatePolicy(snapshot, {
      userId,
      ability: "referrals.create",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    }).allowed
  ) {
    throw new ReferralError("FORBIDDEN", "You do not have access to create referral links.", 403);
  }
}

export function requireReferralManageAbility(snapshot: PolicySnapshot, userId: string): void {
  if (
    !evaluatePolicy(snapshot, {
      userId,
      ability: "loyalty.redeem",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    }).allowed
  ) {
    throw new ReferralError(
      "FORBIDDEN",
      "You do not have access to configure or verify referrals.",
      403,
    );
  }
}

export function ruleViewFromRecord(record: ReferralProgramRuleRecord | null, programId: string) {
  return {
    programId,
    referrerPoints: record?.referrerPoints ?? DEFAULT_REFERRAL_POLICY.referrerPoints,
    referredPoints: record?.referredPoints ?? DEFAULT_REFERRAL_POLICY.referredPoints,
    holdSeconds: record?.holdSeconds ?? DEFAULT_REFERRAL_POLICY.holdSeconds,
    newCustomerOnly: record?.newCustomerOnly ?? DEFAULT_REFERRAL_POLICY.newCustomerOnly,
    expiresDays: record?.expiresDays ?? DEFAULT_REFERRAL_POLICY.expiresDays,
  };
}

export function ruleViewFromInvite(invite: ReferralInviteRecord) {
  const rule = invite.rule;
  return {
    programId:
      typeof rule.programId === "string" && rule.programId.length > 0
        ? rule.programId
        : invite.programId,
    referrerPoints:
      typeof rule.referrerPoints === "number"
        ? rule.referrerPoints
        : DEFAULT_REFERRAL_POLICY.referrerPoints,
    referredPoints:
      typeof rule.referredPoints === "number"
        ? rule.referredPoints
        : DEFAULT_REFERRAL_POLICY.referredPoints,
    holdSeconds:
      typeof rule.holdSeconds === "number" ? rule.holdSeconds : DEFAULT_REFERRAL_POLICY.holdSeconds,
    newCustomerOnly:
      typeof rule.newCustomerOnly === "boolean"
        ? rule.newCustomerOnly
        : DEFAULT_REFERRAL_POLICY.newCustomerOnly,
    expiresDays:
      typeof rule.expiresDays === "number" ? rule.expiresDays : DEFAULT_REFERRAL_POLICY.expiresDays,
  };
}

export async function resolveCanonicalContact(
  tx: UnitOfWorkContext,
  contactId: string,
): Promise<CrmContactRecord | null> {
  let current = await tx.crm.getContact(contactId);
  if (!current) return null;
  for (let depth = 0; depth < 10; depth += 1) {
    if (!current.mergedIntoId) return current;
    const next = await tx.crm.getContact(current.mergedIntoId);
    if (!next) return current;
    current = next;
  }
  return current;
}

export function referralRewardView(record: ReferralRewardRecord) {
  return {
    id: record.id,
    attributionId: record.attributionId,
    side: record.side,
    points: record.points,
    state: record.state,
    pointsEntryId: record.pointsEntryId,
    releaseAt: record.releaseAt,
    grantedAt: record.grantedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export async function referralInviteView(
  tx: UnitOfWorkContext,
  invite: ReferralInviteRecord,
  appUrl: string,
  at: number,
) {
  const referrer = await resolveCanonicalContact(tx, invite.referrerContactId);
  const link = await tx.links.getLink(invite.linkId);
  const slug = link?.slug ?? "";
  return {
    id: invite.id,
    referrerContactId: referrer?.id ?? invite.referrerContactId,
    referrerDisplay: referrer?.display ?? invite.referrerContactId,
    programId: invite.programId,
    linkId: invite.linkId,
    slug,
    url: `${appUrl.replace(/\/$/, "")}/r/${slug}`,
    until: invite.until,
    rule: ruleViewFromInvite(invite),
    active: invite.until > at,
    createdAt: invite.createdAt,
    updatedAt: invite.updatedAt,
    revision: invite.revision,
  };
}

export async function referralAttributionView(
  tx: UnitOfWorkContext,
  attribution: ReferralAttributionRecord,
  rewardsInput?: readonly ReferralRewardRecord[],
) {
  const referrer = await resolveCanonicalContact(tx, attribution.referrerContactId);
  const referred = await resolveCanonicalContact(tx, attribution.referredContactId);
  const rewards = rewardsInput ?? (await tx.referrals.listRewards(attribution.id));
  return {
    id: attribution.id,
    inviteId: attribution.inviteId,
    referrerContactId: referrer?.id ?? attribution.referrerContactId,
    referrerDisplay: referrer?.display ?? attribution.referrerContactId,
    referredContactId: referred?.id ?? attribution.referredContactId,
    referredDisplay: referred?.display ?? attribution.referredContactId,
    campaignKey: attribution.campaignKey,
    state: attribution.state,
    conflictReason: attribution.conflictReason as
      | "self_referral"
      | "existing_customer"
      | "invite_expired"
      | null,
    qualifyingKind: attribution.qualifyingKind,
    qualifyingId: attribution.qualifyingId,
    rewards: rewards.map(referralRewardView),
    createdAt: attribution.createdAt,
    updatedAt: attribution.updatedAt,
    revision: attribution.revision,
  };
}
