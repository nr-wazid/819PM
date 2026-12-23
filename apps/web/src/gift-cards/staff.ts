import type { GiftCardHoldRecord, GiftCardRecord, UnitOfWorkContext } from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import {
  buildGiftCardDetailView,
  buildPublicGiftCardPreview,
  computeGiftCardTotals,
  effectiveGiftCardState,
  expireCardAndHolds,
  findCardByProof,
  GIFT_CARD_HOLD_MINUTES,
  GiftCardError,
  generateGiftCardCode,
  giftCardLookupDigest,
  giftCardViewFrom,
  normalizeGiftCardCode,
  requireCardsAbility,
} from "./core";

async function validateFunding(
  tx: UnitOfWorkContext,
  input: {
    readonly sourceKey: string;
    readonly currency: string;
    readonly amountMinor: number;
    readonly funding:
      | { readonly kind: "verified_movement"; readonly movementId: string }
      | { readonly kind: "adjustment"; readonly reason: string };
  },
): Promise<string> {
  if (input.funding.kind === "adjustment") {
    return `adjustment:${input.sourceKey}`;
  }
  const movement = await tx.payments.getMovement(input.funding.movementId);
  if (!movement) {
    throw new GiftCardError("CARD_FUNDING_NOT_FOUND", "That funding movement does not exist.", 404);
  }
  const payment = await tx.payments.getPayment(movement.paymentId);
  if (!payment) {
    throw new GiftCardError("CARD_FUNDING_NOT_FOUND", "That funding movement does not exist.", 404);
  }
  if (payment.currency !== input.currency) {
    throw new GiftCardError(
      "CARD_CURRENCY_MISMATCH",
      "The funding movement currency does not match the card currency.",
      409,
    );
  }
  if (payment.state !== "settled" || movement.kind !== "charge" || movement.amountMinor <= 0) {
    throw new GiftCardError(
      "CARD_FUNDING_UNAVAILABLE",
      "Only settled charge movements can fund a gift card.",
      409,
    );
  }
  const reference = `funding:${movement.id}`;
  const alreadyIssued = await tx.giftCards.sumCreditsByReference(reference);
  if (input.amountMinor > movement.amountMinor - alreadyIssued) {
    throw new GiftCardError(
      "CARD_FUNDING_INSUFFICIENT",
      "The verified movement does not have enough unallocated funds for this card.",
      409,
    );
  }
  return reference;
}

export async function issueGiftCard(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly sourceKey: string;
    readonly currency: string;
    readonly amountMinor: number;
    readonly expiresAt?: number | null;
    readonly funding:
      | { readonly kind: "verified_movement"; readonly movementId: string }
      | { readonly kind: "adjustment"; readonly reason: string };
  },
  at: number,
  traceId: string,
) {
  requireCardsAbility(snapshot, actorUserId);
  const existing = await tx.giftCards.getCardBySourceKey(input.sourceKey);
  if (existing) {
    const entries = await tx.giftCards.listEntries(existing.id);
    const holds = await tx.giftCards.listHolds(existing.id);
    const initialCredit = entries.find((entry) => entry.kind === "credit");
    if (
      existing.currency !== input.currency ||
      existing.fundingKind !== input.funding.kind ||
      initialCredit?.delta !== input.amountMinor ||
      existing.expiresAt !== (input.expiresAt ?? null)
    ) {
      throw new GiftCardError(
        "CARD_SOURCE_CONFLICT",
        "sourceKey already belongs to a different gift card.",
        409,
      );
    }
    return {
      card: giftCardViewFrom(existing, entries, holds),
      code: null,
      created: false,
    };
  }
  const reference = await validateFunding(tx, input);
  const code = generateGiftCardCode();
  const normalized = normalizeGiftCardCode(code);
  const suffix = normalized.slice(-4);
  const expiresAt = input.expiresAt ?? null;
  const card = await tx.giftCards.createCard({
    lookupDigest: giftCardLookupDigest(normalized),
    suffix,
    currency: input.currency,
    expiresAt,
    sourceKey: input.sourceKey,
    fundingKind: input.funding.kind,
    at,
  });
  await tx.giftCards.createEntry({
    cardId: card.id,
    delta: input.amountMinor,
    reference,
    kind: "credit",
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: input.funding.kind === "adjustment" ? "card.adjusted_issue" : "card.issued",
    targetKey: `card:${card.id}`,
    outcome: "success",
    change: {
      cardId: card.id,
      amountMinor: input.amountMinor,
      currency: card.currency,
      fundingKind: input.funding.kind,
      fundingReference: reference,
      expiresAt,
      ...(input.funding.kind === "adjustment" ? { reason: input.funding.reason } : {}),
    },
    trace: traceId,
    at,
  });
  const entries = await tx.giftCards.listEntries(card.id);
  const holds = await tx.giftCards.listHolds(card.id);
  return {
    card: giftCardViewFrom(card, entries, holds),
    code,
    created: true,
  };
}

