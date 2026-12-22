# M25 · Social marketing

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Marketing**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M25.A

A marketer schedules an approved post for one connected account and receives a real publication reference.

Requires [M20.A](./20-campaigns.md) · [M49.A](./49-integrations.md) · [M04.A](./04-media.md). Shared logic uses [E12 Integration](../engines/README.md#e12-integration) · [E05 Scheduling](../engines/README.md#e05-scheduling) · [E09 Template](../engines/README.md#e09-template).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Account(connection:@Connection, externalId:str, capabilities:json, U(connection,externalId))`
- `Post(plan?:@Plan, revision:int, copy:str, assets:json)`
- `Publication(post:@Post, account:@Account, due:ts, state:enum, externalRef?:str, U(post,account))`

## Rules and state changes

Check account scopes, media formats, copy limits and scheduled time per official provider. Snapshot reviewed copy. Require fresh approval after editing a scheduled revision. Never report a post live from a local enqueue. Reconcile ambiguous provider outcomes.

## Interaction

Offer calendar, per-channel preview, validation and manual export for unsupported channels. Keep independent success, pending and failed statuses with external links when available.

## Boundary

- Required ability  `social.publish`
- [Operation](../api/README.md)  `POST /posts/{id}/schedule {revision,accounts,at} → {publicationIds}`
- [Event](../api/events.md)  `social.published.v1(publicationId,accountId)`
- M49 performs the handoff. Tag permitted links via M43 and report outcomes to M20.

## Acceptance evidence

Also run [the M25 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M25-1** A supported test account returns a stable publication reference.
- **M25-2** An expired grant blocks just that account.
- **M25-3** A partial multi-account failure can retry one target without reposting to the others.

## Further increments

- **M25.B** Add per-account copy and media validation. Changing an image invalidates earlier approval.
- **M25.C** Import supported engagement counters with timestamps. Missing provider metrics display unavailable, never invented zeroes.
