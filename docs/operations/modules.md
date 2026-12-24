# Module management (M54.A)

Built-in manifests are seeded by migration `0003_modules` and extended by `0027_presets` and `0087_preset_feature_modules`:

| Module | Requires | Provides routes | Initial state |
| --- | --- | --- | --- |
| `core` | — | `/live`, `/ready`, `/api/v1/version` | active (cannot be disabled) |
| `identity` | `core@1.0.0` | `/api/auth`, `/api/v1/setup`, `/api/v1/installation` | active |
| `authorization` | `identity@1.0.0` | roles/policy routes | active |
| `security` | `authorization@1.0.0` | `/api/v1/audit` | active |
| `exports` | `authorization@1.0.0` | `/api/v1/exports` | inactive (`{"format":"json"}`) |
| `website` | `authorization@1.0.0` | `/admin/studio`, `/admin/site` | inactive (M46.A migration 0027; routes declared by M46.B migration 0087) |
| `catalog` | `authorization@1.0.0` | `/catalog`, `/admin/catalog`, `/api/v1/public/catalog`, `/api/v1/public/catalog/availability` | inactive (M46.B migration 0087) |
| `appointments` | `authorization@1.0.0`, `catalog@1.0.0` | `/book`, `/admin/bookings`, `/api/v1/public/booking/availability`, `/api/v1/public/booking/holds` | inactive (M46.B migration 0087; M17 booking capability) |
| `forms` | `authorization@1.0.0` | `/forms/:key`, `/admin/forms`, `/api/v1/public/forms/:key`, `/api/v1/public/forms/:key/submissions` | inactive (M46.B migration 0087) |
| `documents` | `authorization@1.0.0` | `/portal/documents`, `/admin/documents`, `/api/v1/document-checklists`, `/api/v1/portal/documents` | inactive (M46.B migration 0087) |

M46.B industry presets use these built-in manifests to advertise only functional paths from installed modules (`@sbp/core` owns the functional path registry); the legacy `booking` key stays unregistered so the M46.A missing-module fixture remains testable. Route gating remains limited to `/api/v1/exports`; the added manifests declare their functional page/API routes in the registry without changing availability of existing routes.

## API (requires `modules.configure` at `installation` scope)

- `GET /api/v1/modules` returns manifests, activation state/config/generation, dependencies, all dependants, active blocking dependants (`blockedBy`), the deduplicated `registeredRoutes`, and policy revision.
- `POST /api/v1/modules/{key}/transition` body `{target: "active" | "inactive", generation}`:
  - Checks the expected generation (`409 STALE_GENERATION` otherwise), rejects cycles with the exact dependency path (`409 DEPENDENCY_CYCLE`), missing/incompatible dependencies, core disable (`409 CORE_MODULE`), active dependants (`409 DEPENDANTS_ACTIVE` listing blockers) and route conflicts (`409 ROUTE_CONFLICT`).
  - Enabling resolves dependencies in order (activating missing dependencies in the same transaction), increments generation per changed module, keeps configuration untouched, records transition stages `prepare`/`activate`, writes audit `module.transition` and outbox `module.changed` per changed module.
  - Disabling records stages `drain`/`disable`, increments generation, removes routes from the active set, retains configuration, writes the same audit/outbox trail.
  - An unexpected failure rolls back state; a `failed` transition row is recorded best-effort and the previous state/config remain usable; retry succeeds without duplicate route registration.
- `/api/v1/exports` checks that the `exports` module is active and returns `403 MODULE_DISABLED` otherwise.
- Admin UI: `/admin/modules` lists modules, generations, dependencies, blocking dependants, config and routes, with enable/disable controls; linked from `/account` and `/`.

## Limits

- Route gating is wired for `/api/v1/exports`; the other built-in routes remain always available while their registration is tracked in the registry (full route/worker/search/component adapter gating and generation checks arrive with M54.B/M60 and module owners).
- Manifest editing/registration API, migration preparation hooks, live page references/scheduled-work impact queries, and cascade disable are not implemented yet. The UI is SSR/API verified; Playwright browser interaction remains pending.

## Module bindings, disable guards and worker generation (M54.B)

Migration `0032_module_bindings` (schema level 33) adds nullable `module_key`/`module_generation` bindings to `job` and declares built-in module `provides` metadata: `exports` now publishes action `exports.run` and search registration `exports.runs` alongside its route.

