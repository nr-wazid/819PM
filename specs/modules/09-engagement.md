# M09 · Engagement

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Engagement**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M09.A

An owner schedules a targeted promotion from admin without opening Studio or editing a page.

Requires [M01.A](./01-website.md) · [M10.A](./10-forms.md) · [M43.A](./43-tracking.md) · [M52.A](./52-privacy.md). Shared logic uses [E01 Component](../engines/README.md#e01-component) · [E04 Rules](../engines/README.md#e04-rules) · [E05 Scheduling](../engines/README.md#e05-scheduling) · [E07 Audience](../engines/README.md#e07-audience).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Placement(kind:enum, slot:str, priority:int, groupKey:str, state:enum)`
- `Creative(placement:@Placement, design:@DesignRevision, trigger:json, audience:json, schedule:json, caps:json, action:json)`
- `Exposure(creative:@Creative, scopeKey:str, window:str, shown:int, dismissedAt?:ts, U(creative,scopeKey,window))`

## Rules and state changes

Draft, preview, schedule, activate, pause, expire and archive. Check local window, page, device, referring source and consent before a trigger fires. Rank by priority then ID. Allow one modal at a time. Reserve frequency atomically and count visibility only after display. Skip persistent-identity rules without permission.

## Interaction

Preview banners, inline ads, modals, fullscreen, slide-ins, sidebar, floating and sticky mobile actions. Explain why an item did not show. Supply close, Escape, focus restoration, reduced motion and safe spacing. Preview records no impressions.

## Boundary

- Required ability  `engagement.manage`
- [Operation](../api/README.md)  `POST /placements/{id}/schedule {creativeId,window,zone} → {state}`
- [Event](../api/events.md)  `placement.shown.v1(creativeId,exposureId)`
- Route actions to form, booking, tracked link, phone, dismiss or M22 offer. M41 counts permitted interactions.

## Acceptance evidence

Also run [the M09 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M09-1** A weekend mobile banner appears on the targeted landing page only and stops at local end time.
- **M09-2** Two eligible popups yield one winner. Dismissal survives navigation for its permitted window.
- **M09-3** Pausing a creative prevents a pending delayed trigger from displaying.

## Further increments

- **M09.B** Add load, delay, scroll, inactivity, click and exit triggers, UTM rules, cooldowns and session or visitor caps. A hidden tab cannot count as a view.
- **M09.C** Bind widgets, real review statistics, countdowns and experiment variants. Missing offers or expired timers cannot claim a discount.
