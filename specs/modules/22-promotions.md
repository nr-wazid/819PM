# M22 · Promotions

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Marketing**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M22.A

Two customers compete for the final discount and only one can use it.

Requires [M14.A](./14-catalog.md) · [M16.A](./16-crm.md) · [M17.A](./17-booking.md). Shared logic uses [E04 Rules](../engines/README.md#e04-rules) · [E05 Scheduling](../engines/README.md#e05-scheduling) · [E11 Payment](../engines/README.md#e11-payment).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Offer(code:str U, rule:json, kind:enum, amount:int, currency?:ccy, starts:ts, ends:ts, totalLimit?:int, personLimit?:int)`
- `Redemption(offer:@Offer, subject:str, orderKey:str, amount:minor, state:enum, until?:ts, U(offer,orderKey), I(offer,subject,state))`

## Rules and state changes

Enforce inclusive start, exclusive end, service, quantity, minimum spend, currency, per-customer and total limits. Lock the offer during reserve and consume. Count live reservations. Default to a single best eligible offer, tie by ID. Percent uses basis points, half-up rounding and a zero floor.

## Interaction

Preview an example basket, exclusions, time zone, remaining use and automatic versus code application. At checkout itemize the saving and explain changes before confirmation. Preserve redemption history after archival.

## Boundary

- Required ability  `offers.reserve`
- [Operation](../api/README.md)  `POST /offers/{id}/reservations {orderKey,pricingVersion} → {reservationId,discount,until}`
- [Event](../api/events.md)  `offer.redeemed.v1(redemptionId,orderKey)`
- Read a trusted price from M14 or the order owner. Settle with the booking or sale.

## Acceptance evidence

Also run [the M22 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M22-1** A 12.5 percent offer on 999 minor units saves 125.
- **M22-2** Two concurrent final claims produce one usable reservation.
- **M22-3** Expiring a hold restores capacity once. Replaying consumption never charges the quota twice.

## Further increments

- **M22.B** Add packages, service lists, automatic offers and campaign association. Changing the basket invalidates its quote.
- **M22.C** Integrate refunds with M36. An explicit reversal follows the recorded reuse policy and keeps an audit trail.
