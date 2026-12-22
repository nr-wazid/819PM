# M36 · Payments

**[P5 · Sales and retention](../../ROADMAP.md)  /  Sales & payments**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M36.A

A customer pays a deposit through a hosted link and staff see one verified settlement.

Requires [M49.A](./49-integrations.md) · [M17.A](./17-booking.md) · [M35.A](./35-orders.md). Shared logic uses [E11 Payment](../engines/README.md#e11-payment) · [E12 Integration](../engines/README.md#e12-integration) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Payment(sourceKey:str, amount:minor, currency:ccy, purpose:str, state:enum, I(sourceKey,state))`
- `AttemptRef(payment:@Payment, connection:@Connection, key:str U, providerRef?:str, U(connection,providerRef))`
- `Movement(payment:@Payment, externalKey:str U, kind:enum, amount:minor, posted:ts)`
- `Refund(payment:@Payment, requestKey:str U, amount:minor, state:enum)`

## Rules and state changes

Validate payable snapshot, amount, currency and provider account. Create an intent before remote calls. A browser return proves nothing. Confirm only verified provider state. Serialize refunds including pending amounts and never exceed settled balance. Treat unknown, disputed and late outcomes as explicit reconciliation states.

## Interaction

Show link amount, purpose and expiry. Return to a pending, confirmed or action-required view using authoritative status. Staff see movement history, refundable amount, reconciliation reason and a separately authorized refund preview.

## Boundary

- Required ability  `payments.collect`
- [Operation](../api/README.md)  `POST /payments {sourceKey,purpose,pricingVersion} → {paymentId,state,checkoutUrl?}`
- [Event](../api/events.md)  `payment.posted.v1(paymentId,movementId)`
- M49 handles inbound receipts. M17 decides late deposit disposition. M37 applies movements idempotently.

## Acceptance evidence

Also run [the M36 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M36-1** A verified deposit retried after timeout posts once and retains the booking.
- **M36-2** A wrong amount, account or currency never closes the debt.
- **M36-3** Two competing refunds cannot exceed settlement. A late deposit cannot create a second booking.

## Further increments

- **M36.B** Add full payment, partial and full refunds, expired links and dispute reconciliation. A refund before its capture callback reconciles correctly.
- **M36.C** Qualify each provider in its sandbox. A lost response after remote creation is reconciled before a new attempt.
