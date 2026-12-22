# M51 · Authorization

**[P1 · Foundation](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M51.A

An owner grants a receptionist access to one branch and can revoke it immediately.

Requires [M50.A](./50-authentication.md). Shared logic uses [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Role(name:str U, system:bool)`
- `RoleRule(role:@Role, ability:str, scope:enum, U(role,ability,scope))`
- `Grant(user:@User, role:@Role, scopeKey:str, U(user,role,scopeKey))`
- `PolicyHead(singleton:bool PK, revision:int)`

## Rules and state changes

Default deny. Resolve action, resource owner, location, field visibility and enabled module on the server. Union matching grants subject to hard privacy blocks. Serialize grant changes, increment policy revision and protect the final active owner. Bootstrap is the only pre-policy path.

## Interaction

Preview effective rights and affected users before save. Revoked views clear private results. Offer an owner transfer path when deletion would strand the business.

## Boundary

- Required ability  `roles.manage`
- [Operation](../api/README.md)  `PUT /roles/{id}/grants {userId,scopeKey,enabled} → {policyRevision}`
- [Event](../api/events.md)  `policy.changed.v1(roleId,revision)`
- Invalidate cached decisions. Jobs recheck at execution. M50's bootstrap grant uses the same database unit of work.

## Acceptance evidence

Also run [the M51 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M51-1** A branch grant permits a matching read and excludes all other branches from results and counts.
- **M51-2** Two owners removing each other leave at least one.
- **M51-3** A queued export started before revocation cannot deliver afterward.

## Further increments

- **M51.B** Implement self, assigned, location and business scopes. A portal subject cannot read a sibling record by changing the ID.
- **M51.C** Add field masks and scoped service identities. A masked column stays absent from exports, search snippets and events.
