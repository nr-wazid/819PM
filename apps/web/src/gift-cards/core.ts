import { createHash, randomBytes } from "node:crypto";
import type {
  GiftCardEntryRecord,
  GiftCardHoldRecord,
  GiftCardRecord,
  GiftCardState,
  UnitOfWorkContext,
} from "@sbp/database";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY, type PolicySnapshot } from "@sbp/permissions";

export const GIFT_CARD_HOLD_MINUTES = 15;

export class GiftCardError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 401 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 401 | 403 | 404 | 409) {
    super(message);
    this.name = "GiftCardError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function requireCardsAbility(snapshot: PolicySnapshot, userId: string): void {
  if (
    !evaluatePolicy(snapshot, {
      userId,
      ability: "cards.apply",
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    }).allowed
  ) {
    throw new GiftCardError(
      "FORBIDDEN",
      "You do not have access to issue or apply gift cards.",
      403,
    );
  }
}

export function normalizeGiftCardCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}
export function giftCardLookupDigest(normalizedCode: string): string {
  return createHash("sha256").update(`gift-card:${normalizedCode}`).digest("hex");
}
export function generateGiftCardCode(): string {
  const hex = randomBytes(10).toString("hex").toUpperCase();
  const groups = hex.match(/.{4}/g) ?? [hex];
  return `GC-${groups.join("-")}`;
}
export function maskedGiftCardCode(suffix: string): string {
  return `••••-••••-••••-••••-${suffix}`;
}
export async function findCardByProof(
  tx: UnitOfWorkContext,
  proof: string,
): Promise<GiftCardRecord | null> {
  const normalized = normalizeGiftCardCode(proof);
  if (normalized.length < 12) return null;
  return tx.giftCards.getCardByLookupDigest(giftCardLookupDigest(normalized));
}

export async function expireCardAndHolds(
  tx: UnitOfWorkContext,
  card: GiftCardRecord,
  at: number,
): Promise<{
  card: GiftCardRecord;
  entries: readonly GiftCardEntryRecord[];
  holds: readonly GiftCardHoldRecord[];
}> {
  let current = card;
  if (current.state === "active" && current.expiresAt !== null && current.expiresAt <= at) {
    current =
      (await tx.giftCards.updateCardState({ id: current.id, state: "expired", at })) ?? current;
  }
  const storedHolds = await tx.giftCards.listHolds(current.id);
  const holds: GiftCardHoldRecord[] = [];
  for (const hold of storedHolds) {
    if (hold.state === "active" && hold.expiresAt <= at) {
      holds.push(
        (await tx.giftCards.updateHoldState({ id: hold.id, state: "expired", at })) ?? hold,
      );
    } else {
      holds.push(hold);
    }
  }
  const entries = await tx.giftCards.listEntries(current.id);
  return { card: current, entries, holds };
}

export function computeGiftCardTotals(
  entries: readonly GiftCardEntryRecord[],
  holds: readonly GiftCardHoldRecord[],
): { balanceMinor: number; heldMinor: number; availableMinor: number } {
  const balanceMinor = entries.reduce((sum, entry) => sum + entry.delta, 0);
  const heldMinor = holds
    .filter((hold) => hold.state === "active")
    .reduce((sum, hold) => sum + hold.amountMinor, 0);
  return {
    balanceMinor,
    heldMinor,
    availableMinor: Math.max(0, balanceMinor - heldMinor),
  };
}

export function effectiveGiftCardState(card: GiftCardRecord, balanceMinor: number): GiftCardState {
  if (card.state === "active" && balanceMinor <= 0) return "empty";
  return card.state;
}

export function giftCardViewFrom(
  card: GiftCardRecord,
  entries: readonly GiftCardEntryRecord[],
  holds: readonly GiftCardHoldRecord[],
) {
  const totals = computeGiftCardTotals(entries, holds);
  return {
    id: card.id,
    maskedCode: maskedGiftCardCode(card.suffix),
    suffix: card.suffix,
    currency: card.currency,
    state: effectiveGiftCardState(card, totals.balanceMinor),
    expiresAt: card.expiresAt,
    sourceKey: card.sourceKey,
    fundingKind: card.fundingKind,
    balanceMinor: totals.balanceMinor,
    heldMinor: totals.heldMinor,
    availableMinor: totals.availableMinor,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
    revision: card.revision,
  };
}
export function giftCardEntryView(entry: GiftCardEntryRecord) {
  return {
    id: entry.id,
    cardId: entry.cardId,
    delta: entry.delta,
    reference: entry.reference,
    kind: entry.kind,
    at: entry.at,
    createdAt: entry.createdAt,
  };
}
export function giftCardHoldView(hold: GiftCardHoldRecord) {
  return {
    id: hold.id,
    cardId: hold.cardId,
    orderKey: hold.orderKey,
    amountMinor: hold.amountMinor,
    expiresAt: hold.expiresAt,
    state: hold.state,
    createdAt: hold.createdAt,
    updatedAt: hold.updatedAt,
    revision: hold.revision,
  };
}
export function buildGiftCardDetailView(
  card: GiftCardRecord,
  entries: readonly GiftCardEntryRecord[],
  holds: readonly GiftCardHoldRecord[],
) {
  return {
    ...giftCardViewFrom(card, entries, holds),
    entries: entries.map(giftCardEntryView),
    holds: holds.map(giftCardHoldView),
  };
}
export function buildPublicGiftCardPreview(
  card: GiftCardRecord,
  entries: readonly GiftCardEntryRecord[],
  holds: readonly GiftCardHoldRecord[],
) {
  const view = giftCardViewFrom(card, entries, holds);
  return {
    maskedCode: view.maskedCode,
    suffix: view.suffix,
    currency: view.currency,
    state: view.state,
    expiresAt: view.expiresAt,
    balanceMinor: view.balanceMinor,
    heldMinor: view.heldMinor,
    availableMinor: view.availableMinor,
    entries: entries.map((entry) => ({ kind: entry.kind, delta: entry.delta, at: entry.at })),
    holds: holds.map((hold) => ({
      amountMinor: hold.amountMinor,
      expiresAt: hold.expiresAt,
      state: hold.state,
    })),
  };
}