export async function listGiftCards(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  at: number,
) {
  requireCardsAbility(snapshot, actorUserId);
  const cards = await tx.giftCards.listCards();
  const views = [];
  for (const card of cards) {
    const expired = await expireCardAndHolds(tx, card, at);
    views.push(giftCardViewFrom(expired.card, expired.entries, expired.holds));
  }
  return views;
}

export async function getGiftCard(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  cardId: string,
  at: number,
) {
  requireCardsAbility(snapshot, actorUserId);
  const card = await tx.giftCards.getCardForUpdate(cardId);
  if (!card) throw new GiftCardError("CARD_NOT_FOUND", "That gift card does not exist.", 404);
  const expired = await expireCardAndHolds(tx, card, at);
  return buildGiftCardDetailView(expired.card, expired.entries, expired.holds);
}

export async function createGiftCardHold(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: { readonly proof: string; readonly orderKey: string; readonly amountMinor: number },
  at: number,
  traceId: string,
) {
  requireCardsAbility(snapshot, actorUserId);
  const found = await findCardByProof(tx, input.proof);
  if (!found) throw new GiftCardError("CARD_NOT_FOUND", "That gift card was not found.", 404);
  let card = await tx.giftCards.getCardForUpdate(found.id);
  if (!card) throw new GiftCardError("CARD_NOT_FOUND", "That gift card does not exist.", 404);
  const state = await expireCardAndHolds(tx, card, at);
  card = state.card;
  const existing = await tx.giftCards.getHoldByOrderKey(card.id, input.orderKey);
  if (existing) {
    if (existing.amountMinor !== input.amountMinor) {
      throw new GiftCardError(
        "CARD_ORDER_CONFLICT",
        "orderKey is already reserved for a different amount.",
        409,
      );
    }
    if (existing.state === "active" || existing.state === "captured") {
      const totals = computeGiftCardTotals(state.entries, state.holds);
      return {
        reservationId: existing.id,
        remaining: totals.availableMinor,
        state: existing.state,
        replayed: true,
      };
    }
    throw new GiftCardError("CARD_HOLD_CLOSED", "That reservation is closed.", 409);
  }
  const totals = computeGiftCardTotals(state.entries, state.holds);
  const activeState = effectiveGiftCardState(card, totals.balanceMinor);
  if (activeState === "expired") {
    throw new GiftCardError("CARD_EXPIRED", "That gift card has expired.", 409);
  }
  if (activeState !== "active") {
    throw new GiftCardError("CARD_UNAVAILABLE", "That gift card cannot be used.", 409);
  }
  if (input.amountMinor > totals.availableMinor) {
    throw new GiftCardError(
      "CARD_INSUFFICIENT_BALANCE",
      "The gift card does not have enough available balance.",
      409,
    );
  }
  const hold = await tx.giftCards.createHold({
    cardId: card.id,
    orderKey: input.orderKey,
    amountMinor: input.amountMinor,
    expiresAt: at + GIFT_CARD_HOLD_MINUTES * 60_000,
    at,
  });
  const remaining = totals.availableMinor - input.amountMinor;
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "card.hold_created",
    targetKey: `card:${card.id}`,
    outcome: "success",
    change: {
      cardId: card.id,
      holdId: hold.id,
      orderKey: hold.orderKey,
      amountMinor: hold.amountMinor,
      currency: card.currency,
      remaining,
    },
    trace: traceId,
    at,
  });
  return { reservationId: hold.id, remaining, state: hold.state, replayed: false };
}

