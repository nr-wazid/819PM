# Mistake ledger (append-only)

Every detected mistake (M1 and above) is recorded here with category, severity, root cause, affected scope, correction, verification and prevention rule. Steward consults relevant open entries before dispatching an increment and appends new entries after verifier/auditor findings. Builder and verifier cannot edit this file.

Categories: factual, assumption, context, requirement, intent, reasoning, execution, omission, scope, verification, confidence, repetition, efficiency, regression, recovery, fabrication.

Severities: M0 cosmetic, M1 minor, M2 functional, M3 significant, M4 critical.

## Seed entries from Generation 1 (handoff audit, 2026-12-24)

### G1-01 · Deferred full regression + schema literals hardcoded in 107 verifiers
- Category: verification / efficiency / regression risk
- Severity: M2 (process)
- Root cause: Every schema bump required mechanical edits to all verifier scripts; full sweeps were deferred indefinitely, so cross-module state at schema 84 was unproven for ~40 increments.
- Scope: `scripts/*-verify.ts`, evidence packages M34A–M38C, verification workflow.
- Correction (Gen-2): deterministic `scripts/gate/bump-schema.ts --sync/--check`, `scripts/gate/parity.ts`, deterministic affected-verifier selection in `increment.ts`, mandatory full sweep via `audit.ts` at phase completion/every 10 Gen-2 increments, and baseline full sweep `HANDOFF_BASELINE`.
- Verification: `bun scripts/gate/audit.ts --label HANDOFF_BASELINE --concurrency=3` (result recorded under `specs/testing/evidence/AUDITS/HANDOFF_BASELINE/`).
- Prevention: always run the deterministic gate and the milestone sweep when `PROGRESS.md` says due; never hand-edit schema literals in verifiers.
- Status: mitigated in harness; full sweep result tracked in PROGRESS.md.

### G1-02 · Stale CMS field-type unions drifted from M03.B
- Category: omission / regression
- Severity: M2 (functional/UI)
- Root cause: `presetDefaultCollectionSchema` in `packages/contracts/src/index.ts` and the `CmsField.type` union in `apps/web/app/admin/cms/page.tsx` still allow only the original four field types (`text`, `number`, `boolean`, `select`) after M03.B added `rich_text`, `media`, `repeater`, `relation`, `computed`, numeric bounds and ability policies.
- Scope: presets contracts, admin CMS UI, related tests/docs.
- Correction: pending (Gen-2 increment/fix; use shared contracts/schema owner, extend UI controls + tests).
- Verification: pending gate run.
- Prevention: adding field types requires searching for every duplicated type union (`grep` field type names across contracts/core/database/UI) and deriving UI/contracts from one owner.
- Status: OPEN.

### G1-03 · Dead placeholder-subject block in engagement service
- Category: execution / context
- Severity: M1
- Root cause: `apps/web/src/engagement.ts` around line 248 contains an empty `if (!persistentRulesSkipped) { // initialEngagementBinding uses placeholder subject… }` with no behavior; placeholder subject is patched by callers.
- Scope: engagement decision service.
- Correction: pending (remove dead block; make subject explicit in binding construction if needed).
- Verification: pending unit/verifier run.
- Prevention: no empty branches or placeholder-subject hacks; review diffs for no-op code.
- Status: OPEN.

### G1-04 · Dead no-op redact helper and display mask semantics in privacy-mask
- Category: omission / execution
- Severity: M1
- Root cause: `packages/core/src/privacy-mask.ts` `redact()` has identical branches (`if (alwaysOmit || key === "omit") return "[redacted]"; return "[redacted]";`), and a `display` mask always yields `"[redacted]"` even in omit/alwaysOmit modes where the comment promises omission from exports/search.
- Scope: privacy masking, exports, search projections.
- Correction: pending (remove dead helper; decide/encode intended display omission semantics with tests).
- Verification: pending privacy-mask tests/verifier run.
- Prevention: tests must assert mode-specific behavior; no dead branches.
- Status: OPEN.

### G1-05 · HTTP monolith still holds most routes
- Category: efficiency / regression risk
- Severity: M2 (maintainability)
- Root cause: `apps/web/src/http/app.ts` remains ~40.8k lines (~22% of the codebase) with biome overrides while only 12 domains were extracted to `apps/web/src/http/routes/`.
- Scope: HTTP layer, reviewability, lint exemptions.
- Correction (Gen-2): new routes/features must live in focused route/service modules; extract one legacy domain at milestone boundaries with verifier regression proof.
- Verification: pending milestone extraction (audit tracks file size/route count).
- Prevention: builder prompt and audit check monolith growth; no new code added to `app.ts` except minimal registration.
- Status: OPEN (partial mitigation in place).

### G1-06 · No browser or accessibility proof for UI pages
- Category: verification / omission
- Severity: M2 (verification gap)
- Root cause: 76 Next.js pages were verified only by HTTP HTML/text assertions; no Playwright/axe browser tests exist and Playwright headless shell lacks system libraries in this environment.
- Scope: admin/portal/public UI accessibility, interaction and visual states.
- Correction: browser automation remains an explicit open gap; do not claim UI accessibility/interaction proof. Revisit when Playwright dependencies/browser harness are available.
- Verification: always state browser proof as open in evidence and reports.
- Prevention: match status language to evidence; add browser tests when the harness exists.
- Status: OPEN (documented limitation).

