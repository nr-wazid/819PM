# M20 · Campaigns

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Marketing**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M20.A

An owner schedules a landing page and tracked offer with a goal, audience and budget.

Requires [M43.A](./43-tracking.md) · [M21.A](./21-funnels.md) · [M22.A](./22-promotions.md) · [M16.A](./16-crm.md). Shared logic uses [E07 Audience](../engines/README.md#e07-audience) · [E05 Scheduling](../engines/README.md#e05-scheduling) · [E08 Event](../engines/README.md#e08-event) · [E09 Template](../engines/README.md#e09-template).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Campaign(name:str, objective:str, starts:ts, ends:ts, zone:zone, budget:minor, currency:ccy, status:enum)`
- `Plan(campaign:@Campaign, version:int, audience:json, assets:json, channels:json, goal:json, U(campaign,version))`
- `Expense(campaign:@Campaign, amount:minor, reference:str, U(campaign,reference))`
- `Recipient(plan:@Plan, destinationKey:str, channel:str, state:enum, U(plan,destinationKey,channel))`

## Rules and state changes

Validate referenced releases, channels and dates before scheduling. Freeze the active plan. Materialize a deduplicated eligible audience at execution, rechecking suppression and pause at dispatch. Track spend separately from budget. A pause halts new effects and preserves sent history.

## Interaction

Use a marketing calendar, objective checklist, audience count with exclusions, asset preview, schedule in business time and budget versus spend. Separate estimated, queued, delivered and converted counts. Show unknown when analytics are unavailable.

## Boundary

- Required ability  `campaigns.launch`
- [Operation](../api/README.md)  `POST /campaigns/{id}/schedule {planVersion,start,end} → {runId,status}`
- [Event](../api/events.md)  `campaign.started.v1(campaignId,planId)`
- Link M43 and M22 to the plan. Dispatch via M23–M25. M41 owns attribution and reporting.

## Acceptance evidence

Also run [the M20 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M20-1** An owned-page promotion starts and ends on schedule without a messaging account.
- **M20-2** A removed landing page blocks activation with its identifier.
- **M20-3** A paused campaign restarted after a worker crash does not resend completed recipients.

## Further increments

- **M20.B** Add segmented email, SMS, WhatsApp and social calendars with per-channel outcomes. A post-snapshot unsubscribe is respected.
- **M20.C** Record actual expenses and approved ad integration data. Show cost per lead and return only with valid denominators and matching currency.
- **M20.D** Support optional public competitor link notes and permitted provider change notices. A failed source displays unknown with last observation.