async function lockHoldCard(
  tx: UnitOfWorkContext,
  reservationId: string,
  at: number,
): Promise<{
  card: GiftCardRecord;
  hold: GiftCardHoldRecord;
  expired: Awaited<ReturnType<typeof expireCardAndHolds>>;
}> {
  const initialHold = await tx.giftCards.getHold(reservationId);
  if (!initialHold) {
    throw new GiftCardError(
      "CARD_HOLD_NOT_FOUND",
      "That gift card reservation does not exist.",
      404,
    );
  }
  const lockedCard = await tx.giftCards.getCardForUpdate(initialHold.cardId);
  if (!lockedCard) {
    throw new GiftCardError("CARD_NOT_FOUND", "That gift card does not exist.", 404);
  }
  const expired = await expireCardAndHolds(tx, lockedCard, at);
  const hold = await tx.giftCards.getHoldForUpdate(reservationId);
  if (!hold) {
    throw new GiftCardError(
      "CARD_HOLD_NOT_FOUND",
      "That gift card reservation does not exist.",
      404,
    );
  }
  return { card: expired.card, hold, expired };
}

export async function captureGiftCardHold(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  reservationId: string,
  at: number,
  traceId: string,
) {
  requireCardsAbility(snapshot, actorUserId);
  const locked = await lockHoldCard(tx, reservationId, at);
  const { card, hold } = locked;
  if (hold.state === "captured") {
    const existingEntry = await tx.giftCards.getEntryByReference(card.id, `capture:${hold.id}`);
    if (!existingEntry) {
      throw new GiftCardError("CARD_HOLD_NOT_FOUND", "The captured entry is missing.", 409);
    }
    const details = await expireCardAndHolds(tx, card, at);
    const totals = computeGiftCardTotals(details.entries, details.holds);
    return {
      reservationId: hold.id,
      entryId: existingEntry.id,
      card: giftCardViewFrom(details.card, details.entries, details.holds),
      remaining: totals.availableMinor,
      replayed: true,
    };
  }
  if (hold.state === "expired" || (hold.state === "active" && hold.expiresAt <= at)) {
    if (hold.state === "active") {
      await tx.giftCards.updateHoldState({ id: hold.id, state: "expired", at });
    }
    throw new GiftCardError("CARD_HOLD_EXPIRED", "That reservation has expired.", 409);
  }
  if (hold.state === "released") {
    throw new GiftCardError("CARD_HOLD_CLOSED", "That reservation was released.", 409);
  }
  if (card.state === "expired") {
    throw new GiftCardError("CARD_EXPIRED", "That gift card has expired.", 409);
  }
  if (card.state !== "active") {
    throw new GiftCardError("CARD_UNAVAILABLE", "That gift card cannot be used.", 409);
  }
  const details = await expireCardAndHolds(tx, card, at);
  const before = computeGiftCardTotals(details.entries, details.holds);
  if (before.balanceMinor < hold.amountMinor) {
    throw new GiftCardError(
      "CARD_INSUFFICIENT_BALANCE",
      "The gift card no longer has enough balance for that reservation.",
      409,
    );
  }
  const entry = await tx.giftCards.createEntry({
    cardId: card.id,
    delta: -hold.amountMinor,
    reference: `capture:${hold.id}`,
    kind: "debit",
    at,
  });
  await tx.giftCards.updateHoldState({ id: hold.id, state: "captured", at });
  const entries = [...details.entries, entry];
  const holds = details.holds.map((item) =>
    item.id === hold.id
      ? {
          ...item,
          state: "captured" as const,
          updatedAt: at,
          revision: item.revision + 1,
        }
      : item,
  );
  const totals = computeGiftCardTotals(entries, holds);
  let updatedCard = card;
  if (totals.balanceMinor <= 0) {
    updatedCard = (await tx.giftCards.updateCardState({ id: card.id, state: "empty", at })) ?? card;
  }
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "card.redeemed",
    targetKey: `card:${card.id}`,
    outcome: "success",
    change: {
      cardId: card.id,
      holdId: hold.id,
      entryId: entry.id,
      orderKey: hold.orderKey,
      amountMinor: hold.amountMinor,
      currency: card.currency,
      balanceAfterMinor: totals.balanceMinor,
      remaining: totals.availableMinor,
    },
    trace: traceId,
    at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("gift_card", card.id);
  await tx.outbox.append({
    aggregateType: "gift_card",
    aggregateId: card.id,
    streamSequence,
    eventType: "card.redeemed",
    eventVersion: 1,
    occurredAt: at,
    trace: traceId,
    payload: { cardId: card.id, entryId: entry.id },
    availableAt: at,
  });
  return {
    reservationId: hold.id,
    entryId: entry.id,
    card: giftCardViewFrom(updatedCard, entries, holds),
    remaining: totals.availableMinor,
    replayed: false,
  };
}

