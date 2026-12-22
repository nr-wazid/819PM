# M41 · Analytics

**[P6 · Automation and analytics](../../ROADMAP.md)  /  Analytics**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M41.A

An owner can trace a conversion rate back to the accepted events and time window that produced it.

Requires [M43.A](./43-tracking.md) · [M20.A](./20-campaigns.md) · [M17.A](./17-booking.md) · [M36.A](./36-payments.md) · [M52.A](./52-privacy.md). Shared logic uses [E08 Event](../engines/README.md#e08-event) · [E14 Localization](../engines/README.md#e14-localization) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Fact(eventKey:str U, kind:str, occurred:ts, dimensions:json, visitKey?:str, value?:minor, currency?:ccy, I(kind,occurred))`
- `Aggregate(metric:str, day:date, dimensionsKey:str, definition:int, count:int, sum:decimal, U(metric,day,dimensionsKey,definition))`
- `Watermark(stream:str U, cursor:str, computedAt:ts)`

## Rules and state changes

Separate optional visitor facts from authorized operational totals. Deduplicate at ingestion, assign local reporting day and keep event time. Recompute affected windows for refunds, late arrivals, corrections and deletions. Use the shared metric dictionary. Never silently pool currencies or change denominators.

## Interaction

Show date range, zone, filters, formula, data coverage, last processed time and an accessible table under each chart. Explain unavailable metrics. Enforce row and field scopes equally on drill-down and CSV.

## Boundary

- Required ability  `analytics.read`
- [Operation](../api/README.md)  `GET /reports/{metric}?from&to&zone&group → {series,definition,watermark,coverage}`
- [Event](../api/events.md)  `report.rebuilt.v1(metric,definition)`
- Consume business events and permitted tracking facts. Keep raw client events outside billing and CRM state.

## Acceptance evidence

Also run [the M41 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M41-1** Two eligible sessions and one verified conversion show 50 percent with counts.
- **M41-2** Zero eligible sessions show no rate and a reason.
- **M41-3** Replay facts and add a late refund. Rebuilding agrees with incremental totals.

## Further increments

- **M41.B** Add website, search, forms, popups, funnels, campaigns, booking, CRM, revenue, staff and retention reports. Reconcile each against the fixture ledger.
- **M41.C** Add saved reports, comparisons and CSV. Changing branch access also changes a saved report's results.
