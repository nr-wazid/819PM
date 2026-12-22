# API agreement

Use [the catalog](catalog.md) to find the owning module, required ability, representative operation and event. It describes the primary boundary of each capability. It is not a claim that a complete OpenAPI implementation exists. Before each increment define all commands, reads and callbacks it needs, including concrete input/output types, nullability, limits, scope, errors, examples and replay semantics. Implement the schema once and derive runtime validation, typed client and OpenAPI from it.

## Request lifecycle

- Prefix catalog paths with `/api/v1`. Mount Hono once at the versioned Next.js handler. Better Auth owns `/api/auth/*`. Public short redirects, published routes and probes are separate. Reserve these routes before public routing and localized slug generation.
- Resolve the installation, current actor, request ID, language and policy before performing a scoped operation. Public abilities such as form submission require an enabled published resource and the applicable anti-abuse and subject checks. Administrative actions require explicit grants. Never trust actor, organization, price, permission or outcome asserted in a payload.
- Accept declared content types and size limits. Reject unexpected keys, invalid identifiers and unsupported schema versions. Schemas validate on the server even if the browser already validated. A query cannot initiate a business mutation. Record allowed measurements separately.
- Use opaque IDs, UTC ISO 8601 instants, named zones and date-only local values. Money is a currency plus integer minor units serialized as a string. Return an opaque continuation bound to filters, stable sort and scope. Default page 25, maximum 100 unless a reviewed resource needs a tighter limit.
- **Concurrency** uses `If-Match` on versioned edits, or a documented expected version in a command. Reject a missing precondition with 428 and a stale version with 412. Show a conflict diff or refresh option. Never blindly retry an overwrite.
- **Repeatable effects** require `Idempotency-Key` for creates, money, sends and transitions. Scope to business, effective actor or anonymous grant and operation. Normalize the request and compare its fingerprint. Return the recorded status and safe result on identical replay after rechecking access. Different input under that key gives 409. Concurrent pending work returns 202 with a scoped status reference. Exclude access secrets from receipts. Domain uniqueness survives key expiry.
- Return 200 for a read or completed action, 201 for a new durable resource with Location, 202 for accepted asynchronous work with status URL and 204 where the response is intentionally empty. A 202 requires a visible way to learn the eventual result.

| Failure | Response and client action |
| --- | --- |
| Malformed / unsupported / too large | 400, 415 or 413. Identify the safe correction. |
| Missing session / forbidden / hidden subject | 401, 403 or a uniform 404 to avoid disclosing private existence. Reauthenticate or remove inaccessible state. |
| State conflict / expired grant / invalid answers | 409, 410 where safe or 422 with stable codes and field paths. Preserve valid input. |
| Throttled / unavailable / unknown failure | 429 with delay, 503 with retry guidance or 500 with a safe trace. Check prior operation status before retrying a write. |

An error body has `code`, localized safe `message`, `traceId`, `retryable`, optional `fields[{path,code}]` and an optional authorized recovery link. Never include raw provider errors, SQL, secrets or someone else's data.

## First high-risk operations to specify

| Operation under v1 | Minimum request → response | Extra rule |
| --- | --- | --- |
| GET /availability | offering, localDate, zone, units, extras → starts with offsets, end, policyVersion, priceVersion | No reservation. A stale listing cannot authorize a booking. |
| POST /holds | offeringId, start, units, extras, priceVersion → holdId, expiresAt, amount, currency, termsVersion | 201 or 409 SLOT_TAKEN / PRICE_CHANGED. Bind to a scoped holder. |
| POST /holds/{id}/confirm | contactProof, termsVersion → bookingId, status | One active hold. Pending deposit returns a status resource. No caller-supplied payment state. |
| POST /bookings/{id}/move | newStart, desiredResources, termsVersion and precondition → updated booking and version | A failed move retains the original. A different customer gets no information. |
| POST /bookings/{id}/cancel | reason, acknowledgedPolicyVersion → status, refundDisposition | Enforce deadline, permissions and one reversal intent. |
| POST /forms/{key}/submissions | versionId, answers by field ID, consent choices, optional source → submissionId, status | Never return CRM matching information to the visitor. |
| POST /site/releases | baseGeneration, revisionIds, optional effectiveAt → releaseId, state | 202 until verified promotion. GET /site/releases/{id} reports phase and actionable issues. |
| POST /payments/{id}/refunds | amount, reason, expectedVersion → refundId, disposition | Staff ability, currency inherited, explicit review and pending ceiling. |
| POST /callbacks/{connection}/{kind} | provider-native body and headers → provider acknowledgement | Authenticate using provider rules. Keep only a minimized durable receipt. Deduplicate before scheduling. |
| GET /operations/{id} | authorized operation ID → state, result reference, next check | A waiting, failed or unknown state must survive navigation and process restart. |

A compatible change can add optional response data while preserving prior behavior. Breaking changes require a new API or event version, a supported overlap, a migration and a retirement decision. Replay the prior client data set and compare allowed and rejected requests for every change.