export async function releaseGiftCardHold(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  reservationId: string,
  at: number,
  traceId: string,
) {
  requireCardsAbility(snapshot, actorUserId);
  const locked = await lockHoldCard(tx, reservationId, at);
  const { card, hold } = locked;
  if (hold.state === "captured") {
    throw new GiftCardError(
      "CARD_HOLD_CAPTURED",
      "Captured reservations cannot be released; use an explicit reversal.",
      409,
    );
  }
  if (hold.state === "released" || hold.state === "expired") {
    const details = await expireCardAndHolds(tx, card, at);
    const totals = computeGiftCardTotals(details.entries, details.holds);
    return {
      reservationId: hold.id,
      state: hold.state,
      remaining: totals.availableMinor,
      replayed: true,
    };
  }
  if (hold.expiresAt <= at) {
    await tx.giftCards.updateHoldState({ id: hold.id, state: "expired", at });
    const details = await expireCardAndHolds(tx, card, at);
    const totals = computeGiftCardTotals(details.entries, details.holds);
    await tx.audit.append({
      actorKey: `user:${actorUserId}`,
      action: "card.hold_expired",
      targetKey: `card:${card.id}`,
      outcome: "success",
      change: {
        cardId: card.id,
        holdId: hold.id,
        orderKey: hold.orderKey,
        amountMinor: hold.amountMinor,
        remaining: totals.availableMinor,
      },
      trace: traceId,
      at,
    });
    return {
      reservationId: hold.id,
      state: "expired",
      remaining: totals.availableMinor,
      replayed: false,
    };
  }
  await tx.giftCards.updateHoldState({ id: hold.id, state: "released", at });
  const details = await expireCardAndHolds(tx, card, at);
  const totals = computeGiftCardTotals(details.entries, details.holds);
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "card.hold_released",
    targetKey: `card:${card.id}`,
    outcome: "success",
    change: {
      cardId: card.id,
      holdId: hold.id,
      orderKey: hold.orderKey,
      amountMinor: hold.amountMinor,
      remaining: totals.availableMinor,
    },
    trace: traceId,
    at,
  });
  return {
    reservationId: hold.id,
    state: "released",
    remaining: totals.availableMinor,
    replayed: false,
  };
}

export async function lookupPublicGiftCard(tx: UnitOfWorkContext, proof: string, at: number) {
  const found = await findCardByProof(tx, proof);
  if (!found) throw new GiftCardError("CARD_NOT_FOUND", "No gift card matches that code.", 404);
  const card = await tx.giftCards.getCardForUpdate(found.id);
  if (!card) throw new GiftCardError("CARD_NOT_FOUND", "No gift card matches that code.", 404);
  const expired = await expireCardAndHolds(tx, card, at);
  return buildPublicGiftCardPreview(expired.card, expired.entries, expired.holds);
}
