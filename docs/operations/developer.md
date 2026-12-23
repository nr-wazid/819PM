# Developer tools (M60.A)

`developer.inspect` is an owner bootstrap ability (the owner role now has 27 explicit rules; delegable at installation scope). Migration `0033_developer_tools` (schema level 34) adds:

- `developer_client` — hashed scoped developer client tokens (`secret_hash`, `secret_ref`, scopes, revocation).
- `extension` — installed extension registry keyed by extension key (version, manifest, trust, state, revision).
- `developer_trace_ref` — trace → event → delivery/extension reference map.
- `developer_idempotency` — stored responses for explicit idempotent developer mutations.

## Versioned API explorer

`GET /api/v1/developer/operations` returns `{contractVersion:"1.0.0", apiMajor:1, operations:[...]}` for the caller's current grants. Schemas are generated with `z.toJSONSchema` from the shipping `@sbp/contracts` schemas, never hand-copied. Each operation carries method/path, mutation flags (`requiresIntent`, `requiresIdempotency`), required grant (`ability` or API `apiScope`), request/response JSON schemas and `examples` whose `markedAsExample` is always `true` (never live secret values). `GET /api/v1/developer/operations/{id}` returns one allowed operation or `403 FORBIDDEN` when the caller's grants do not include it.

A session uses policy grants (`developer.inspect` required, `integrations.manage` for API-scope operations); a developer client only sees operations whose required grant is in its scopes. A restricted client with only `developer.inspect` therefore sees trace/extension operations but not `connections.create` (and never its `secret` field), `apiConnections.list` or `apiDeliveries.get`.

## Developer clients

- `POST /api/v1/developer/clients` requires a session with `developer.inspect`, `x-sbp-intent: developer.client.create`, an `Idempotency-Key` (8–120 chars), unique client scopes (`developer.inspect`, `integrations.manage`, `connections.read`, `deliveries.read`) and `{name, scopes}`. It returns `201 {client, secret}` once; the raw `sbp_dev_...` secret is derived from the installation secret + actor + idempotency key and only its SHA-256 hash is stored. Replaying the same key/body returns the same client/secret without duplicate audit; reusing the key for another body returns `409 IDEMPOTENCY_CONFLICT`; duplicate names return `409 DEVELOPER_CLIENT_NAME_CONFLICT`; audit `developer.client_created` contains only IDs/name/scopes/revision.
- `GET /api/v1/developer/clients` lists safe summaries.
- `POST /api/v1/developer/clients/{id}/revoke` requires session `developer.inspect`, `x-sbp-intent: developer.client.revoke` and `Idempotency-Key`; it sets `revokedAt` (idempotent) and audits `developer.client_revoked` once. Revoked or unknown credentials return `401 UNAUTHENTICATED` immediately. Clients authenticate with `Authorization: Bearer <sbp_dev_...>` or `x-developer-key`.

## Trace inspector and redaction

`GET /api/v1/developer/traces/{trace}` (session `developer.inspect` or developer client with `developer.inspect`) returns `{trace, operations, events, deliveries}`:

- `operations`: trace spans (`request` with method/path/statusCode/duration, `job`, `provider`) and audit entries (`action`, outcome, redacted change), all carrying the correlation ID.
- `events`: outbox events for the trace with recursively redacted payloads (keys matching password/secret/token/credential/cookie/authorization/api-key/email/phone/ssn/body/content/headers/signature/config become `[redacted]`; `sbp_`/`whsec_`/bearer strings are redacted).
- `deliveries`: outbound webhook delivery keys recorded in `developer_trace_ref` at enqueue, with current disposition (`pending|retrying|delivered|exhausted|blocked`), job state and attempt statuses (no secrets/payloads).

Unknown traces return `404 TRACE_NOT_FOUND`. Webhook delivery enqueue records the `developer_trace_ref` so a real API operation with a supplied `x-trace-id` resolves to its final webhook result (`integration.webhook.delivered` event + delivery attempts).

## Extension registry

