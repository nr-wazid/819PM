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
- Correction: addressed by M02.B (`1a1b0d5`): `presetDefaultCollectionSchema` now uses shared `cmsFieldInputSchema` and admin CMS imports `CmsField` from `@sbp/contracts`; verifier checks preset contract. Confirm no residual duplicate unions at next audit.
- Verification: contracts tests + M02.B gate; audit sweep pending.
- Prevention: adding field types requires searching for every duplicated type union (`grep` field type names across contracts/core/database/UI) and deriving UI/contracts from one owner.
- Status: mitigated (M02.B shared schema/type; audit confirmation pending).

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
- Correction: fixed by M07.B (`ba19e5a`): display mask omits in omit/alwaysOmit modes (`""`; API contact serialization uses safe `Omitted contact`), redact uses `[redacted]`; dead no-op `redact()` helper removed; unit + API/search tests.
- Verification: verifier M07.B independent API/search checks confirmed redact `[redacted]`, search display omission, unmask restoration; fresh gate PASS.
- Prevention: tests must assert mode-specific behavior; no dead branches.
- Status: closed (M07.B verified).

### G1-05 · HTTP monolith still holds most routes
- Category: efficiency / regression risk
- Severity: M2 (maintainability)
- Root cause: `apps/web/src/http/app.ts` remains ~40.8k lines (~22% of the codebase) with biome overrides while only 12 domains were extracted to `apps/web/src/http/routes/`.
- Scope: HTTP layer, reviewability, lint exemptions.
- Correction (Gen-2): new routes/features must live in focused route/service modules; extract one legacy domain at milestone boundaries with verifier regression proof.
- Verification: pending milestone extraction (audit tracks file size/route count). Note: M07.B extracted search routes to `apps/web/src/http/routes/search.ts` (monolith debt still open).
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

### G2-03 · M02.B stale shared-section edit silently overwrote newer canonical content
- Category: requirement / reasoning / regression
- Severity: M3
- Root cause: `apps/web/src/studio.ts:186-206` `planSharedSections` compares base shared content to submitted content instead of detecting canonical divergence since the design base; `updateSharedSection` has no revision guard. Independent production-server run: design B loaded shared title "Base"; A saved "A Edit" (canonical rev 2); B stale save submitted "B Stale Edit" + body and returned 201 with no issues, canonical rev 3 overwritten, A's edit lost, no SHARED_SECTION_CONFLICT.
- Scope: shared sections in Studio M02.B (revision save, `updateSharedSection`, conflict reporting).
- Correction: pending builder root-cause fix (compare against canonical since base, report SHARED_SECTION_CONFLICT, guard shared update with expected revision; add stale-edit regression check where stale editor changes content).
- Verification: awaiting fresh verifier PASS on the repaired workspace (builder gate PASS; prior verifier tests passed on new regression paths).
- Prevention: optimistic concurrency must guard canonical current state, not submitted-vs-base; stale-edit tests must change content.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-04 · M02.B evidence overclaimed preview/affected-pages/SSR checks
- Category: verification / confidence / omission
- Severity: M1
- Root cause: `specs/testing/evidence/M02B.md:11` claims site-preview, `affectedPages` ordering/content after each save and SSR-control assertions that `scripts/m02b-verify.ts` does not perform; changed `apps/web/src/site-build.ts` shared resolution and `apps/web/src/cms-publication.ts` repeater projection have no integration verifier test (only core unit coverage).
- Scope: M02.B evidence markdown, `scripts/m02b-verify.ts`.
- Correction: partially addressed; verifier still found precision overclaims at `M02B.md:25-26` (see G2-08).
- Verification: pending fresh evidence check.
- Prevention: every evidence PASS claim must map to an executed assertion/command in fresh logs.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-05 · M02.B unused exported helpers (M0)
- `apps/web/src/studio.ts:66` `resolveSharedDesignTree` and `packages/core/src/studio.ts:866` `isStudioSharedSectionReference` exported but unused; clean up or use in fix.
- Update: removed in repair (`apps/web/src/studio.ts`, `packages/core/src/studio.ts`); awaiting fresh verifier PASS. Status: fixed pending verification.

