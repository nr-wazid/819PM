# M44 · Brand management

**[P2 · Website platform](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M44.A

An owner changes one brand token and previews all affected public components.

Requires [M04.A](./04-media.md). Shared logic uses [E01 Component](../engines/README.md#e01-component) · [E15 Storage](../engines/README.md#e15-storage).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `BrandRevision(parent?:@BrandRevision, tokens:json, logo?:@AssetVersion, state:enum)`
- `FontFace(family:str, weight:int, source:@AssetVersion, rightsRef:str)`
- `Icon(key:str U, asset:@AssetVersion)`

## Rules and state changes

Validate typed token values, reject reference cycles and restrict uploaded fonts to reviewed assets with recorded use rights. Resolve semantic tokens first, component overrides second. Freeze the resolved token set in each release. Keep operational UI tokens independent.

## Interaction

Show logo, icon and font selection, contrast pairs and a preview of headings, actions and body text in context. Flag an inaccessible combination and link to its source. Reset one override without clearing the rest.

## Boundary

- Required ability  `brand.edit`
- [Operation](../api/README.md)  `POST /brand/revisions {parent,tokens,logo} → {revisionId,issues}`
- [Event](../api/events.md)  `brand.revised.v1(revisionId)`
- The renderer reads resolved, versioned tokens. M01 publishes them with dependent pages.

## Acceptance evidence

Also run [the M44 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M44-1** Changing the accent updates inherited buttons while preserving an explicit override.
- **M44-2** Reject a circular alias with the complete chain.
- **M44-3** A missing font falls back safely and is flagged before release.

## Further increments

- **M44.B** Load an approved font family with weights and icons. Disabled or unlicensed assets cannot be published.
- **M44.C** Restore an old brand with M01. The public pages and logo revert together while the admin stays unchanged.
