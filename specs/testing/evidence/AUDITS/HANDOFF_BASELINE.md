# Generation-2 handoff baseline audit (HANDOFF_BASELINE)

**Status: locally passed; self-review only (deterministic repository sweep, run by the owner-setup session before the Generation-2 goal loop started).**

| Field | Value |
| --- | --- |
| Revision | `8879c1c9b83bd6ddfced1cd13fcebb6386006b97` (Generation-2 harness commit) |
| Command | `bun scripts/gate/audit.ts --label HANDOFF_BASELINE --concurrency=3` |
| Result | `AUDIT HANDOFF_BASELINE: PASS` — verifiers **107/107 passed**, 0 failed; failures 0 |
| Static/unit | lint 0, typecheck 0, unit 41 files / 145 tests, build 0, K01 smoke 0, schema-level check 0 (schema 84, 84 sqlite + 84 postgres migrations) |
| Database parity | `PARITY OK schema=84 tables=236 columns=2049` (sqlite equals postgres) |
| Protected baseline | `PROTECTED OK (99 files unchanged)` |
| Verified inventory before Gen-2 | **110 / 189 increments have evidence** (110 legacy local self-review, 0 Gen-2 gated); **79 remaining**; ready queue starts at M53.C, M02.B, M02.C, M07.B, M46.B, … |
| Evidence files | `specs/testing/evidence/AUDITS/HANDOFF_BASELINE/` (per-command logs + `sweep-result.json`) and `AUDITS/latest.json` |
| Gaps | All 110 legacy increments remain local self-review only (no independent verification/protected CI, no browser automation); ledger contains 9 seeded legacy debts/lessons; this audit verifies behavior through existing verifiers, not the full perspective/browser matrix. |

This audit establishes the trusted starting point for the fresh Generation-2 `steward` session. Every future increment must pass its builder gate, a fresh independent verifier gate, and `scripts/gate/evidence.ts`, and full milestone audits re-run the deterministic sweep.
