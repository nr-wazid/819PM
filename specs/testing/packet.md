# Assignment and evidence record

An autonomous agent prepares its own packet from the [queue](../../TASKS.md), [scope](../../FEATURES.md) and current work. A packet fits one user result or a prerequisite with a measurable outcome. Keep it short enough to execute. Never use paperwork to defer the work. For multi-session builds keep one current, sanitized record per increment under `specs/testing/evidence/` and link to durable CI artifacts. Reserve private details for a restricted evidence store. Never store customer data, credentials or real private screenshots here.

## Before edits

| Field | Write down |
| --- | --- |
| Assignment | ID, purpose, phase, applicable decision IDs, expected user outcome, original requirement reference, testable prohibitions |
| Entry and exit | Starting role and data, normal route, exact actions, visible result, persisted result, secondary observer, later recovery path |
| Scope | Owned files and ports, producers and consumers, prior increments required, explicit later work with dependencies and revisit gate |
| Change semantics | Fields, types, defaults, nulls, indexes, migration, transaction, permissions, method and path, errors, event, idempotency, rollback and data retention where relevant |
| Checks | Frozen acceptance IDs, both module field checks, relevant J and X cases, [perspective rows](perspectives.md), interaction states, device and profile matrix, expected pass and negative examples |
| Choices | Reversible default and reason, documentation or experiment where needed, public impact, what would change the choice |

## After execution

One row per case and configuration in the evidence store. A report must support these lookups.

| Key | Required value |
| --- | --- |
| Identity | Work ID, case ID, revision, artifact digest, environment and version set, migration state, seed and controlled time |
| Observation | Actor, input, expected and actual outcome including counts and forbidden effects, observation source, reproducible command or instructions, evidence link |
| Integrity | Test inventory, first run and reruns, failed attempts, exclusions with scope reason, verifier identity and baseline revision |
| Resolution | Defect found, fix reference, regression case, retested neighbors, status, open gap and next ready item |

Use stable IDs such as `M17-2`, `M17.F-U`, `M17.F-S`, `J3.move` and `V03.sqlite`. Evaluate [completion rules](../../QUALITY.md) before rolling up. Do not copy a green result across operating environments. Review the actual diff, including deleted tests, configuration and quietly changed dependencies. If a packet does not fit a session, leave an exact restart point with the last durable state and next command.

## Worked assignment · K01

**Status — proposed, no execution.** Starts only with an implementation mandate and R01–R03 complete. The operator must be able to install the reviewed workspace from clean storage, start one production web process and tell which contract it serves.

- Confine changes to the workspace manifest and lockfile, tool configuration, `apps/web`, `packages/contracts`, small smoke tests and CI. Introduce no auth screen, sample dashboard, business table or empty module package.
- The first service contract is `GET /api/v1/version` returning `{apiMajor:1}` from a validated schema, plus minimal `/live` and `/ready` status probes. Do not expose machine details. Keep production configuration validation explicit. Do not claim database readiness before K02.
- **K01-1** start from a clean copy, locked install, lint, type check, test, build and launch. Check the real HTTP response, media type and contract in a new process. Verify a single web address.
- **K01-2** an unknown versioned path returns a typed 404 and trace ID, not an HTML success or unhandled error. A malformed required environment value causes a clear startup failure without user data or secret output.
- **K01-3** the independent verifier consumes the production artifact. In a disposable control run, an intentionally wrong expected API major must make the check fail. Retain the original baseline and both reports. A different runtime stays unqualified until tested.
- **K01-4** repeat the operator instructions in a second clean environment. Record the exact commands introduced. If local proof succeeds but the external verifier awaits provisioning, flag the precise gap and keep working on permitted dependencies. Never fabricate a CI badge.
- **Next** proceed to K02. A reviewer should be able to identify the API boundary, change the implementation without changing the contract, reproduce the smoke test and see no speculative services.

## Example of a later proof obligation · M17.A

For one chair reserved by two guests, require one accepted hold and one conflict, then a confirmed booking after retry. Inspect the response, refreshed calendar in another session, committed allocation, outbox and reminder obligation. Ask what the losing guest sees and whether their input remains. Restart the worker and verify no extra intent. A local pass for SQLite leaves PostgreSQL and the rest of M17 open. This example describes expected results only.
