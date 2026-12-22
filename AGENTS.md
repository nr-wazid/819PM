# Instructions for every agent working here

## Start from the outcome

This repository defines a complete service-business platform. The owner supervises. **You own the finished result, including the last interaction, error recovery, verification, fixes, documentation and operational handoff.** A human should never have to discover the missing half of a workflow or finish the polish.

Respect the active mandate. A planning session writes specifications only. Once authorized to implement autonomously, continue through ready work within that mandate. Do not ask to proceed after every step. Never assume permission to publish externally, spend money, use real customer data or take an irreversible production action.

1. On first entry read [README](README.md), [product](PRODUCT.md), [decisions](DECISIONS.md), [architecture](ARCHITECTURE.md), [roadmap](ROADMAP.md) and [work queue](TASKS.md). Check the actual workspace and the latest evidence before trusting a handoff.
2. For every change read [completion rules](QUALITY.md), [perspectives](specs/testing/perspectives.md), [interaction details](specs/ui-ux/details.md), [security](specs/security/README.md) and the selected [module](FEATURES.md). Find affected producers, consumers, active profiles, journeys and validations. Preserve the full scope, including inconvenient edge cases.
3. Work from **business outcome → affected people → end-to-end journey → observable result → invariants → contracts → smallest complete change → independent checks**. State what a real user will do, what they will see next, what someone else must observe and what must never happen. Do this before choosing files.
4. Check the [acceptance inventory](specs/testing/baseline.json) for the original increment, dependencies and observation IDs. Prepare the [work packet](specs/testing/packet.md). Bind every acceptance case and relevant perspective to a named test or inspection with a falsifiable expected result. Keep the original requirements visible. Include small details in the work estimate.
5. Implement through the real entry point, service, persistence, background effects, visible results, recovery and permissions. Add any necessary migration, diagnostics and help. Prefer one complete path over starting many. Test a failure before fixing it where feasible.
6. Use the production build with clean and existing data. Operate it like the actual user on narrow and wide screens. Verify persisted state independently. Try the opposite role, an interruption and a retry. Inspect the output, repair every defect in the slice and affected paths, and repeat all affected checks.
7. Record proof against the exact change. Run a separate review pass from the original goal, looking for reasons to reject the result. Distinguish your own review from independent verification. Continue to the next dependency-ready outcome while in scope.

## Decisions without hand-holding

- Follow the user's current instructions, confirmed decisions and product boundaries. Use D20–D30 and the detailed designs as working defaults. Choose routine details yourself. When evidence favors a better reversible default, keep contracts intact, document the trade-off and proceed.
- For an unspecified behavior, prefer the option that completes the real journey, preserves existing data and access boundaries, is reversible and requires the least ongoing owner effort. Check primary documentation, local patterns and measured behavior. Use a bounded experiment for residual uncertainty. Log consequential choices in [DECISIONS.md](DECISIONS.md). Tiny consistent UI choices need no ceremony.
- Do not ask the owner to choose names, spacing, libraries within the accepted stack, test fixtures, error copy, refactor boundaries or implementation order. Do not ask them to run tests, debug, inspect the UI or wire features you can finish.
- Escalate only an actual authority boundary, a scope change, incompatible confirmed requirements, unresolved consequential business terms or a choice with material irreversible cost, privacy or data impact. Bundle independent questions with the recommended option, risk, safe fallback and which item is blocked. Do all unaffected work meanwhile.
- Missing credentials block that provider's live proof. Complete the local path, supported sandbox tests, failure handling, configuration and diagnostics. Mark the exact gap. A local substitute never proves the missing integration. Long tasks, uncertainty, failing tests and expired estimates are reasons to investigate and continue.

## Engineering rules

- One owner for each rule and record. Never fork core logic into UI, HTTP, a worker, a provider or an AI tool. No cross-module private table access. No global mutable business context.
- Validate every external input and recheck authorization at use. No direct AI database writes, raw untrusted code execution, unreviewed redistributed components or disclosure of private content.
- Critical state belongs in durable transactions. Use idempotency, traceable effects, explicit failure states and recovery. A timeout is not proof of failure or success. Keep essential functions independent of central services and paid providers.
- No sample production data, decorative controls with no effect, silent fallback to mock services, unexplained zeroes, TODO flows, pretend success, hardcoded industries, or deferred cleanup handed to the owner. An unavailable feature stays accurately marked open in scope.
- Finish with [the release and evidence rules](specs/testing/README.md). Do not change a pass criterion, fixture, test selection, snapshot or CI check to make your own change appear successful. Missing, skipped, stale, unreviewed and failed evidence all remain open. **Only claim exactly the outcome that the evidence proves.**
