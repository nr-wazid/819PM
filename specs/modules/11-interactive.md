# M11 · Interactive content

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Engagement**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M11.A

A consultant offers a versioned questionnaire with an explainable result and optional follow-up.

Requires [M10.A](./10-forms.md). Shared logic uses [E03 Form](../engines/README.md#e03-form) · [E04 Rules](../engines/README.md#e04-rules) · [E02 Schema](../engines/README.md#e02-schema).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Instrument(kind:enum, form:@FormVersion, rules:json, outputs:json, scale?:int)`
- `Result(instrument:@Instrument, submission?:@Submission, band:str, score?:decimal, reasons:json, U(instrument,submission))`

## Rules and state changes

Use typed expressions, explicit ordering, decimal precision and documented rounding. Validate units, missing inputs and zero denominators. Keep anonymous previews transient. Save only permitted results on submission. Label estimates and screening outcomes as indicative. Route uncertainty to a human.

## Interaction

Preview question branches, test boundary values and show an explanation, assumptions, next step and restart. Keep results usable without giving marketing consent. Provide a textual alternative to score graphics.

## Boundary

- Required ability  `interactive.evaluate`
- [Operation](../api/README.md)  `POST /instruments/{id}/evaluate {version,answers} → {band,score?,reasons}`
- [Event](../api/events.md)  `assessment.saved.v1(resultId,submissionId)`
- Only a saved M10 submission emits the event. M16 receives approved summary fields.

## Acceptance evidence

Also run [the M11 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M11-1** A score at the configured threshold takes the documented inclusive branch.
- **M11-2** An invalid divisor yields a field error instead of a fabricated amount.
- **M11-3** Editing the rubric leaves an earlier saved result reproducible.

## Further increments

- **M11.B** Support quizzes, calculators, eligibility branches and weighted answers. A price estimate displays the original currency and rounding.
- **M11.C** Add surveys including satisfaction and recommendation scales. Report valid response counts and exclude unanswered items from denominators.