### G1-07 · Hand-maintained dual schemas have no parity guard
- Category: regression / omission
- Severity: M2 (risk)
- Root cause: `packages/database/src/schema/sqlite.ts` and `schema/postgres.ts` are hand-mirrored (~4.1k lines each, 84 migration pairs); tests only checked migration ordering/checksums.
- Scope: database schema drift between dialects.
- Correction (Gen-2): `scripts/gate/parity.ts` migrates fresh databases in both dialects and compares table/column sets; gate runs it when database files change and at audits.
- Verification: `bun scripts/gate/parity.ts` → `PARITY OK schema=84 tables=236 columns=2049`.
- Prevention: run parity on every schema change and milestone; extend to types/defaults/indexes if drift appears.
- Status: mitigated (table/column parity); residual deeper parity open.

### G1-08 · Legacy evidence naming inconsistency
- Category: context / omission
- Severity: M1
- Root cause: Legacy packages use combined dirs (`M11BC`, `M13C56B`) or module-level dirs for first increments (`M50` for `M50.A`) and mixed md/dir names, complicating deterministic progress computation.
- Scope: evidence history, queue/status computation.
- Correction (Gen-2): queue parses markdown headings for legacy inventory (110 legacy increments recognized); new increments must use strict `<NORM>.md` + `<NORM>/` with verifier artifacts.
- Verification: `bun scripts/gate/queue.ts` reports 110/189 legacy + 0 gen2 at handoff.
- Prevention: gate scripts enforce strict paths for every Gen-2 increment.
- Status: mitigated.

### G1-09 · Stale schema literal comment in m43a verifier
- Category: factual
- Severity: M0
- Root cause: `scripts/m43a-verify.ts` comment said "schema level 40" though the check used 84.
- Correction: synchronized by `bun scripts/gate/bump-schema.ts --sync` during Gen-2 setup.
- Verification: `bun scripts/gate/bump-schema.ts --check` passes.
- Prevention: use bump-schema sync tool instead of manual edits.
- Status: closed.

## New entries (Generation 2)

### G2-01 · Workspace fingerprint depended on git staging status
- Category: execution / efficiency
- Severity: M2 (process)
- Root cause: `workspaceFingerprint()` in `scripts/gate/lib.ts` included the git porcelain status letter (`??` vs `A`/`M`), so `git add -A` after a passing verifier gate changed the fingerprint and blocked the commit hook for M53.C, forcing a redundant verifier re-run.
- Scope: `scripts/gate/lib.ts`, `scripts/gate/evidence.ts`, pre-commit hook, commit flow.
- Correction: fingerprint now hashes HEAD plus sorted changed path/content digests only (independent of index/staging state).
- Verification: fingerprint equality checked before and after staging; subsequent increment commit flow uses the fixed gate.
- Prevention: deterministic invariants must depend on content, not git metadata; test gate invariants before starting an autonomous loop.
- Status: closed.

### G2-01 · M53.C admin media `contentAvailable` ignores quarantined variant blobs
- Category: omission / security (defense in depth)
- Severity: M1 (non-blocking, verifier PASS)
- Root cause: `apps/web/src/http/app.ts` and `apps/web/app/admin/media/page.tsx` compute `contentAvailable` from the version blob only; a tampered state with a clean version blob and quarantined variant blob still reports available and renders variant `<img>` tags (variant content endpoint returns 409, so no bytes/preview leak).
- Scope: M04 admin media asset detail/variant previews.
- Correction: pending follow-up increment/hardening; derive `contentAvailable`/variant availability from all required blob states via the shared delivery check.
- Verification: verifier M53.C review (`0421034`) confirmed no bytes/preview served; unit/verifier run pending for fix.
- Prevention: UI availability flags must derive from the same delivery predicate as byte-serving routes, covering every referenced blob.
- Status: OPEN (non-blocking note).

### G2-02 · Staging new files after verifier gate changed workspace fingerprint
- Category: efficiency / process (harness interaction)
- Severity: M1
- Root cause: `workspaceFingerprint()` incorporates git status letters; new files change from `??` to `A` on `git add`, invalidating a verifier gate run on the unstaged tree and causing precommit evidence rejection.
- Scope: steward commit flow for increments with new files.
- Correction: after staging (`git add -A`), re-run the verifier gate (`increment.ts --role verifier`) via the verifier before commit, then restage regenerated evidence outputs (evidence directory excluded from fingerprint) and confirm `evidence.ts` exits 0.
- Verification: M53.C fresh verifier gate on staged workspace `5234d93c7940…` passed; precommit OK; commit `0421034` (111/189 verified).
- Prevention: record staging status before verifier gate or refresh the verifier gate after staging; never bypass precommit.
- Status: mitigated (process noted).

### M53.C non-blocking verifier notes (M0)
- `scripts/m53c-verify.ts` PASS labels attribute schema-level M04 `text/html` rejection to the shared upload policy though the request schema stops it first; M38 `text/plain` is item-disallowed, not policy-disallowed (policy permits it). Behavior and evidence counts accurate. Correct labels in a future touch of the verifier.
- Asset batch create/retry rely on schema constraints and route size pre-check rather than calling `evaluateUploadPolicy` directly; content PUT/worker/finalize enforce policy. Noted for central-rule consistency.
- Precommit warns `Existing verifier modified` when a newly added verifier is staged as `A`; benign false positive.

