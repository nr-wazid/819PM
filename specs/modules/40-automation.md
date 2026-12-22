# M40 · Automation

**[P6 · Automation and analytics](../../ROADMAP.md)  /  Automation**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M40.A

A staff member creates a follow-up task the next morning when an enquiry remains unassigned.

Requires [M55.A](./55-jobs.md) · [M49.A](./49-integrations.md) · [M16.A](./16-crm.md) · [M39.A](./39-tasks.md). Shared logic uses [E06 Workflow](../engines/README.md#e06-workflow) · [E04 Rules](../engines/README.md#e04-rules) · [E05 Scheduling](../engines/README.md#e05-scheduling) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Workflow(key:str U, active?:@WorkflowVersion)`
- `WorkflowVersion(workflow:@Workflow, number:int, graph:json, permissions:json, U(workflow,number))`
- `Run(version:@WorkflowVersion, triggerKey:str, state:enum, context:json, U(version,triggerKey))`
- `StepRun(run:@Run, node:str, occurrence:int, due?:ts, state:enum, outputRef?:str, U(run,node,occurrence))`

## Rules and state changes

Validate supported triggers, typed variables, conditions, branches, delays, reachable terminals and effect scopes before activation. Pin the graph per run. Persist before waiting. Resume with fresh rights and conditions. Bound total depth and steps across chained triggers. Retries reuse the same effect key.

## Interaction

Provide React Flow and an equivalent structured list. Show a no-effect simulation, node errors, approval inbox, redacted trace, current wait and retry point. Editing creates a new version. Disabling prevents new starts and surfaces open runs.

## Boundary

- Required ability  `workflows.activate`
- [Operation](../api/README.md)  `POST /workflows/{id}/activate {version} → {activeVersion}`
- [Event](../api/events.md)  `workflow.finished.v1(runId,state)`
- Subscribe through E08 and execute only registered module commands. M55 wakes delayed steps.

## Acceptance evidence

Also run [the M40 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M40-1** A worker restart overnight still creates one task for the unchanged lead.
- **M40-2** A lead assigned before waking skips the task. Recursive trigger chains stop with an explanation.
- **M40-3** Duplicate triggers and step retries reuse a single run and effect.

## Further increments

- **M40.B** Add approval expiry, cancellation, manual retry and reusable versioned workflows. An edited action invalidates previous approval.
- **M40.C** Build missed-call, post-service review, renewal and reactivation recipes. Each checks actual send eligibility at execution.
