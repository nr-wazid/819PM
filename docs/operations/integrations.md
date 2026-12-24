# Integrations (M49.A)

`integrations.manage` (owner bootstrap ability) controls connections.

- `POST /api/v1/connections` creates a connection from `{kind, provider, label, config, scopes?, secret?}`. `provider:"test"` is an external HTTP provider requiring a secret (AES-256-GCM encrypted in separate `connection_secret` table; responses never expose it); `provider:"internal"` requires no secret. Responses/list omit secrets.
- `POST /api/v1/connections/{id}/test {}` loads and decrypts the credential, calls the provider's bounded non-mutating capability endpoint (timeout 3s; failures record safe error codes without response bodies), updates connection state/capabilities/checkedAt, records probe `integration:{id}` for M57, audit `integration.tested` and outbox `integration.checked {connectionId,state}`; returns `{capabilities,checkedAt,state}`.
- `POST /api/v1/connections/{id}/disconnect {}` sets state disconnected, clears secretRef and deletes encrypted secret; emits audit. Future tests return `409 CONNECTION_DISCONNECTED`.
- `POST /api/v1/integrations/inbound/{connectionId}` verifies `x-provider-signature` HMAC-SHA256 over raw body before deduplication/receipt. Invalid proof returns `401 INVALID_SIGNATURE` with no inbound/business rows. Valid requests insert unique `(connection, providerId)` inbound; duplicates return `{status:"duplicate"}` with no new business effect; first receipt emits audit and outbox `integration.received`.
- `POST /api/v1/connections/{id}/deliveries {eventId}` enqueues an idempotent `integration.delivery` job. Worker rechecks connection state inside finalization: connected writes Delivery delivered + outbox `integration.delivered`; disconnected/missing writes Delivery blocked + audit `integration.delivery_blocked` and no delivery effect.

## Scoped API credentials (M49.B)

`POST /api/v1/api-credentials` body `{name, scopes, expiresAt?}` requires `integrations.manage` at `installation` and returns `201 {credential, token}`. The token (`sbp_...`, at least 20 chars) is shown once; only its SHA-256 hash and a short `keyPrefix` are stored in `api_credential`. `GET /api/v1/api-credentials` lists safe summaries (state, scopes, prefix, expiry, timestamps, revision) and never returns tokens/hashes. Allowed scopes are `connections.read` and `deliveries.read`.

- `POST /api/v1/api-credentials/{id}/rotate` issues a new token, stores its hash/prefix in place, sets `rotatedAt`, increments revision and immediately invalidates the old token; revoked credentials reject rotation with `409 API_CREDENTIAL_REVOKED`.
- `POST /api/v1/api-credentials/{id}/revoke` marks the credential revoked and invalidates it immediately (idempotent repeat returns the revoked summary).
- Machine clients authenticate with `Authorization: Bearer <token>` or `x-api-key: <token>`. Invalid/revoked/expired tokens get `401 UNAUTHENTICATED`; a valid token without the required scope gets `403 FORBIDDEN`. `GET /api/v1/api/connections` requires `connections.read`; `GET /api/v1/api/connections/{id}/outbound-deliveries/{eventId}` requires `deliveries.read`. M60.B extends scopes with `subscriptions.read`, `subscriptions.manage` and `deliveries.retry` for API-key subscription management and explicit retry of exhausted webhook deliveries (see `developer.md`).
- Audit events `api_credential.created`, `api_credential.rotated`, `api_credential.revoked` contain record id, name, prefix and scopes only; never tokens or hashes.

## Signed outbound subscriptions (M49.B)

Each connection can have one outbound subscription with its own AES-256-GCM encrypted signing secret (stored separately in `outbound_subscription_secret`; deleted on rotation/disconnect):

