# Integrations (M49.A)

`integrations.manage` (owner bootstrap ability) controls connections.

- `POST /api/v1/connections` creates a connection from `{kind, provider, label, config, scopes?, secret?}`. `provider:"test"` is an external HTTP provider requiring a secret (AES-256-GCM encrypted in separate `connection_secret` table; responses never expose it); `provider:"internal"` requires no secret. Responses/list omit secrets.
- `POST /api/v1/connections/{id}/test {}` loads and decrypts the credential, calls the provider's bounded non-mutating capability endpoint (timeout 3s; failures record safe error codes without response bodies), updates connection state/capabilities/checkedAt, records probe `integration:{id}` for M57, audit `integration.tested` and outbox `integration.checked {connectionId,state}`; returns `{capabilities,checkedAt,state}`.
- `POST /api/v1/connections/{id}/disconnect {}` sets state disconnected, clears secretRef and deletes encrypted secret; emits audit. Future tests return `409 CONNECTION_DISCONNECTED`.
- `POST /api/v1/integrations/inbound/{connectionId}` verifies `x-provider-signature` HMAC-SHA256 over raw body before deduplication/receipt. Invalid proof returns `401 INVALID_SIGNATURE` with no inbound/business rows. Valid requests insert unique `(connection, providerId)` inbound; duplicates return `{status:"duplicate"}` with no new business effect; first receipt emits audit and outbox `integration.received`.
- `POST /api/v1/connections/{id}/deliveries {eventId}` enqueues an idempotent `integration.delivery` job. Worker rechecks connection state inside finalization: connected writes Delivery delivered + outbox `integration.delivered`; disconnected/missing writes Delivery blocked + audit `integration.delivery_blocked` and no delivery effect.

## Limits

M49.B scoped API credentials/rotation/signed outbound subscriptions, M49.C per-provider qualification (email/payments/calendar/maps/ads), admin integrations UI, and Playwright automation remain open. Only `test` and `internal` provider adapters exist in M49.A.
