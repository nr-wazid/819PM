# M19 · Customer portal

**[P3 · Business operations](../../ROADMAP.md)  /  Customers**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M19.A

A verified customer views and moves only their own appointment.

Requires [M17.A](./17-booking.md) · [M50.A](./50-authentication.md) · [M51.A](./51-authorization.md). Shared logic uses [E13 Permission](../engines/README.md#e13-permission) · [E14 Localization](../engines/README.md#e14-localization).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `PortalLink(user:@User, contact:@Contact, verifiedAt:ts, revokedAt?:ts, U(user,contact))`
- `AccessGrant(subject:str, resourceKey:str, actions:json, expires:ts, usedAt?:ts)`

## Rules and state changes

Require a verified link or single-purpose grant. Scope by active subject and resource on every read and command. Changing contact channels requires reverification. Revoke stale grants on transfer. Delegate business actions and enforce the original booking policy.

## Interaction

Show next visit, timezone, policy, available moves, cancellation consequences and history. Distinguish expired access from no upcoming visits. Separate profile edits, shared files, receipts and public progress from internal notes.

## Boundary

- Required ability  `portal.self`
- [Operation](../api/README.md)  `GET /portal/appointments?cursor → {items,next}`
- [Event](../api/events.md)  `portal.linked.v1(linkId)`
- M17 owns moves and cancellations. Private responses and downloads bypass shared caching.

## Acceptance evidence

Also run [the M19 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M19-1** An authenticated move changes both the customer itinerary and staff calendar.
- **M19-2** A different customer cannot list, download or infer that visit.
- **M19-3** A revoked or reused action link stops working and offers safe reauthentication.

## Further increments

- **M19.B** Offer passwordless entry and verified profile corrections. An unconfirmed email change cannot transfer access.
- **M19.C** Integrate M35, M37 and M38. A withdrawn document disappears while an authorized receipt remains readable.
