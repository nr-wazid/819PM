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

## Upload policy (M53.C)

One shared policy in `packages/core/src/upload-policy.ts` owns upload classes, allowlists, size decisions, storage-key derivation and delivery rules for both M04 media and M38 private documents:

- **Classes**: `media_public` and `media_restricted` accept the configured media types (`image/png`, `image/jpeg`, `image/webp`, `video/mp4`, `video/webm`, `application/pdf`, `text/plain`, `application/zip`, `font/woff2`, `font/woff`, `font/ttf`); `document_private` accepts `application/pdf`, `image/jpeg`, `image/png`, `text/plain`. Executable/web-active types such as HTML, SVG and JavaScript are never accepted. Declared size must be positive and within `MEDIA_MAX_UPLOAD_BYTES`.
- **Detected content**: M04 calls `inspectMediaUpload` (magic bytes, image decode and dimensions; video/file signatures) and M38 calls `validateDocumentBytes` (magic bytes/UTF-8 inspection) before content enters quarantine. A mismatch rejects the upload without selectable version/blob rows, and an unavailable worker/scanner keeps the item quarantined/processing.
- **Storage**: upload objects enter `quarantine/<uploadId>` first. Clean outputs use policy-owned namespaces and content-addressed keys: `media/public/...`, `media/restricted/...` (`original/<sha256>.<safe-extension>`, `variants/<recipe>/<sha256>.webp`) and `documents/<versionId>/<sha256>`. Keys reject traversal/unsafe segments and executable extensions; user filenames never determine storage paths.
- **Quarantine delivery**: a blob/version is deliverable only after it is `clean` or a document version has left `quarantined`. Public media listings/URLs (`contentPath`/variant paths), staff preview/download, brand/SEO asset surfaces and portal document lists/downloads all consult the shared delivery rules. Quarantined content has no public URL, no preview, no grant/signature path and no download; tampering a row back to quarantine immediately removes those paths on the next read.

## Current limits

- Upload inspection is local deterministic type/digest/structural validation plus a simulated unavailable-scanner failure mode; no external antivirus/malware engine is integrated.
- Security center SSE/live updates, audit retention partitions and external alert routing remain later work.
- Grouped alerts currently cover repeated password login failures; other rules can reuse the same `security_alert`/`session_warning` operations in later modules.
