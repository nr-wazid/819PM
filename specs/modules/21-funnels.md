# M21 · Funnels

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Marketing**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M21.A

A manager follows a landing-page visit through an enquiry to a confirmed booking.

Requires [M43.A](./43-tracking.md) · [M10.A](./10-forms.md) · [M17.A](./17-booking.md). Shared logic uses [E04 Rules](../engines/README.md#e04-rules) · [E08 Event](../engines/README.md#e08-event) · [E05 Scheduling](../engines/README.md#e05-scheduling).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `FunnelVersion(key:str, version:int, steps:json, goal:str, inactivityMin:int, U(key,version))`
- `Journey(version:@FunnelVersion, correlation:str, state:enum, lastAt:ts, U(version,correlation))`
- `StepFact(journey:@Journey, step:str, sourceKey:str, at:ts, U(journey,sourceKey))`

## Rules and state changes

Validate reachability and a finite completion path. Pin a version for the journey. Advance on verified facts only. Distinguish revisits, skipped optional steps, timeouts and confirmed conversion. A late fact can correct abandonment. Never infer identity across devices.

## Interaction

Connect pages, interactive forms, booking and confirmation in a graph or an ordered list. Highlight broken transitions. Report entry, completion and drop-off per step with denominator, window and privacy coverage.

## Boundary

- Required ability  `funnels.publish`
- [Operation](../api/README.md)  `POST /funnels/{key}/versions {steps,goal,inactivityMin} → {versionId}`
- [Event](../api/events.md)  `funnel.abandoned.v1(journeyId,versionId)`
- Consume M10 and M17 facts. M40 may act only after checking eligibility again.

## Acceptance evidence

Also run [the M21 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M21-1** A verified enquiry and booking complete the same permitted journey.
- **M21-2** Reloading a confirmation page alone cannot convert it.
- **M21-3** A late confirmation cancels pending abandonment follow-up.

## Further increments

- **M21.B** Support quiz branches and alternative landing paths. A draft dead end cannot activate.
- **M21.C** Add consented abandoned-booking recovery. No message goes out after a completed booking or withdrawal.
