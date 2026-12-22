# M24 · SMS and WhatsApp

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Marketing**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M24.A

Staff can send an authorized appointment reminder through a configured SMS or WhatsApp provider.

Requires [M20.A](./20-campaigns.md) · [M49.A](./49-integrations.md) · [M52.A](./52-privacy.md). Shared logic uses [E12 Integration](../engines/README.md#e12-integration) · [E09 Template](../engines/README.md#e09-template) · [E07 Audience](../engines/README.md#e07-audience).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `ChannelTemplate(channel:enum, externalKey:str, locale:locale, purpose:str, approval:enum, U(channel,externalKey,locale))`
- `Dispatch(channel:enum, effectKey:str U, destinationRef:str, template:@ChannelTemplate, state:enum, externalId?:str)`
- `ChannelReceipt(dispatch:@Dispatch, providerEvent:str U, state:enum, at:ts)`

## Rules and state changes

Normalize numbers with explicit region. Check channel, purpose, policy and template approval at send time. Respect configured quiet windows and deadline. Deduplicate delivery updates. Handle opt-out before any automation. Do not switch channels without permission.

## Interaction

Preview variables, language, estimated segments, timing and provider status. Explain a suppressed or rejected send and distinguish read, delivered and accepted states where supported.

## Boundary

- Required ability  `messaging.send`
- [Operation](../api/README.md)  `POST /messages {channel,templateId,subjectRef,sourceKey,at} → {dispatchId,state}`
- [Event](../api/events.md)  `message.statusChanged.v1(dispatchId,state)`
- Use M49 callbacks and M52 preferences. Recheck M17 version for reminders.

## Acceptance evidence

Also run [the M24 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M24-1** A valid reminder reaches the configured provider test environment once.
- **M24-2** Unapproved WhatsApp copy and a suppressed SMS destination cannot send.
- **M24-3** An old accepted callback cannot regress an already delivered message.

## Further increments

- **M24.B** Support campaigns and replies in M26. Opt-out affects future matching campaigns before the next batch.
- **M24.C** Add supported missed-call and callback flows. A repeated provider call event generates at most one eligible follow-up.
