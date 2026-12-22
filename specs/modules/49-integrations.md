# M49 · Integrations

**[P1 · Foundation](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M49.A

An operator can connect a provider, test its actual capability and revoke it cleanly.

Requires [M51.A](./51-authorization.md) · [M53.A](./53-security.md) · [M55.A](./55-jobs.md) · [M57.A](./57-health.md). Shared logic uses [E12 Integration](../engines/README.md#e12-integration) · [E08 Event](../engines/README.md#e08-event) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Connection(kind:str, provider:str, secretRef?:str, scopes:json, state:enum, checkedAt?:ts)`
- `Inbound(connection:@Connection, providerId:str, received:ts, status:enum, U(connection,providerId))`
- `Delivery(connection:@Connection, eventId:str, attempt:int, status:enum, I(connection,eventId))`

## Rules and state changes

Internal channels require no secret. External channels require their declared credentials. Store secret references and encrypted values separately from display config. Test with a bounded, non-mutating provider call. Verify inbound authenticity before deduplication and durable receipt. Record failures without response bodies. On rotation or disconnect stop future use and recheck outstanding deliveries.

## Interaction

Show required scopes, last test, expiry and remediation. Conceal saved credentials. External sends require a distinct, clearly addressed action. Show disconnected features by impact.

## Boundary

- Required ability  `integrations.manage`
- [Operation](../api/README.md)  `POST /connections/{id}/test {} → {capabilities,checkedAt,state}`
- [Event](../api/events.md)  `integration.checked.v1(connectionId,state)`
- Provider-specific inbound endpoints map to normalized commands. A failed connection updates M57.

## Acceptance evidence

Also run [the M49 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M49-1** A configured test provider reports its actual scopes.
- **M49-2** An invalid inbound proof creates no business effect.
- **M49-3** Replayed provider IDs and disconnected queued calls cause no duplicate actions.

## Further increments

- **M49.B** Add scoped API credentials, rotation and signed outbound subscriptions. A retry keeps the event ID and reports final disposition.
- **M49.C** Qualify each channel, payments, calendars, maps and advertising separately. Unsupported operations stay unavailable with an explanation.
