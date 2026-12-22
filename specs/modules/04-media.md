# M04 · Media

**[P2 · Website platform](../../ROADMAP.md)  /  Website**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M04.A

A designer uploads a real image, sees a processed thumbnail and reuses the same asset.

Requires [M53.A](./53-security.md) · [M55.A](./55-jobs.md). Shared logic uses [E15 Storage](../engines/README.md#e15-storage) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Asset(folder?:@Folder, kind:str, title:str, alt:str, tags:json, current?:@AssetVersion, state:enum)`
- `Folder(parent?:@Folder, name:str)`
- `AssetVersion(asset:@Asset, blob:@Blob, digest:str, focus:json, crop:json, I(digest))`
- `Variant(version:@AssetVersion, recipe:str, blob:@Blob, U(version,recipe))`
- `AssetUsage(version:@AssetVersion, consumer:str, U(version,consumer))`

## Rules and state changes

Reserve quota before upload. Quarantine, validate and process asynchronously. Publish only clean outputs. Match duplicates within a visibility class. Replacing creates a version. Live releases pin the old one. Block removal while a live, draft or retained rollback reference exists.

## Interaction

Support drag and drop, bulk progress, filters and retry per file. Show dimensions, alt text, focal crop and where used before replacement. Separate decorative images from missing descriptions. Private customer files belong in M38.

## Boundary

- Required ability  `media.write`
- [Operation](../api/README.md)  `POST /assets/{id}/finalize {uploadId,alt,focus} → {versionId,state}`
- [Event](../api/events.md)  `media.ready.v1(assetId,versionId)`
- Storage verifies the object. A worker generates deterministic variants and records their sizes.

## Acceptance evidence

Also run [the M04 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M04-1** Upload an image, reopen it and fetch the recorded thumbnail from storage.
- **M04-2** An oversized or mismatched file never becomes selectable.
- **M04-3** Restart an interrupted transform. One ready variant exists for the recipe.

## Further increments

- **M04.B** Add folders, tags, bulk upload, video and file handling. Retry one failed file without duplicating successful peers.
- **M04.C** Add crop, resize, compression and responsive WebP. Replacing a five-page asset lists all five uses, and rollback retrieves the old bytes.
