# R01 · Environment and technology review

**Status:** local review complete; V01/V02 partial evidence in K01 packet; V03 pending K02.
**Original package preserved:** git commit `a011360` (`Preserve original specification baseline`). No file listed in `specs/testing/baseline.json.markdown_sha256` was edited by R01.

## Verified environment (2026-12-23)

| Component | Verified value | Evidence |
| --- | --- | --- |
| Host | Linux x86_64, 16 CPUs, 15 GiB RAM, 916 GiB free on `/home/anton/work` | `nproc`, `free -h`, `df -h` |
| Bun | 1.4.4 | `bun --version` |
| Node.js | v26.13.0 (kept available for tools that invoke Node, not the selected runtime) | `node --version` |
| Git | 2.53.0 | `git --version` |
| Docker / Compose | 29.10.2 / v5.8.1 | `docker --version`, `docker compose version` |
| PostgreSQL | 19.0 (`postgres:19.0-trixie`, digest `sha256:a3b48114862b375a73475637947e96ac529f8833eb805f85e9b3c7257e5f03e8`) | `select version()` through `819pm-postgres` |
| Redis | 8.8.6 (`redis:8.8.6`, digest `sha256:ef1f11f58200523aa62f1838b1e8021d13f3a451dfaafc18623e9ba21008bbf4`) | `redis-cli ping` |
| Mailpit | v1.35.1 (`axllent/mailpit:v1.35.1`, digest `sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721`) | `/api/v1/info` HTTP 200 |
| RustFS | 1.1.0 (`rustfs/rustfs:1.1.0`, digest `sha256:2b7ab5b97481d4670de29826b09999ec809ad94e1825cec39642023477742620`) | `/health` HTTP 200 with `version: 1.1.0`; console HTTP 403 at root |
| Local stack | `infrastructure/compose.yaml`, project `svc-platform` | Four containers healthy/running on ports 5432, 6379, 1025/8025, 9000/9001 |

Local development credentials in `.env.example` and the compose file are development-only. RustFS logs a warning that the default credentials must not be used in production (V10/V13).

## Binding operator direction

On 2026-12-23 the operator directed: **use Bun**, **use the latest version and nothing older**, and **run PostgreSQL/RustFS and the other local services in Docker**. This supersedes the default "Node.js first, Bun compatibility track" ordering in `TECH_STACK.md` for this build. It is recorded here without editing the protected source package; when the baseline is next reviewed, add the corresponding dated entry to `DECISIONS.md` and re-approve the affected hashes.

All direct dependencies are pinned to the newest stable npm version observed on 2026-12-23 (exact versions, no ranges). Transitive versions are fixed by `bun.lock`. Upgrades are explicit and re-tested; "latest" never means an unpinned floating range.

## Pinned package candidates

### Introduced in K01

| Package | Version | License | Role |
| --- | --- | --- | --- |
| `next` | 16.5.3 | MIT | Web application and production server |
| `react` / `react-dom` | 19.3.1 | MIT | UI runtime required by Next.js |
| `hono` | 5.0.5 | MIT | Embedded versioned HTTP API |
| `zod` | 4.6.7 | MIT | Runtime contract validation |
| `typescript` | 7.1.2 | Apache-2.0 | Type checking |
| `@types/node` | 26.6.12 | MIT | Node API types |
| `@types/react` | 19.3.4 | MIT | React types |
| `@types/react-dom` | 19.3.0 | MIT | React DOM types |
| `@types/bun` | 1.5.0 | MIT | Bun API/types |
| `vitest` | 5.1.2 | MIT | Deterministic unit/contract tests |
| `@biomejs/biome` | 2.6.12 | MIT OR Apache-2.0 | Lint and format check |

### Candidate for K02/M50 (not installed in K01)

| Package | Version | License | Role |
| --- | --- | --- | --- |
| `drizzle-orm` | 0.45.4 | Apache-2.0 | Dialect repositories and migrations |
| `drizzle-kit` | 0.31.11 | MIT | Migration generation |
| `pg` | 8.23.1 | MIT | PostgreSQL driver |
| `@types/pg` | 8.23.1 | MIT | PostgreSQL driver types |
| `better-auth` | 1.7.31 | MIT | Identity/session adapter owner |
| `pino` | 10.4.0 | MIT | Structured logs |

Note: the npm `latest` tag for `@better-auth/cli` is `1.4.21`, older than `better-auth` 1.7.31. Do not install the CLI as a runtime dependency; use library APIs or verify CLI compatibility before M50.

### Deferred stack candidates (P2+)

Latest observed: `tailwindcss` 4.3.5, `puck` 1.1.9, `@playwright/test` 1.66.1, `lucide-react` 1.95.0, `@radix-ui/react-dialog` 1.3.6, `@tanstack/react-query` 5.108.9, `@tanstack/react-form` 1.33.6, `zustand` 5.1.1, `@dnd-kit/core` 6.3.1, `motion` 15.0.3, `recharts` 3.11.3, `drizzle-zod` 0.8.3. Re-check versions at introduction; licensing review is required for every redistributed UI asset (especially Aceternity, per `TECH_STACK.md`).

