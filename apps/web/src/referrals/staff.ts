import { randomBytes, randomUUID } from "node:crypto";
import type { UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import { grantReferralPoints, programView } from "../loyalty";
import {
  ReferralError,
  referralAttributionView,
  referralInviteView,
  referralRewardView,
  requireReferralManageAbility,
  requireReferralsAbility,
  resolveCanonicalContact,
  ruleViewFromInvite,
  ruleViewFromRecord,
} from "./core";

async function requireProgram(tx: UnitOfWorkContext, programId: string) {
  const program = await tx.loyalty.getProgram(programId);
  if (!program) {
    throw new ReferralError(
      "REFERRAL_PROGRAM_NOT_FOUND",
      "That loyalty program does not exist.",
      404,
    );
  }
  return program;
}

async function resolvePortalContact(tx: UnitOfWorkContext, userId: string) {
  const links = await tx.portal.listLinksForUser(userId);
  const active = links.find((link) => link.revokedAt === null);
  if (!active) {
    throw new ReferralError(
      "REFERRAL_REFERRER_REQUIRED",
      "Link a verified customer contact before creating referral links.",
      403,
    );
  }
  const contact = await resolveCanonicalContact(tx, active.contactId);
  if (!contact) {
    throw new ReferralError(
      "REFERRAL_REFERRER_REQUIRED",
      "Link a verified customer contact before creating referral links.",
      403,
    );
  }
  return contact;
}

async function lockReferralAccounts(
  tx: UnitOfWorkContext,
  contactIds: readonly string[],
  at: number,
): Promise<void> {
  const ordered = [...new Set(contactIds)].sort();
  for (const contactId of ordered) {
    await tx.loyalty.ensureAccount(contactId, at);
    await tx.loyalty.lockAccount(contactId);
  }
}

export async function getReferralRule(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  programId: string,
) {
  requireReferralManageAbility(snapshot, actorUserId);
  await requireProgram(tx, programId);
  const stored = await tx.referrals.getProgramRule(programId);
  return ruleViewFromRecord(stored, programId);
}

export async function configureReferralRule(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  programId: string,
  input: {
    readonly referrerPoints: number;
    readonly referredPoints: number;
    readonly holdDays: number;
    readonly newCustomerOnly: boolean;
    readonly expiresDays: number;
  },
  at: number,
  traceId: string,
) {
  requireReferralManageAbility(snapshot, actorUserId);
  const program = await requireProgram(tx, programId);
  const holdSeconds = Math.round(input.holdDays * 24 * 60 * 60);
  if (!Number.isSafeInteger(holdSeconds) || holdSeconds < 0 || holdSeconds > 365 * 24 * 60 * 60) {
    throw new ReferralError("INVALID_REQUEST", "Hold period must be between 0 and 365 days.", 400);
  }
  const existing = await tx.referrals.getProgramRule(program.id);
  const rule = existing
    ? await tx.referrals.updateProgramRule({
        programId: program.id,
        referrerPoints: input.referrerPoints,
        referredPoints: input.referredPoints,
        holdSeconds,
        newCustomerOnly: input.newCustomerOnly,
        expiresDays: input.expiresDays,
        at,
      })
    : await tx.referrals.createProgramRule({
        programId: program.id,
        referrerPoints: input.referrerPoints,
        referredPoints: input.referredPoints,
        holdSeconds,
        newCustomerOnly: input.newCustomerOnly,
        expiresDays: input.expiresDays,
        at,
      });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "referral.rule_configured",
    targetKey: `loyalty_program:${program.id}`,
    outcome: "success",
    change: {
      programId: program.id,
      version: program.version,
      referrerPoints: rule.referrerPoints,
      referredPoints: rule.referredPoints,
      holdSeconds: rule.holdSeconds,
      newCustomerOnly: rule.newCustomerOnly,
      expiresDays: rule.expiresDays,
    },
    trace: traceId,
    at,
  });
  return ruleViewFromRecord(rule, program.id);
}

