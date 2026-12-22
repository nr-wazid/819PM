# Security audit query (M53.A)

## Audit access

`GET /api/v1/audit` requires an authenticated session whose policy grants `security.review` at scope `installation` (the owner bootstrap role has it). Unauthenticated callers receive `401 UNAUTHENTICATED`; authenticated callers without the ability receive `403 FORBIDDEN` with no rows, counts or hints. Durable audit rows are written with the sensitive mutation in the same transaction; if the audit insert fails, the mutation rolls back.

Filters (all optional except paging defaults): `target` (exact target key), `actor`, `action`, `outcome` (`success|denied|failure`), `trace`, `from`/`to` (epoch ms), `limit` (default 25, max 100), and opaque `cursor`. Results are ordered newest first (`at DESC, id DESC`) with an opaque keyset cursor returned as `next` (or null). Responses match the strict `auditListResponseSchema`.

## Privacy of change summaries

Audit writes reject sensitive field names (`password`, `credential`, `secret`, `token`, `cookie`, `authorization`, `api_key`, `email`, `phone`, `ssn`, `body`, `content`) anywhere in the change object. On read, any such field in older/raw rows is replaced with `"[redacted]"` recursively. Responses never include credentials, tokens or claim proofs.

## Current limits

- Security center UI filters/grouped alert acknowledgement are not built yet; the query API and audit trail are ready. M53.B adds login throttles, session warnings and incident acknowledgement; M53.C adds upload enforcement.
- Login signals are recorded in `login_record` by M50/M50 hooks; alert grouping/security.alerted events are M53.B work.
