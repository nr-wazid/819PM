# M07 · Search

**[P2 · Website platform](../../ROADMAP.md)  /  Website**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M07.A

Visitors can find a published article while staff can separately find permitted admin destinations.

Requires [M01.A](./01-website.md) · [M51.A](./51-authorization.md) · [M52.A](./52-privacy.md) · [M55.A](./55-jobs.md). Shared logic uses [E10 Search](../engines/README.md#e10-search) · [E13 Permission](../engines/README.md#e13-permission) · [E14 Localization](../engines/README.md#e14-localization).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `SearchRow(audience:str, subject:str, locale:locale, generation:int, projection:json, U(audience,subject,locale,generation))`
- `SearchMetric(day:date, termKey:str, results:int, clicks:int, scope:str)`

## Rules and state changes

Build separate public and staff projections. Check current publication, visibility and entitlements before returning rows, counts, highlights or suggestions. Use deterministic rank and ID tie-breaks. Drop stale hits and backfill the page. Exclude sensitive raw queries from persistence.

## Interaction

Show scoped filters, clear action, highlighted accessible snippets and zero-result alternatives. Admin command search includes enabled destinations. Explain delayed indexing after an edit.

## Boundary

- Required ability  `search.query`
- [Operation](../api/README.md)  `GET /search?q&locale&scope&cursor → {items,next}`
- [Event](../api/events.md)  `search.indexed.v1(subject,generation)`
- Native search first. Consume publication, archive and permission changes. Report allowed aggregate outcomes to M41.

## Acceptance evidence

Also run [the M07 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M07-1** A published title produces the expected locale result. A draft does not.
- **M07-2** Remove access while an external index is stale. No title, count or suggestion leaks.
- **M07-3** Swap a rebuilt index and replay updates without duplicating hits.

## Further increments

- **M07.B** Index services, scoped contacts and permitted document metadata. A portal search never expands into staff search.
- **M07.C** Compare native, Meilisearch and Typesense for visibility, paging, deletion and reindex. Count opt-in zero results without recording personal terms.