export async function createReferralInvite(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  userId: string,
  programId: string,
  appUrl: string,
  at: number,
  traceId: string,
) {
  requireReferralsAbility(snapshot, actorUserId);
  const program = await requireProgram(tx, programId);
  if (!program.active) {
    throw new ReferralError(
      "REFERRAL_PROGRAM_INACTIVE",
      "Referral links require an active loyalty program.",
      409,
    );
  }
  const referrer = await resolvePortalContact(tx, userId);
  const storedRule = await tx.referrals.getProgramRule(program.id);
  const rule = ruleViewFromRecord(storedRule, program.id);
  const until = at + rule.expiresDays * 24 * 60 * 60_000;
  let slug = "";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `ref-${randomBytes(6).toString("hex")}`;
    if (!(await tx.links.getLinkBySlug(candidate))) {
      slug = candidate;
      break;
    }
  }
  if (!slug) {
    throw new ReferralError(
      "INTERNAL_ERROR",
      "A unique referral link could not be created; retry.",
      409,
    );
  }
  const link = await tx.links.createLink({
    slug,
    domain: null,
    target: "/",
    utm: {
      utm_source: "referral",
      utm_medium: "invite",
      utm_campaign: `program-${program.version}`,
    },
    expiresAt: until,
    enabled: true,
    at,
  });
  const invite = await tx.referrals.createInvite({
    referrerContactId: referrer.id,
    programId: program.id,
    linkId: link.id,
    until,
    rule: {
      programId: program.id,
      referrerPoints: rule.referrerPoints,
      referredPoints: rule.referredPoints,
      holdSeconds: rule.holdSeconds,
      newCustomerOnly: rule.newCustomerOnly,
      expiresDays: rule.expiresDays,
    },
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "referral.invite_created",
    targetKey: `referral_invite:${invite.id}`,
    outcome: "success",
    change: {
      inviteId: invite.id,
      referrerContactId: referrer.id,
      programId: program.id,
      linkId: link.id,
      until: invite.until,
      referrerPoints: rule.referrerPoints,
      referredPoints: rule.referredPoints,
      holdSeconds: rule.holdSeconds,
      newCustomerOnly: rule.newCustomerOnly,
      expiresDays: rule.expiresDays,
    },
    trace: traceId,
    at,
  });
  const view = await referralInviteView(tx, invite, appUrl, at);
  return { inviteId: view.id, url: view.url, invite: view };
}

export async function getMyReferralSummary(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  userId: string,
  appUrl: string,
  at: number,
) {
  requireReferralsAbility(snapshot, actorUserId);
  const contact = await resolvePortalContact(tx, userId);
  const activeProgram = await tx.loyalty.getActiveProgram();
  const ruleRecord = activeProgram ? await tx.referrals.getProgramRule(activeProgram.id) : null;
  const invites = await tx.referrals.listInvitesByReferrer(contact.id);
  const inviteViews = [];
  for (const invite of invites) {
    inviteViews.push(await referralInviteView(tx, invite, appUrl, at));
  }
  const attributions = await tx.referrals.listAttributionsByReferrer(contact.id);
  let pendingPoints = 0;
  let grantedPoints = 0;
  for (const attribution of attributions) {
    const rewards = await tx.referrals.listRewards(attribution.id);
    for (const reward of rewards) {
      if (reward.side !== "referrer") continue;
      if (reward.state === "held") pendingPoints += reward.points;
      if (reward.state === "granted") grantedPoints += reward.points;
    }
  }
  return {
    contactId: contact.id,
    contactDisplay: contact.display,
    activeProgram: activeProgram ? programView(activeProgram) : null,
    rule: activeProgram ? ruleViewFromRecord(ruleRecord, activeProgram.id) : null,
    invites: inviteViews,
    pendingPoints,
    grantedPoints,
  };
}

export async function listReferralOverview(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  appUrl: string,
  at: number,
) {
  requireReferralManageAbility(snapshot, actorUserId);
  const invites = await tx.referrals.listInvites();
  const inviteViews = [];
  for (const invite of invites) {
    inviteViews.push(await referralInviteView(tx, invite, appUrl, at));
  }
  const attributions = await tx.referrals.listAttributions();
  const attributionViews = [];
  for (const attribution of attributions) {
    attributionViews.push(await referralAttributionView(tx, attribution));
  }
  return { invites: inviteViews, attributions: attributionViews };
}

