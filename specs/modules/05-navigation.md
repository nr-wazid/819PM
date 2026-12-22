# M05 · Navigation

**[P2 · Website platform](../../ROADMAP.md)  /  Website**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M05.A

An editor orders a bilingual menu and previews a keyboard-operable mobile version.

Requires [M08.A](./08-localization.md) · [M51.A](./51-authorization.md). Shared logic uses [E01 Component](../engines/README.md#e01-component) · [E14 Localization](../engines/README.md#e14-localization).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Menu(key:str, locale:locale, U(key,locale))`
- `MenuRevision(menu:@Menu, layout:enum, tree:json)`
- `MenuTarget(revision:@MenuRevision, node:str, subject:str, U(revision,node))`

## Rules and state changes

Use a stable page or collection subject for internal links and validated destinations for external links. Reject cycles, duplicate IDs, more than three nesting levels by default and inaccessible actions. A draft can identify an unresolved target. Publication cannot include it.

## Interaction

Show reorder buttons alongside dragging, submenus, mega menu columns and mobile preview. Escape closes the current level and restores focus. Mark current page by resolved destination. Explain missing translations inline.

## Boundary

- Required ability  `navigation.edit`
- [Operation](../api/README.md)  `POST /menus/{id}/revisions {tree,layout} → {revisionId,unresolved}`
- [Event](../api/events.md)  `menu.revised.v1(menuId,revisionId)`
- Resolve against M01 candidate routes and M08 locale paths at publish time.

## Acceptance evidence

Also run [the M05 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M05-1** Reorder three items, reload and traverse the mobile menu using keys.
- **M05-2** Dragging a parent below its child leaves the saved tree intact.
- **M05-3** A missing locale target blocks only the affected release until fixed.

## Further increments

- **M05.B** Render dropdowns, mega menus and a compact drawer from one revision. All destinations remain accessible without hover.
- **M05.C** Rename a linked page in M01. Header and footer resolve its new path in the same release.
