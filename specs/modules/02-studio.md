# M02 · Studio

**[P2 · Website platform](../../ROADMAP.md)  /  Website**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M02.A

An owner edits, reorders and saves a responsive section, then reopens the same design.

Requires [M03.A](./03-cms.md) · [M44.A](./44-brand.md). Shared logic uses [E01 Component](../engines/README.md#e01-component) · [E02 Schema](../engines/README.md#e02-schema) · [E09 Template](../engines/README.md#e09-template).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Design(pageKey:str, locale:locale, head?:@DesignRevision, U(pageKey,locale))`
- `DesignRevision(design:@Design, base?:@DesignRevision, schemaVersion:int, tree:json, author:@User)`
- `Binding(revision:@DesignRevision, node:str, fieldId:str, sourceKey:str, I(sourceKey,fieldId))`

## Rules and state changes

Use a platform-owned tree. Round-trip Puck input through a versioned adapter. Validate allowed child slots, stable IDs, bindings and responsive token types server-side. Save with a base revision. Autosave creates recoverable drafts. Undo groups one gesture. Never overwrite a competing head.

## Interaction

Business mode offers sections, copy and presets. Advanced mode exposes nested grid and flex, breakpoints, animations, conditions, reusable components and scoped styles. Provide keyboard move, outline, inspector, save status, revision diff and viewport preview. Preserve selection after rejection.

## Boundary

- Required ability  `studio.edit`
- [Operation](../api/README.md)  `POST /designs/{id}/revisions {base,tree} → {revisionId,issues}`
- [Event](../api/events.md)  `design.saved.v1(designId,revisionId)`
- M01 renders a validated snapshot. Actions reference registered contracts and cannot execute arbitrary editor strings.

## Acceptance evidence

Also run [the M02 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M02-1** Move a card by keyboard, undo, redo and reload. IDs and breakpoint overrides persist.
- **M02-2** A second tab saves from an old base and receives a recoverable conflict.
- **M02-3** A missing field shows its exact node and blocks release.

## Further increments

- **M02.B** Bind a nested repeating list and share a section. Mobile overrides leave desktop layout unchanged and edits show all affected pages.
- **M02.C** Add restricted developer components, scoped CSS and isolated script slots with M62. Preview and live rendering match while editor controls stay isolated.
