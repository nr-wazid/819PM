# Owner claim and authentication (M50.A)

## Configuration

The web server now requires two secrets in addition to `APP_URL`/`PORT`:

- `BETTER_AUTH_SECRET`: at least 32 characters. Generate a random value for each installation; Better Auth signs sessions with it.
- `INSTALL_CLAIM_TOKEN`: at least 16 characters. This is the local setup authority proof required once on `POST /api/v1/setup/claim`. Treat it as an installation bootstrap secret and rotate/remove it after setup if your deployment no longer needs it.

Choose the database with `DB_DIALECT=sqlite` (with `SQLITE_PATH`, default `data/service_platform.sqlite`) or `DB_DIALECT=postgres` (with `DATABASE_URL`). Run `bun run db:setup --dialect=sqlite|postgres` after choosing a database; it applies migrations `0000_initial`, `0001_foundation` and `0002_identity` and ensures the installation row.

See `.env.example` for local defaults. Never reuse the example secrets in production.

## Claim the installation

1. Start the production server (`bun run start`) with valid configuration.
2. Open `/setup`. The page shows the claim form only while the installation is unclaimed; otherwise it links to `/sign-in`.
3. Submit owner email, a password of at least 12 characters and the local setup token (`INSTALL_CLAIM_TOKEN`).
4. `POST /api/v1/setup/claim` returns `201 {"userId": "..."}` with `x-trace-id`. In one transaction it marks `install_claim` claimed, bootstraps the system `owner` role with explicit abilities, grants the owner the `installation` scope, appends an `identity.claimed` audit row and enqueues an `identity.claimed` outbox event. A concurrent second claim receives `409 CLAIM_CONFLICT`; an invalid setup token receives `403 INVALID_CLAIM_PROOF`.
5. Sign in at `/sign-in` with the claimed email and password. The account page `/account` shows installation status, signed-in devices with masked tokens/IP/device details and actions to revoke another device or sign out.

The setup token is compared in constant time; claim responses never contain the email, password, setup token or session secrets. A pending reservation blocks competing claims; if Better Auth account creation fails the pending reservation is released, and if finalization fails after account creation the claim remains blocked (fail closed, no owner grant) and can be completed only with the same pending email and valid password through the recovery path in `claimInstallationOwner`.

## Endpoints

| Path | Purpose |
| --- | --- |
| `GET /api/v1/setup/status` | Public `{claimed, claimInProgress}` booleans; no secrets or email. |
| `POST /api/v1/setup/claim` | `{email, credential, claimProof}` → `201 {userId}`; typed 400/403/409/500 errors. |
| `GET /api/v1/installation` | Session-authenticated owner read; requires policy ability `installation.manage` at scope `installation`. Returns 401 when unauthenticated, 403 when policy denies. |
| `/api/auth/*` | Better Auth email/password sign-in, sign-out, session lookup, session list and revocation (`sign-in/email`, `sign-out`, `get-session`, `list-sessions`, `revoke-session`). |

## Current limits

- M51.A delegated staff grants and full revocation propagation are not implemented yet; only the owner bootstrap grant and the protected owner installation read exist.
- M53.B login throttles/security center integration are later increments; Better Auth's built-in rate limiting remains active.
- Browser automation (Playwright) has not been installed/run yet; production HTTP flows and server-rendered form attributes are verified, not client-side clicks.


## Passwordless and recovery links (M50.B)

`emailAndPassword.sendResetPassword` and the Better Auth `magicLink` plugin send through the configured SMTP server (`SMTP_HOST` default localhost, `SMTP_PORT` default 1025, `SMTP_FROM`). Local development uses Mailpit (`http://localhost:8025`). `POST /api/auth/sign-in/magic-link` emails a single-use magic link; `POST /api/auth/request-password-reset` returns the same generic response for known/unknown emails and emails a reset link that redirects to `/reset-password?token=...`; `POST /api/auth/reset-password` updates the password, consumes the token once, and revokes old sessions (`revokeSessionsOnPasswordReset`). Magic links expire after 5 minutes; reset tokens use Better Auth's expiry (1 hour default). Expired/reused links fail without issuing a session.

## MFA and recovery codes (M50.C)

Enrollment lives at `/account/mfa` (linked from `/account`) and uses Better Auth's two-factor TOTP plugin:

- `POST /api/auth/two-factor/enable {password, method:"totp"}` issues a TOTP setup URI and 10 one-time recovery codes. The secret and recovery codes are stored encrypted by Better Auth (never in plaintext/audit); the recovery codes are shown once.
- `POST /api/auth/two-factor/verify-totp {code}` with the active session confirms enrollment; `user.twoFactorEnabled` becomes true and the factor is marked verified. `POST /api/auth/two-factor/disable {password}` turns MFA off, deletes the factor and unsets the flag.

Sign-in requires both factors once enrolled:

- `POST /api/auth/sign-in/email` returns `{twoFactorRedirect:true, twoFactorMethods:["totp"]}` with a signed `two_factor` challenge cookie and **no session**.
- Complete sign-in with `POST /api/auth/two-factor/verify-totp {code}` or `POST /api/auth/two-factor/verify-backup-code {code}`. The challenge cookie is consumed atomically and issues a session only after valid proof.
- TOTP codes are single-use per account: accepted code hashes are recorded in `mfa_used_code` (10-minute cleanup) and replay from a new sign-in challenge returns `401 CODE_ALREADY_USED` without a session. Recovery codes are removed atomically after first use; reusing one returns `401 INVALID_BACKUP_CODE` without a session.
- Magic-link sign-in (`GET /api/auth/magic-link/verify`) is blocked for MFA-enabled accounts: the link is consumed, no session is issued, access is audited, and the browser is redirected to `/sign-in?error=mfa_required`; use password plus a second factor.

Audited security events (no codes/secrets in audit changes): `mfa.enrollment_started`, `mfa.enabled`, `mfa.totp_verified`, `mfa.recovery_used`, `mfa.magic_link_blocked`, `mfa.disabled`. Login records distinguish `mfa_totp`, `mfa_recovery`, `magic_link` and `password` successes; pending password challenges that have not passed the second factor are not recorded as completed logins.
