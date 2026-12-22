# M47 · Onboarding

**[P2 · Website platform](../../ROADMAP.md)  /  Overview**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M47.A

A newly claimed installation resumes setup and reaches a public page without any paid service.

Requires [M46.A](./46-presets.md) · [M13.A](./13-business-profile.md) · [M01.A](./01-website.md) · [M49.A](./49-integrations.md). Shared logic uses [E09 Template](../engines/README.md#e09-template) · [E04 Rules](../engines/README.md#e04-rules) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Setup(singleton:bool PK, preset?:@Preset, step:str, completed:json, version:int)`
- `Check(key:str U, observed:ts, status:enum, reason?:str, target:str)`

## Rules and state changes

Derive completion from saved domain records. Steps cover identity, preset, profile, brand, pages, enabled services, connections, preview and release. Recheck blockers on publish. A skip is allowed only for optional actions. Require control of each custom domain before routing.

## Interaction

Resume the first unmet requirement. Show why it matters, its fix and the site's actual address. Distinguish optional mail or payments from required setup. Never show a live badge before checking the active release.

## Boundary

- Required ability  `setup.manage`
- [Operation](../api/README.md)  `POST /setup/checks {target} → {blocking,warnings,next}`
- [Event](../api/events.md)  `setup.completed.v1(releaseId)`
- Call owning module commands. Consume the M01 active release and M49 connection results.

## Acceptance evidence

Also run [the M47 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M47-1** Leave after hours setup and resume on another device. Release a real page with no provider.
- **M47-2** An unverified hostname cannot be associated with the site.
- **M47-3** Two publish clicks create one setup completion.

## Further increments

- **M47.B** Add service, team, email, booking and domain guidance. An incomplete room assignment points to that service.
- **M47.C** Reopen readiness after a required provider expires. Existing pages stay available and affected actions explain recovery.
