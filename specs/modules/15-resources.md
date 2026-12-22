# M15 · Staff and resources

**[P3 · Business operations](../../ROADMAP.md)  /  Services**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M15.A

A scheduler assigns a qualified employee and a room to an offering at one location.

Requires [M14.A](./14-catalog.md) · [M49.A](./49-integrations.md). Shared logic uses [E05 Scheduling](../engines/README.md#e05-scheduling) · [E14 Localization](../engines/README.md#e14-localization) · [E12 Integration](../engines/README.md#e12-integration).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Resource(kind:enum, name:str, capacity:int, location:@Location, enabled:bool)`
- `Staff(resource:@Resource U, user?:@User, publicBio?:str)`
- `Qualification(resource:@Resource, offering:@Offering, U(resource,offering))`
- `Requirement(offering:@Offering, kind:str, units:int)`
- `Shift(resource:@Resource, zone:zone, rule:json, effective:date)`
- `Block(resource:@Resource, start:ts, end:ts, sourceKey:str, U(resource,sourceKey))`

## Rules and state changes

Distinguish staff profile from login. Enforce positive capacities, location and qualifications. Expand shifts in local time then subtract holidays, breaks and imported busy intervals. Maintain stable external occurrence IDs. Never cancel existing visits silently on roster changes.

## Interaction

Use a week calendar plus list view. Preview effective hours and missing resource types. Expose only opted-in profile data to visitors. Explain stale calendar sync and conflicting appointments to staff.

## Boundary

- Required ability  `resources.schedule`
- [Operation](../api/README.md)  `PUT /resources/{id}/shifts {zone,rules,blocks} → {version,conflicts}`
- [Event](../api/events.md)  `roster.changed.v1(resourceId,version)`
- Scheduling reads eligible resources and intervals. M17 locks their calendars before allocation.

## Acceptance evidence

Also run [the M15 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M15-1** The qualified employee and only matching room overlap for exactly two hours.
- **M15-2** A person at another location cannot satisfy the requirement.
- **M15-3** A holiday removes future availability without deleting appointments.

## Further increments

- **M15.B** Add rooms, chairs, shared equipment and group capacities. A full room prevents another allocation despite free staff.
- **M15.C** Sync supported Google and Outlook calendars. A duplicate busy occurrence blocks once and a deleted occurrence releases only its own block.