## Conflicts, defaults and affected IDs

| Item | Conflict or risk | Default chosen | Affected IDs | Verification |
| --- | --- | --- | --- | --- |
| Runtime ordering | `TECH_STACK.md` defaults to Node.js first; operator directed Bun | Build and run on Bun 1.4.4; keep standard Web/Node-compatible APIs | D07, D30, V01, K01 | Clean install, build, typecheck, production start under Bun |
| Latest-only versions | "Latest" can break compatibility with a new major (TypeScript 7, Next 16) | Pin newest stable direct versions; if a hard incompatibility appears, stop and record the exact failure rather than silently downgrading | V01, V02, K01 | K01 verify run |
| Next.js self-hosting | Two instances need cache coordination; single-node standalone first | Single web process, one port, no multi-node claims | V02, V08 | K01 smoke; multi-node at P8 |
| Bun + Next.js production server | Custom Bun-launched server is untested with Next 16 | Use a minimal server entry that validates configuration before starting Next on one port; prove with real HTTP | V01, V02, K01 | K01-1, K01-2 |
| Hono mount | Route precedence with Next App Router; `/api/v1/*` must not fall through to HTML | Catch-all App Router route mounted at `/api/v1/[[...route]]`; probes as separate Next route handlers | V02, K01 | K01-2 |
| Config validation | Next.js build must not bake secrets; invalid runtime config must fail startup clearly | Validate required runtime env when the server starts; message names variable and rule, never the value | V02, K01, M57 later | K01-2 negative test |
| TypeScript 7.1.2 | New major compiler may have ecosystem gaps | Attempt with latest; record exact errors if unusable | V01, K01 | K01 typecheck/build |
| PostgreSQL 19 | New major; Drizzle 0.45.4 compatibility unproven | Use Docker `postgres:19.0-trixie`; prove migrations and constraints in K02 | D04, D06, V03, K02 | V03 pending |
| SQLite in Bun | No `sqlite3` CLI on host; Bun ships `bun:sqlite` | Use Bun native SQLite driver where Drizzle adapter is qualified; otherwise install a current library driver and record choice | D04, V03, K02 | V03 pending |
| Better Auth 1.7.31 | Next.js 16 peer support declared; Drizzle adapter compatibility unproven | Keep identity in same database unit of work where the adapter allows; otherwise durable pending claim | D12, M50, V02 | M50 after K03 |
| Cloudflare Workers/D1 | Next.js packaging still beta/vinext-or-OpenNext; D1 atomic batches unproven | Not qualified by K01; keep open until Q3/V04 | D05, D10, D11, Q3 | Q3/V04 pending |
| RustFS local | Default credentials log a production warning; console root returns 403 | Development only; health verified; bucket/upload qualification at M04 (V06) | D11, V06 | M04 pending |
| Skills tooling | Third-party agent skills are local project assets, not product dependencies | Installed under `.agents/skills/` with `skills-lock.json`; CLI telemetry disabled globally and per invocation | n/a (tooling) | `skills-lock.json` + `.agents/skills/` |

## V01–V03 experiments

- **V01 (local K01 pass):** exact versions/digests/licenses recorded above; clean-copy locked install, checks, build and production launch succeeded; deterministic build id matched across clean copies (`specs/testing/evidence/K01.md`). A second host/OS is not available and remains open for independent verification.
- **V02 (local K01 + M50.A partial pass):** production Next.js with embedded Hono on one port, typed 404, `/api/v1/version`, probes and invalid-config startup failure passed in K01. M50.A added Better Auth owner claim and sign-in/sign-out/session revocation on both SQLite and PostgreSQL with restart persistence (`specs/testing/evidence/M50.md`). Passwordless/recovery flows (M50.B), MFA (M50.C) and browser-driven UI automation remain unverified.
- **V03 (local K02 pass):** empty/rerun and failed/successful upgrade migrations, checksum protection, singleton/unique/check constraints, temporary-table FK enforcement, atomic audit/outbox with forced-failure rollback, concurrent writers on real SQLite and PostgreSQL 19.0, SQLite `VACUUM INTO` and PostgreSQL `pg_dump`/`pg_restore` clean restores compared (`specs/testing/evidence/K02.md`). No production dependent table exists yet for a schema-level FK; independent verification remains open.
- **V04 (isolated, unrun):** Cloudflare Workers/D1 conditional atomic-write and packaging experiment fixed in `specs/testing/experiments/V04-cloudflare-d1.md`; no account/runtime available; serverless profile stays unqualified.
- **V05 (database-queue subset local K03 pass, rest open):** restart before/after commit, lease expiry/reclaim/fence rejection, idempotent enqueue/execution and stranded-lease-safe effects proven on SQLite and PostgreSQL using the persistent database queue (`specs/testing/evidence/K03.md`). BullMQ/Redis and Cloudflare Queues adapters, broker failure and external-effect reconciliation remain unrun (M55.C / provider work).

## Exit

R01 is complete as a review artifact with named choices, conflicts and affected IDs. It does not claim any validation passed beyond the concrete K01 checks recorded separately. V02 identity proof and V03 remain open by design; K02 is the next ready step after K01.
