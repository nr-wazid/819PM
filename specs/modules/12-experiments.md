# M12 · Experimentation

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Engagement**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M12.A

An editor compares two page variants using stable assignment and a predefined conversion.

Requires [M09.A](./09-engagement.md) · [M21.A](./21-funnels.md) · [M52.A](./52-privacy.md). Shared logic uses [E04 Rules](../engines/README.md#e04-rules) · [E07 Audience](../engines/README.md#e07-audience) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Experiment(target:str, weights:json, goal:str, start:ts, end:ts, state:enum, exclusionGroup:str)`
- `Assignment(experiment:@Experiment, subjectKey:str, variant:str, exposedAt?:ts, U(experiment,subjectKey))`
- `Conversion(assignment:@Assignment, factKey:str, U(assignment,factKey))`

## Rules and state changes

Validate published variants and 10,000 total basis points. Pin eligible, consented participants to a deterministic bucket per experiment. Record actual exposure separately from assignment. Count a converting subject once per defined goal and window after exposure. Freeze weights after start. Default to control when ineligible.

## Interaction

Preview desktop and mobile variants, exclusion group and allocation. Compare exposed counts and rates with sample sizes and an insufficient-data state. Ending a test requires choosing a reviewed release or restoring control.

## Boundary

- Required ability  `experiments.launch`
- [Operation](../api/README.md)  `POST /experiments/{id}/start {weights,goal,window} → {state}`
- [Event](../api/events.md)  `experiment.exposed.v1(assignmentId,variant)`
- Resolve outside shared HTML cache. M41 reads permitted facts from M09, M10 or M17.

## Acceptance evidence

Also run [the M12 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M12-1** A returning participant sees the same variant and one conversion across refreshes.
- **M12-2** Invalid weights or unpublished content block activation.
- **M12-3** Withdrawing consent stops further measurement and does not affect access to the underlying service.

## Further increments

- **M12.B** Add headlines, forms and offer experiments. Concurrent tests in an exclusion group never double-assign.
- **M12.C** Compare attribution windows and render confidence or uncertainty using a reviewed method. No automatic winner from a tiny sample.