async function createRejectedAttribution(
  tx: UnitOfWorkContext,
  input: {
    readonly inviteId: string;
    readonly referrerContactId: string;
    readonly referredContactId: string;
    readonly campaignKey: string;
    readonly conflictReason: "self_referral" | "existing_customer" | "invite_expired";
    readonly qualifyingKind: "order" | "payment";
    readonly qualifyingId: string;
    readonly at: number;
    readonly traceId: string;
  },
) {
  const attribution = await tx.referrals.createAttribution({
    inviteId: input.inviteId,
    referrerContactId: input.referrerContactId,
    referredContactId: input.referredContactId,
    campaignKey: input.campaignKey,
    state: "rejected",
    conflictReason: input.conflictReason,
    qualifyingKind: input.qualifyingKind,
    qualifyingId: input.qualifyingId,
    at: input.at,
  });
  await tx.audit.append({
    actorKey: "system:referrals",
    action: "referral.rejected",
    targetKey: `referral_attribution:${attribution.id}`,
    outcome: "success",
    change: {
      attributionId: attribution.id,
      inviteId: input.inviteId,
      campaignKey: input.campaignKey,
      reason: input.conflictReason,
      qualifyingKind: input.qualifyingKind,
      qualifyingId: input.qualifyingId,
    },
    trace: input.traceId,
    at: input.at,
  });
  return {
    attribution: await referralAttributionView(tx, attribution, []),
    rewards: [],
    replayed: false,
  };
}

