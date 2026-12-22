# M54 · Module management

**[P1 · Foundation](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M54.A

An owner enables a capability with known dependencies and sees what disabling it affects.

Requires [M51.A](./51-authorization.md) · [M53.A](./53-security.md). Shared logic uses [E13 Permission](../engines/README.md#e13-permission) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Manifest(key:str U, version:str, requires:json, provides:json, configSchema:json)`
- `Activation(key:str U, state:enum, config:json, generation:int)`
- `Transition(key:str, generation:int, stage:str, U(key,generation,stage))`

## Rules and state changes

Resolve required modules in dependency order. Reject cycles, incompatible versions and disabling core. Prepare migrations and health checks before active. Drain or pause work, revoke routes and bindings, then disable. Retain records. A failure keeps the previous generation usable.

## Interaction

Show dependants, live page references, scheduled work and data impact in one review. A failed migration offers logs and recovery. Disabled navigation disappears.

## Boundary

- Required ability  `modules.configure`
- [Operation](../api/README.md)  `POST /modules/{key}/transition {target,generation} → {state,generation}`
- [Event](../api/events.md)  `module.changed.v1(key,generation,state)`
- Update route, worker, search and component registries at the same generation boundary.

## Acceptance evidence

Also run [the M54 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M54-1** Enable a dependent feature and observe its registered routes once.
- **M54-2** Reject a cycle with the exact dependency path.
- **M54-3** Re-enable after a failed transition and recover retained configuration without duplicate registrations.

## Further increments

- **M54.B** Refuse disable while live actions require the module. After replacement, pending work pauses and stale workers stop.
- **M54.C** Validate third-party manifests with M60. Reject undeclared capabilities before activation.
