# Events, jobs and real-time delivery

A command asks for change. An event records a committed fact. A job performs work that may have to be repeated. A live update tells a consumer to fetch a permitted projection. Never use the presence of a live connection as proof of durability.

## Envelope and delivery

| Field | Required meaning |
| --- | --- |
| id, type | Unique event ID and versioned name such as `booking.confirmed.v1` |
| installationRef | Trusted routing reference for shared delivery. Resolve and verify before opening any database. |
| stream, aggregateId, sequence | Owner, stable subject and monotonically increasing order within that stream. Do not assume global delivery order. |
| occurredAt, actorRef | Commit-side UTC instant and minimal principal reference. No session tokens or personal message text. |
| correlationId, causationId | Join request, event, job, external effect and resulting facts. Keep origin through chained automation. |
| payload | Versioned, minimized, allowlisted facts from [the catalog](catalog.md). References require a new authorized read. |

1. Append the event with business data and audit. If commit fails, there is no deliverable event. Write a durable dispatch obligation per named consumer or an equivalent replayable cursor. Never mark a shared event complete because one subscriber acknowledged it.
2. A dispatcher leases due obligations, publishes stable references or invokes a local handler, then acknowledges with its lease generation. On broker loss the database still contains the obligation. A duplicate delivery is normal.
3. A local consumer commits its receipt, updates and derived events together. A repeated receipt is a no-op. For ordered projections, detect sequence gaps, re-read missing history or rebuild from the current owner and advance a verified checkpoint.
4. For external effects persist intent first and use a stable provider key. Distinguish rejected, accepted, confirmed and unknown. When the provider cannot establish prior disposition, show an actionable reconciliation case. Never guess or blindly replay. Verify authenticity of incoming callbacks using the provider's supported library before accepting them.
5. Classify failures. Reject permanent configuration or validation errors. For temporary failures use bounded backoff with jitter, a per-kind deadline, provider delay hints and a maximum attempt count. Proposed initial cap is five attempts. Show exhausted items with safe errors, trace, disposition and retry policy. A manual retry preserves the effect key.
6. A replay of history for projections must not send messages, charge money or trigger live workflows. Use a separate replay context with external delivery disabled. Recheck permissions, current consent and target versions on live execution.

## Cross-module obligations

| Cause | Consumer and identity | Required result under replay |
| --- | --- | --- |
| Site published | M06, M07 and cache projections by release and generation | No newer generation can be displaced by an older event. |
| Form submitted | M16 and M56 by submission and action | One activity or review item and one applicable staff warning. |
| Booking confirmed or moved | M16, M18 and notification scheduler by booking, version, purpose | Reconcile the timeline and cancel superseded reminders. |
| Booking cancelled | M18 and M36 by cancellation decision | At most one active invitation per vacancy and the approved refund disposition. |
| Consent changed | M20, M23, M24 and M42 by decision | Stop future sends and capture. A late allow event cannot override a current withdrawal. |
| Payment posted | M17, M35, M37 and reward owners by movement | One applicable ledger update per movement. A missing or expired target goes to reconciliation. |
| Integration degraded | M57 and M56 by incident | One active incident and relevant warning. Recovery closes it. |

## Live consistency

SSE and WebSocket messages carry a scope-bound cursor, object reference, revision and safe change kind. Authorize subscription and delivery. Check scope again when fetching the object. Persist chat before acknowledgement. Fall back to polling with the same cursor, bounded delay and an explicit disconnected state. Refresh a snapshot after retention expiry. On permission revocation terminate affected streams and clear private cached state.

Run duplicate delivery, out-of-order callback, expired lease, crash after remote acceptance, disabled module and restore-with-old-jobs tests on each relevant adapter. [Cloudflare Queues](https://developers.cloudflare.com/queues/reference/delivery-guarantees/) documents at-least-once delivery. [Stripe's webhook guidance](https://docs.stripe.com/webhooks) describes ordering and duplicate handling. Validate other providers separately.
