import type { UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import {
  buildLedgerView,
  entryViewWithBalance,
  LoyaltyError,
  pointsEntryView,
  programView,
  qualificationIfCompleted,
  requireLoyaltyAbility,
  rewardView,
} from "./core";

export async function createLoyaltyProgram(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly version: number;
    readonly earnRules: {
      readonly spendMinor: number;
      readonly points: number;
      readonly currency?: string | null;
    };
    readonly expiry: { readonly mode: "never" } | { readonly mode: "days"; readonly days: number };
  },
  at: number,
  traceId: string,
) {
  requireLoyaltyAbility(snapshot, actorUserId);
  const existing = await tx.loyalty.getProgramByVersion(input.version);
  if (existing) {
    throw new LoyaltyError(
      "LOYALTY_PROGRAM_VERSION_EXISTS",
      "That loyalty program version already exists.",
      409,
    );
  }
  const currency = input.earnRules.currency ? input.earnRules.currency.toUpperCase() : null;
  const earnRules = {
    spendMinor: input.earnRules.spendMinor,
    points: input.earnRules.points,
    ...(currency ? { currency } : {}),
  };
  const expiry =
    input.expiry.mode === "days" ? { mode: "days", days: input.expiry.days } : { mode: "never" };
  const program = await tx.loyalty.createProgram({
    version: input.version,
    earnRules,
    expiry,
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "loyalty.program_created",
    targetKey: `loyalty_program:${program.id}`,
    outcome: "success",
    change: {
      programId: program.id,
      version: program.version,
      spendMinor: earnRules.spendMinor,
      points: earnRules.points,
      ...(currency ? { currency } : {}),
      expiryMode: expiry.mode,
      ...(expiry.mode === "days" ? { expiryDays: expiry.days } : {}),
    },
    trace: traceId,
    at,
  });
  return programView(program);
}

export async function listLoyaltyPrograms(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
) {
  requireLoyaltyAbility(snapshot, actorUserId);
  const programs = await tx.loyalty.listPrograms();
  return programs.map(programView);
}

export async function activateLoyaltyProgram(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  programId: string,
  at: number,
  traceId: string,
) {
  requireLoyaltyAbility(snapshot, actorUserId);
  const program = await tx.loyalty.getProgramForUpdate(programId);
  if (!program) {
    throw new LoyaltyError(
      "LOYALTY_PROGRAM_NOT_FOUND",
      "That loyalty program does not exist.",
      404,
    );
  }
  await tx.loyalty.deactivateOtherPrograms({ exceptId: program.id, at });
  const activated =
    (await tx.loyalty.updateProgramActive({ id: program.id, active: true, at })) ?? program;
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "loyalty.program_activated",
    targetKey: `loyalty_program:${activated.id}`,
    outcome: "success",
    change: { programId: activated.id, version: activated.version },
    trace: traceId,
    at,
  });
  return programView(activated);
}

export async function createLoyaltyReward(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly programId: string;
    readonly cost: number;
    readonly benefit: { readonly label: string; readonly description?: string };
  },
  at: number,
  traceId: string,
) {
  requireLoyaltyAbility(snapshot, actorUserId);
  const program = await tx.loyalty.getProgram(input.programId);
  if (!program) {
    throw new LoyaltyError(
      "LOYALTY_PROGRAM_NOT_FOUND",
      "That loyalty program does not exist.",
      404,
    );
  }
  const benefit = {
    label: input.benefit.label,
    ...(input.benefit.description ? { description: input.benefit.description } : {}),
  };
  const reward = await tx.loyalty.createReward({
    programId: program.id,
    cost: input.cost,
    benefit,
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "loyalty.reward_created",
    targetKey: `loyalty_reward:${reward.id}`,
    outcome: "success",
    change: {
      rewardId: reward.id,
      programId: reward.programId,
      cost: reward.cost,
    },
    trace: traceId,
    at,
  });
  return rewardView(reward);
}

export async function listLoyaltyRewards(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  programId?: string,
) {
  requireLoyaltyAbility(snapshot, actorUserId);
  const rewards = await tx.loyalty.listRewards(programId);
  return rewards.map(rewardView);
}

