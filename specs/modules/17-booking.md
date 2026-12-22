# M17 · Booking

**[P3 · Business operations](../../ROADMAP.md)  /  Appointments**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M17.A

A visitor reserves one practitioner and room together and sees the same confirmed time as reception.

Requires [M14.A](./14-catalog.md) · [M15.A](./15-resources.md) · [M16.A](./16-crm.md) · [M55.A](./55-jobs.md). Shared logic uses [E05 Scheduling](../engines/README.md#e05-scheduling) · [E04 Rules](../engines/README.md#e04-rules) · [E08 Event](../engines/README.md#e08-event) · [E14 Localization](../engines/README.md#e14-localization).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Hold(offering:@Offering, ownerKey:str, expires:ts, state:enum, terms:json, I(state,expires))`
- `Booking(hold:@Hold U, contact:@Contact, start:ts, end:ts, zone:zone, status:enum, series?:@Series, policy:json)`
- `Allocation(resource:@Resource, hold:@Hold, fromUtc:ts, toUtc:ts, units:int, status:enum, I(resource,fromUtc,toUtc))`
- `Series(rule:json, zone:zone, until:date)`
- `BookingHistory(booking:@Booking, seq:int, action:str, actorKey:str, U(booking,seq))`

## Rules and state changes

Intersect hours, skills, resources and policy windows. Include add-ons and buffers. Lock every affected resource in stable order and recompute. A live hold consumes capacity. Confirm once, expire by authoritative time, and swap allocations atomically on a move. An expired deposit goes to reconciliation. Record cancellations, rejection, completion and no-show separately.

## Interaction

Offer a time list alongside the calendar. Show local zone, duration, fees, countdown and policy before committing. On conflict keep answers and show refreshed times. Staff see blockers, change history and reschedule impact.

## Boundary

- Required ability  `booking.confirm`
- [Operation](../api/README.md)  `POST /holds/{id}/confirm {contactProof,termsVersion} → {bookingId,status}`
- [Event](../api/events.md)  `booking.confirmed.v1(bookingId,version)`
- Resolve the subject through CRM. Commit confirmation and outbox together. Reminders recheck booking version.

## Acceptance evidence

Also run [the M17 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M17-1** Two visitors race for one seat. One confirmation exists after key replay and restart.
- **M17-2** A holiday, break, buffer overlap or expired hold rejects confirmation.
- **M17-3** A failed move keeps the old slot. A successful cancellation frees it even when mail fails.

## Further increments

- **M17.B** Add group and finite recurring appointments. Preview per-occurrence conflicts over clock changes and commit only the agreed set.
- **M17.C** Add reminders, approval, intake, deposit and cancellation policies with M10 and M36. Late settlement never reclaims a released slot.
- **M17.D** Support scoped external embeds. A revoked origin cannot start a new hold.
