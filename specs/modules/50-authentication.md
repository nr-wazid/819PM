# M50 · Authentication

**[P1 · Foundation](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M50.A

An installer claims the sole initial owner account and signs back in after a restart.

Requires K03. Shared logic uses [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `BetterAuthUser, Session, Account, Verification, MFA (adapter-owned)`
- `InstallClaim(singleton:bool PK, claimedBy?:@User, claimedAt?:ts)`
- `LoginRecord(user?:@User, method:str, outcome:str, at:ts)`

## Rules and state changes

Allow claim only with local installation authority. Serialize on the unclaimed row and establish owner identity plus bootstrap grant together. Fail closed on partial provisioning. Delegate credentials, challenges, expiry and recovery to Better Auth. Revoke sessions on recovery.

## Interaction

Show setup once. Offer sign-in, sign-out and device history with masked details. Use identical recovery responses for known and unknown addresses. Preserve only local return paths.

## Boundary

- Required ability  `install.claim`
- [Operation](../api/README.md)  `POST /setup/claim {email,credential,claimProof} → {userId}`
- [Event](../api/events.md)  `identity.claimed.v1(userId)`
- Exclude credentials and proof from stored responses. Include the one-time owner grant in this increment through M51’s minimal bootstrap port. M51.A adds delegated roles and revocation.

## Acceptance evidence

Also run [the M50 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M50-1** Claim, sign out, restart and log in to the same account.
- **M50-2** Race two valid claims. Exactly one initial owner exists.
- **M50-3** Revoke one session on a second device. Its next private read fails.

## Further increments

- **M50.B** Enable passwordless links and password recovery through configured mail. An expired or reused link fails.
- **M50.C** Enrol MFA with recovery codes. Confirm a used code cannot grant a second session and recovery is audited.
