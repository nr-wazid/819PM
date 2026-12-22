# M62 · Website administration

**[P2 · Website platform](../../ROADMAP.md)  /  Website**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M62.A

An owner can put the public site into maintenance while retaining authenticated administration.

Requires [M01.A](./01-website.md) · [M52.A](./52-privacy.md) · [M53.A](./53-security.md). Shared logic uses [E01 Component](../engines/README.md#e01-component) · [E04 Rules](../engines/README.md#e04-rules) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `SitePolicy(revision:int U, maintenance:bool, message:str, retryAt?:ts)`
- `Script(provider:str, purpose:str, placement:enum, digest:str, approvedBy?:@User, enabled:bool)`
- `LegalPage(kind:str, locale:locale, page:@Page, version:int)`
- `Finding(subject:str, rule:str, release:@Release, status:enum)`

## Rules and state changes

Evaluate maintenance and access at the origin before cached content. Return 503 with retry guidance for closed pages. Keep required policy and existing customer management paths available. Scope custom scripts to reviewed public placements, declared origins and consent. Never load them in privileged or sensitive views.

## Interaction

Display an unmistakable maintenance banner, preview and recovery switch. Show script purpose, scope, approval, cookie preferences, legal page versions and an accessibility checklist linking to the failing node.

## Boundary

- Required ability  `site.configure`
- [Operation](../api/README.md)  `PUT /site/maintenance {active,message,retryAt?} → {version}`
- [Event](../api/events.md)  `site.policyChanged.v1(version)`
- Invalidate delivery gates immediately. Use M52 preferences and M01 release IDs.

## Acceptance evidence

Also run [the M62 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M62-1** Maintenance survives restart and an owner can still turn it off.
- **M62-2** A warm public cache cannot bypass closure.
- **M62-3** Reopening restores the previous release without publishing drafts.

## Further increments

- **M62.B** Add legal publication, cookie categories, pixels and opt-out behavior. A declined script never makes a request.
- **M62.C** Run contrast, alt text, focus and performance diagnostics. Require manual keyboard checks alongside automated findings.
