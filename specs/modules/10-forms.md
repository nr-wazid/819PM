# M10 · Forms

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Engagement**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M10.A

A visitor submits a conditional enquiry once and staff can follow it to the correct lead.

Requires [M03.A](./03-cms.md) · [M16.A](./16-crm.md) · [M52.A](./52-privacy.md) · [M55.A](./55-jobs.md). Shared logic uses [E03 Form](../engines/README.md#e03-form) · [E02 Schema](../engines/README.md#e02-schema) · [E04 Rules](../engines/README.md#e04-rules) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Form(key:str U, live?:@FormVersion)`
- `FormVersion(form:@Form, number:int, fields:json, steps:json, conditions:json, actions:json, U(form,number))`
- `Submission(version:@FormVersion, subjectKey:str, answers:json, attribution:json, status:enum, at:ts, I(version,at))`
- `SubmissionAction(submission:@Submission, actionKey:str, outcome:enum, U(submission,actionKey))`

## Rules and state changes

Pin the published version. Recompute visible and required fields on the server, reject unknown IDs and discard hidden answers. Verify source data separately from client fields. Rate-limit, check traps and optionally challenge. Store submission, identity outcome and durable actions once. Respect consent independently of service fulfilment.

## Interaction

Show editable steps, keyboard progress, field errors, privacy copy, review and receipt. Preserve valid input on conflict. Staff can filter, export scoped entries and retry an individual failed action. Never place private answers in a URL.

## Boundary

- Required ability  `forms.submit`
- [Operation](../api/README.md)  `POST /forms/{key}/submissions {versionId,answers,consents,source?} → {submissionId,status}`
- [Event](../api/events.md)  `form.submitted.v1(submissionId,versionId)`
- M16 resolves a contact or review case. M52 records choices. Notify after commit.

## Acceptance evidence

Also run [the M10 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M10-1** A valid two-step submission retried after timeout makes one submission, one activity and one notification intent.
- **M10-2** A missing visible field fails even when the browser skipped its step. Hidden answers are absent in storage.
- **M10-3** An outdated form returns a revision conflict without attaching answers to changed questions.

## Further increments

- **M10.B** Add visual sections, file references, intake and external embeds. Quarantined or foreign uploads cannot be attached.
- **M10.C** Add spam handling, inbox export and action retries. A failed email replay leaves CRM unchanged.
