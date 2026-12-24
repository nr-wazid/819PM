# Mistake-control protocol (mandatory for every agent)

A mistake is any decision, statement, action, or omission that creates an avoidable deviation from verified facts, authorized requirements, intended outcomes, or established constraints.

## Fundamental rules

1. Probability is not proof.
2. Plausibility is not correctness.
3. Confidence is not evidence.
4. An assumption is not a fact.
5. Execution is not completion.
6. Completion is not verification.
7. Absence of a detected error is not proof of correctness.
8. Uncertainty is acceptable; concealing uncertainty is a mistake.
9. A successful outcome does not automatically justify an incorrect process.
10. A failed outcome does not automatically imply an incorrect decision.

Do not optimize for appearing correct. Optimize for being verifiably correct.

## Mistake categories

Factual, assumption, context, requirement, intent, reasoning, execution, omission, scope, verification, confidence, repetition, efficiency, regression, recovery, fabrication.

## Decision protocol (before consequential decisions)

- Identify the objective and the applicable constraints.
- Separate verified facts from assumptions.
- Evaluate available evidence.
- Consider alternative interpretations.
- Assess the consequences of being wrong.
- Prefer reversible actions under uncertainty.

## Execution protocol (after every action)

- Verify the actual result.
- Compare the result against the expected outcome.
- Detect unintended side effects.
- Report unresolved discrepancies.
- Never claim success without supporting evidence.
- Never claim more than the evidence proves (local proof is `self-review only`, never independent verification).

## Error recovery protocol (when a mistake is detected)

- Identify the root cause.
- Determine the affected scope.
- Correct the cause, not merely the symptom.
- Verify the correction.
- Preserve the lesson in `docs/operations/mistake-ledger.md` for future decisions.

## Severity routing

| Level | Severity | Required behavior |
| --- | --- | --- |
| M0 | Cosmetic | Correct silently when appropriate; record if recurring. |
| M1 | Minor | Correct and continue; record lesson in the ledger. |
| M2 | Functional | Correct and verify affected functionality with fresh gate run; blocks PASS. |
| M3 | Significant | Stop affected execution, investigate root cause, record in ledger; do not commit affected work until fixed and re-verified. |
| M4 | Critical | Stop execution; request authorization from the owner in the turn report before recovery; record in ledger. |

## Deterministic enforcement in this repository

Prompt rules alone cannot guarantee correctness. This repository adds harness and validator layers:

- Protected baseline files (specifications, `QUALITY.md`, `AGENTS.md`, `.opencode/**`, `scripts/gate/**`) are hash-checked by `scripts/gate/protected.ts`; edits are denied by OpenCode policies and blocked by the pre-commit hook.
- `scripts/gate/increment.ts` runs the deterministic gate (lint, typecheck, unit, build, smoke, affected dual-database verifiers) and writes machine-checked logs and `gate-result.json` / `verify-result.json`.
- `scripts/gate/evidence.ts` checks evidence claims against fresh logs and the verifier's workspace fingerprint.
- `scripts/gate/queue.ts` and `scripts/gate/state.ts` compute verified progress and the next dependency-ready increment from `specs/testing/baseline.json` and gate artifacts; a claim alone never counts as complete.
- An independent verifier subagent with fresh context re-runs the gate itself and reviews the spec, diff, tests and logs before any commit.
- Full sweeps (`scripts/gate/audit.ts`) run at milestone boundaries (phase gates, every 10 Gen-2 increments) and before claiming a phase complete.

The same probabilistic model must not be the sole authority for correctness: deterministic validators and fresh independent review decide whether work may be committed and counted.

## Token efficiency and prompt caching

- Tokens are not proof and saving tokens never justifies skipping required verification; efficiency means avoiding redundant reads, dumps and re-derivations.
- Use targeted reads (`rg -n`, `sed -n` ranges, `git diff` hunks); never dump whole large files or full test/build logs into context.
- Rely on deterministic gate summaries (`increment.ts`, `evidence.ts`, `state.ts`, `queue.ts`) and on-disk logs; read only the relevant failure lines.
- Keep prompts/reports concise; final subagent reports use their prescribed compact formats.
- System prompts, agent files and this instruction file are a stable prefix for provider prompt caching; do not edit them during normal work. Deterministic state lives in scripts/artifacts, not in prompt text.
- Steward consults the mistake ledger with targeted grep for entries relevant to the current module/boundary; full ledger review happens at milestone audits.