### G2-06 · M02.B nested repeater renders one phantom card when repeater data is missing/empty
- Category: requirement / regression / execution
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `packages/core/src/studio.ts:986-1013` with `packages/core/src/cms.ts:62-66` and `apps/web/src/cms-publication.ts:94-107`: an optional repeater omitted or `[]` stores no field data (`validateCmsValues` drops empty arrays), so `projectStudioBindings` cannot detect the repeat binding and renders one `repeat-card` with template fallback props.
- Scope: M02.B nested repeating-list projection into public rendering/CMS entries.
- Evidence: independent SQLite real M03 create/publish/public API run: `/spa/missing` and `/spa/empty` returned 200 with `cards=1`, `fallback-name|fallback-desc` instead of zero cards.
- Correction: pending builder root-cause fix + real-API verifier tests for missing/empty/populated repeaters.
- Verification: pending fresh gate + verifier PASS.
- Prevention: projection must distinguish absent/empty repeater values from single-object bindings; test the full create/publish/public path for empty/missing collections.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-07 · M02.B concurrent first-time shared-section creation returns 500 instead of conflict
- Category: execution / recovery
- Severity: M1
- Root cause: `apps/web/src/studio.ts:241-247`, `packages/database/src/studio-ops.ts:292-301`, `apps/web/src/http/routes/studio.ts:568-570`: concurrent first-time creation of the same new shared key from two designs hits an unhandled unique constraint → one 201, one 500 `INTERNAL_ERROR`.
- Scope: shared-section creation route/ops.
- Correction: pending builder fix (translate unique constraint race to 409 `SHARED_SECTION_CONFLICT`, loser rolled back) + parallel test.
- Verification: pending fresh gate.
- Prevention: concurrency races on unique keys must be handled explicitly and tested in parallel.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-08 · M02.B evidence precision overclaims after repair (M1)
- Category: verification / confidence
- Severity: M1
- Root cause: `specs/testing/evidence/M02B.md:25-26` claims unknown-token/missing-base-layout rejection through HTTP 400/head-unchanged but only core unit `validateStudioTree` asserts it; outbox sequence/trace claim covers only first stream sequence and release payload, not every save. Ledger G2-03/G2-04/G2-05 statuses stale OPEN for fixes present (steward updates statuses).
- Scope: M02.B evidence markdown, tests, ledger status upkeep.
- Correction: pending builder fix (add HTTP-level assertions or narrow claims to exact checks executed); steward updates ledger statuses after PASS.
- Verification: pending fresh evidence check.
- Prevention: evidence lines must cite the concrete executed assertion; steward closes ledger items only with verification evidence.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-09 · M02.B invalid CMS bindings persist in shared sections and bypass release validation
- Category: requirement / execution / scope
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/http/routes/studio.ts:404-461` + `apps/web/src/studio.ts:159-229`: CMS binding validation and `design_binding` records are computed from the unresolved submitted `adapted.tree`; `planSharedSections`/`applySharedSectionWrites` persist shared canonical content even when binding errors exist; `expandedValidation` re-runs only structural `validateStudioTree`, not `validateStudioCmsBindings`.
- Scope: Studio save/release validation for shared sections and CMS bindings; `design_binding` persistence.
- Evidence: independent real-HTTP/SQLite run — design C saved new shared section with child binding `subfield:"missing"` → 201 with `missing_subfield` issue but canonical `badpromo` row created; design D saved reference-only `badpromo` → 201 `issues:[]`, resolved head contained `{subfield:"missing"}`, `POST .../release` returned 200 released. Violates M02 rule "Validate … bindings … server-side", M02-3 "missing field … blocks release", and docs/operations/studio.md:16.
- Correction: pending builder root-cause fix — validate resolved tree bindings before persisting shared canonical content/revisions, block invalid saves/rollback, re-run binding validation on release, persist `design_binding` rows from resolved tree.
- Verification: pending fresh gate + verifier PASS.
- Prevention: validation/persistence/release checks must all derive from the same resolved tree and shared validator; never persist canonical side effects when validation issues exist.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-10 · M02.B shared-reference revisions persist zero design_binding rows
- Category: omission / requirement
- Severity: M1
- Root cause: `apps/web/src/http/routes/studio.ts:454-460,495-499`: revisions referencing a shared section persist zero `design_binding` rows and audit `bindingCount:0`/`subfieldBindingCount:0` although resolved revision tree contains bindings (design B reference-only `promo` tree has card repeat + 2 subfield bindings; `SELECT * FROM design_binding WHERE revision_id=?` = 0).
- Scope: `Binding(revision,node,fieldId,sourceKey)` records and audit counts for shared references.
- Correction: pending builder fix alongside G2-09 (derive bindings from resolved tree).
- Verification: pending fresh gate.
- Prevention: owned records must be derived after resolution and asserted directly in verifier.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-11 · M02.B evidence precision overclaims repeated (G2-08 repetition)
- Category: verification / confidence / repetition
- Severity: M1 (repetition)
- Root cause: `specs/testing/evidence/M02B.md:11,26` still overclaim vs executed assertions: restart checks only `card-items` id/props/overrides/canonical revision/affectedPages, not binding rows/props; "all design.saved outbox rows" verified only design A's aggregate; "nested sharedKey (400)" only unit-tested not HTTP; save responses have no tree so cannot preserve desktop props/layout claims. `docs/operations/studio.md:16` also contradicted observed canonical persistence of invalid bindings.
- Scope: M02.B evidence/doc claims.
- Correction: pending builder narrowing/adding exact assertions; docs claim corrected as part of G2-09.
- Verification: pending fresh evidence check.
- Prevention (repeat): builder must enumerate each evidence claim against the exact verifier assertion/log before reporting; steward requires claim-to-assertion check.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-12 · M02.B concurrent same-design saves overwrite head on PostgreSQL
- Category: requirement / regression / concurrency
- Severity: M3 (blocking, verifier FAIL)
- Root cause: `apps/web/src/http/routes/studio.ts:433-440,493-518` + `packages/database/src/studio-ops.ts:201-231`: concurrent saves to the same design both pass the non-atomic head check and unconditionally overwrite `design.head_revision_id`.
- Evidence: independent PostgreSQL run 5/5 iterations — one request editing a shared section and one editing a sibling section from the same base both returned 201; head ended on one revision while the other 201 revision was stored but orphaned, so a successful save's edit disappeared on reload. Violates "Never overwrite a competing head" / M02-2.
- Scope: design head update concurrency in all dialect(s).
- Correction: pending builder root-cause fix (row lock `FOR UPDATE` or conditional head update with rollback/conflict; loser must receive conflict with no orphan revision/outbox).
- Verification: pending fresh gate + verifier PASS.
- Prevention: optimistic head updates must be atomic CAS/lock and tested with parallel same-design saves in both dialects.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-13 · M02.B clearing a shared section silently no-ops
- Category: requirement / intent
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/studio.ts:162-174`: clearing an existing shared section to empty props/children is treated as reference-only; save returns 201 `issues:[]`, canonical content/revision stay unchanged, GET resolves old content.
- Evidence: independent SQLite run — canonical stayed revision 2, title remained "Shared Updated" despite empty edit.
- Scope: Studio shared-section update/reference discrimination.
- Correction: pending builder fix (explicitly distinguish clear-content update from reference-only; persist cleared canonical with conflict guard or reject explicitly; add test).
- Verification: pending fresh gate.
- Prevention: absence of content is only a reference when explicitly marked; test empty-props/children edits.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-14 · M02.B CMS bound-field deletion guard ignores design bindings
- Category: omission / regression
- Severity: M1
- Root cause: `packages/database/src/cms-ops.ts:459-472`: CMS bound-field deletion guard checks only `cms_field_binding`, not `design_binding` or `design_shared_section`; removing `items` field actively bound by shared design returned 200 (later release re-validation still blocks).
- Scope: CMS field deletion/reference guard.
- Correction: pending builder fix (include design binding/shared-section references in guard; add test).
- Verification: pending fresh gate.
- Prevention: hard-reference deletion guards must cover every referencing table.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-15 · M02.B evidence cites unbacked extra verify-selected run (M1, evidence repetition)
- Category: verification / confidence / repetition
- Severity: M1
- Root cause: `specs/testing/evidence/M02B.md:11` cites extra `verify-selected` m02a/m03d/m45a/m46a/m01a 5/5 run with no log artifact under `specs/testing/evidence/M02B/` and not selected by fresh gate.
- Scope: M02.B evidence markdown/artifacts.
- Correction: pending builder fix (store log artifact or remove the unbacked claim).
- Verification: pending fresh evidence check.
- Prevention: every cited verification claim must have a stored log/artifact or be removed; repeat of G2-08/G2-11.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-16 · M02.B stale UI reference marker silently clears shared section on next save
- Category: requirement / intent / regression
- Severity: M3 (blocking, verifier FAIL)
- Root cause: `apps/web/app/admin/studio/page.tsx:220,358,461,506` + `apps/web/src/studio.ts:163-169`: UI save calls `loadDesign(id, false)`, leaving local tree stale after a reference-only shared-section save; next save sends the still-empty marker with the new head, which server treats as explicit clear-content and wipes canonical shared content for all pages.
- Evidence: independent production-server run SQLite and PostgreSQL — A creates `ui-promo` "Promo Full" rev1; B saves empty reference 201, head resolves "Promo Full" rev1; B then saves sibling-only edit with base=new head and unchanged local empty marker → 201, canonical `ui-promo` advances to rev2 with empty props/0 children; A/B GET resolve empty.
- Scope: Studio shared-section reference vs clear semantics (server + admin UI save flow).
- Correction: pending builder root-cause fix — marker-less empty node must stay a reference (never implicit clear); explicit clear requires unambiguous intent/current sharedRevision; UI must refresh resolved tree/sharedRevision after save; add normal UI-sequence regression test preserving canonical content.
- Verification: pending fresh gate + verifier PASS.
- Prevention: never infer destructive update from absence of fields; test sequential saves after reference-only saves on both dialects and UI flow.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-17 · M02.B identical-content concurrent shared updates bypass conflict contract
- Category: requirement / concurrency / repetition
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `packages/database/src/studio-ops.ts:354-370` + `apps/web/src/studio.ts:202`: equality short-circuit ignores stale `sharedRevision`; `updateSharedSection` accepts a lost UPDATE when re-read revision=expected+1 and content matches.
- Evidence: designs C/D at canonical rev1 concurrently submit same new title → both 201 (canonical advances once) instead of 201+409 `SHARED_SECTION_CONFLICT`; different-content control returns 201/409. Also `M02B.md` checks row and `docs/operations/studio.md` claim "Any advanced canonical revision returns 409" is overbroad until fixed.
- Scope: shared-section optimistic concurrency (both dialects), docs/evidence claims.
- Correction: pending builder fix — any canonical revision advanced since expected `sharedRevision` returns conflict regardless of content equality; conditional UPDATE must match expected revision and return conflict on zero-row, no re-read acceptance; align docs/evidence.
- Verification: pending fresh gate + verifier PASS.
- Prevention: concurrency conflict contract must not be content-dependent; test identical and differing content stale edits.
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-18 · M02.B relation-multiple array field treated as repeater, dropping bound node
- Category: regression / requirement / execution
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `packages/core/src/studio.ts:993-1001` + `apps/web/src/cms-publication.ts:94-108`: `projectStudioBindings` classifies any binding whose data value is an array as a repeater (`isRepeaterField(binding.fieldId) || Array.isArray(options.data[binding.fieldId])`), even when `repeaterFieldIds` is provided and excludes it. A valid M03.B relation-multiple field (array of entry IDs) bound to a template node returns `[]` from repeat expansion (string items skipped as non-records), deleting the bound node and subtree from published pages.
- Evidence: independent real-HTTP SQLite run — collection `articles` with relation-multiple `related`, template node `related-node` bound to it; save 201 no issues, publish 201 (2 bindings), public page 200 contained only `title-node`; `related-node` absent. Old `projectCmsTemplateTree` rendered it with array prop.
- Scope: Studio repeater projection / CMS publication for array-valued non-repeater fields.
- Correction: pending builder fix — when `repeaterFieldIds` is provided, classify repeater solely by explicit repeater field IDs; single-render array-valued non-repeater bindings as before. Add real-API regression test (save/publish/public) for relation-multiple bound node.
- Verification: pending fresh gate + verifier PASS.
- Prevention: never infer field multiplicity from runtime value shape when schema metadata exists; regression-test non-repeater array fields (relation-multiple).
- Status: closed (verified in fresh gate; committed 1a1b0d5).

