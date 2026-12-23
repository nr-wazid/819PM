import type {
  CrmContactRecord,
  LoyaltyPointsRecord,
  LoyaltyProgramRecord,
  LoyaltyRewardRecord,
  ServiceOrderRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY, type PolicySnapshot } from "@sbp/permissions";

export class LoyaltyError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 401 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 401 | 403 | 404 | 409) {
    super(message);
    this.name = "LoyaltyError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function requireLoyaltyAbility(snapshot: PolicySnapshot, userId: string): void {
  if (
    !evaluatePolicy(snapshot, {
      userId,
      ability: "loyalty.redeem",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    }).allowed
  ) {
    throw new LoyaltyError("FORBIDDEN", "You do not have access to manage loyalty points.", 403);
  }
}

export interface LoyaltyEarnRulesValue {
  spendMinor: number;
  points: number;
  currency: string | null;
}
export interface LoyaltyExpiryValue {
  mode: "never" | "days";
  days: number | null;
}
export function parseEarnRules(record: LoyaltyProgramRecord): LoyaltyEarnRulesValue {
  return {
    spendMinor: Number(record.earnRules.spendMinor),
    points: Number(record.earnRules.points),
    currency:
      typeof record.earnRules.currency === "string"
        ? record.earnRules.currency.toUpperCase()
        : null,
  };
}
export function parseExpiry(record: LoyaltyProgramRecord): LoyaltyExpiryValue {
  if (record.expiry.mode === "days") {
    return { mode: "days", days: Number(record.expiry.days) };
  }
  return { mode: "never", days: null };
}
export function programView(record: LoyaltyProgramRecord) {
  const rules = parseEarnRules(record);
  const expiry = parseExpiry(record);
  return {
    id: record.id,
    version: record.version,
    earnRules: {
      spendMinor: rules.spendMinor,
      points: rules.points,
      ...(rules.currency ? { currency: rules.currency } : {}),
    },
    expiry:
      expiry.mode === "days"
        ? { mode: "days" as const, days: expiry.days ?? 1 }
        : { mode: "never" as const },
    active: record.active,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}
export function rewardView(record: LoyaltyRewardRecord) {
  const label = typeof record.benefit.label === "string" ? record.benefit.label : "Reward";
  const description =
    typeof record.benefit.description === "string" ? record.benefit.description : undefined;
  return {
    id: record.id,
    programId: record.programId,
    cost: record.cost,
    benefit: { label, ...(description ? { description } : {}) },
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}
export function pointsEntryView(
  record: LoyaltyPointsRecord,
  programVersion: number,
  balanceAfter: number,
) {
  return {
    id: record.id,
    contactId: record.contactId,
    programId: record.programId,
    programVersion,
    change: record.change,
    kind: record.kind,
    sourceKey: record.sourceKey,
    expiresAt: record.expiresAt,
    reversesId: record.reversesId,
    rewardId: record.rewardId,
    reason: record.reason,
    at: record.at,
    createdAt: record.createdAt,
    balanceAfter,
  };
}

export function qualificationIfCompleted(
  order: ServiceOrderRecord,
  program: LoyaltyProgramRecord | null,
): {
  qualifies: boolean;
  reason:
    | "qualifies"
    | "order_not_completed"
    | "no_active_program"
    | "missing_order_total"
    | "invalid_order_terms"
    | "currency_mismatch"
    | "below_threshold";
  points: number;
  programVersion: number | null;
} {
  if (!program) {
    return { qualifies: false, reason: "no_active_program", points: 0, programVersion: null };
  }
  if (order.state !== "completed") {
    return {
      qualifies: false,
      reason: "order_not_completed",
      points: 0,
      programVersion: program.version,
    };
  }
  const total = order.agreement.totalMinor;
  if (total === undefined || total === null) {
    return {
      qualifies: false,
      reason: "missing_order_total",
      points: 0,
      programVersion: program.version,
    };
  }
  const currency = order.agreement.currency;
  if (
    typeof total !== "number" ||
    !Number.isSafeInteger(total) ||
    total <= 0 ||
    typeof currency !== "string" ||
    !/^[A-Za-z]{3}$/.test(currency)
  ) {
    return {
      qualifies: false,
      reason: "invalid_order_terms",
      points: 0,
      programVersion: program.version,
    };
  }
  const rules = parseEarnRules(program);
  if (rules.currency && rules.currency !== currency.toUpperCase()) {
    return {
      qualifies: false,
      reason: "currency_mismatch",
      points: 0,
      programVersion: program.version,
    };
  }
  const points = Math.floor(total / rules.spendMinor) * rules.points;
  if (!Number.isSafeInteger(points) || points <= 0) {
    return {
      qualifies: false,
      reason: "below_threshold",
      points: 0,
      programVersion: program.version,
    };
  }
  return { qualifies: true, reason: "qualifies", points, programVersion: program.version };
}

export async function buildLedgerView(
  tx: UnitOfWorkContext,
  contact: CrmContactRecord,
  at: number,
) {
  const activeProgram = await tx.loyalty.getActiveProgram();
  const entries = await tx.loyalty.listPoints(contact.id);
  const programs = await tx.loyalty.listPrograms();
  const programVersions = new Map(programs.map((program) => [program.id, program.version]));
  const consumed = await tx.loyalty.getConsumedPointsByEarnEntry(contact.id);
  const reversed = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind === "reverse" && entry.reversesId) {
      reversed.set(entry.reversesId, (reversed.get(entry.reversesId) ?? 0) + -entry.change);
    }
  }
  let running = 0;
  const entryViews = entries.map((entry) => {
    running += entry.change;
    return pointsEntryView(entry, programVersions.get(entry.programId) ?? 1, running);
  });
  const balance = running;
  const earnedPoints = entries
    .filter((entry) => entry.kind === "earn" && entry.change > 0)
    .reduce((sum, entry) => sum + entry.change, 0);
  const redeemedPoints = entries
    .filter((entry) => entry.kind === "redeem")
    .reduce((sum, entry) => sum + -entry.change, 0);
  const reversedPoints = entries
    .filter((entry) => entry.kind === "reverse")
    .reduce((sum, entry) => sum + -entry.change, 0);
  const adjustedPoints = entries
    .filter((entry) => entry.kind === "adjust")
    .reduce((sum, entry) => sum + entry.change, 0);
  const expiringPoints = entries
    .filter(
      (entry) =>
        entry.change > 0 &&
        entry.expiresAt !== null &&
        entry.expiresAt > at &&
        entry.kind !== "redeem" &&
        entry.kind !== "reverse",
    )
    .reduce((sum, entry) => {
      const remaining = Math.max(
        0,
        entry.change - (consumed.get(entry.id) ?? 0) - (reversed.get(entry.id) ?? 0),
      );
      return sum + remaining;
    }, 0);
  const rewards = activeProgram ? await tx.loyalty.listRewards(activeProgram.id) : [];
  return {
    contactId: contact.id,
    contactDisplay: contact.display,
    activeProgram: activeProgram ? programView(activeProgram) : null,
    balance,
    earnedPoints,
    redeemedPoints,
    reversedPoints,
    adjustedPoints,
    expiringPoints,
    availablePoints: Math.max(0, balance),
    deficit: balance < 0,
    entries: entryViews,
    rewards: rewards.map(rewardView),
  };
}

export async function entryViewWithBalance(
  tx: UnitOfWorkContext,
  contactId: string,
  entryId: string,
) {
  const entries = await tx.loyalty.listPoints(contactId);
  const programs = await tx.loyalty.listPrograms();
  const versions = new Map(programs.map((program) => [program.id, program.version]));
  let running = 0;
  let view: ReturnType<typeof pointsEntryView> | null = null;
  for (const entry of entries) {
    running += entry.change;
    if (entry.id === entryId) {
      view = pointsEntryView(entry, versions.get(entry.programId) ?? 1, running);
    }
  }
  if (!view) {
    throw new LoyaltyError("LOYALTY_SOURCE_CONFLICT", "The points entry could not be found.", 409);
  }
  return { entry: view, balance: running, deficit: running < 0 };
}
