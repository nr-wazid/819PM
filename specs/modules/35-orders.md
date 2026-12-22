# M35 · Service orders

**[P5 · Sales and retention](../../ROADMAP.md)  /  Sales & payments**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M35.A

A service team converts an accepted quote into tracked delivery milestones.

Requires [M34.A](./34-quotes.md) · [M39.A](./39-tasks.md). Shared logic uses [E08 Event](../engines/README.md#e08-event) · [E13 Permission](../engines/README.md#e13-permission) · [E05 Scheduling](../engines/README.md#e05-scheduling).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `ServiceOrder(sourceKey:str U, contact:@Contact, agreement:json, assigned:@User, state:enum)`
- `Milestone(order:@ServiceOrder, position:int, title:str, due?:ts, customerVisible:bool, completedAt?:ts, U(order,position))`
- `ProgressFact(order:@ServiceOrder, seq:int, summary:str, public:bool, U(order,seq))`

## Rules and state changes

Create from accepted terms or a staff-authorized direct service. Move planned to active, waiting, completed or cancelled. Enforce required milestones and document checks. Reopening requires authority and a reason. Keep private work notes separate from the portal projection.

## Interaction

Show assigned staff, blockers, due dates, history and a specific next action. Let staff preview the customer's progress view before sharing. Completion shows outstanding settlement separately.

## Boundary

- Required ability  `orders.advance`
- [Operation](../api/README.md)  `POST /orders/{id}/transitions {target,reason?} → {state,version}`
- [Event](../api/events.md)  `order.completed.v1(orderId,version)`
- M16 reads activity, M19 reads public progress and M37 consumes the agreement snapshot.

## Acceptance evidence

Also run [the M35 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M35-1** Replay a quote acceptance and observe one order with the original terms.
- **M35-2** Attempting completion with an unmet required milestone returns its name.
- **M35-3** Reopening preserves completion history and private notes stay off the portal.

## Further increments

- **M35.B** Add staff assignment, follow-ups and document blockers. Replacing a required document updates readiness.
- **M35.C** Connect invoices and public case milestones. Cancelling work never silently refunds money.