### G2-19 · M02.B evidence scope overclaims contracts layout/responsive handling
- Category: verification / factual
- Severity: M1
- Root cause: `specs/testing/evidence/M02B.md:9` says contracts cover "layout/responsive tree handling"; contracts only add `subfield`, `affectedPages`, shared-section list, error code, and preset schema; layout/responsive rules live in `@sbp/core`.
- Scope: M02.B evidence scope line.
- Correction: pending builder fix (narrow evidence wording to actual contract additions).
- Verification: pending fresh evidence check.
- Prevention: scope descriptions must list exact files/owners.
- Status: closed (verified in fresh gate; committed 1a1b0d5).


### G2-20 · M02.B root page node repeater binding accepted but mis-projected (M1)
- Category: omission / edge case
- Severity: M1 (non-blocking, verifier PASS)
- Root cause: `packages/core/src/studio.ts:1040-1068` `projectStudioBindings` accepts a repeater binding on the root page node (`validateStudioCmsBindings` reports no issues) but returns the raw template root once for omitted/empty data and only the first clone (`root:0`) for N>=2 items, dropping other items. Narrow edge outside M02.B nested-list outcome.
- Scope: Studio root-node repeater binding validation/projection.
- Correction: pending follow-up (reject root-node repeater bindings with a binding issue or implement multi-root projection).
- Verification: pending follow-up verifier.
- Prevention: binding constraints must match projection capability; test root-node bindings.
- Status: OPEN.

### M02.B final verifier residual notes (M0/non-blocking)
- Ledger G2-18/G2-19 statuses were updated after commit in the bookkeeping commit; no product impact.
- Residual open gaps: browser/Playwright/keyboard/accessibility/mobile viewport proof; nested repeaters >1 level and nested shared sections rejected by design; shared edits resolve on read/next M01 release build, not frozen live releases; M45.B linked template refresh and protected CI remain separate.

## M02.C entries

