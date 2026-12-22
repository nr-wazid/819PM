# Technology responsibilities

Read this with [the decision register](DECISIONS.md). “Selected” is a design direction subject to an actual release and configuration check. “Default” is a proposed first implementation. “Candidate” requires an evidenced need. Pin compatible versions and record licensing, support and tests in [validation](VALIDATION.md) when the relevant work starts. No dependency has been installed in this project.

| Layer | Choice | Adoption boundary |
| --- | --- | --- |
| Language and runtime | TypeScript. Node.js first, Bun compatibility track and Cloudflare Workers profile | Start from a supported Node release with one locked toolchain. Prove Bun separately including production start, native drivers and jobs. |
| Web and API | Next.js and React, embedded Hono | One web process. Typed Hono RPC for clients, versioned REST with OpenAPI for external callers, Zod for runtime contracts as proposed in D25. |
| Data | Drizzle, SQLite, PostgreSQL and Workers D1 | Same owner contracts, per-dialect migration and race tests. No transparent driver substitution. |
| Identity | Better Auth plus application permission engine | Auth adapter owns identity schema and sessions. Business roles, field masking, ownership and policy revision live in M51. |
| Objects | RustFS on conventional hosts, R2 for Workers | S3-compatible port, separate quarantine, public, private and backup destinations. Additional S3 targets require conformance. |
| Work | Persistent database queue first, BullMQ with Redis, Cloudflare Queues | Stable effect keys and due times remain portable. Add scheduler, lease and outbox evidence before relying on a provider. |
| Cache and search | Memory, Redis, Cloudflare Cache API and KV where appropriate. Native search, Meilisearch, Typesense | Version public cache keys. No authorization, slot or payment decisions from a stale replica. Native database search first. |
| Live traffic | SSE, WebSockets and polling | Separate transport negotiation from message order, receipt and authorization. |
| Admin | Tailwind CSS, shadcn/ui, accessible primitives and platform tokens | Own components in one registry. Lucide and Radix are candidates for icons and primitives. Shared components require Storybook states. |
| Public design | Aceternity UI direction. Magic UI, React Bits and Tailark as additional sources. Origin UI and Kibo UI for specialized operational controls | Normalize selected components individually after rights review. Use original accessible building blocks if reuse rights are unresolved. Keep public and admin styles independent. |
| Forms and data | TanStack Form with Zod, TanStack Table and Query, Zustand, dnd-kit, Motion | Form state differs from persisted form definitions. Use Query for server state, local state for local operations, Zustand for complex editor state. Require keyboard alternatives and reduced motion. |
| Charts | Recharts for ordinary charts, Tremor patterns, ECharts for advanced graphics | Adopt only for actual measures. Load on demand. Always expose a corresponding data table and formula. |
| Studio and content | Puck editor adapter, platform document and renderer | Evaluate Tiptap for structured content, Monaco for restricted code editing, next-intl for interface localization. Keep business translations in M08. |
| Specialized editors | React Flow for workflows, React Email for rendering as defaults | Evaluate Easy Email, FullCalendar, date controls and image-crop tooling per interaction, license, portability and accessibility. Persist platform-owned data. |
| Integrations | Explicit provider adapters and scoped webhooks | SMTP first for email. Evaluate Resend, SES, Twilio or regional SMS, official WhatsApp, Google and Outlook calendars, mapping, supported social and ad APIs, Stripe, PayPal and regional payment gateways independently. Never promise unsupported provider features. |
| AI | Vercel AI SDK as initial adapter | Evaluate OpenAI, Anthropic, Gemini and compatible endpoints under the same tool policies. Basic workflows must function without inference. |
| Diagnostics and tests | Pino, OpenTelemetry, Vitest, real database fixtures, Playwright, Storybook, k6 | Local logs and probes work without an external collector. Test journeys, contracts, visual changes, failure recovery and deployment parity. |
| Development and packaging | Proposed pnpm workspaces, Turborepo, Docker-first and native deployment | Use one lockfile and small entry points. Workers packaging is a separate qualification. The control plane is optional. |

## Procurement rule for a redistributable builder

For each imported component, font, template, icon or hosted service, record origin, exact version or asset, license evidence, intended use, source distribution rights, self-hosted redistribution, end-user export, attribution, modification rights and costs. Check transitive assets too. A right to put a finished website online does not by itself establish the right to distribute the underlying library to other site builders. The [Aceternity Pro licence](https://ui.aceternity.com/licence) specifically restricts source and marketplace redistribution. Keep that material out of the distributable registry until the intended rights are established. This gate applies to the affected asset. It does not block an original implementation of the underlying interaction.