- `PUT /api/v1/connections/{id}/subscription {url, eventTypes}` requires `integrations.manage`. `url` must be http(s) without embedded credentials; `eventTypes` is a non-empty list of event type names (or `*`) validated/deduplicated. Creating or re-enabling a subscription without a secret generates a `whsec_...` signing secret and returns it once; subsequent updates preserve it. Responses/reads/audits never expose the secret.
- `GET /api/v1/connections/{id}/subscription` returns the summary; `POST /api/v1/connections/{id}/subscription/rotate-secret` rotates the signing key (old encrypted secret deleted) and returns the new secret once; `DELETE /api/v1/connections/{id}/subscription` disables it and deletes the secret. Disconnect also disables the subscription and deletes its secret.
- `POST /api/v1/connections/{id}/outbound-deliveries {eventId, eventType, payload}` requires an enabled subscription and subscribed event type (`409 CONNECTION_DISCONNECTED`, `404 SUBSCRIPTION_NOT_FOUND`, `409 SUBSCRIPTION_DISABLED`, `400 EVENT_NOT_SUBSCRIBED`). It enqueues one idempotent job keyed `integration-webhook:{connectionId}:{eventId}` (duplicate eventId returns the same jobId) with kind `integration.webhook`.
- Worker `integration.webhook` (requires `BETTER_AUTH_SECRET` in the worker environment to decrypt the current signing secret) rechecks connection/subscription/secret before and after sending. It POSTs JSON `{id, type, data}` with headers `x-sbp-event-id`, `x-sbp-event-type` and `x-sbp-signature: sha256=<HMAC-SHA256(rawBody, signing secret)>`, timeout 3s, `redirect: "manual"`; only 2xx is success; response bodies are never stored.
- Attempt outcomes are recorded in `delivery` per attempt: `failed` (retry scheduled), `delivered` (success, outbox `integration.webhook.delivered` and audit `integration.webhook_delivered`), `exhausted` (final failure, outbox `job.exhausted` and audit `integration.webhook_exhausted`), or `blocked` (disconnected/rotated/changed subscription, no HTTP effect; audit `integration.delivery_blocked`). A retry keeps the same job, event ID and signed event body; rotation takes effect for outstanding retries because the current secret is decrypted at execution.
- `GET /api/v1/connections/{id}/outbound-deliveries/{eventId}` (session + `integrations.manage`, or API credential with `deliveries.read`) reports `{eventId, disposition: pending|retrying|delivered|exhausted|blocked, jobState, attempts:[{attempt,status,at}]}`; unknown events return `404 DELIVERY_NOT_FOUND`.

## Connection expiry and renewal (M47.C)

- `POST /api/v1/connections` accepts optional `expiresAt` (positive integer epoch ms; `config.expiresAt` is also recognized and validated) and `connectionSummarySchema` returns the normalized `expiresAt:null|number`. Expiry is evaluated against the clock by shared `@sbp/core` `connectionHealth` without mutating the stored test result; `expiresAt <= now` reads as `expired`.
- `POST /api/v1/connections/:id/renew` body `{config?,secret?,expiresAt?}` requires `integrations.manage` and at least one field. It merges config, validates expiry, encrypts/replaces the credential (deleting the previous secret) and resets state to `configured` with cleared capabilities/checkedAt/error; audit `integration.renewed` stores ids/provider/expiry flags only. Testing after renewal returns `connected` with actual scopes.
- `POST /connections/:id/test` and delivery enqueue (`POST /connections/:id/deliveries`, `POST /connections/:id/outbound-deliveries`) return `409 CONNECTION_EXPIRED` with recovery guidance for expired connections without calling the provider or enqueueing. Queued worker delivery/webhook finalizers recheck expiry and record `blocked` with reason `connection_expired` (no outbound delivery/effect). Signed inbound verification for existing connections is unchanged.
- `/admin/setup#provider-recovery` exposes renewal/test controls and recovery guidance; `/admin/integrations` remains absent. Scheduled expiry alerts/notifications and provider qualification remain open.

## Limits

M49.C per-provider qualification (email/payments/calendar/maps/ads), event-driven subscription fan-out from every outbox event (subscriptions currently dispatch explicit outbound deliveries), a dedicated `/admin/integrations` UI (M60.B adds subscription/retry controls and scoped keys to `/admin/developer`), and Playwright automation remain open. Only `test` and `internal` provider adapters exist in M49.A; signed outbound delivery uses the real local HTTP receiver in verification.


## Calendar providers (M15.C)

Connection providers `google` and `outlook` support kind `calendar` credentials/config `{baseUrl}` with Bearer credentials and `calendar.read` capability; see `docs/operations/resources.md` for resource calendar sync, stable block identity, stale/failure semantics and release behavior.
