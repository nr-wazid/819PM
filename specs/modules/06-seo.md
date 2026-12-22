# M06 · SEO

**[P2 · Website platform](../../ROADMAP.md)  /  Website**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M06.A

An editor publishes metadata and receives a sitemap containing only reachable public URLs.

Requires [M01.A](./01-website.md) · [M13.A](./13-business-profile.md) · [M62.A](./62-site-admin.md). Shared logic uses [E14 Localization](../engines/README.md#e14-localization) · [E05 Scheduling](../engines/README.md#e05-scheduling).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Meta(subject:str, locale:locale, title:str, description:str, canonical?:str, socialImage?:@AssetVersion, indexable:bool, schema:json, U(subject,locale))`
- `Scan(release:@Release, url:str, checkedAt:ts, result:str, I(release,result))`

## Rules and state changes

Build titles, social previews, local business structured data, canonical URLs, alternate languages, sitemap and robots policy from a candidate release. Exclude private, preview, redirected and expired paths. Validate branch details against the public profile. Limit link checking to approved destinations.

## Interaction

Show search and link previews, override inheritance and issues grouped by source page with direct edit links. Distinguish an unreachable external service from a confirmed broken destination.

## Boundary

- Required ability  `seo.edit`
- [Operation](../api/README.md)  `PUT /seo/{subject}/{locale} {title,description,canonical?,indexable,schema} → {issues}`
- [Event](../api/events.md)  `seo.scanned.v1(releaseId,scanId)`
- M01 assembles publication artifacts synchronously. Background scans annotate a specific release.

## Acceptance evidence

Also run [the M06 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M06-1** A published branch page includes matching local schema, alternates and one canonical sitemap entry.
- **M06-2** A private page and redirect do not appear in the sitemap.
- **M06-3** A slow scan of a retired release cannot replace current diagnostics.

## Further increments

- **M06.B** Scan internal links and bounded external references. A dead target lists every referring page.
- **M06.C** Add social image and search integration previews. Revoking a provider keeps local diagnostics working.
