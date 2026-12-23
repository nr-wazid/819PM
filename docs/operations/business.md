# Business profile, locations, hours, departments and contacts (M13.A/B)

`business.edit` is an owner bootstrap ability (the owner role now has 27 explicit rules; delegated roles may be granted `business.edit` through `POST /api/v1/roles`).

## Business profile and locations

- `GET /api/v1/business` (session + `business.edit` at `installation`) returns `{business, locations}`. `PUT /api/v1/business` body `{name, locale, currency, contact}` creates/updates the singleton business profile. `locale` is a BCP-47-like tag, `currency` is a 3-letter uppercase code, `contact` accepts optional public channels `{email, phone, website}`. Audit `business.updated` stores only name/locale/currency/channel count; contact channel values never enter audit.
- `POST /api/v1/locations` body `{name, address, zone}` requires `business.edit` and a valid IANA time zone. `address` is structured `{line1, line2?, city, region?, postalCode?, country?, directions?}`. The location starts active with `hoursVersion: 0`; audit `location.created` records only identifiers/zone/active, never address text.
- `PUT /api/v1/locations/{id}` updates `name`, `address` or `active` (archive/re-enable). Archiving keeps all rows, hourly history and exceptions readable; public business listing excludes archived locations while direct public hours reads remain available for historical reference. Missing locations return `404 LOCATION_NOT_FOUND`.

## Weekly hours, exceptions and validation

- `GET /api/v1/locations/{id}/hours` returns `{location, zone, version, week, exceptions}` for the editor. `week` always has seven weekday entries (`0` Sunday … `6` Saturday), each with zero or more `HH:MM` intervals; `exceptions` are date-specific `{day: YYYY-MM-DD, intervals}` entries.
- `PUT /api/v1/locations/{id}/hours` body `{week, exceptions, zone}` validates and atomically replaces the location's weekly hours and exceptions, updates its zone, increments `hoursVersion` and returns `{version, conflicts}`. Future confirmed appointments whose local interval is no longer covered by effective weekly/exception hours (including overnight projections and closures) remain confirmed and are returned as `{kind:"booking_outside_hours", reference: bookingId}`; each receives booking history `hours_conflict` for staff review and an audit `hours.conflicts_flagged`. Availability immediately reflects the closure; reopening restores slots while history stays. Every save appends audit `hours.changed` (location id, version, counts, zoneChanged, conflictCount) and outbox `hours.changed` `{locationId, version}` with the request trace. `/admin/business` displays flagged references.
- Validation: `week` must contain weekdays 0–6 exactly once; times must be 24-hour `HH:MM`; interval start and end must differ; overlapping intervals are rejected with `400 INVALID_REQUEST` after splitting overnight intervals across dates, including weekly wrap-around; duplicate exception dates or overlapping exception intervals are rejected; dates must be real calendar dates; the zone must be a valid IANA time zone. A rejected save leaves saved hours, `hoursVersion` and outbox unchanged.
- Overnight intervals (`end < start`, e.g. `22:00–02:00`) represent evening-to-early-morning hours: the evening part belongs to the start date (`22:00–24:00`) and the tail belongs to the next local date (`00:00–02:00`).
- Date exceptions replace that date's hours entirely (including closure when `intervals` is empty); they do not affect other dates or other locations. A date with no exception uses its weekday rule plus any overnight tail from the previous local date's rule.

## Public read-only projections and preview

- `GET /api/v1/public/business` (no auth) returns the public business `{name, locale, currency, contact}` (or null) and active locations with public address/directions/zone.
- `GET /api/v1/public/locations/{id}/hours?from=YYYY-MM-DD&days=1..31` returns `{location, version, zone, configured, days:[{date, weekday, exceptionApplied, closure, intervals}]}`. Overnight intervals are split across local dates; closure flags an exception with no intervals; `configured` is false until any hours/exceptions are saved.
- `GET /api/v1/public/locations/{id}/preview?date=YYYY-MM-DD&time=HH:MM` (date/time optional; defaults to current local date/time in the location zone) returns `{locationId, date, time, zone, status, reason, intervals, exceptionApplied}` where:
  - `status: "open"` with reason `within_hours` when the local time is inside an effective interval;
  - `status: "closed"` with reason `outside_hours`, `exception_closure` (empty exception), or `day_closed` (configured location with no intervals that day);
  - `status: "not_configured"` with reason `hours_not_configured` when the location has never had hours saved.
- Admin page `/admin/business` (linked from `/account`) edits the business profile, creates/archives locations, edits weekly hours with copy-day, adds date exceptions, and runs public previews; `/business` shows the public profile, address/directions/contact channels and seven-day published hours.

## Departments and scoped contact overrides (M13.B)

- **Contact channel precedence:** business `contact` is the base; each location may store a partial contact override `contact` (`{email?, phone?, website?}`) and each department may store another. Effective contact resolves channel-by-channel with precedence **department > location > business**, falling back for any channel not overridden (shared `resolveContact` in `@sbp/core`). Sending `contact: {}` clears a scope's overrides; omitting `contact` leaves existing overrides unchanged.
- `POST /api/v1/locations` and `PUT /api/v1/locations/{id}` accept optional `contact` overrides using the same validated channel schema (invalid email/phone/website → `400 INVALID_REQUEST`). Location responses include both raw `contact` and resolved `effectiveContact`. `GET/PUT /api/v1/business` locations also expose both fields.
- **Departments API** (requires session + `business.edit` at `installation`):
  - `GET /api/v1/locations/{id}/departments` returns `{location, departments}` where each department has `{id, locationId, name, contact, effectiveContact, createdAt, updatedAt, revision}`. Works for archived locations so historical records stay readable (`location.active: false`).
  - `POST /api/v1/locations/{id}/departments` body `{name, contact?}` creates a department (name trimmed, unique per location). Duplicate name returns `409 DEPARTMENT_NAME_CONFLICT`; missing location `404 LOCATION_NOT_FOUND`; archived location `409 LOCATION_ARCHIVED`.
  - `PUT /api/v1/departments/{id}` body `{name?, contact?}` updates the name and/or replaces the override (`contact: {}` clears it). Returns `404 DEPARTMENT_NOT_FOUND` when missing, `409 DEPARTMENT_NAME_CONFLICT` on collision, `409 LOCATION_ARCHIVED` when its location is archived.
- **Audit privacy:** `department.created` and `department.updated` audit rows store only ids, `fieldsChanged`, `channelCount` and `revision` (never email/phone/website values or address text); `location.updated` lists `contact` in `fieldsChanged` without values.
- **Public projection:** `GET /api/v1/public/business` exposes only active locations with their `effectiveContact` and active department list (`{id, name, effectiveContact}`). Archived branches are excluded from the public listing, while `GET /api/v1/public/locations/{id}/hours` remains readable for history with `active: false` and its resolved contact.
- `/admin/business` shows location effective contact, an override form, department list/create/edit controls (disabled while archived with an explanation), and `/business` displays effective location and department contacts.

## Limits

Appointment conflict detection (M17/M13.C), bound CMS section updates, department deletion (departments are never hard-deleted; archived branches retain history) and Playwright browser interaction evidence remain open. The hours editor currently uses `HH:MM-HH:MM` text intervals per day rather than a visual time picker.