export async function convertReferral(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly inviteId: string;
    readonly referredContactId: string;
    readonly qualifying:
      | { readonly kind: "order"; readonly orderId: string }
      | { readonly kind: "payment"; readonly paymentId: string };
  },
  at: number,
  traceId: string,
) {
  requireReferralManageAbility(snapshot, actorUserId);
  const invite = await tx.referrals.getInvite(input.inviteId);
  if (!invite) {
    throw new ReferralError(
      "REFERRAL_INVITE_NOT_FOUND",
      "That referral invite does not exist.",
      404,
    );
  }
  const rule = ruleViewFromInvite(invite);
  await requireProgram(tx, rule.programId);
  const referredRaw = await tx.crm.getContact(input.referredContactId);
  if (!referredRaw) {
    throw new ReferralError("CRM_CONTACT_NOT_FOUND", "That referred contact does not exist.", 404);
  }
  const canonical = await resolveCanonicalContact(tx, referredRaw.id);
  if (!canonical) {
    throw new ReferralError("CRM_CONTACT_NOT_FOUND", "That referred contact does not exist.", 404);
  }
  const lockedReferred = await tx.crm.getContactForUpdate(canonical.id);
  if (!lockedReferred) {
    throw new ReferralError("CRM_CONTACT_NOT_FOUND", "That referred contact does not exist.", 404);
  }
  const referred = (await resolveCanonicalContact(tx, lockedReferred.id)) ?? lockedReferred;
  const referrer = await resolveCanonicalContact(tx, invite.referrerContactId);
  if (!referrer) {
    throw new ReferralError("CRM_CONTACT_NOT_FOUND", "That referral contact does not exist.", 404);
  }
  const campaignKey = `program:${rule.programId}`;
  const existing = await tx.referrals.getAttributionByReferredCampaign(referred.id, campaignKey);
  if (existing) {
    const rewards = await tx.referrals.listRewards(existing.id);
    return {
      attribution: await referralAttributionView(tx, existing, rewards),
      rewards: rewards.map(referralRewardView),
      replayed: true,
    };
  }

  let qualifyingKind: "order" | "payment";
  let qualifyingId: string;
  let orderId: string;
  if (input.qualifying.kind === "order") {
    const order = await tx.orders.getOrder(input.qualifying.orderId);
    if (!order || order.state !== "completed") {
      throw new ReferralError(
        "REFERRAL_NOT_QUALIFIED",
        "Qualifying service must be a completed order for the referred customer.",
        409,
      );
    }
    qualifyingKind = "order";
    qualifyingId = order.id;
    orderId = order.id;
  } else {
    const payment = await tx.payments.getPayment(input.qualifying.paymentId);
    if (!payment || payment.state !== "settled" || !payment.purpose.startsWith("order_payment:")) {
      throw new ReferralError(
        "REFERRAL_NOT_QUALIFIED",
        "Qualifying payment must be a settled order payment for the referred customer.",
        409,
      );
    }
    qualifyingKind = "payment";
    qualifyingId = payment.id;
    orderId = payment.purpose.slice("order_payment:".length);
  }
  const order = await tx.orders.getOrder(orderId);
  if (!order || order.state === "cancelled") {
    throw new ReferralError(
      "REFERRAL_NOT_QUALIFIED",
      "Qualifying order is missing or cancelled.",
      409,
    );
  }
  const orderContact = await resolveCanonicalContact(tx, order.contactId);
  if (!orderContact || orderContact.id !== referred.id) {
    throw new ReferralError(
      "REFERRAL_NOT_QUALIFIED",
      "The qualifying order does not belong to the referred customer.",
      409,
    );
  }

  const conflictReason: "self_referral" | "existing_customer" | "invite_expired" | null =
    referrer.id === referred.id
      ? "self_referral"
      : rule.newCustomerOnly && referred.createdAt < invite.createdAt
        ? "existing_customer"
        : invite.until <= at
          ? "invite_expired"
          : null;
  if (conflictReason) {
    return createRejectedAttribution(tx, {
      inviteId: invite.id,
      referrerContactId: referrer.id,
      referredContactId: referred.id,
      campaignKey,
      conflictReason,
      qualifyingKind,
      qualifyingId,
      at,
      traceId,
    });
  }

  await lockReferralAccounts(tx, [referrer.id, referred.id], at);
  const attribution = await tx.referrals.createAttribution({
    inviteId: invite.id,
    referrerContactId: referrer.id,
    referredContactId: referred.id,
    campaignKey,
    state: "qualified",
    conflictReason: null,
    qualifyingKind,
    qualifyingId,
    at,
  });
  const sides: Array<{
    side: "referrer" | "referred";
    contactId: string;
    points: number;
  }> = [
    { side: "referrer", contactId: referrer.id, points: rule.referrerPoints },
    { side: "referred", contactId: referred.id, points: rule.referredPoints },
  ];
  const rewardRecords = [];
  for (const item of sides) {
    const rewardId = randomUUID();
    if (rule.holdSeconds > 0) {
      const reward = await tx.referrals.createReward({
        id: rewardId,
        attributionId: attribution.id,
        side: item.side,
        points: item.points,
        state: "held",
        pointsEntryId: null,
        releaseAt: at + rule.holdSeconds * 1000,
        grantedAt: null,
        at,
      });
      rewardRecords.push(reward);
      await tx.audit.append({
        actorKey: "system:referrals",
        action: "referral.reward_held",
        targetKey: `referral_attribution:${attribution.id}`,
        outcome: "success",
        change: {
          attributionId: attribution.id,
          rewardId: reward.id,
          side: item.side,
          points: item.points,
          releaseAt: reward.releaseAt,
        },
        trace: traceId,
        at,
      });
    } else {
      const granted = await grantReferralPoints(tx, {
        contactId: item.contactId,
        programId: rule.programId,
        points: item.points,
        sourceKey: `referral_reward:${attribution.id}:${item.side}`,
        reason: `Referral reward (${item.side})`,
        at,
        traceId,
      });
      const reward = await tx.referrals.createReward({
        id: rewardId,
        attributionId: attribution.id,
        side: item.side,
        points: item.points,
        state: "granted",
        pointsEntryId: granted.entry.id,
        releaseAt: null,
        grantedAt: at,
        at,
      });
      rewardRecords.push(reward);
      await tx.audit.append({
        actorKey: "system:referrals",
        action: "referral.reward_granted",
        targetKey: `referral_attribution:${attribution.id}`,
        outcome: "success",
        change: {
          attributionId: attribution.id,
          rewardId: reward.id,
          side: item.side,
          points: item.points,
          entryId: granted.entry.id,
        },
        trace: traceId,
        at,
      });
    }
  }
  await tx.audit.append({
    actorKey: "system:referrals",
    action: "referral.qualified",
    targetKey: `referral_attribution:${attribution.id}`,
    outcome: "success",
    change: {
      attributionId: attribution.id,
      inviteId: invite.id,
      programId: rule.programId,
      campaignKey,
      qualifyingKind,
      qualifyingId,
      referrerContactId: referrer.id,
      referredContactId: referred.id,
      holdSeconds: rule.holdSeconds,
      rewardCount: rewardRecords.length,
    },
    trace: traceId,
    at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("referral_attribution", attribution.id);
  await tx.outbox.append({
    aggregateType: "referral_attribution",
    aggregateId: attribution.id,
    streamSequence,
    eventType: "referral.qualified",
    eventVersion: 1,
    occurredAt: at,
    trace: traceId,
    payload: { attributionId: attribution.id },
    availableAt: at,
  });
  return {
    attribution: await referralAttributionView(tx, attribution, rewardRecords),
    rewards: rewardRecords.map(referralRewardView),
    replayed: false,
  };
}

export async function releaseReferralRewards(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  attributionId: string,
  at: number,
  traceId: string,
) {
  requireReferralManageAbility(snapshot, actorUserId);
  const attribution = await tx.referrals.getAttributionForUpdate(attributionId);
  if (!attribution) {
    throw new ReferralError(
      "REFERRAL_ATTRIBUTION_NOT_FOUND",
      "That referral attribution does not exist.",
      404,
    );
  }
  if (attribution.state !== "qualified") {
    throw new ReferralError(
      "REFERRAL_NOT_QUALIFIED",
      "Only qualified referrals can release rewards.",
      409,
    );
  }
  const rewards = await tx.referrals.listRewards(attribution.id);
  const held = rewards.filter((reward) => reward.state === "held");
  if (held.length === 0) {
    return {
      attribution: await referralAttributionView(tx, attribution, rewards),
      rewards: rewards.map(referralRewardView),
      replayed: true,
    };
  }
  if (held.some((reward) => reward.releaseAt !== null && reward.releaseAt > at)) {
    throw new ReferralError(
      "REFERRAL_REWARD_NOT_RELEASABLE",
      "Held referral rewards have not passed the configured reversal period yet.",
      409,
    );
  }
  const invite = await tx.referrals.getInvite(attribution.inviteId);
  if (!invite) {
    throw new ReferralError(
      "REFERRAL_INVITE_NOT_FOUND",
      "That referral invite does not exist.",
      404,
    );
  }
  const rule = ruleViewFromInvite(invite);
  await lockReferralAccounts(
    tx,
    [attribution.referrerContactId, attribution.referredContactId],
    at,
  );
  const updatedRewards = [];
  for (const reward of rewards) {
    if (reward.state !== "held") {
      updatedRewards.push(reward);
      continue;
    }
    const contactId =
      reward.side === "referrer" ? attribution.referrerContactId : attribution.referredContactId;
    const granted = await grantReferralPoints(tx, {
      contactId,
      programId: rule.programId,
      points: reward.points,
      sourceKey: `referral_reward:${attribution.id}:${reward.side}`,
      reason: `Referral reward (${reward.side})`,
      at,
      traceId,
    });
    const updated = await tx.referrals.updateRewardGrant({
      id: reward.id,
      state: "granted",
      pointsEntryId: granted.entry.id,
      grantedAt: at,
      at,
    });
    const finalReward = updated ?? reward;
    updatedRewards.push(finalReward);
    await tx.audit.append({
      actorKey: `user:${actorUserId}`,
      action: "referral.reward_granted",
      targetKey: `referral_attribution:${attribution.id}`,
      outcome: "success",
      change: {
        attributionId: attribution.id,
        rewardId: finalReward.id,
        side: finalReward.side,
        points: finalReward.points,
        entryId: granted.entry.id,
      },
      trace: traceId,
      at,
    });
  }
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "referral.rewards_released",
    targetKey: `referral_attribution:${attribution.id}`,
    outcome: "success",
    change: { attributionId: attribution.id, count: held.length },
    trace: traceId,
    at,
  });
  return {
    attribution: await referralAttributionView(tx, attribution, updatedRewards),
    rewards: updatedRewards.map(referralRewardView),
    replayed: false,
  };
}
