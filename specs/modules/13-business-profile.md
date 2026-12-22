# M13 · Business profile

**[P2 · Website platform](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M13.A

An owner records a branch and its hours once, with an accurate open or closed preview.

Requires [M51.A](./51-authorization.md) · [M53.A](./53-security.md). Shared logic uses [E14 Localization](../engines/README.md#e14-localization) · [E05 Scheduling](../engines/README.md#e05-scheduling).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Business(singleton:bool PK, name:str, locale:locale, currency:ccy, contact:json)`
- `Location(name:str, address:json, zone:zone, active:bool)`
- `Department(location:@Location, name:str, U(location,name))`
- `Hours(location:@Location, weekday:int, start:time, end:time)`
- `Exception(location:@Location, day:date, intervals:json, U(location,day))`

## Rules and state changes

Require a named time zone. Split overnight hours across local dates. Reject overlapping intervals. A date exception replaces the weekly rule, including an empty closure. Archive referenced locations. Preserve existing appointments and flag conflicts for review.

## Interaction

Edit a week with copy-day, holiday override and public preview. Changing a time zone previews upcoming impacts. Explain closed versus not configured. Provide address, directions and contact channels per location.

## Boundary

- Required ability  `business.edit`
- [Operation](../api/README.md)  `PUT /locations/{id}/hours {week,exceptions,zone} → {version,conflicts}`
- [Event](../api/events.md)  `hours.changed.v1(locationId,version)`
- Expose read-only public hours and scheduling projections. Update bound sections automatically.

## Acceptance evidence

Also run [the M13 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M13-1** A holiday overrides Monday's hours at that branch alone.
- **M13-2** Reject 09–12 and 11–13 together without changing saved hours.
- **M13-3** A midnight crossover renders correctly on both dates after reload.

## Further increments

- **M13.B** Add departments and scoped contact overrides. An archived branch leaves historical records readable.
- **M13.C** Wire M17 conflict review. A closure removes future slots but leaves a paid appointment for staff resolution.