### G2-21 · M02.C scoped CSS node ID escapes attribute scope
- Category: security / execution / requirement
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `packages/core/src/studio.ts:594-604` `escapeScopedAttributeValue` escapes only `\` and `"`, while node IDs are arbitrary non-empty strings (`normalizeCanonicalNode` line 274; no ID pattern in `validateStudioTree`). A node ID containing newline/braces passes adapt/validation and compiles to breakout CSS: id `x\n] { color: red; } body { background: blue; } /*` produced selector `[data-studio-node="x\n] { ... } /*"] { color: green; }`; ID containing `</style><script>` not escaped for HTML `<style>` context. Reachable via save revision + preview render/compile.
- Scope: `escapeScopedAttributeValue`, scoped CSS compiler, node ID validation/rendering.
- Correction: pending builder root-cause fix (robust CSS string escaping for all dangerous chars incl newline/control/`<`/`>`/quotes/backslash, or strict safe ID validation; HTML `<style>` context safety; preserve legitimate existing IDs such as `card-repeat:0`).
- Verification: pending fresh gate + verifier PASS.
- Prevention: never interpolate arbitrary IDs into CSS/HTML; escape by context and test hostile IDs through save/preview/public render.
- Status: closed (verified in fresh gate; committed with M02.C).

### G2-22 · M02.C scoped CSS value allowlist accepts comment delimiters
- Category: security / input validation
- Severity: M1
- Root cause: `packages/core/src/studio.ts:449-450` CSS value allowlist permits comment delimiters: `parseScopedCss("color: red /*")` returns ok and compiles `... { color: red /*; }`, an unterminated comment that can swallow following compiled rules.
- Scope: scoped CSS parser/value validation.
- Correction: pending builder fix (reject/strip comment delimiters and other token-breaking sequences; test).
- Verification: pending fresh gate.
- Prevention: allowlist must exclude comment/semicolon/brace/control tokens; fuzz CSS inputs in unit tests.
- Status: closed (verified in fresh gate; committed with M02.C).

### G2-23 · M02.C missing API-level verifier assertions and evidence overclaims
- Category: verification / omission
- Severity: M1
- Root cause: `scripts/m02c-verify.ts` has no API-level assertions for `script_slot_missing`, `component_untrusted`, `component_disabled`, `component_ambiguous` (only `component_untrusted` unit-tested), foreign-revision preview `REVISION_NOT_FOUND`, or candidate-build rejection when a previously released script is later unapproved/disabled; work-packet Checks row mentions unknown script slots. Evidence scoped-CSS isolation claim overstates escaping and Gaps omits API coverage gaps for untrusted/disabled/ambiguous components and missing script slots.
- Scope: M02.C verifier tests + evidence.
- Correction: pending builder fix (add real API assertions and align evidence/gaps precisely).
- Verification: pending fresh evidence check.
- Prevention: every work-packet claim must map to executed API-level assertion or explicit declared gap.
- Status: closed (verified in fresh gate; committed with M02.C).

### G2-24 · M02.C published CMS pages from Studio templates bypass validation and render recompute
- Category: requirement / security / scope / regression
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/cms-publication.ts:162-174` `concreteCmsPage` spreads `templatePage` including its frozen `render`; `apps/web/src/http/app.ts:16199-16208` builds CMS projection tree without restricted validation or render recompute.
- Evidence: independent real-HTTP SQLite probe — installed trusted extension `studio.promo`, CMS collection with repeater + bound component template, template saved clean, released, CMS entry published. Public CMS page `/articles/glow` returned tree cards `card-repeat:0/1` while `render.scopedCss` targeted `[data-studio-node="card-repeat"]`; tree component props `{"title":"Bound Title"}` while `render.components` still `{"title":"Template Bound"}`; binding `prop:"dangerouslySetInnerHTML"` saved with zero issues and appeared in published component props, bypassing M02.C `restricted_prop_key` validation.
- Scope: CMS template publication from Studio templates (render model, restricted props/components/scripts validation).
- Correction: pending builder fix — CMS publication must recompute resolved render model from projected tree and run the same resolved-tree Studio/CMS restricted validation (reject restricted prop bindings at save/publish; block or fail closed). Add real HTTP save/release/publish/public tests both dialects.
- Verification: pending fresh gate + verifier PASS.
- Prevention: every publication consumer must derive render/validation from one shared resolved-tree pipeline, never spread stale render; test cross-module Studio→CMS publication.
- Status: closed (verified in fresh gate; committed with M02.C).

### G2-25 · M02.C scoped CSS value allowlist accepts unbalanced parentheses
- Category: input validation / execution
- Severity: M1
- Root cause: `packages/core/src/studio.ts:449-459` allows unbalanced parentheses, e.g. `parseScopedCss("color: rgb(1, 2, 3")` returns ok and compiles `… { color: rgb(1, 2, 3; }`, an unclosed function that can swallow following rules/styles.
- Scope: scoped CSS parser/value validation.
- Correction: pending builder fix (validate balanced parentheses/quotes/functions; reject unbalanced; add unit tests).
- Verification: pending fresh gate.
- Prevention: CSS value grammar must be fully balanced; test unbalanced function inputs.
- Status: closed (verified in fresh gate; committed with M02.C).

### G2-26 · M02.C responsive component overrides bypass restricted prop validation (M1)
- Category: security / omission
- Severity: M1 (non-blocking, verifier PASS)
- Root cause: `packages/core/src/studio.ts:681-759,1394-1423` `validateRestrictedProps` applies only to base `node.props`; responsive `overrides.*.props` on `component` nodes bypass nested restricted-key rejection and the 8,000-byte/6-depth/2,000-char bounds. Independent SQLite HTTP probe: save 201 zero issues, release and publish active, `/public/site/page` tree exposed `overrides.mobile.props.config.dangerouslySetInnerHTML` plus 5,000-char override string (render model uses base props only).
- Scope: Studio component override validation.
- Correction: pending follow-up (validate overrides props with same restricted/bounds rules; add tests).
- Verification: pending follow-up verifier.
- Prevention: validation must cover every payload path (base and responsive overrides) through one shared validator.
- Status: OPEN.

### M02.C final verifier notes (M0/non-blocking)
- `specs/testing/evidence/M02C.md:23` groups comment/unbalanced-parenthesis CSS under API 400/no-side-effect assertion; verifier exercises only unscoped/url CSS at API level (comment/unbalanced are unit-tested). Independent HTTP probe confirmed 400 `invalid_scoped_css` and unchanged head; attribution imprecise.
- Residual gaps: no executable extension/client runtime or HTML renderer (`escapeStudioAttributeValue` unit-tested only); untrusted/disabled extension states fixture-seeded (M60.C has no API); no browser/Playwright/keyboard/accessibility proof; overrides prop gap above; independent/protected CI open.

## M07.B final verifier notes

### G2-27 · M07.B non-blocking verifier notes (M1)
- Severity: M1 (non-blocking)
- Category: verification / evidence precision / UX / hardening
- Evidence precision: `scripts/m07b-verify.ts` / `M07B.md` hidden-offering fixture has 3 matches with default limit 10, so "backfilled" PASS wording is not exercised by that fixture; "unmask restored display" is only status-checked there. Both outcomes independently confirmed (limit=1 stale drop + cursor page 2; unmask restoring title). Narrow evidence wording or add assertions next touch.
- Deep links: `packages/core/src/search.ts:161` and `apps/web/app/catalog/page.tsx:73` service search paths omit the `service` query param the catalog page reads; `apps/web/app/admin/documents/page.tsx` does not consume `?checklist=`. Result links reach the right page/list but do not select the specific item.
- Docs: `docs/operations/search.md:22` says display masks redact `[redacted]` in redact mode, but search passes `alwaysOmit: true` and omits display in redact mode; API redaction/omit and search omission are actual verified behavior. Correct wording next touch.
- Hardening: `apps/web/src/http/routes/search.ts:93` sets `Cache-Control: private, no-store` only for `scope=portal`; staff search responses carrying contact/document snippets lack explicit private/no-store header. No observed leak.
- Status: closed (M07.C fixed deep links/cache headers/docs; remaining wording note G2-28).

### M07.B residual gaps (declared)
- Browser/Playwright/axe/keyboard/viewport proof; M07.C external providers/opt-in zero-result counts; localized catalog service titles; portal search over public pages/services/orders/invoices; multi-branch services index first visible active location only; upload/review and merge document rows rely on query-time live revalidation rather than per-version refresh jobs; concurrent reindex/metric race not stress-tested; foreign-installation isolation not independently exercised; m07a not selected by gate.

### G2-28 · M07.C non-blocking verifier notes (M1/M0)
- Category: verification / documentation precision
- Severity: M1 (non-blocking, verifier PASS)
- [M1] `docs/operations/search.md` provider-failure paragraph vs `apps/web/src/search.ts:137`: at fresh DB `active_generation=0` a query returns 200 `{items:[],...}` without calling provider, while doc states missing provider index returns 502; at generation >0 401/404 upstream map to 502 `SEARCH_PROVIDER_UNAVAILABLE` with no key/body leak and 0 metric/zero-result rows. Correct doc wording.
- [M0] `specs/testing/evidence/M07C.md:11,22`: "repeated terms share count=2" corresponds to two distinct markers; "restore re-adds one document" asserts 2 locale docs (8→10); Checks mentions inactive-service/unauthorized-provider assertions not in `m07c-verify.ts` (unauthorized 502 independently verified; inactive filtered in `search-projections.ts:46,70`). No behavior overclaimed.
- [M0] `M07C.md:23` audit wording says provider name/counts only; observed audit change objects also include audience/generation/previousGeneration/mode (no content/personal data).
- Status: OPEN (non-blocking wording notes).

### G2-29 · M46.B non-blocking verifier notes (M1/M0)
- Category: requirement / verification precision
- Severity: M1 (non-blocking, verifier PASS)
- [M1] `apps/web/src/presets.ts:102-107` / `packages/core/src/presets.ts:84-101`: advertised paths filter by manifest presence only, not dependency closure or activation state. Observed: with catalog manifest removed, dental still advertises appointments/forms paths though appointments requires catalog (apply correctly blocks 409 missing catalog, zero writes); with forms disabled, paths remain advertised while routes removed, and applying dental reactivates forms next generation.
- [M1] `packages/core/src/presets.ts:414-491` / `apps/web/src/presets.ts:163-177`: café configuration advertises 4 paths (catalog + website), but required modules omit catalog, and seeded café v1 preset row preferred at apply time lacks `defaults.paths` (fresh café configuration advertisedPaths=4 while café preset row advertisedPaths=0; UI uses configurations so display consistent and M46.A café flow passes).
- [M0] `M46B.md:22` says 32 selected commands / 27 modified verifiers; fresh verify result has 32 selected verifiers / 39 total commands and 28 modified existing verifiers (all schema-literal-only).
- Residual declared: browser/Playwright/accessibility proof; M46.C; curated functional path registry; no pre-existing schema-87 upgrade run; concurrent same-runKey race not stress-tested.
- Status: OPEN (non-blocking follow-ups).

## M46.C entries

### G2-30 · M46.C edited applied migration 0027_presets, breaking upgrades
- Category: regression / execution / migration safety
- Severity: M3 (blocking, verifier FAIL)
- Root cause: `packages/database/src/migrations/sqlite/0027_presets.sql:32` and `packages/database/src/migrations/postgres/0027_presets.sql:32` were modified in place to align café v1 `defaults.paths`; existing DBs at schema levels 28–88 retain old checksum in `schema_journal`, so `planMigrations` (`packages/database/src/migrations.ts:93-96`) refuses to continue.
- Evidence: independent both-dialect reproduction restoring HEAD checksum in migrated DB → "Checksum mismatch for applied migration 0027_presets ... refusing to continue". Fresh-DB verifiers cannot detect; existing DBs never receive updated seed anyway.
- Scope: migrations 0027 (both dialects), café seed alignment for existing DBs.
- Correction: pending builder fix — restore 0027 files byte-identical to committed history; add a NEW migration to update café v1 `defaults.paths` for existing/fresh DBs; add upgrade tests from prior schema on SQLite and PostgreSQL; update schema level/literals/parity.
- Verification: pending fresh gate + verifier PASS.
- Prevention: never edit an applied migration; seed/backfill fixes always use new migration with upgrade test from prior schema.
- Status: closed (verified in fresh gate; committed c9099ce).

### G2-31 · M46.C evidence falsely claims no migration/schema change
- Category: verification / factual / omission
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `specs/testing/evidence/M46C.md:9,19,23` states "no migration"/"No schema migration" while both `0027_presets` migrations were edited, and Gaps omits upgrade break.
- Scope: M46.C evidence packet.
- Correction: pending builder fix — accurate migration list (new migration + schema level), upgrade test proof, honest gaps; every claim to artifact.
- Verification: pending fresh evidence check.
- Prevention: evidence scope must be generated from `git diff --name-only` and verified against actual changed paths.
- Status: closed (verified in fresh gate; committed c9099ce).

### G2-32 · M46.C appointment preservation snapshot capped at 500
- Category: requirement / execution / completeness
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/presets.ts:488` snapshots/counts appointments via `listBookings({ limit: 500 })` and `packages/database/src/booking-ops.ts:531` clamps limit to 500; businesses with >500 appointments get understated `preserved.appointments.count` and preservation invariant ignores appointments beyond first 500.
- Scope: preset apply snapshot/preservation invariant for appointments.
- Correction: pending builder fix — capture all appointments (dedicated complete snapshot/count op or pagination), verify preservation across all rows; add test >500 appointments (e.g. 501+) on both dialects.
- Verification: pending fresh gate + verifier PASS.
- Prevention: preservation invariants must cover complete datasets, never clamped page queries; test boundary above caps.
- Status: closed (verified in fresh gate; committed c9099ce).

### G2-33 · M46.C final verifier non-blocking notes (M1/M0)
- Category: verification / evidence traceability
- Severity: M1 (non-blocking, verifier PASS)
- [M1] `specs/testing/evidence/M46C.md:22` cites an M46.A manual rerun (8 PASS) without a stored log artifact under `M46C/`; independently rerun exit 0. Store log next touch.
- [M0] `M46C.md:19` says "29 existing verifiers flagged warning-only"; 60 existing verifier files changed (29 warning-classified + 31 schema-bump-only), all literal-only 88→89.
- Residual declared: browser/Playwright/accessibility proof; G2-29 path activation/dependency filtering; automatic profile/module config; concurrent same-runKey race; cross-tenant multi-installation isolation not independently exercised.
- Status: OPEN (non-blocking follow-up).

### G2-34 · M47.C non-blocking verifier notes (M1/M0)
- Category: consistency / verification precision
- Severity: M1 (non-blocking, verifier PASS)
- [M1] `apps/web/src/http/app.ts:5662` `/health/provider-probes` bypasses `connectionHealth`; expired connection still called provider and returned `state:"ok"`, inconsistent with `/connections/:id/test` 409 `CONNECTION_EXPIRED` and setup expiry state.
- [M1] `apps/web/src/http/app.ts:36555,36680` calendar connection consumers do not consult expiry before provider calls.
- [M1] `apps/web/src/setup.ts:166-170` vs `docs/operations/onboarding.md:10`: when a required provider is healthy, an unhealthy optional provider yields no `connections` warning (shown in `providers[]`), contradicting stated optional warnings behavior.
- [M0] `specs/testing/evidence/M47C.md:11` Checks row lists invalid renew 400 and setup-overview auth not directly asserted in `scripts/m47c-verify.ts`; overview auth covered by `m47a`, invalid renew 400/401/403 independently re-probed.
- Residual declared: browser/Playwright/accessibility proof; scheduled expiry notifications/provider-side revocation; M36.C/M49.C external qualification; M47.B; concurrent renew/test race not stress-tested.
- Status: OPEN (non-blocking follow-ups).

## M14.C entries

### G2-35 · M14.C moveBooking re-prices from live catalog, overwriting frozen fee snapshot
- Category: requirement / regression / execution
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/booking.ts:743` with `apps/web/src/portal.ts:353,697`: `moveBooking` rebuilds `policy` via `buildBookingTerms` from live service/offering, overwriting frozen `policy.fee` snapshot.
- Evidence: independent production-server SQLite check — fixed booking snapshot 5000 → catalog offering edited to 7000 → `POST /bookings/:id/move` returned/stored fee 7000 (before 5000, DB 7000); portal reschedule uses same path; quote→fixed pricing switch could make prior quote booking chargeable. Violates M14-3 / "price edits never change agreed fee".
- Scope: booking move/reschedule terms snapshot, quote-mode preservation.
- Correction: pending builder fix — preserve frozen policy fee/pricing mode/terms on move/reschedule (only change time/resource/location as allowed); quote bookings stay non-chargeable through pricing-mode changes; add real API regressions for catalog price edit then move (staff + portal) and quote→fixed switch.
- Verification: pending fresh gate + verifier PASS.
- Prevention: all booking mutations must carry forward immutable agreed terms; test move after price/mode changes.
- Status: closed (verified in fresh gate; committed 5905f0f).

### G2-36 · M14.C docs/evidence inaccuracies (M1/M0)
- Category: verification / factual
- Severity: M1
- Root cause: `docs/operations/payments.md:9-10,34` duplicate `order_payment` bullet and M36.B still says `booking_full` charges "the server-side offering amount", contradicting frozen `policy.fee`; `M14C.md:23` calls four-line mixed quote "catalog/custom" though all four lines were catalog (custom only in m34a); stale UI copy `apps/web/app/catalog/page.tsx:275` "booking arrives with M17"; duplicate `mainRevision.totalMinor === 35000` assertion `scripts/m14c-verify.ts:728-729`.
- Scope: M14.C docs/evidence/UI/verifier cleanup.
- Correction: pending builder fix alongside G2-35.
- Verification: pending fresh gate/evidence check.
- Prevention: evidence mappings and docs must match exact fixtures/behavior; dedupe assertions.
- Status: closed (verified in fresh gate; committed 5905f0f).

### G2-37 · M14.C final verifier non-blocking notes (M1/M0)
- Category: concurrency / verification precision
- Severity: M1 (non-blocking, verifier PASS)
- [M1] `apps/web/src/payments/service.ts:33,42` + PG probe: concurrent same-`sourceKey` POST /payments returned 201 + 500 INTERNAL_ERROR (one payment + one attempt persisted; sequential replay 200 same id/checkoutUrl null). Pre-existing untouched path; repeat of G2-07 unique-constraint race class.
- [M1] Hold path (M17.A, untouched): concurrent identical `Idempotency-Key` holds on PostgreSQL returned 201 + 409 BOOKING_SLOT_UNAVAILABLE instead of replay (one hold + 2 allocations, no duplicate rows); SQLite 200/201 same hold. Pre-existing concurrency edge.
- [M0] `M14C.md:23` assertion-wording precision notes (nested policy/duration assertion detail; filtered audit/outbox counts); independent probes confirmed behavior.
- Residual declared: package pricing rollups in booking checkout; website section binding notifications beyond `offering.changed` outbox/search/live availability; manual quote-only booking→M34 conversion; browser/Playwright/accessibility proof; portal move availability derives slots from live catalog hours/duration; protected CI.
- Status: OPEN (non-blocking follow-ups).

## M16.C entries

### G2-38 · M16.C contact merge/erasure mishandles tags
- Category: requirement / regression / privacy
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/crm.ts:644-730` (`mergeCrmContacts`/`reverseCrmMerge`) never moves/dedupes `crm_tag` rows; `apps/web/src/crm.ts:707` merge mapping has no tag ids. `packages/database/src/privacy-erasure.ts:40-80` erasure finds contacts only via subject-channel matches and clears their tags; after merge moves subject channel to canonical, tags on merged alias survive erasure.
- Evidence: independent probe — merge source tags ["Source Tag","Source Only"] into canonical ["Canonical Tag"] left export/detail/tag-summary only "Canonical Tag", `?tag=source tag` returned 0, mapping had no tag ids, two `crm_tag` rows remained on source. Erasure anonymized canonical and cleared canonical tags, but `crm_tag` still had "Erase Me Tag" on merged source row.
- Scope: CRM merge/reverse tag ownership, export/filter/summary, privacy erasure across merged aliases.
- Correction: pending builder fix — move/dedupe tags to canonical with reversible merge mapping, remove from alias, ensure filters/exports/summaries include canonical tags; erasure clears tags across merged contact graph/aliases. Add real API tests both dialects.
- Verification: pending fresh gate + verifier PASS.
- Prevention: merge tests must cover every owned child record incl. tags and erasure of merged contacts; treat alias rows in privacy sweeps.
- Status: closed (verified in fresh gate; committed b8af88b).

### G2-39 · M16.C import channel additions skip lead rescore
- Category: requirement / omission
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/crm-transfer.ts:884-1015` update paths never call `recalculateLeadScoresForContact`; importing channels onto existing contact (explicit contactId or verified subject) leaves lead score stale.
- Evidence: independent probe — `channel_count gte 2` rule worth 10 points; lead scored 0 after import added second channel; fresh intake with two channels scored 10.
- Scope: import outcomes affecting scoring inputs.
- Correction: pending builder fix — recompute lead scores after imported channel/custom-field changes; add regression both dialects.
- Verification: pending fresh gate.
- Prevention: all mutation paths affecting score inputs must share the scoring recalculation hook.
- Status: closed (verified in fresh gate; committed b8af88b).

### G2-40 · M16.C schema bump left five existing verifiers on schema 89 (repetition)
- Category: regression / verification / repetition
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `scripts/m07b-verify.ts:44`, `m07c-verify.ts:46`, `m46b-verify.ts:33`, `m46c-verify.ts:51`, `m47c-verify.ts:45` hardcode schema 89; `bump-schema` misses the constant pattern and the gate did not select them, so all five fail after schema 90 bump (`m47c` exit 1 with 2 PASS). Repetition of stale schema literal lessons (G1-01/G1-07/G1-09).
- Scope: verifier schema literal synchronization across all existing verifier scripts.
- Correction: pending builder fix — update all five (and grep all scripts for any other 89 schema constants) mechanically to 90; verify each affected verifier runs exit 0; record `bump-schema` pattern gap in ledger; avoid gate selection blind spot.
- Verification: pending fresh gate + verify all 5 individually exit 0.
- Prevention: after every schema bump grep verifier files for prior schema constants (`schema`, `SCHEMA_VERSION`, `schemaJournal`) beyond bump-schema output; run full sweep at milestones.
- Status: closed (verified in fresh gate; committed b8af88b).

### G2-41 · M16.C ambiguous/shared-phone import rows lack review quarantine; evidence omissions
- Category: requirement / omission / verification
- Severity: M1
- Root cause: `apps/web/src/crm-transfer.ts:861-870` ambiguous verified subject import returns `skipped/ambiguous_subject` with no candidate or `crm_review`; `crm-transfer.ts:965-971` new verified subject + phone on another contact creates active contact with no duplicate review. Spec: quarantine ambiguous links for staff review. Evidence Gaps omitted five failing verifiers and merge/tag/lead-rescore gaps; "erasure removed tags" proven only for unmerged subject-linked contact.
- Scope: import identity outcome/review quarantine, evidence completeness.
- Correction: pending builder fix — create candidate + review quarantine rows for ambiguous verified subject and shared-phone new subject (no auto-merge); add tests; update evidence claims/gaps exactly.
- Verification: pending fresh gate/evidence check.
- Prevention: import identity outcomes must test ambiguous/shared-phone paths; evidence gaps must enumerate every known failing/untested area.
- Status: closed (verified in fresh gate; committed b8af88b).

### G2-42 · M16.C import/bulk idempotency keys not actor-scoped
- Category: authorization / privacy / requirement
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/crm-transfer.ts:569-573,1142-1146` + `packages/database/src/migrations/sqlite/0089_crm_tags_imports.sql:12-47` store idempotency keys globally with no actor column.
- Evidence: independent probe — restricted `assigned` user replaying owner's key+payload got HTTP 200 `replayed:true` with owner's `runId`/`contactId` (both import and bulk, including target outcome/revision/counts) even though same user gets 403 from `GET /crm/contacts/import-runs/:id`; with different rows restricted user got 409 and their own import never created. Violates M51 branch/owner result/count exclusion; differs from actor-checked idempotency in `apps/web/src/http/app.ts:26665-26680`.
- Scope: CRM import and bulk idempotency keys/scoping.
- Correction: pending builder fix — scope idempotency key lookup/storage by actor (or reject cross-actor replay as 403/409 without data); ensure different rows conflict does not create or expose; add cross-user API tests both dialects.
- Verification: pending fresh gate + verifier PASS.
- Prevention: idempotency records must include actor/tenant scope and tests must probe cross-actor replay.
- Status: closed (verified in fresh gate; committed b8af88b).

### G2-43 · M16.C post-merge tag deletion/reverse loses source tag and misreports audit
- Category: regression / requirement / audit consistency
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/crm.ts:884,940` + `packages/database/src/crm-ops.ts:330-342`: tag changes after merge do not bump contact revision; after merge deleting a moved tag from canonical then reversing succeeds though post-merge tag change should conflict/be tracked; source tag lost and reversal audit reports `tagCount:1` while zero moved tags restored.
- Evidence: independent probe — source tags `[]`, canonical `["CanonTag"]`, `crm.contact_merge_reversed.change.tagCount = 1`; reverse did not return `CRM_MERGE_CONFLICT`.
- Scope: merged tag mutation revision/conflict tracking and reversal audit counts.
- Correction: pending builder fix — tag mutations bump contact revision (or reverse compares tag/mapping state), block reversal with `CRM_MERGE_CONFLICT` on post-merge changes where required, restore tags accurately and report true audit counts; add tests.
- Verification: pending fresh gate.
- Prevention: all post-merge owned-record mutations must participate in revision/conflict and reversal invariants; assert actual audit counts.
- Status: closed (verified in fresh gate; committed b8af88b).

### G2-44 · M16.C erasure leaves personal data in merge mapping
- Category: privacy / omission
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/crm.ts:686-690,731-733` + `packages/database/src/privacy-erasure.ts:78-95`: erasure clears contact rows/tags/non-subject channels but leaves `crm_merge.mapping` containing pre-erasure `sourceBefore.display`/`fields` and `dedupedSourceTags` labels; no scrub or documented retention hold.
- Evidence: code inspection confirmed residual personal data at rest; reversal blocked by revision after erasure.
- Scope: privacy erasure sweep across merge mapping records.
- Correction: pending builder fix — scrub/redact personal fields and tag labels in merge mappings on erasure (or documented retention hold if legally required; none documented); add erasure test asserting mapping free of pre-erasure display/fields/tags both dialects.
- Verification: pending fresh gate.
- Prevention: erasure must sweep every owned/derived record containing subject personal data, including merge mappings/audit summaries.
- Status: closed (verified in fresh gate; committed b8af88b).

### G2-45 · M16.C evidence precision gaps
- Category: verification / confidence
- Severity: M1
- Root cause: `M16C.md` claims merged-contact export exclusion executed, but `scripts/m16c-verify.ts:1971-1985` checks only tag-filtered export after merge (source has no tags); unfiltered exclusion only code-proven. Points to `m16c.log` for gate lines (`verify:m07b` etc.) that exist only in `gate-result.json`/`verify-result.json`; UI claim limited to loading heading at `m16c-verify.ts:350-353`.
- Scope: M16C evidence mapping/assertions.
- Correction: pending builder fix — add unfiltered export exclusion assertion; map claims to exact artifacts/logs; narrow UI claim.
- Verification: pending fresh evidence check.
- Prevention: every claim must point to exact assertion/log; never cite logs that don't contain the line.
- Status: closed (verified in fresh gate; committed b8af88b).

### G2-46 · M16.C final verifier non-blocking notes (M1/M0)
- Category: concurrency / privacy / verification precision
- Severity: M1 (non-blocking, verifier PASS)
- [M1] PostgreSQL concurrent identical-key import/bulk race returns one success + one HTTP 500 INTERNAL_ERROR instead of replay (probe import 201/500, bulk 200/500); transaction rollback prevented duplicate runs/contacts/tags/audits/outbox, retry returns replay; SQLite serializes/replays. Repo-wide unknown-key race class exists in other idempotency paths.
- [M1] Bulk preview with `targetIds` containing canonical + merged alias reports `wouldUpdate:2` while apply rechecks returns updated 1 / skipped `no_change` 1 (audited). Preview overcounts edge only.
- [M1] `crm_merge.choices` (arbitrary record; current UI sends only display choice) is not scrubbed by erasure (mapping is scrubbed).
- [M0] `M16C.md` scope names only five stale schema-constant verifiers while 63 verifier files changed from HEAD (remaining mechanical schema literals + m46c probe adaptation 0088→current, accurate in Notes); verifier confirmed no test weakening/skips.
- Residual declared: hydrated browser/Playwright/accessibility for /admin/crm; merge-diff preview UI; admin-defined custom fields; CSV/file upload UI; tags not in full-text search; form webhook triggers; independent/protected CI.
- Status: OPEN (non-blocking follow-ups).


### G2-03 · UI treated as deferred wireframe work
- Category: intent / omission / requirement
- Severity: M2 (product quality)
- Root cause: increments shipped behavior-first bare forms without a design system, shell/navigation or UI acceptance gate; visual/UX polish was not scheduled and verifiers only checked text/HTTP behavior.
- Scope: all user-facing admin/portal/public pages; builder/verifier/steward prompts; gate evidence flow.
- Correction (Gen-2): owner-authorized UI workstream (`UI.1`–`UI.3`) added to gate/evidence flow; modern stack from TECH_STACK/D13 (Tailwind, shadcn-style components, Radix, Lucide), semantic tokens, app shell/12-section nav, shared UI kit, UI acceptance in verifier, UI standards instruction for all agents; steward runs UI.1/UI.2 before resuming baseline queue. Visual requirements remain those already in `specs/ui-ux/README.md`, `specs/ui-ux/details.md` and `specs/modules/44-brand.md` — no new palette or design direction invented.
- Verification: `increment.ts --id UI.1`, `UI.2`, `UI.3` with fresh verifier gates and `evidence.ts`; milestone audit re-runs full sweep including existing verifier assertions.
- Prevention: every user-facing increment must ship modern UI; verifiers reject wireframe/inaccessible UI as M2; UI skills/docs loaded before UI edits.
- Status: open (active workstream UI.1–UI.3).

### G2-47 · MILESTONE_10 audit: m02c verifier hardcoded schema 85 (repeat stale literal class)
- Category: regression / verification / repetition
- Severity: M2 (blocking, audit FAIL)
- Root cause: `scripts/m02c-verify.ts:295` hardcodes `schemaLevelFor(dialect) === 85` while `CURRENT_SCHEMA_LEVEL=91`; `bump-schema --check` misses `schemaLevelFor(dialect) === N` pattern; verifier not selected by later increment gates. Full sweep 116/117 (m02c exit 1, 0 PASS).
- Scope: `scripts/m02c-verify.ts` schema assertion, verifier schema-literal patterns across scripts.
- Correction: pending builder fix — sync literal to current schema (or shared CURRENT_SCHEMA_LEVEL), grep all verifier scripts for other hardcoded schema-level comparisons not matched by bump-schema; verify m02c + bump-schema check.
- Verification: full audit re-run `MILESTONE_10` passes.
- Prevention (repeat): audit before milestone; add grep for `schemaLevelFor(... ) ===` and similar patterns; owner harness pattern update recommended.
- Status: closed (verified in fresh gate; committed 1d7fcb7).

## UI.1 entries

### G2-48 · UI.1 shell search form loses query because /search ignores URL params
- Category: requirement / execution / UI
- Severity: M2 (blocking, verifier FAIL)
- Root cause: `apps/web/src/ui/app-shell.tsx:201-214,266-280` header/drawer search submits `GET /search?q=...`, but `apps/web/app/search/page.tsx:55` initializes `queryText` to "" and never reads URL query parameters (`useSearchParams`/`location.search` absent). New persistent shell search control is non-functional and loses input; `ui1-verify` only checks `<search>` markup, browser checks never submitted a query.
- Scope: UI.1 shell search + /search page query hydration.
- Correction: pending builder fix — read `q` (and any supported params) from URL on /search, populate input and run search; add deterministic assertion/browser check that submitting shell search performs a search/preserves query; preserve existing search behavior/tests.
- Verification: pending fresh gate + verifier PASS.
- Prevention: every new user-facing control must be wired and tested through its real submit path; markup-only assertions insufficient.
- Status: closed (verified in fresh gate; committed 1d7fcb7).

### G2-49 · UI.1 nested main landmarks, portal staff shell, evidence overclaim (M1)
- Category: accessibility / scope / verification precision
- Severity: M1 (non-blocking)
- [M1] `apps/web/app/layout.tsx` + `apps/web/src/ui/app-shell.tsx` wrap children in `<main id="main-content">`, while six pages still render own `<main>` (`engagement/page.tsx:434`, `offers/page.tsx:35`, `admin/engagement/page.tsx:411,419`, `admin/offers/page.tsx:393,401`, `admin/experiments/page.tsx:334,342`, `admin/funnels/page.tsx:209,217`) → nested duplicate main landmarks/invalid HTML. Fix mechanically (remove inner main) or avoid outer main on those routes.
- [M1] Root shell renders full 12-section staff sidebar/header on `/portal` and `/portal/*`; specs require Customer surface private navigation with no staff terminology/notes. UI.2 owns portal shell; document transitional gap in UI.1 evidence/revisit-notes honestly (currently omitted).
- [M1] Evidence "home preserves existing copy" broader than assertion: 8 old home link labels changed (`Website releases`→`Website`, `Service catalog`→`Services`, `CRM contacts`→`Customers`, `Engagement placements`→`Engagement`, `Offers and promotions`→`Marketing`, `Orders`→`Sales & payments`, `Bookings`→`Appointments`, `Public staff`→`Staff view`); all 60 old hrefs remain and no existing verifier assertion broke, but ui1-verify does not assert old labels. Narrow evidence claim or assert labels intentionally.
- Correction: pending builder fix alongside G2-48; update evidence gaps.
- Verification: pending fresh gate/evidence check.
- Status: closed (verified in fresh gate; committed 1d7fcb7).

### G2-50 · UI.1 final verifier non-blocking notes (M1/M0) for UI.2 follow-through
- Category: verification precision / accessibility / search UX
- Severity: M1 (non-blocking, verifier PASS)
- [M1] `docs/operations/design-system.md:8` claims Radix Dialog provides `aria-modal` and a "240 px left sidebar"; verified DOM has no `aria-modal` (Radix sets `aria-hidden` on body siblings, aria-labelledby/describedby wired, focus trap/Escape/focus return verified) and sidebar is `w-[17rem]`=272px. Correct doc next touch.
- [M1] `UI1.md:48,61` documents 8 intentional home relabelings; 9 labels changed (also "Documents"→"Documents and checklists"); core claim (hrefs preserved) accurate.
- [M1] `apps/web/app/search/search-client.tsx:259,306-317` (pre-existing behavior carried over): empty-state text and Load more use live form state instead of submitted query/locale/scope; rapid test showed "No results found for “beta”" after alpha search while URL stayed `?q=alpha`, and Clear-while-pending leaves Search disabled/Enter dropped until old request resolves (stale response after Clear ignored). Fix in UI.2/UI.3 search polish.
- [M1] `apps/web/app/globals.css:110-263`: Tailwind preflight removes UA heading weight/margins/list styles without legacy compatibility; `/sign-in` h1 computed 28px weight 400, p margin 0, `/search` paragraphs run together. Deferred to UI.2/UI.3 — UI.2 must restore typographic hierarchy on restyled pages.
- [M1] `search-client.tsx:70-79` + `UI1.md:30`: search terms incl. staff/portal scope kept in URL via GET/replaceState, in tension with details.md:10 "Keep sensitive queries out of URLs and telemetry"; no telemetry/DB persistence; URL query preservation was required by prior review. Reconcile in UI.2/UI.3 (avoid staff/portal sensitive terms in URL; public query may stay).
- [M0] mobile header product name truncates with ellipsis (aria-label full); home directory inline links ~20px touch targets at 390px (header/drawer controls 44px).
- Residual gaps: /portal/* staff shell + public brand tokens owned by UI.2; legacy pages old markup until UI.2/UI.3; Storybook/axe/zoom/screen-reader automation open; browser proof ad-hoc self-review.
- Status: closed (addressed in UI.2 018932e; residual public-shell/field-error notes in G2-51).

### G2-51 · UI.2 final verifier non-blocking notes (M1/M0) for UI.3 follow-through
- Category: accessibility / navigation / privacy copy / verification precision
- Severity: M1 (non-blocking, verifier PASS)
- [M1] `apps/web/src/ui/root-shell.tsx:10` + `/catalog`, `/business`, `/brand`, `/book`: public routes still render inside operational `AppShell` with 12-section staff sidebar (49 `/admin` links) and mobile staff drawer exposed to anonymous visitors; brand tokens apply only page-scope. Openly documented as UI.3/M01 gap; UI.2 brand/admin independence and portal-shell requirements pass.
- [M1] `apps/web/app/admin/page.tsx:113` `LinkButton size="sm"` "Open system health" is 36px high at 390px (only sub-40px control found across 24 pages; touch aim 44px).
- [M1] `apps/web/app/portal/page.tsx:654` displays raw contact UUID and "phone none" in customer copy (pre-existing at HEAD line 506 but on restyled surface; details.md Delivery no internal IDs).
- [M1] Restyled forms use form-level destructive Alert (`role="alert"`) but not `Field error=`/`aria-invalid` or first-error focus (details.md Forms); no unlabeled visible fields/controls found.
- [M0] `apps/web/app/sign-in/page.tsx:201` repeats "Sign in failed" in alert description; cosmetic.
- [M0] `UI1.md` 8→9 label correction and unit 50/215 sync reviewed as factual/non-weakening (required extra verifier gate reruns to bind fingerprint).
- Residual gaps: public-site chrome/navigation future M01/UI.3; remaining legacy pages `/account/mfa` and other admin families for UI.3; Storybook, automated axe/200% zoom/screen-reader, Playwright/axe in deterministic gate open; independent/protected CI.
- Status: OPEN (non-blocking follow-ups).

### G2-52 · MILESTONE_10 audit: UI.2 structured editor M2 regressions
- Category: functional / UI / execution
- Severity: M2 (blocking, audit FAIL)
- Root cause 1: `apps/web/app/admin/studio/inspector-editors.tsx:146-182,211-217` `PropertyEditor` renders string props unquoted (`:159`) and re-parses every row with `JSON.parse` on edit (`:170-178`); saved props `{"code":"123","enabled":"true"}` become `{"code":123,"enabled":true}` on add/edit, and Apply saves coerced values for base+mobile override props (`page.tsx:1170,1211`). Browser check only added property, not value round-trip.
- Root cause 2: `apps/web/app/admin/cms/fields-builder.tsx:104-142` new fields have no stable client `id`; `<li>` key uses editable key/type/label (`:142`), remounting row every keystroke and dropping focus when typing Key/Label.
- Root cause 3: `apps/web/app/admin/cms/fields-builder.tsx:202-217` select-options input splits on comma/filters empty segments on every change; typing `Red,` yields `["Red"]`, removing comma immediately so multiple options can't be typed (paste only).
- Scope: UI.2 CMS/Studio structured editors.
- Correction: pending builder fix — preserve exact string/number/boolean types in PropertyEditor round-trip with focused tests; stable React keys for CMS field rows; raw comma-separated options input parsed on blur/commit (preserve trailing commas) with tests/browser checks; update evidence.
- Verification: pending fresh gate + verifier PASS + re-audit MILESTONE_10.
- Prevention: structured editor round-trip tests for each value type and focus-while-typing; never JSON.parse user string cells into mixed types; never key rows by editable text.
- Status: closed (verified in final MILESTONE_10 audit PASS; committed 9744129).

### G2-53 · MILESTONE_10 audit: UI.2 nav/help/search/evidence non-blocking notes
- Category: navigation / privacy / verification precision
- Severity: M1
- [M1] `apps/web/src/ui/nav.ts:194-225` + `app-shell.tsx:40-66`: prefix matching marks `/admin` active on all `/admin/*`; `/admin/business` is both Services link (`nav.ts:111`) and Settings href (`:178`) → 3 `aria-current="page"` links, active section Services instead of Settings.
- [M1] `apps/web/src/ui/portal-nav.ts:6-21` / `portal-shell.tsx`: portal nav has no help destination despite specs requiring private navigation+help.
- [M1] `app-shell.tsx:201-213,266-280` + `search/page.tsx:10-12`: shell desktop/drawer search always submits `GET /search?q=...` without scope → staff term written to URL before scope choice; `UI2.md:27,31` claims staff/portal terms stripped (fixed on /search form, not shell search).
- [M1] `apps/web/src/ui/public-brand-tokens.ts:20-38,63-121` duplicates core brand colour validation/luminance and manual preview shape vs shared `BrandPreviewResponse`.
- [M1] Evidence: `UI1.md:21,53` cites `UI1/ui1-unit.log` as 50/215 but that file has 49/206; 50/215 is in `UI1/verified/ui1-unit.log`; UI.2 changed `/search` without `/search` screenshot; `UI2.md:30,32` says 114 captures while screenshots/ has 117 PNGs (114+3 extras).
- Correction: pending builder fix where feasible alongside G2-52; update evidence honestly.
- Verification: pending re-audit MILESTONE_10.
- Status: closed (verified in final MILESTONE_10 audit PASS; committed 9744129).

### G2-54 · UI.2 shell search repeated staff submit no-op and portal scope/query leak
- Category: functional / privacy / UI
- Severity: M2 (blocking, verifier FAIL)
- Root cause 1: `apps/web/src/ui/app-shell.tsx:161-177`, `apps/web/app/search/search-client.tsx:110,175-211`, `apps/web/src/ui/search-handoff.ts:10-20`: staff shell search only works on first mount of `/search`; on `/search?scope=staff` submitting second term calls `router.push` to same URL, no new API request, input/results stay old; pending term later consumed on navigation `/admin`→`/search`, unexpectedly showing "SecondSecret".
- Root cause 2: `search-handoff.ts:21-29`, `app-shell.tsx:161-177`: on `/search?scope=portal`, `shellSearchScope("/search","portal")` returns "public", so header search falls through to native GET; observed `/search?q=PortalSecretTerm`, scope public, `/api/v1/search?...&scope=public` — portal query written to URL/history and portal scope lost.
- Scope: UI.2 shell search handoff/listeners for staff and portal.
- Correction: pending builder fix — intercept staff AND portal shell search in-memory (never q in URL) preserving scope; handle repeated same-URL submissions by reliably triggering a fresh request (event/store/version) and consuming/clearing pending term exactly once; add browser checks for repeated staff submits and portal-scope submit/no URL term.
- Verification: pending fresh gate + verifier PASS + MILESTONE_10 re-audit.
- Prevention: test repeated actions on same route and sensitive-query URL absence across every shell surface.
- Status: closed (verified in final MILESTONE_10 audit PASS; committed 9744129).

### G2-55 · UI.2 portal mobile quick links omit aria-current (M1) and stale verified ui1.log (M0)
- Category: accessibility / evidence hygiene
- Severity: M1
- Root cause: `apps/web/src/ui/portal-shell.tsx:256-338` mobile portal quick links set `aria-current` only for Overview/Help; Documents/Quotes/Invoices/Orders/Memberships/Book lack current indication on mobile (desktop PortalNavigation sets it). Stale `specs/testing/evidence/UI2/verified/ui1.log` 75-route artifact remains in verified dir; UI2.md cites current 76-route `UI2/ui1.log` correctly.
- Correction: pending builder fix — compute `aria-current` for all portal nav items in mobile quick links; remove/refresh stale verified log by fresh gate run.
- Verification: pending fresh gate/verifier.
- Status: closed (verified in final MILESTONE_10 audit PASS; committed 9744129).
