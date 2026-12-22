# M03 · CMS

**[P2 · Website platform](../../ROADMAP.md)  /  Website**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M03.A

An editor defines a Treatments collection and creates a validated draft without a database migration.

Requires [M08.A](./08-localization.md) · [M04.A](./04-media.md). Shared logic uses [E02 Schema](../engines/README.md#e02-schema) · [E14 Localization](../engines/README.md#e14-localization) · [E15 Storage](../engines/README.md#e15-storage).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Collection(key:str U, activeSchema?:@Schema)`
- `Schema(collection:@Collection, number:int, fields:json, U(collection,number))`
- `Entry(collection:@Collection, head?:@EntryRevision)`
- `EntryRevision(entry:@Entry, schema:@Schema, locale:locale, data:json, status:enum, I(entry,locale))`
- `Relation(source:@EntryRevision, field:str, targetKey:str, position:int)`
- `UniqueValue(collection:@Collection, field:str, scope:str, value:str, owner:@Entry, U(collection,field,scope,value))`

## Rules and state changes

Field IDs survive renames. Type-check values, required fields, unique claims and permitted references on write. Validate cardinality and block removal of a bound field. Changes of type require a dry run, migration, comparison and explicit promotion. Expose only declared public fields of a published revision.

## Interaction

Use a collection editor, list filters, cursor paging, draft history, change diff and field-level errors. Show affected pages and reject rows individually in import preview. Blog is a collection preset.

## Boundary

- Required ability  `cms.write`
- [Operation](../api/README.md)  `POST /collections/{key}/entries {schemaId,locale,values} → {entryId,revisionId}`
- [Event](../api/events.md)  `cms.revised.v1(entryId,revisionId)`
- Bind Studio by stable field ID. Publish, index and fire configured webhooks only for the authorized projection.

## Acceptance evidence

Also run [the M03 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M03-1** Create two treatments, filter one by a typed price and reopen its draft.
- **M03-2** Concurrent equal unique slugs yield one claim.
- **M03-3** Renaming a field preserves a binding, and deleting it lists affected consumers.

## Further increments

- **M03.B** Add rich text, media, repeaters, relations, custom business fields and computed values. Denied fields remain excluded from queries and derived output.
- **M03.C** Round-trip CSV and JSON with an import report. A failed migration leaves the old schema readable.
- **M03.D** Publish localized dynamic pages and schedule expiration. A removal clears routes, search and bindings coherently.