- **Published actions block disable:** `GET /api/v1/modules` now returns `registeredSearch` from active modules plus per-module `liveActions` extracted only from the active live site release manifest (node props `action`, e.g. `exports.run`, with page key, locale, path and release ID). Disabling a module whose `provides.actions` matches a published live action is refused with `409 MODULE_IN_USE` listing the action/page/path in the error; state, generation, routes, search registrations and audit remain unchanged. Drain by publishing/removing the action first; after draining, disable succeeds (`drain`/`disable` stages).
- **Route and search registration:** enabling/disabling atomically adds/removes `registeredRoutes` (`/api/v1/exports`) and `registeredSearch` (`exports.runs`) once per active module. `/api/v1/exports` stays `403 MODULE_DISABLED` while inactive; `/admin/modules` shows search registrations and published actions.
- **Module-bound jobs pause and resume:** jobs enqueued with `requiredModule` (currently `export` jobs via `POST /api/v1/exports`) store `module_key` and bind `module_generation` when claimed. While the module is inactive, `claimNextDue` skips the pending job without consuming an attempt; after re-enable the next claim binds the new active generation and processes it once.
- **Stale workers stop:** an in-flight job claimed at an older module generation is checked before side effects/finalization. If the module is inactive or its generation changed (including disable then re-enable replacement), the worker cannot deliver/complete; it releases the job back to pending with attempt result `module_paused`, records a redacted `job.module_paused` audit (`jobId`, `moduleKey`, claimed/current generation, state, mode; no payload), and advances fence. A replacement worker later claims the job at the new generation and completes it once. Job delivery/outbox remains exactly-once.
- **Evidence limits:** M54.B is verified with local production-build/API/worker/DB checks on SQLite and PostgreSQL; full route adapter gating for modules beyond `exports`, manifest editing/registration, M60 manifest validation, browser automation and independent verification remain open. M54.A limits above still apply.

## Third-party manifest validation with M60 (M54.C)

Migration `0036_module_sources` (schema level 37) adds `manifest.source` (`builtin|third-party`) and `manifest.extension_key` (required for third-party, null for builtin) with checks. Built-in modules remain `source:'builtin'`; `GET /api/v1/modules` exposes `source` and `extensionKey` on each module summary.

- **Declared capabilities:** M60 extension manifests may declare `routes`, `jobs`, `actions` and `searchRegistrations`. Untrusted extensions remain declarative (declaring any route/job/action/search registration fails M60 install validation with `EXTENSION_INCOMPATIBLE`). Trusted declared capabilities are the allowlist for a third-party module manifest.
- **Validation preview:** `POST /api/v1/modules/third-party/validate` (session + `modules.configure`) body `{extensionKey, manifest}` validates a manifest `{key, version, requires, provides:{routes?,actions?,searchRegistrations?,jobs?}, configSchema?}` against the installed M60 extension with shared `validateExtensionModuleManifest`. Response `{valid, extensionKey, issues, capabilities}` reports `extension_missing`, `extension_key_mismatch`, `extension_version_mismatch`, `invalid_extension_manifest`, `untrusted_extension_capabilities`, `duplicate_capability`, self/duplicate requirements and every `undeclared_capability` (`kind` route/action/search/job + key).
- **Registration:** `POST /api/v1/modules/third-party` body `{extensionKey, manifest}` requires session `modules.configure` and a valid declaration match; undeclared capabilities return `409 UNDECLARED_CAPABILITY`, missing extension `404 EXTENSION_NOT_FOUND`, other validation failures `409 EXTENSION_INCOMPATIBLE`, existing key `409 MODULE_ALREADY_EXISTS`, and no manifest/activation/audit/outbox rows for rejected attempts. Accepted manifests insert `manifest` with `source:'third-party'` + `extension_key` and an `inactive` activation at generation 1, audit `module.manifest_registered` (IDs/counts only) and outbox `module.manifest_registered`; response `201 {module:{key,version,state,generation,requires,provides,capabilities}}`.
- **Activation guard:** `POST /api/v1/modules/{key}/transition` passes a validator into `tx.modules.applyTransition`; every module in the activation order (including auto-activated third-party dependencies) is revalidated against the current M60 extension registry before any state/route/audit/outbox change. If the extension declaration was replaced and no longer declares a capability, activation returns `409 UNDECLARED_CAPABILITY` (or `EXTENSION_NOT_FOUND`/`EXTENSION_INCOMPATIBLE`) and leaves activation generation/state, routes, search registrations and events untouched. Restoring the extension declaration lets activation succeed once at the next generation.
- **Persistence/observation:** activation changes still use prepare/activate transition stages and `module.changed` outbox events; restart keeps third-party source/extension binding, states, generations and single route/search registrations. `/admin/modules` shows source/extension key.
