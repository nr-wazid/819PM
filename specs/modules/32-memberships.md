# M32 · Memberships

**[P5 · Sales and retention](../../ROADMAP.md)  /  Services**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M32.A

A customer buys five sessions and can reserve exactly the remaining entitlement.

Requires [M14.A](./14-catalog.md) · [M17.A](./17-booking.md) · [M36.A](./36-payments.md) · [M37.A](./37-billing.md). Shared logic uses [E11 Payment](../engines/README.md#e11-payment) · [E05 Scheduling](../engines/README.md#e05-scheduling) · [E04 Rules](../engines/README.md#e04-rules).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `PlanVersion(key:str, version:int, services:json, units:int, period:json, price:minor, currency:ccy, U(key,version))`
- `Membership(contact:@Contact, plan:@PlanVersion, providerRef?:str, state:enum, paidUntil:ts)`
- `Period(membership:@Membership, starts:ts, ends:ts, granted:int, U(membership,starts))`
- `EntitlementUsage(period:@Period, booking:@Booking, units:int, state:enum, U(period,booking))`

## Rules and state changes

Activate a paid period once on verified settlement. Reserve entitlement atomically with the appointment. Consume on completion or the agreed no-show rule. Release on qualifying cancellation. A renewal failure changes access according to the frozen grace policy and never grants a duplicate period.

## Interaction

Display included services, remaining visits, renewal terms, end date, failed payment actions and cancellation effective date. Separate one-time packages from ongoing subscriptions before checkout.

## Boundary

- Required ability  `memberships.reserve`
- [Operation](../api/README.md)  `POST /memberships/{id}/usage {bookingId,units} → {usageId,remaining}`
- [Event](../api/events.md)  `membership.renewed.v1(membershipId,periodId)`
- M17 and M36 call through the entitlement contract. M37 records each settled cycle.

## Acceptance evidence

Also run [the M32 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M32-1** Five eligible bookings exhaust a five-pack and the sixth fails.
- **M32-2** Two concurrent last-unit reservations cannot both win.
- **M32-3** Cancelling an eligible booking restores the unit once.

## Further increments

- **M32.B** Add auto-renewing plans, payment failure, reminders and end-of-term cancellation. A repeated renewal posts a single period.
- **M32.C** Support plan version changes on the next period. The old package retains its included services through expiry.
