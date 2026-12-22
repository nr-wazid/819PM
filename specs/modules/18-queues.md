# M18 · Queue management

**[P3 · Business operations](../../ROADMAP.md)  /  Appointments**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M18.A

A receptionist checks in a walk-in and calls the next eligible customer exactly once.

Requires [M17.A](./17-booking.md) · [M56.A](./56-notifications.md). Shared logic uses [E05 Scheduling](../engines/README.md#e05-scheduling) · [E04 Rules](../engines/README.md#e04-rules) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Ticket(location:@Location, day:date, number:int, booking?:@Booking, contact?:@Contact, urgency:int, state:enum, arrived:ts, U(location,day,number))`
- `WaitEntry(contact:@Contact, offering:@Offering, window:json, joined:ts, state:enum)`
- `WaitInvitation(entry:@WaitEntry, hold:@Hold U, until:ts, state:enum)`

## Rules and state changes

Keep waiting, called, serving, completed, skipped and left distinct. Use priority then arrival then ID. Audit overrides. Check in an appointment once. A vacancy offers one eligible waitlist entry a real expiring M17 hold. Re-check capacity before the next invitation.

## Interaction

Show staff elapsed time and a call-next action. The public display uses ticket numbers only. Show waitlist invitation expiry, accept and decline. Reconnect by reading the authoritative queue.

## Boundary

- Required ability  `queue.operate`
- [Operation](../api/README.md)  `POST /locations/{id}/call-next {queueVersion} → {ticketId,number}`
- [Event](../api/events.md)  `queue.called.v1(ticketId,locationId)`
- Consume booking cancellation for waitlist matching. M56 informs staff when an invitation requires action.

## Acceptance evidence

Also run [the M18 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M18-1** Walk-in and advance-booked arrivals receive distinct ordered numbers.
- **M18-2** Two desks call the same head concurrently. One wins and the other refreshes.
- **M18-3** Expired invitations release their holds before offering to the next person.

## Further increments

- **M18.B** Add self check-in, skip, recall and branch displays. An old check-in link cannot open a second ticket.
- **M18.C** Add waitlist channels with M23 and M24. A failed delivery does not mark the offer accepted.
