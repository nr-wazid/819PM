# Security audit query (M53.A)

## Audit access

`GET /api/v1/audit` requires an authenticated session whose policy grants `security.review` at scope `installation` (the owner bootstrap role has it). Unauthenticated callers receive `401 UNAUTHENTICATED`; authenticated callers without the ability receive `403 FORBIDDEN` with no rows, counts or hints. Durable audit rows are written with the sensitive mutation in the same transaction; if the audit insert fails, the mutation rolls back.

Filters (all optional except paging defaults): `target` (exact target key), `actor`, `action`, `outcome` (`success|denied|failure`), `trace`, `from`/`to` (epoch ms), `limit` (default 25, max 100), and opaque `cursor`. Results are ordered newest first (`at DESC, id DESC`) with an opaque keyset cursor returned as `next` (or null). Responses match the strict `auditListResponseSchema`.

## Privacy of change summaries

Audit writes reject sensitive field names (`password`, `credential`, `secret`, `token`, `cookie`, `authorization`, `api_key`, `email`, `phone`, `ssn`, `body`, `content`) anywhere in the change object. On read, any such field in older/raw rows is replaced with `"[redacted]"` recursively. Responses never include credentials, tokens or claim proofs.

## Login throttles, session warnings and alerts (M53.B)

Password sign-in failures are tracked durably per normalized account identifier (stored only as a SHA-256 throttle key; no email in the throttle/alert rows):

- **Throttle policy**: after 5 failed password sign-ins within 15 minutes, the account is locked for 15 minutes. While locked, `POST /api/auth/sign-in/email` returns `429` with `{code:"LOGIN_THROTTLED", message:"Too many failed sign-in attempts. Try again later."}` even for the correct password, and no session is issued. A successful sign-in clears the throttle row. Better Auth's built-in per-path rate limit for `/sign-in/email` is disabled so the durable database throttle is authoritative; other auth paths keep their built-in limits.
- **Failure records**: each failed password attempt appends `login_record` with `method:"password"`, `outcome:"failure"` and the known user id when the account exists (unknown accounts remain null); successful sign-ins append `outcome:"success"`. Existing active sessions stay usable and are warned.
- **Alerts**: reaching the threshold upserts exactly one `security_alert` per alert fingerprint (`rule:"login.repeated_failures"`, `severity:"warning"`, `state:"open"`, `occurrences`, `firstAt`, `lastAt`). Reaching the threshold again after lock/window expiry updates the same row (`occurrences` increments, revision increments, `security.alert.updated` audit and another `security.alerted` outbox event) and reopens it (`state:"open"`, acknowledgement fields cleared) if it was acknowledged. No duplicate alert rows are created. The outbox event is `security.alerted` with `{alertId, severity, rule}`.
- **Session warnings**: a known affected user gets a `session_warning` row (`kind:"sign_in_throttled"`) returned by `GET /api/v1/security/session-warnings` (`{warnings:[{id,kind,message,alertId,createdAt,acknowledgedAt}]}`). Warnings are private to the owning user; `POST /api/v1/security/session-warnings/{id}/acknowledge` acknowledges own warnings idempotently and returns 404 for another user's warning. The `/account` page shows unacknowledged warnings with a Dismiss action.
- **Security center API**: `GET /api/v1/security/alerts` requires `security.review` at `installation` (owner bootstrap role has it) and supports `state`, `severity` and `rule` filters; callers without the ability get `403 FORBIDDEN`, unauthenticated callers `401`. `POST /api/v1/security/alerts/{id}/acknowledge` requires `{reason}` (1–500 chars), marks the alert `acknowledged` with actor/time/reason, increments revision, and appends `security.alert.acknowledged` audit with alert metadata and reason length (the reason remains on the alert row; audit does not duplicate free text). Re-acknowledging updates the reason/timestamp.
- **Security center UI**: `/admin/security` (linked from `/account`) lists alerts, occurrences and acknowledgement state, and lets a reviewer acknowledge an open alert with a reason. Browser automation remains pending.

## Current limits

- M53.C upload policy enforcement remains open; security center SSE/live updates, audit retention partitions and external alert routing remain later work.
- Grouped alerts currently cover repeated password login failures; other rules can reuse the same `security_alert`/`session_warning` operations in later modules.