async function requireLoyaltyContact(tx: UnitOfWorkContext, contactId: string) {
  const contact = await tx.crm.getContact(contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new LoyaltyError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  return contact;
}

export async function getLoyaltyLedger(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  contactId: string,
  at: number,
) {
  requireLoyaltyAbility(snapshot, actorUserId);
  const contact = await requireLoyaltyContact(tx, contactId);
  return buildLedgerView(tx, contact, at);
}

export async function createLoyaltyAdjustment(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  contactId: string,
  input: { readonly sourceKey: string; readonly points: number; readonly reason: string },
  at: number,
  traceId: string,
) {
  requireLoyaltyAbility(snapshot, actorUserId);
  const contact = await requireLoyaltyContact(tx, contactId);
  await tx.loyalty.ensureAccount(contact.id, at);
  await tx.loyalty.lockAccount(contact.id);
  const existing = await tx.loyalty.getPointsBySourceKey(input.sourceKey);
  if (existing) {
    if (
      existing.kind !== "adjust" ||
      existing.contactId !== contact.id ||
      existing.change !== input.points ||
      existing.reason !== input.reason
    ) {
      throw new LoyaltyError(
        "LOYALTY_SOURCE_CONFLICT",
        "sourceKey already belongs to a different loyalty entry.",
        409,
      );
    }
    const replay = await entryViewWithBalance(tx, contact.id, existing.id);
    return {
      contactId: contact.id,
      entry: replay.entry,
      balance: replay.balance,
      deficit: replay.deficit,
      replayed: true,
    };
  }
  const program = await tx.loyalty.getActiveProgram();
  if (!program) {
    throw new LoyaltyError(
      "LOYALTY_NO_ACTIVE_PROGRAM",
      "Activate a loyalty program before adjusting points.",
      409,
    );
  }
  const before = (await tx.loyalty.listPoints(contact.id)).reduce(
    (sum, entry) => sum + entry.change,
    0,
  );
  const entry = await tx.loyalty.createPoints({
    contactId: contact.id,
    programId: program.id,
    change: input.points,
    kind: "adjust",
    sourceKey: input.sourceKey,
    expiresAt: null,
    reversesId: null,
    rewardId: null,
    reason: input.reason,
    at,
  });
  const balanceAfter = before + input.points;
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "loyalty.points_adjusted",
    targetKey: `contact:${contact.id}`,
    outcome: "success",
    change: {
      entryId: entry.id,
      contactId: contact.id,
      programId: program.id,
      points: entry.change,
      reason: input.reason,
      balanceAfter,
      deficit: balanceAfter < 0,
    },
    trace: traceId,
    at,
  });
  return {
    contactId: contact.id,
    entry: pointsEntryView(entry, program.version, balanceAfter),
    balance: balanceAfter,
    deficit: balanceAfter < 0,
    replayed: false,
  };
}

