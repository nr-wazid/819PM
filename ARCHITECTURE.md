# Architecture and ownership

**Target** — one TypeScript modular monolith per product, one business context per operation, one primary Next.js web application. Run durable jobs in the same installation or a separate worker. [Decisions D01–D19](DECISIONS.md) set the constraints. The layout, seams and sequences here are proposed implementation guidance.

```text
verified host or installation binding
  ├── public website and versioned renderer
  ├── admin, Studio and customer portal in Next.js
  └── versioned Hono API embedded in Next.js
          ↓
installation context + session/subject + policy + input contract
          ↓
application command or scoped query  ←  authorized worker / workflow / tool
          ↓
owning business module  ↔  named domain ports and shared engines
          ↓
business database  →  outbox  →  due work  →  worker  →  provider
          ↕                                    ↓
immutable objects and releases           projections and notifications

optional management service  →  scoped operator operations only
```

Server-rendered views call application queries directly. The API, server actions, imports, scheduler and AI tools converge before authorization and validation. A rule that exists only in a button, middleware or worker is missing from the product.

## Boundaries that prevent duplicate implementations

| Boundary | Authority | Clients obtain |
| --- | --- | --- |
| Installation and identity | Runtime resolves the business from trusted host configuration. M50 owns users, M51 determines access and M53 records sensitive outcomes. | A request-scoped context, effective actor and policy result, never a caller-selected database. |
| Design and delivery | M02 owns editable composition, M03 typed entries, M04 approved media, M44 tokens, M01 route and release truth. | Pinned snapshot for public rendering or narrowly scoped draft preview. |
| Customer and intake | M16 owns contacts, M10 submissions, M52 permission to use data, M19 verified customer association. | Canonical references, provenance and purpose-specific projections. A contact alone grants no account access. |
| Business operations | M13 hours, M14 terms, M15 resources, M17 reservations, M18 queue position. | Versioned inputs, price snapshot and availability quote. Only M17 can allocate capacity. |
| Sales | M34 terms, M35 fulfilment, M36 settlement, M37 issued records, M22 discount reservations, M30–33 program balances. | Immutable agreement and movement references. Only the owning ledger changes its balance. |
| Outreach | M20 plan, M23–25 delivery, M26 message order, M49 provider connection, M52 suppression. | Delivery states, eligible recipients and traceable failures. Jobs cannot waive a withdrawal. |
| Automation and information | M40 orchestrates approved effects, M41 derives metrics, M48 proposes tool actions. | Replayable projections and typed commands. A report never edits its sources. |

Every capability has [one module page](FEATURES.md). Reuse the [fifteen engines](specs/engines/README.md) through narrow ports. Reference the [record conventions](specs/database/README.md) and [contract index](specs/api/catalog.md) before adding a field or method.

## Future paths and import direction

No directory in this table is a request to scaffold it in advance.

| Future location | Owns | Must stay out |
| --- | --- | --- |
| `apps/web/app/` | Public routes, `/admin`, `/studio`, `/portal`, `/api/auth/[...all]`, `/api/v1/[[...route]]` and operational probes | ORM, settlement, eligibility and permission decisions |
| `apps/web/src/http/` | Hono composition, request parsing, authentication binding, typed errors, OpenAPI | A second service implementation or self-HTTP for server views |
| `apps/worker/` | Polling, schedules, delivery leases and handler composition | Duplicate domain transitions |
| `apps/control-plane/` | Later optional enrollment, version, license, health and remote operation metadata | Business content, customer records, permanent broad credentials |
| `packages/core/`, `packages/contracts/` | Context, time, typed errors, ports, IDs, request and event schemas | Framework objects, active database clients |
| `packages/modules/<slug>/` | `domain` pure rules, `application` use cases and transaction coordination, `ports` required interfaces, `public` exports | Imports of other modules' internals, React and provider SDKs |
| `packages/database/` | Drizzle dialect definitions, owner-specific repositories, migrations, scoped units of work | Product decisions hidden in generic CRUD helpers |
| `packages/auth/`, `permissions/`, `events/`, `queue/`, `storage/`, `cache/`, `search/`, `realtime/` under packages | Platform policy and infrastructure implementations selected at composition | Mutable process-global business context |
| `packages/studio/`, `renderer/`, `ui/` under packages | Editor adapter, portable renderer and operational UI primitives respectively | Shipping the editor bundle or admin theme on public pages |
| `packages/workflow/`, `integrations/`, `ai/`, `sdk/` under packages | Domain-independent execution and adapter boundaries when used | Direct access to another owner's state |
| `infrastructure/`, `scripts/`, `tests/`, `specs/` | Deployment definitions, operational utilities, cross-module trials and these contracts | Production demo seeds or credentials |

The module slug comes from the filename without the numeric prefix. A page describes responsibility, not necessarily a separate package. Start with folders at a real boundary. Clients import a module's public entry, which exposes application commands, scoped queries, types and events. The application composes repositories and providers. Adapters depend inward on ports. Enforce import rules in CI and reject cycles.

## Execution rules

1. **Read** a scoped projection. Check permissions before pagination, totals, serialization, export or caching. Public read models are allowlists. Filter by business, locale, active release and visibility. Do not expose a draft to fill a cache miss.
2. **Write** through one owner. Resolve and recheck scope, normalize input, acquire idempotency and locks, validate invariants, save records, audit, outcome and outbox in one business transaction. When a coupled invariant spans owners, pass the same unit of work through explicit command ports. No remote call while holding a lock.
3. **Deliver** on a durable path after commit. A failed email does not roll back a booking. A failed payment does not produce a paid receipt. Use [event recovery](specs/api/events.md) to reconcile ambiguous effects.
4. **Cache** immutable public artifacts by installation, release, language, normalized route and rendering variant. Resolve the live pointer, maintenance and revocation before serving. Use versioned projections for public dynamic fragments. Bypass shared caching for private, personalized, preview, checkout and inventory responses.
5. **Reconnect** using an authorized cursor. SSE hints refresh progress and notifications. WebSockets carry chat. Polling queries the same ordered source. Detect gaps, reauthorize subscriptions and reload a safe snapshot on cursor expiry.
6. **Disable** in dependency order. Detect required modules, active public actions and running work first. Pause intake, drain or park work, detach registrations, invalidate caches and retain data. Uninstall and erasure are distinct reviewed operations.

## Review findings carried into the design

- **Atomic publication and fresh facts** coexist by pinning the design while reserving fresh queries for live state. Details are in the [publication contract](specs/engines/publishing.md).
- **Queue selection and durability** are independent. Persist the business event first. An external broker is an optional delivery path. Database adapters must demonstrate the same observable result.
- **Portability ends where an invariant fails.** The Workers adapter must prove complete conditional writes. A database with only a successful HTTP response has passed no contention test. See the [transaction plan](specs/database/transactions.md).
- **No mandatory paid service** applies to the basic local path. A provider-dependent action advertises exactly its prerequisites. Never generate a fake result as fallback.
- **Owner simplicity** comes from presets and permissions applied to real capabilities. The renderer, calendar and workflows do not contain clinic or café branches.