- `POST /api/v1/developer/extensions/preview` body `{manifest, trust}` validates the manifest shape and returns `{compatible, issues, requiredScopes, requiredPermissions, changes{currentVersion,nextVersion,replaces,declarative,routeCount,jobCount}, pendingJobs}`. Checks include API major compatibility, declared scopes supported by this installation, duplicate scopes/permissions, and untrusted extensions remaining declarative (no `routes`/`jobs`). Preview does not mutate state.
- `POST /api/v1/developer/extensions/install` requires `x-sbp-intent: developer.extension.install` + `Idempotency-Key`, session or client `developer.inspect` (client scope) and a compatible manifest. In one durable transaction it checks idempotency, upserts `extension` (state `installed`), audits `extension.installed`, emits outbox `extension.installed` v1 `{extensionKey, version, trust, previousVersion, declarative}`, records a trace ref (`extension:<key>`) and stores the idempotent response. Incompatible manifests return `400 EXTENSION_INCOMPATIBLE`; duplicate key/body replays without duplicate writes; key reuse with different body returns `409 IDEMPOTENCY_CONFLICT`. A failure mid-install rolls back registry, audit, event, trace ref and idempotency rows while leaving existing registry and jobs unchanged; retry succeeds.
- `GET /api/v1/developer/extensions` lists installed extensions (`key`, `version`, manifest, trust, state, revision).

## UI

`/admin/developer` (linked from `/` and `/account`) shows the contract-versioned explorer with marked examples, a trace inspector, installed extensions, a manifest preview/confirm-install flow with explicit intent + generated idempotency key, and the M60.B scoped-key/subscription/retry panel below. SSR/API/DB checks are local; browser interaction, M60.C SDK/component publication and independent verification remain open.

## Extension capabilities and M60 validation (M54.C)

Extension manifests may declare optional `actions` and `searchRegistrations` in addition to `routes` and `jobs` (validated identifiers). Trusted extensions use those declarations as an explicit capability allowlist for M54 third-party modules. Untrusted extensions may not declare executable routes, jobs, actions or search registrations (`EXTENSION_INCOMPATIBLE` at install).

Shared `validateExtensionModuleManifest(extension, manifest)` in `apps/web/src/developer.ts` checks extension presence, key/version equality with the installed extension, manifest schema validity, trusted-only module capabilities, duplicate capabilities/requirements, self-requires, and that every module-provided route/action/search registration/job is explicitly declared by the extension. M54 uses this for `POST /api/v1/modules/third-party/validate`, `POST /api/v1/modules/third-party` and activation validation (including dependencies auto-activated in the same transition).


## Scoped API keys, subscription management and explicit delivery retry (M60.B)

**Scoped API key scopes:** `api_credential` scopes now accept `connections.read`, `deliveries.read`, `subscriptions.read`, `subscriptions.manage` and `deliveries.retry` (previously only the first two). `POST /api/v1/api-credentials` (session + `integrations.manage`) and rotation/revocation continue to store only SHA-256 token hashes and expose the token once; invalid/revoked/expired keys return `401 UNAUTHENTICATED` immediately on the next request, and a valid key lacking the route's exact scope returns `403 FORBIDDEN`. Developer clients accept the same new scopes (up to 8). Revoking either an API key or a developer client invalidates its next request immediately without changing subscription or audit state.

- **Subscription management by scoped key:**
  - `GET /api/v1/api/connections/{id}/subscription` requires `subscriptions.read`; returns `{subscription}` and never returns the signing secret. Missing connection `404 CONNECTION_NOT_FOUND`; no subscription `404 SUBSCRIPTION_NOT_FOUND`.
  - `PUT /api/v1/api/connections/{id}/subscription` requires `subscriptions.manage` body `{url, eventTypes}` with the same URL/event validation as the session route; creates/re-enables with a one-time `whsec_` secret or updates while preserving the existing encrypted secret. Audit `integration.subscription_saved` records actor `api_credential:<id>`, connection/subscription ids, host, event types, `signingIssued` and `caller:"scoped_key"` — never the secret.
  - `POST /api/v1/api/connections/{id}/subscription/rotate-secret` requires `subscriptions.manage`; issues a new `whsec_` secret once, replaces the encrypted `outbound_subscription_secret` row, audits `integration.subscription_secret_rotated` without the secret, and sets `revision`. Outstanding worker retries decrypt the current secret.
  - `DELETE /api/v1/api/connections/{id}/subscription` requires `subscriptions.manage`; disables the subscription and deletes its secret, auditing `integration.subscription_disabled`.
