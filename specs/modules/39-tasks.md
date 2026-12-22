# M39 · Tasks

**[P3 · Business operations](../../ROADMAP.md)  /  Overview**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M39.A

An assignee completes a follow-up from a contact timeline and clears its reminder.

Requires [M16.A](./16-crm.md) · [M56.A](./56-notifications.md). Shared logic uses [E05 Scheduling](../engines/README.md#e05-scheduling) · [E13 Permission](../engines/README.md#e13-permission) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Task(title:str, assignee:@User, target:str, due?:ts, priority:int, state:enum, sourceKey:str U, I(assignee,state,due))`
- `TaskChange(task:@Task, seq:int, actor:@User, reason:str, U(task,seq))`

## Rules and state changes

Move open to in progress, done or cancelled. Reopening increments the reminder generation. Require access to the target for assignment. Recheck state, deadline and assignee when a reminder executes. Preserve completed history if the target is archived.

## Interaction

Offer My work, team filters, due dates in local time, accessible list and board, target link and reassignment with a reason. Overdue uses the clock and open status.

## Boundary

- Required ability  `tasks.assign`
- [Operation](../api/README.md)  `PUT /tasks/{id}/assignment {userId,due?} → {version}`
- [Event](../api/events.md)  `task.assigned.v1(taskId,version)`
- M56 emits a scoped reminder and M16 records completion once.

## Acceptance evidence

Also run [the M39 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M39-1** A completed follow-up disappears from overdue and appears once on the timeline.
- **M39-2** Assignment to someone outside the branch is rejected.
- **M39-3** A scheduled reminder after reassignment never reaches the former assignee.

## Further increments

- **M39.B** Add recurring follow-ups and escalations. Editing a due date cancels the previous reminder occurrence.
- **M39.C** Accept M40 task creation keyed by workflow step. A replay cannot duplicate the assignment.
