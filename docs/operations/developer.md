# Developer tools (M60.A)

`developer.inspect` is an owner bootstrap ability (the owner role now has 24 explicit rules; delegable at installation scope). Migration `0033_developer_tools` (schema level 34) adds:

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

`/admin/developer` (linked from `/` and `/account`) shows the contract-versioned explorer with marked examples, a trace inspector, installed extensions and a manifest preview/confirm-install flow with explicit intent + generated idempotency key. SSR/API/DB checks are local; browser interaction, full M60.B scoped-key/subscription/retry management, M60.C SDK/component publication and independent verification remain open.

## Extension capabilities and M60 validation (M54.C)

Extension manifests may declare optional `actions` and `searchRegistrations` in addition to `routes` and `jobs` (validated identifiers). Trusted extensions use those declarations as an explicit capability allowlist for M54 third-party modules. Untrusted extensions may not declare executable routes, jobs, actions or search registrations (`EXTENSION_INCOMPATIBLE` at install).

Shared `validateExtensionModuleManifest(extension, manifest)` in `apps/web/src/developer.ts` checks extension presence, key/version equality with the installed extension, manifest schema validity, trusted-only module capabilities, duplicate capabilities/requirements, self-requires, and that every module-provided route/action/search registration/job is explicitly declared by the extension. M54 uses this for `POST /api/v1/modules/third-party/validate`, `POST /api/v1/modules/third-party` and activation validation (including dependencies auto-activated in the same transition).
