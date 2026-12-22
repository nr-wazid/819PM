# Decision register

The [shared session](https://chatgpt.com/share/6b2aa1c7-1b70-83ee-9e36-a01d4daa7769?no_universal_links=1) is the source. Turn numbers below are one-based, counting both speakers, including the empty response close to the end. They let a reviewer audit the choices without importing the chat into this workspace.

- Turns 5–27 expand the product to a single-business service platform. Turn 26 contains the numbered scope. Turns 25 and 27 retain the expanded inventory and close feature discovery.
- Turns 75–76 delegate the remaining choices. Turns 78–80 request a durable Codex package. Turns 83–88 emphasize the split between architect, implementer and reviewer. A model name is not a product dependency.
- The active request authorizes specification work only. All designs below the selected architecture, including exact fields, phase gates, provider order and quantitative thresholds, are authored proposals. A proposed default is usable for planning. It has no claim of user approval, runtime proof or licensing clearance.

## Confirmed in the conversation

| ID | User turn | Choice | Consequence for implementation |
| --- | --- | --- | --- |
| D01 | 29 | Independent installations with optional central management | Local startup, serving, sign-in, scheduling and recovery survive disconnection. |
| D02 | 31 | Bundled first-party capabilities and controlled extensions | Every core journey can run without buying a plugin. |
| D03 | 33 | Modular monolith with separable workers | One application core, local and separate worker modes, durable handoff. |
| D04 | 35 | Native SQLite and PostgreSQL | Test both from the first schema. Supply a verified migration path. |
| D05 | 39 | Standalone, managed and Cloudflare serverless profiles | Keep three qualification tracks and publish evidence per configuration. |
| D06 | 41 | Separate database per business, single-business first | Resolve one installation per request or job. No shared business tables or required tenant framework. Ash and Elixir remain future options only. |
| D07 | 45 | Next.js with React and Hono | One framework for all surfaces. Domain logic has no framework imports. |
| D08 | 47 | Embed Hono in Next.js | One web entry point and port. In-process callers use application services. |
| D09 | 49 | Drizzle | Domain repositories and dialect-specific migrations share behavioral tests. |
| D10 | 51, 53 | Pluggable queues | Turn 53 revises the earlier choice. Start with persistent database jobs, then BullMQ on Redis and Cloudflare Queues. |
| D11 | 55 | RustFS for self-hosted objects | Use RustFS in standalone and managed, R2 on Workers. Verify operations per provider. |
| D12 | 57 | Better Auth plus centralized authorization | Identity and grants have distinct owners. Every entry point checks capabilities and resource scope. |
| D13 | 59, 61 | Component registry and selected modern UI stack | shadcn/ui admin and Aceternity website direction, subject to compatibility and redistribution rights. See [stack](TECH_STACK.md). |
| D14 | 63 | Hybrid Studio with Puck | Business and advanced modes share a platform-owned document and renderer. |
| D15 | 65 | Incremental hybrid publication | Release a consistent snapshot without application deployment. Keep operational actions dynamic. |
| D16 | 67 | Hybrid CMS | Typed collections and custom fields coexist with constrained business tables. |
| D17 | 69 | Pluggable search | Native first. Qualify Meilisearch and Typesense on the same visibility tests. |
| D18 | 71 | Pluggable caching | Memory, Redis and Cloudflare-specific stores. Never authorize or allocate from cache. |
| D19 | 73 | Hybrid live updates | SSE for updates, WebSockets for interactive traffic and polling as fallback. |

## Delegated defaults from turn 76

| ID | Proposal | Review trigger |
| --- | --- | --- |
| D20 | Local notifications plus transactional outbox, versioned events and idempotent consumers | Before the first multi-record write and worker restart test. |
| D21 | Durable workflow interpreter with React Flow editing | Before persisting the first workflow. Demonstrate resume and bounded execution. |
| D22 | Provider adapters with scoped credentials and delivery isolation | Before connecting the first account. Separate local eligibility from provider success. |
| D23 | Provider-neutral AI tools via Vercel AI SDK | Before external inference. Require minimized inputs, tool validation and human approval for consequences. |
| D24 | First-party manifests and a permissioned SDK | Before loading extensions. Untrusted contributions default to declarative data. |
| D25 | Versioned REST, OpenAPI, Hono RPC and Zod | Before the first client. Reconcile generated and runtime schemas. |
| D26 | Central privacy, access, audit and retention controls | Before processing identifying information. Review each market and data class. |
| D27 | OpenTelemetry, structured Pino logs and local diagnostics | Before the first asynchronous flow. Prove correlation and redaction. |
| D28 | Vitest, real data services, Playwright, Storybook, contract, load and dependency checks | Define blocking tests before every increment. |
| D29 | Docker first, optional management, scheduled backup and controlled update | Before any persistent pilot. Demonstrate restore and safe migration. |
| D30 | pnpm workspace and Turborepo with one web app and separable workers | Evaluate at K01. Introduce packages only when a real use exists. |

## Resolving apparent conflicts

| Tension | Working resolution |
| --- | --- |
| Shared hosting versus a simple installation | Qualify standalone first. Add a trusted resolver and bounded per-business pools in managed hosting. Never require a central lookup on each page. |
| Hybrid editor versus arbitrary custom code | Permit registered components, typed styling and isolated public embeds. Keep server extensions operator-installed and reviewed. |
| Shared engines versus sixty-two modules | Capability numbers are traceability IDs. A record has one owner. Several capabilities may live in a single package. |
| Big product versus manageable execution | Retain the entire scope. Ship internal checkpoints with explicit gaps. Never equate the first increment with module completion. |
| Cloudflare versus traditional transactions | Use the same outcomes and separate database strategies. Leave an unproven pairing unqualified. Track its remaining work in [validation](VALIDATION.md). |

Change a decision by adding a dated entry here with old and new behavior, evidence, affected IDs, migration, rollback and revised acceptance cases. Mark the replaced entry explicitly. Ask the owner about a scope cut, a new mandatory fee, a changed trust boundary or a reversal of a confirmed choice. Resolve ordinary implementation details from evidence and record them without a new questionnaire.
