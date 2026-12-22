# M14 · Service catalog

**[P3 · Business operations](../../ROADMAP.md)  /  Services**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M14.A

A café publishes a menu item with a branch price and no booking action.

Requires [M13.A](./13-business-profile.md) · [M08.A](./08-localization.md) · [M04.A](./04-media.md). Shared logic uses [E02 Schema](../engines/README.md#e02-schema) · [E14 Localization](../engines/README.md#e14-localization) · [E04 Rules](../engines/README.md#e04-rules).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Category(name:str, parent?:@Category, position:int)`
- `Service(category:@Category, title:str, kind:enum, pricing:enum, durationMin?:int, beforeMin:int, afterMin:int, bookable:bool, active:bool)`
- `Offering(service:@Service, location:@Location, amount?:minor, currency:ccy, visible:bool, U(service,location))`
- `Extra(service:@Service, price:minor, minutes:int, limit:int)`
- `PackageLine(package:@Service, item:@Service, units:int)`

## Rules and state changes

Support fixed, starting, free and quote prices. Never infer zero from a missing price. Require positive duration for reservable services and an explicit checkout price for payment. Sum allowed add-ons before availability. Reject package cycles. Snapshot agreed terms on booking.

## Interaction

Show a sortable menu or service list with branch overrides and visitor preview. Surface missing assignments for bookable items. Show impacted bookings before retirement and keep a visible quote CTA when appropriate.

## Boundary

- Required ability  `catalog.manage`
- [Operation](../api/README.md)  `PUT /services/{id}/offerings/{location} {amount?,currency,visible} → {version}`
- [Event](../api/events.md)  `offering.changed.v1(serviceId,locationId,version)`
- Notify bound website sections, availability and search. Expose a priced offering snapshot.

## Acceptance evidence

Also run [the M14 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M14-1** Two branches show different menu prices and neither exposes an appointment control.
- **M14-2** Reject a package that contains itself through another package.
- **M14-3** Editing a price refreshes the public listing without changing a prior agreement.

## Further increments

- **M14.B** Add categories, service attributes, packages and add-ons. A selected 15-minute extra removes a slot with only base duration left.
- **M14.C** Wire M17 booking and M34 quote modes. A quote-only amount cannot initiate an unpriced charge.
