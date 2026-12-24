# MILESTONE_10 audit record

- **Label:** MILESTONE_10
- **HEAD:** `9744129fcf9e8baf9423612660406ebbc5ea4624`
- **Verdict:** PASS (independent auditor subagent, full sweep)
- **Timestamp:** 2026-12-24T17:27:44.607Z
- **Sweep artifact:** `specs/testing/evidence/AUDITS/MILESTONE_10/sweep-result.json` (119/119 verifiers exit 0, failures: [])
- **Gen-2 verified increments since HANDOFF_BASELINE:** 10 (M53.C, M02.B, M02.C, M07.B, M07.C, M46.B, M46.C, M47.C, M14.C, M16.C), plus owner-authorized UI.1 and UI.2 (outside the 189 baseline).

## Sweep numbers (fresh, HEAD 9744129)

- Verifiers: **119/119 passed**, exit 0 (including `ui1` 22 PASS lines / 76 routes and `ui2` 27 PASS lines).
- Static: lint 0, typecheck 0, build 0, unit **50 files / 225 tests**, smoke 7 PASS lines, schema-level OK **91**.
- Parity: OK — schema 91, tables 241, columns 2093, SQLite = PostgreSQL.
- Protected baseline: OK, 101 files unchanged.
- Workspace fingerprint at final verifier gates: `5e96f4ee8d88172ce2e66dcaf8ec41552b7e446b4efa90c2663f529b52bacac5`; sweep fingerprint `b028bb2f28f6baa9dad75dfdd035bd9ebfcbb2a227d1e54eee462fe5dc6f8cc4`.

## Audit history and remediation

1. First MILESTONE_10 sweep FAILED: `scripts/m02c-verify.ts:295` hardcoded schema 85 (schema had reached 91), and the UI workstream debt (G2-03) was still open. The stale literal was fixed by builder remediation (verified `verify:m02c` 24 PASS lines) and audit finding recorded as G2-47.
2. The owner-authorized UI workstream was executed before resuming the baseline queue:
   - **UI.1** (commit `1d7fcb7`): Tailwind 4 + original shadcn/ui-style kit + Radix + Lucide; semantic light/dark tokens with contrast checks; shared kit under `apps/web/src/ui/`; root app shell + 12-section navigation; visible focus/drawer/Kill switch/Escape; fixed shell search query handling and single `<main>` landmarks. Verifier PASS (22 ui1 PASS lines, 49/206 unit at that commit), 81/81 browser checks, 22 screenshots.
   - **UI.2** (commit `018932e`): restyled core admin/public/portal surfaces with the kit, portal customer shell/no staff nav, published brand tokens at public page scope while admin tokens remain independent, structured CMS/Studio editors with collapsed Advanced JSON, restored typography, search privacy/state fixes, 891/891 browser checks, 114+ screenshots. Verifier PASS (25 ui2 PASS lines).
3. A re-audit sweep passed 119/119 but found three M2 structured-editor regressions (Studio prop type coercion, CMS editable-key remount/focus loss, untypable comma options) and M1 navigation/help/search-privacy/evidence notes. Remediation commit **`9744129`** fixed them: stable property types round-trip, stable CMS row keys/focus, raw comma option typing, exact single-owner nav active state, portal Help, repeated staff shell search + portal-scope in-memory search (no sensitive term in URL/history), mobile portal `aria-current`, shared brand owner, evidence/screenshot precision. Independent verifier PASS (27 ui2 PASS lines, 1022/1022 browser checks, unit 50/225); UI.1 verifier gate re-bound PASS on the final workspace.
4. Final audit sweep on `9744129`: **PASS** — no M2+ defects found.

## Known open non-blocking debts / residual gaps (not blocking this milestone)

- **G1-03 (M1):** dead placeholder block `apps/web/src/engagement.ts:247-249`.
- **G1-05 (M2 maintainability):** `apps/web/src/http/app.ts` remains ~39,838 lines (extracted route modules exist; no new monolith growth in UI work).
- **G1-06 (M2 verification gap):** UI browser evidence is ad-hoc self-review only (`browser-report.json`, screenshots); no automated Playwright/axe/zoom/screen-reader checks inside the deterministic gate.
- **G1-07 (M2 mitigated):** table/column parity passes; deeper defaults/indexes/types parity residual open.
- **G2-01 (M1, duplicate ID):** M53.C media `contentAvailable` variant-blob gap. Duplicate ledger IDs `G2-01` and `G2-03` exist (bookkeeping clarity only).
- **G2-03 UI workstream (M2 active, outside baseline):** UI.1/UI.2 complete; **UI.3** (remaining legacy pages, public-site chrome replacing the operational staff shell on public routes, public `/media`/`/offers`/`/engagement`/`/notices` and remaining admin pages, form-level `Field error`/first-error focus, portal contact UUID copy, 36px admin health button, axe/Storybook/zoom/screen-reader automation, full sweep) is owner-scheduled for the next milestone boundary after UI.2.
- Open M1 notes: G2-20 (root repeater binding), G2-26 (responsive override prop validation), G2-28 (search doc wording), G2-29 (preset advertised paths activation/dependency), G2-33 (M46.C rerun log), G2-34 (provider probe expiry checks), G2-37 (payment/hold idempotency races), G2-46 (PG import race + `crm_merge.choices` scrub), G2-51 (UI.2 residual notes), G2-53/G2-55 residual UI precision/nav notes.
- Residual gaps: external provider qualification (Meilisearch/Typesense local containers only; M36.C/M49.C etc.), malware scanner integration, independent CI/protected merge gate, browser proof in deterministic gate, `UI2.md` minor count/precision notes, pre-hydration native GET privacy edge on `/search?scope=staff|portal`, public routes still wrapped in operational shell (UI.3), portal shell has no search affordance.

## Honesty statement

All verification above is local (deterministic gates plus model-run independent verifier/auditor subagents with fresh context). Browser/screenshot checks are local ad-hoc self-review only, not CI-owned and not an axe/screen-reader/zoom qualification. External provider qualification, protected CI and production environment proof remain open. No claim exceeds the recorded evidence.
