# Generation-2 autonomous build protocol

Generation 2 replaces the single long-context session with a layered harness: a thin steward orchestrator, fresh-context builder and verifier subagents, deterministic gate scripts, harness-level permissions/policies, and a persistent mistake ledger. Prompt instructions alone do not guarantee correctness; the deterministic validators and independent review decide whether work may be committed and counted.

## Roles

| Agent | Mode | Edits | Responsibility |
| --- | --- | --- | --- |
| `steward` | primary (goal loop) | only `docs/operations/mistake-ledger.md` and `specs/testing/evidence/AUDITS/*` | Refresh state, pick the next ready increment, dispatch builder then verifier, commit only verified work, run milestone audits, report honestly. Never edits product code. |
| `builder` | subagent (fresh per increment) | product code, tests, docs, evidence | Implement one increment end to end, run the builder gate, fill evidence, report back. Never commits. |
| `verifier` | subagent (fresh, read-only) | none | Derive requirements from the spec first, re-run the gate itself, audit diff/tests/evidence, classify findings M0–M4, return PASS/FAIL. |
| `auditor` | subagent (fresh, read-only) | none | Milestone full sweep + architecture/drift/security/ledger audit. |

The same DeepSeek model (`opencode-go/deepseek-v4.1-flash#max`) runs all roles; independence comes from fresh context, a read-only verifier role, separate prompts, and deterministic gates. No fast/weaker model variant is used.

## Deterministic gate scripts

- `bun scripts/gate/state.ts` — regenerates `docs/operations/PROGRESS.md` from `specs/testing/baseline.json`, evidence packages, gate artifacts and audits. Computes verified progress, ready increments, and whether a milestone sweep is due.
- `bun scripts/gate/queue.ts [--next|--json]` — prints verified counts, phase status and dependency-ready increments in baseline queue order.
- `bun scripts/gate/increment.ts --id <ID> [--role builder|verifier] [--milestone] [--concurrency=4] [--with=a,b]` — the deterministic increment gate:
  - checks protected-file hashes (`scripts/gate/protected.json`);
  - rejects deleted existing tests/verifiers and forbidden added patterns (`@ts-ignore`, `@ts-expect-error`, `as any`, `biome-ignore`, skipped/focused tests);
  - flags modified existing verifiers for review unless the edit is schema-literal-only via `bump-schema.ts`;
  - runs `lint`, `typecheck`, `unit`, `build`, `smoke`, `bump-schema --check`, `parity` (when database changed), and deterministically selected dual-database verifiers (slice verifier + affected shared boundaries: `m50`, `m58a`, `k02`, `k03`, `e2e-critical`, plus modified existing verifiers);
  - writes logs and `gate-result.json` (builder) or `verified/*` + `verify-result.json` (verifier) under `specs/testing/evidence/<NORM>/`; the verifier result carries a workspace fingerprint.
- `bun scripts/gate/evidence.ts --id <ID>` — checks evidence markdown sections, builder gate PASS, fresh verifier gate PASS with matching workspace fingerprint, PASS-line claims, unit counts and schema level against fresh logs.
- `bun scripts/gate/protected.ts --check|--write|--list` — protected baseline manifest check.
- `bun scripts/gate/parity.ts` — migrates fresh SQLite and PostgreSQL databases and compares table/column sets.
- `bun scripts/gate/bump-schema.ts --check|--sync` — validates migration counts vs `CURRENT_SCHEMA_LEVEL` and deterministically synchronizes schema literals in verifier scripts after a migration is added.
- `bun scripts/gate/audit.ts --label <label> [--concurrency=6]` — full milestone sweep: static checks + parity + every verifier; writes `specs/testing/evidence/AUDITS/<label>/sweep-result.json` and `AUDITS/latest.json`.
- `bun scripts/gate/precommit.ts` — wired as `.githooks/pre-commit` (`core.hooksPath=.githooks`); blocks protected edits, test deletion, forbidden patterns, schema-literal drift and failed evidence checks at commit time.

## Increment lifecycle