export async function redeemLoyaltyReward(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  rewardId: string,
  input: { readonly contactId: string; readonly sourceKey: string },
  at: number,
  traceId: string,
) {
  requireLoyaltyAbility(snapshot, actorUserId);
  const reward = await tx.loyalty.getReward(rewardId);
  if (!reward) {
    throw new LoyaltyError("LOYALTY_REWARD_NOT_FOUND", "That loyalty reward does not exist.", 404);
  }
  const program = await tx.loyalty.getProgram(reward.programId);
  if (!program || !program.active) {
    throw new LoyaltyError(
      "LOYALTY_PROGRAM_INACTIVE",
      "That reward's loyalty program is not active.",
      409,
    );
  }
  const contact = await requireLoyaltyContact(tx, input.contactId);
  await tx.loyalty.ensureAccount(contact.id, at);
  await tx.loyalty.lockAccount(contact.id);
  const existing = await tx.loyalty.getPointsBySourceKey(input.sourceKey);
  if (existing) {
    if (
      existing.kind !== "redeem" ||
      existing.contactId !== contact.id ||
      existing.rewardId !== reward.id
    ) {
      throw new LoyaltyError(
        "LOYALTY_SOURCE_CONFLICT",
        "sourceKey already belongs to a different loyalty entry.",
        409,
      );
    }
    const replay = await entryViewWithBalance(tx, contact.id, existing.id);
    return {
      contactId: contact.id,
      entry: replay.entry,
      balance: replay.balance,
      deficit: replay.deficit,
      replayed: true,
    };
  }
  const entries = await tx.loyalty.listPoints(contact.id);
  const balance = entries.reduce((sum, entry) => sum + entry.change, 0);
  if (balance < 0) {
    throw new LoyaltyError(
      "LOYALTY_DEFICIT",
      "The points account is in deficit after a reversal; cover the deficit before redeeming.",
      409,
    );
  }
  if (balance < reward.cost) {
    throw new LoyaltyError(
      "LOYALTY_INSUFFICIENT_POINTS",
      "There are not enough points for that reward.",
      409,
    );
  }
  const consumed = await tx.loyalty.getConsumedPointsByEarnEntry(contact.id);
  const reversed = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind === "reverse" && entry.reversesId) {
      reversed.set(entry.reversesId, (reversed.get(entry.reversesId) ?? 0) + -entry.change);
    }
  }
  const label = rewardView(reward).benefit.label;
  const redemption = await tx.loyalty.createPoints({
    contactId: contact.id,
    programId: reward.programId,
    change: -reward.cost,
    kind: "redeem",
    sourceKey: input.sourceKey,
    expiresAt: null,
    reversesId: null,
    rewardId: reward.id,
    reason: `Redeemed ${label}`,
    at,
  });
  const lots = entries
    .filter((entry) => entry.change > 0 && entry.kind !== "redeem" && entry.kind !== "reverse")
    .sort((a, b) => {
      const aExpiry = a.expiresAt ?? Number.POSITIVE_INFINITY;
      const bExpiry = b.expiresAt ?? Number.POSITIVE_INFINITY;
      if (aExpiry !== bExpiry) return aExpiry - bExpiry;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.id.localeCompare(b.id);
    });
  let toAllocate = reward.cost;
  for (const lot of lots) {
    if (toAllocate <= 0) break;
    if (lot.expiresAt !== null && lot.expiresAt <= at) continue;
    const remaining = Math.max(
      0,
      lot.change -
        (consumed.get(lot.id) ?? 0) -
        (entryKindIsReversed(lot.id, reversed) ? (reversed.get(lot.id) ?? 0) : 0),
    );
    if (remaining <= 0) continue;
    const allocated = Math.min(remaining, toAllocate);
    await tx.loyalty.createConsumption({
      redeemEntryId: redemption.id,
      earnEntryId: lot.id,
      points: allocated,
      at,
    });
    toAllocate -= allocated;
  }
  if (toAllocate > 0) {
    throw new LoyaltyError(
      "LOYALTY_INSUFFICIENT_POINTS",
      "There are not enough unexpired points for that reward.",
      409,
    );
  }
  const balanceAfter = balance - reward.cost;
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "loyalty.redeemed",
    targetKey: `contact:${contact.id}`,
    outcome: "success",
    change: {
      entryId: redemption.id,
      rewardId: reward.id,
      programId: reward.programId,
      points: reward.cost,
      balanceAfter,
      deficit: balanceAfter < 0,
    },
    trace: traceId,
    at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("loyalty_account", contact.id);
  await tx.outbox.append({
    aggregateType: "loyalty_account",
    aggregateId: contact.id,
    streamSequence,
    eventType: "reward.redeemed",
    eventVersion: 1,
    occurredAt: at,
    trace: traceId,
    payload: { entryId: redemption.id, rewardId: reward.id },
    availableAt: at,
  });
  return {
    contactId: contact.id,
    entry: pointsEntryView(redemption, program.version, balanceAfter),
    balance: balanceAfter,
    deficit: balanceAfter < 0,
    replayed: false,
  };
}

function entryKindIsReversed(entryId: string, reversed: ReadonlyMap<string, number>): boolean {
  return (reversed.get(entryId) ?? 0) > 0;
}

export async function previewOrderQualification(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  orderId: string,
) {
  requireLoyaltyAbility(snapshot, actorUserId);
  const order = await tx.orders.getOrder(orderId);
  if (!order) {
    throw new LoyaltyError("LOYALTY_ORDER_NOT_FOUND", "That service order does not exist.", 404);
  }
  const program = await tx.loyalty.getActiveProgram();
  const result = qualificationIfCompleted(order, program);
  return { orderId: order.id, ...result };
}
