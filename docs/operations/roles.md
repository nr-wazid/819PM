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

- Real business/branch/portal domain records arrive with M13/M16/M17/M19; M51.B currently verifies resource scopes against the authorization-owned `scope_record` surface, which future domain modules use the same evaluator against.
- A role administration page is available at `/admin/roles` (linked from `/account` and `/`): signed-in owners can view roles/rules with their scopes, preview rights at a scope key, create/update delegated roles, grant access, revoke access, and see owner-protection handover guidance. The page clears previewed rights after a revoke and surfaces `LAST_OWNER` and system-role errors safely. Browser automation of this page (Playwright) remains pending.
- M51.C field masks and scoped service identities are documented below.


## Scoped access and delegated roles (M51.B)

Supported rule scopes are `installation`, `business`, `location`, `branch` (legacy alias of location), `assigned` and `self`. Role rules are explicit abilities plus a scope; resource decisions are recomputed on every request.

- `POST /api/v1/roles` body `{name, rules:[{ability, scope}]}` creates or updates a non-system delegated role (owner or any principal with `roles.manage` at `installation`). Abilities are restricted to the delegable catalog (`records.read`, `portal.self`, existing operational abilities, etc.); unknown abilities/scopes or duplicate rules return `400 INVALID_REQUEST`, and the system `owner` role returns `409 ROLE_SYSTEM`. Incremental changes bump `policy_head.revision`, append `audit` `policy.role.upsert` (no private content) and enqueue outbox `policy.changed`; an identical role update is idempotent and does not bump the revision.
- `GET /api/v1/roles` and `PUT /api/v1/roles/{role}/grants` include the scope of every rule; the `portal` preset grants `portal.self` at `self`. Grants are revoked by setting `enabled:false`; the next authorization/read immediately excludes the revoked scope.

Resource scope resolution (server-side, default deny):

| Rule scope | Grant scopeKey | Resource match |
| --- | --- | --- |
| `installation` | `installation` | any resource |
| `business` | resource `businessKey` | any location within that business |
| `location` / `branch` | resource `locationKey` | that location only |
| `assigned` | `assigned`, resource businessKey or locationKey | `assignedUserId` equals actor |
| `self` | `self` or `self:<userId>` | `ownerUserId` equals actor |

- `GET /api/v1/policy/authorize?ability=...&scopeKey=...` keeps scope-key checks and accepts optional resource context `businessKey`, `resourceId`, `resourceType`, `locationKey`, `ownerUserId`, `assignedUserId` to evaluate row scopes. Denials distinguish `scope_mismatch`, `not_owner`, `not_assigned`, `no_grant`, `no_role` and `no_rule`.
- `POST /api/v1/scope-records` (requires `installation.manage` at `installation`) stores an authorization-scoped record (`businessKey`, optional `locationKey`, `ownerUserId`, `assignedUserId`, `title`, `detail`) for the row-scope surface; `scope.record.created` audit rows include identifiers and never title/detail. Unknown user IDs return `400 INVALID_REQUEST`.
- `GET /api/v1/scope-records` and `GET /api/v1/scope-records/{id}` require `records.read`; unauthorized rows are omitted from items and counts, and unauthorized/missing direct IDs return `404 NOT_FOUND` without private content.
- `GET /api/v1/portal/records` and `GET /api/v1/portal/records/{id}` require `portal.self`; only the actor's own records are listed and changing the ID to a sibling record returns `404 NOT_FOUND` without disclosure.

Queued exports continue to recheck `data.export` at execution time; a revoked grant blocks future requests and pending delivery.


## Field masks and scoped service identities (M51.C)

- **Field masks:** `GET /api/v1/field-masks` and `PUT /api/v1/field-masks/{resourceType}/{fieldKey}` (session + `roles.manage` at installation) store `privacy_field_mask` rows (`requiredAbility`, `mode: omit|redact`, `masked`, revision). `requiredAbility` must be a delegable or owner bootstrap ability (for example `crm.private.read`, added to the delegable catalog; M03.B adds `cms.private.read`/`cms.private.write` for CMS field policies). Saving/replacing/unmasking bumps `policy_head.revision`, writes audit `field_mask.updated` and emits outbox `policy.changed` (`fieldMask, revision`). Policy snapshots include `fieldMasks`; actors who do not hold `requiredAbility` get matching contact fields/channels masked.
- **Contact masking:** `GET /api/v1/contacts` and `GET /api/v1/contacts/{id}` apply active `contact` masks to the response (for example `channel.email` omits the email channel; `fields.<name>` omits or redacts that field). Staff search projections store contact rows (`contact:<id>`) but resolve masks at query time, so masked values never appear in snippets, matched terms, suggestions or alternatives. Exports and events always omit masked values.
- **Scoped service identities:** `POST /api/v1/service-identities` (session + `roles.manage`) body `{name, abilities, scopeKey, expiresAt?}` returns `201 {identity, token}` where the `svc_...` token is shown once and only its SHA-256 hash/prefix are stored. `GET /api/v1/service-identities` lists safe summaries; `POST /api/v1/service-identities/{id}/rotate` invalidates the prior token and returns a new one; `POST /api/v1/service-identities/{id}/revoke` revokes immediately (`403 SERVICE_IDENTITY_NOT_ACTIVE` on later use). Audits `service_identity.created/rotated/revoked` contain ids/prefix/abilities/scope only and never tokens/hashes.
- Service callers authenticate with `X-Service-Key: svc_...` or `Authorization: Bearer svc_...`. `GET /api/v1/service/whoami` returns the identity summary and policy revision; `GET /api/v1/service/check?ability=&scopeKey=` evaluates the identity's explicit abilities and scope (installation identities cover all scopes, otherwise exact `scopeKey` match). `GET /api/v1/service/contacts` requires `contacts.read` and applies field masks using the identity's abilities; `GET /api/v1/service/scope-records` requires `records.read` and returns only records whose `businessKey`/`locationKey` matches the identity scope. Rotation/revocation takes effect on the next request.

**Verification:** `bun run verify:m52b` runs local SQLite + PostgreSQL 19 checks for M51.C and M52.B; see `specs/testing/evidence/M51C.md` and `M52B.md`.