- **Explicit failed-delivery retry:** `POST /api/v1/api/connections/{id}/outbound-deliveries/{eventId}/retry` requires `deliveries.retry`, and the matching session route `POST /api/v1/connections/{id}/outbound-deliveries/{eventId}/retry` requires `integrations.manage` for the admin UI. Only a job in `failed` state (permanently exhausted after automatic retries) can be retried: the same durable job id, event id and attempt history are reused with state reset to `pending` at the current clock time; the worker's next run uses the current encrypted signing secret and preserves the event ID/body. Success returns `202 {jobId, state:"pending"}`; missing delivery `404 DELIVERY_NOT_FOUND` (or connection `404 CONNECTION_NOT_FOUND`); pending/leased/completed/cancelled jobs `409 DELIVERY_NOT_RETRYABLE`; concurrent attempt change `409 STALE_ATTEMPT`. Audit `integration.delivery_retry_requested` records ids, previous attempt/state, `mode:"explicit"` and no payload/secret. While the retried job is pending, delivery disposition reports `retrying` even though the latest stored attempt is `exhausted`; after worker success the new attempt records `delivered`, emits `integration.webhook.delivered` once and the disposition becomes `delivered`/`completed`.
- **Explorer contract additions:** `GET /api/v1/developer/operations` includes `apiSubscriptions.get` (`subscriptions.read`), `apiSubscriptions.upsert`, `apiSubscriptions.rotateSecret`, `apiSubscriptions.disable` (`subscriptions.manage`) and `apiDeliveries.retry` (`deliveries.retry`), each generated from the shipping schemas with examples marked as examples. A developer client sees only operations whose grant matches its scopes; a `developer.inspect`-only client still sees none of these or the connection secret schemas.
- **UI:** `/admin/developer` adds a **Scoped keys, subscriptions and failed delivery retry** panel: create/list/rotate/revoke scoped API keys with one-time secret display, select a webhook connection and create/update/rotate/disable its subscription without re-showing saved secrets, explicitly retry a failed event ID and inspect resulting disposition/job/attempts. It is SSR/API/DB verified locally; browser automation remains open.

**Limits:** M60.C SDK publication is covered below; provider qualification, Playwright interaction, independent verifier/protected CI and remaining P1 B/C/P2–P8 increments remain open.

## SDK contracts and declared registrations (M60.C)

- Extension manifests now accept optional declarations for `components`, `routes`, `adminPages`, `widgets`, `actions`, `providers`, `permissions` (existing array) and `subscribers` in addition to `jobs` and `searchRegistrations`. Strict schema validation rejects unknown declaration categories before preview/install. Duplicate declarations in any list return preview issue `registration_duplicate`; untrusted extensions cannot declare executable/registration categories (components, routes, admin pages, widgets, actions, providers, subscribers, jobs, search) and remain declarative (`untrusted_executable_claims`).
- `GET /api/v1/developer/sdk` (session `developer.inspect` or developer client with `developer.inspect`) publishes `{contractVersion, apiMajor, kinds, contracts:{component,route,adminPage,widget,action,provider,permission,subscriber}, installed, rules}`. Each contract entry contains a JSON Schema generated with `z.toJSONSchema` from the shipping `@sbp/contracts` descriptor schemas (`sdkComponentContractSchema`, `sdkRouteContractSchema`, `sdkAdminPageContractSchema`, `sdkWidgetContractSchema`, `sdkActionContractSchema`, `sdkProviderContractSchema`, `sdkPermissionContractSchema`, `sdkSubscriberContractSchema`) and a clearly example-only descriptor. `installed` lists every installed extension's declared keys per category; schemas/keys never include secrets. The operation also appears in the versioned explorer as `developer.sdk`.
- Third-party modules may declare `provides` entries for `components`, `adminPages`, `widgets`, `providers`, `subscribers` and `permissions` alongside routes/actions/search/jobs. `validateExtensionModuleManifest` checks every provided key against the installed extension manifest declarations; undeclared keys return `undeclared_capability` with the exact kind/key/field at `/api/v1/modules/third-party/validate`, and `/api/v1/modules/third-party` rejects the whole registration with `409 UNDECLARED_CAPABILITY` before any manifest/activation/audit/outbox write. Valid declared registrations persist all capabilities and remain subject to module transitions.
- `/admin/developer` includes an **SDK contracts and registrations** panel showing published contract kinds/schemas/examples, rules and installed declarations. SSR/API/DB checks are local; browser automation remains open.

**Limits:** Provider qualification, executable extension runtime loading beyond declarative/declared registry checks, Playwright interaction, independent verifier/protected CI and remaining P1 B/C/P2–P8 increments remain open.
