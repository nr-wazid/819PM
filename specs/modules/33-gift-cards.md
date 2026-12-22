# M33 · Gift cards

**[P5 · Sales and retention](../../ROADMAP.md)  /  Sales & payments**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M33.A

A purchaser gives a funded card and a recipient applies part of its value to a service.

Requires [M36.A](./36-payments.md) · [M37.A](./37-billing.md). Shared logic uses [E11 Payment](../engines/README.md#e11-payment) · [E04 Rules](../engines/README.md#e04-rules) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Card(lookupDigest:str U, suffix:str, currency:ccy, expires?:ts, state:enum, sourceKey:str U)`
- `CardEntry(card:@Card, delta:minor, reference:str, kind:enum, at:ts, U(card,reference))`
- `CardHold(card:@Card, orderKey:str, amount:minor, until:ts, state:enum, U(card,orderKey))`

## Rules and state changes

Issue only against verified funds or an authorized adjustment. Display full code only through controlled delivery. Mask it in support views. Lock the card, deduct live holds and check balance, currency and expiry. Use append-only credits, debits and reversals. Default expiry off pending market rules.

## Interaction

Offer recipient preview, delivery status, masked history and remaining amount before applying. A failed delivery supports controlled replacement. Balance lookup requires the appropriate proof.

## Boundary

- Required ability  `cards.apply`
- [Operation](../api/README.md)  `POST /gift-cards/applications {proof,orderKey,amount} → {reservationId,remaining}`
- [Event](../api/events.md)  `card.redeemed.v1(cardId,entryId)`
- M36 funds the issue. M37 records tender separately from discounts. Never emit the code.

## Acceptance evidence

Also run [the M33 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M33-1** Issue 5000 and spend 1200. Reload shows 3800 with one debit.
- **M33-2** Two parallel spends of 3000 from that balance produce only one debit.
- **M33-3** An interrupted order releases reserved value once.

## Further increments

- **M33.B** Add split tender, expiry and permitted reversals. A failed cash leg leaves the card available after reconciliation.
- **M33.C** Support revocation and authorized replacement. The previous code stops working without duplicating liability.