1. Steward runs `state.ts`, reads `PROGRESS.md` and `mistake-ledger.md`, handles any due milestone sweep, then runs `queue.ts --next`.
2. Steward dispatches `builder` with the increment ID, outcome, spec path and relevant ledger lessons.
3. Builder writes the evidence packet, implements the smallest complete vertical slice (contracts/core/DB/services/routes/UI/docs/tests), adds or updates the dual-database verifier, runs `increment.ts --id <ID>`, fills `## After execution`, re-runs the builder gate and `evidence.ts --id <ID>`, then reports. No commit.
4. Steward dispatches a fresh `verifier` to verify independently; verifier runs `increment.ts --id <ID> --role verifier` itself and returns `VERDICT: PASS|FAIL` with M0–M4 findings.
5. If PASS and `evidence.ts` exits 0, steward commits and refreshes state. If FAIL or M2+, a fresh builder fixes the root cause and verification repeats. M3/M4 stops the slice and is reported to the owner; repeated mistakes and all M1+ lessons go into the ledger.
6. Milestone sweeps run when `PROGRESS.md` says due: a phase completes, every 10 Gen-2 verified increments, or a failed audit. Auditor runs `audit.ts`, reviews architecture/drift/security, and returns a verdict; steward records `specs/testing/evidence/AUDITS/<label>.md` and commits, or blocks further increments until failures are fixed.

## Wait-window utilization

Subagents always run in the background; steward never sits idle after dispatching one. In the same turn, after launching builder or verifier, steward uses the wait window to prepare the next increment: `queue.ts --json` for upcoming ready items, targeted reads of the next spec section and relevant ledger lines, and a compact dispatch brief kept in its own context (no file edits, no second builder before the current increment is committed). Preparation time overlaps with the 10-15 min builder window at no wall-clock cost, so the next builder launches immediately after verification and commit.

## UI balance workstream

Modern, proper UI/UX is mandatory, not a deferred nice-to-have. `docs/operations/ui.md` defines the owner-authorized UI workstream (`UI.1` design foundation, `UI.2` app shell + core surface restyle, `UI.3` remaining pages/a11y/browser polish) and the ongoing UI rules for every increment. The deterministic gate accepts `UI.n` work IDs (evidence dirs `UI1` etc., verifier scripts `scripts/ui1-verify.ts`) without changing the protected 189-increment baseline. Steward runs UI.1 and UI.2 before resuming the baseline queue after the current increment, then enforces the shared UI kit on every future increment; UI.3 runs at the next milestone boundary. Agents load the `frontend-design` and `modern-web-guidance` skills and follow the existing authoritative specs (`specs/ui-ux/README.md`, `specs/ui-ux/details.md`, `specs/modules/44-brand.md`, `TECH_STACK.md` D13, `QUALITY.md`); `docs/operations/ui.md` adds only the Generation-2 workstream, proof bar and verification rules those files do not define.

## Progress and status vocabulary

- Verified progress is computed from artifacts, never from claims or commit messages.
- New increments require exact evidence paths: `specs/testing/evidence/<NORM>.md` and `specs/testing/evidence/<NORM>/` (`M34.D` → `M34D`).
- Status wording: local evidence is `passed locally ...; self-review only`. Browser automation, independent verification/protected CI and external provider qualification remain open until actually demonstrated. Never claim more than the evidence proves.

## Efficiency, token discipline and prompt caching

- `workspaceFingerprint()` hashes HEAD plus sorted changed path/content digests only, so staging (`git add`) or unstaging never changes the fingerprint; only actual content changes invalidate a verifier gate.
- Gate defaults: `increment.ts` verifier concurrency 4; `audit.ts` full-sweep concurrency 6 (16-core host).
- Agents use targeted reads (`rg -n`, `sed -n`, diff hunks), read only relevant log tails, avoid large dumps, and keep reports concise. Deterministic summaries live in scripts/artifacts; on-disk logs are not pasted into context.
- Agent files, `.opencode/instructions/mistake-control.md` and prompt formats are kept stable so provider prompt caching can reuse the prefix; instruction files are not edited during normal work.
- `PROGRESS.md` is slim (counts, phase line, 5 ready items, open ledger debt IDs); steward greps the ledger only for entries relevant to the current module/boundary.

## Protected baseline

`scripts/gate/protected.json` pins hashes of the specification baseline (`specs/testing/baseline.json`, module specs, README/QUALITY/AGENTS, product/architecture/roadmap documents), the Generation-2 harness (`.opencode/**`, `.githooks/**`, `scripts/gate/**`), and `docs/operations/testing.md`/`generation-2.md`. Routine work must not edit them. A legitimate harness or policy change requires the owner to regenerate the manifest after review.
