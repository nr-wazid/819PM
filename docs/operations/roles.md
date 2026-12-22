# Roles, grants and policy rechecks (M51.A)

## Presets and grants

The installation starts with the system `owner` role (explicit bootstrap abilities, `installation` scope). The `receptionist` preset is created on first grant with explicit `branch`-scoped abilities: `contacts.read`, `appointments.read`, `appointments.manage`, `data.export`.

All role/administration operations require a session with the `roles.manage` ability at scope `installation` (the owner has it):

- `GET /api/v1/roles` → roles, rules and `policyRevision`.
- `GET /api/v1/roles/{roleIdOrName}/preview?scopeKey=branch-a` → preview abilities before saving.
- `PUT /api/v1/roles/{roleIdOrName}/grants` body `{userId, scopeKey, enabled}` → `{policyRevision}`. Enabling creates/reuses the role preset and grant; disabling removes the grant. Every change increments `policy_head.revision` under a row lock, appends `audit` `policy.grant.change` and enqueues outbox `policy.changed` `{roleId, revision, ...}` in the same transaction. Idempotent repeats do not bump the revision.
- `GET /api/v1/policy/authorize?ability=...&scopeKey=...` → `{allowed, reason, policyRevision}` for the signed-in user.
- Last-owner protection: disabling an `owner` grant fails with `409 LAST_OWNER` if it would leave zero owner grants. Concurrent owner removals serialize on the policy head; the losing actor has no grant by the time its transaction runs and gets `403 FORBIDDEN`, leaving one owner.

## Queued exports and revocation

`POST /api/v1/exports` body `{scopeKey}` requires `data.export` at that scope and enqueues a durable `export` job (`202 {jobId}`). The worker rechecks policy at finalization:

- Still allowed → completes the job, writes audit `export.delivered`, and appends outbox `export.delivered` with `{jobId, userId, scopeKey, deliveredAt}`.
- Revoked before the worker runs → marks the job `failed`, attempt `denied`, writes audit `export.denied`, and appends no delivery event.

A grant revoked now takes effect on the next authorization check and blocks new export requests immediately; queued work rechecks before delivery.

## Current limits

- Real branch records and scoped list/count endpoints arrive with M13/M16/M17; M51-1 currently verifies the policy boundary with two scope keys and the protected installation/export paths. J1 repeats this with real branches after M13.
- A role administration page is available at `/admin/roles` (linked from `/account` and `/`): signed-in owners can view roles/rules, preview rights at a scope key, grant access, revoke access, and see owner-protection handover guidance. The page clears previewed rights after a revoke and surfaces `LAST_OWNER` errors safely. Browser automation of this page (Playwright) remains pending.
- M51.B (self/assigned/location/business scope matrix and portal isolation) and M51.C (field masks, scoped service identities) remain open.
