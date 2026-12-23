# Module management (M54.A)

Built-in manifests are seeded by migration `0003_modules`:

| Module | Requires | Provides routes | Initial state |
| --- | --- | --- | --- |
| `core` | — | `/live`, `/ready`, `/api/v1/version` | active (cannot be disabled) |
| `identity` | `core@1.0.0` | `/api/auth`, `/api/v1/setup`, `/api/v1/installation` | active |
| `authorization` | `identity@1.0.0` | roles/policy routes | active |
| `security` | `authorization@1.0.0` | `/api/v1/audit` | active |
| `exports` | `authorization@1.0.0` | `/api/v1/exports` | inactive (`{"format":"json"}`) |
| `website` | `authorization@1.0.0` | (none yet) | inactive (seeded by M46.A migration 0027 for preset activation) |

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
