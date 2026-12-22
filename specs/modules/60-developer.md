# M60 · Developer tools

**[P7 · AI and extensibility](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M60.A

A developer inspects a real API call and traces its event to a redacted webhook delivery.

Requires [M54.A](./54-modules.md) · [M49.A](./49-integrations.md) · [M53.A](./53-security.md). Shared logic uses [E12 Integration](../engines/README.md#e12-integration) · [E08 Event](../engines/README.md#e08-event) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Client(name:str, scopes:json, secretRef:str, revokedAt?:ts)`
- `Extension(key:str U, version:str, manifest:json, trust:enum, state:enum)`
- `TraceRef(trace:str, eventId:str, deliveryKey:str, at:ts, I(trace,at))`

## Rules and state changes

Generate the explorer from the shipping versioned schemas. Restrict operations to current grants. Require explicit mutation intent and idempotency. Provide a redacted event inspector. Installation checks manifest compatibility and declared scopes. Untrusted extensions remain declarative.

## Interaction

Show request shape, response examples marked as examples, actual status, duration and correlation IDs. Inspect delivery attempts without credentials or private payloads. Preview required access and changes before enabling an extension.

## Boundary

- Required ability  `developer.inspect`
- [Operation](../api/README.md)  `GET /developer/traces/{trace} → {operations,events,deliveries}`
- [Event](../api/events.md)  `extension.installed.v1(extensionId,version)`
- M54 owns activation and M49 owns webhooks. Contract changes update explorer and SDK together.

## Acceptance evidence

Also run [the M60 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M60-1** A real authorized operation appears with its event ID and final webhook result.
- **M60-2** A restricted client cannot see a hidden field through the explorer.
- **M60-3** A failed extension install leaves prior registry and jobs intact.

## Further increments

- **M60.B** Add scoped keys, subscription management and explicit retry of a failed delivery. A revoked client stops immediately.
- **M60.C** Publish SDK contracts for components, routes, admin pages, widgets, actions, providers, permissions and subscribers. An undeclared registration fails without partial installation.
