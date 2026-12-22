# M56 · Notifications

**[P1 · Foundation](../../ROADMAP.md)  /  Overview**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M56.A

Staff receive actionable warnings in the application even without external messaging.

Requires [M51.A](./51-authorization.md) · [M55.A](./55-jobs.md) · [M57.A](./57-health.md). Shared logic uses [E08 Event](../engines/README.md#e08-event) · [E09 Template](../engines/README.md#e09-template) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Notice(recipient:@User, sourceKey:str, kind:str, target:str, severity:enum, readAt?:ts, U(recipient,sourceKey), I(recipient,readAt))`
- `NoticePreference(user:@User, kind:str, channel:str, mode:enum, U(user,kind,channel))`

## Rules and state changes

Fan out to eligible recipients only. Deduplicate by source occurrence. Recheck permission on display and deep link. Mark read independently per recipient. Disallow muting mandatory account alerts. Group repeated reminders without suppressing a new incident.

## Interaction

Use an unread count and ordered inbox with mark-read, filters and a permitted next action. Hide a target when access changes. Keep history available after reconnect.

## Boundary

- Required ability  `notices.readSelf`
- [Operation](../api/README.md)  `POST /notices/{id}/read {} → {readAt}`
- [Event](../api/events.md)  `notice.created.v1(noticeId)`
- Consume M57 and M55 transitions. Push only an invalidation hint and refetch scoped rows.

## Acceptance evidence

Also run [the M56 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M56-1** One health event delivered twice yields one unread item for each entitled operator.
- **M56-2** Reading another user's notice changes no state.
- **M56-3** Reconnect by polling and recover all missed items.

## Further increments

- **M56.B** Add business alerts for new leads, due tasks and appointment changes. A replay leaves counts stable.
- **M56.C** Add optional digests via M23 or M24. Channel failure preserves the in-app warning.
