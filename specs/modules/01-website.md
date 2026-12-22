# M01 · Website engine

**[P2 · Website platform](../../ROADMAP.md)  /  Website**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M01.A

An editor publishes one real page and restores its previous revision without redeploying.

Requires [M02.A](./02-studio.md) · [M05.A](./05-navigation.md) · [M55.A](./55-jobs.md). Shared logic uses [E01 Component](../engines/README.md#e01-component) · [E05 Scheduling](../engines/README.md#e05-scheduling) · [E08 Event](../engines/README.md#e08-event) · [E14 Localization](../engines/README.md#e14-localization).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Page(key:str U, access:enum, layoutKey:str)`
- `Release(base?:@Release, manifest:str, digest:str, state:enum, effectiveAt:ts)`
- `Route(release:@Release, locale:locale, path:str, kind:enum, targetKey:str, U(release,locale,path))`
- `LiveSite(singleton:bool PK, release:@Release, generation:int)`
- `Dependency(release:@Release, sourceKey:str, consumer:str, I(sourceKey,release))`

## Rules and state changes

Build a complete immutable candidate from the live manifest and selected draft changes. Resolve layouts, nested and collection paths, assets, redirects and localized metadata. Reject loops, reserved paths and missing dependencies. Promote by expected generation only after every artifact is ready. Keep previews private. Check access before serving protected pages.

## Interaction

Show a release diff with dependent changes, visitor preview, progress, last live version and rollback target. Separate failed preparation from an active release. Support custom error and missing-page layouts.

## Boundary

- Required ability  `site.publish`
- [Operation](../api/README.md)  `POST /site/releases {baseGeneration,revisionIds,effectiveAt?} → {releaseId,state}`
- [Event](../api/events.md)  `site.published.v1(releaseId,generation)`
- Refresh M06 and M07 from the same manifest. Dynamic slots, forms and availability use fresh APIs.

## Acceptance evidence

Also run [the M01 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M01-1** Two releases and a rollback give the expected public page while the latest draft survives.
- **M01-2** A failed asset render or stale base leaves the old site intact.
- **M01-3** Parallel readers during promotion see complete old or new layouts only.

## Further increments

- **M01.B** Schedule publishing, unpublishing and expiration for single pages and whole sites. A missed job rechecks its base.
- **M01.C** Add localized dynamic routes, canonical redirects, password access, custom errors and dependency-driven refresh. An unauthenticated request cannot use a warmed protected page.
