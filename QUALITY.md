# What earns a completion claim

The test of a feature is whether the people affected can finish their work correctly, safely and without help. Start with the [user journeys](specs/testing/journeys.md). Every statement below is a requirement for future builds. This document cannot enforce repository permissions or run tests by itself.

## One example of the standard

“Rescheduling works” means the customer finds the action from an existing appointment, understands the time zone and fees, can choose a valid replacement on a phone or keyboard and sees the result after reopening. Reception sees the same time. The old room becomes available, the new one is held once, and the right person receives one updated reminder. A race or dropped connection never loses both reservations. Support can explain what happened with a safe trace. The engineer can reproduce the outcome from a clean install and an upgraded database. Prior links and unauthorized clients cannot change it.

If the calendar moves locally and any of the above is missing, the claim fails. Repair the gap in the same assignment. Follow this pattern even for a filter, a small dialog or a background job.

## Required checks in order

| Check | Reject the work when | Evidence needed |
| --- | --- | --- |
| Q-A · Intent | The only success condition is that an interface exists or a request returned 200 | Actor, starting state, action, durable outcome, prohibited effects, affected people and follow-on action |
| Q-B · Reachability | A tester needs a database edit, hidden URL, manual configuration fix or an undocumented sequence for a normal task | Navigate from the actual entry point in a clean production build. Show first use, later use and how to undo or recover where possible. |
| Q-C · Truth | The result exists only in memory, in a toast, in screenshots, or in a test double | Compare visible result after reload and restart with an independent read, downstream artifact or verified provider receipt. Assert cardinality and unchanged records too. |
| Q-D · People | A happy-path admin test stands in for everyone | Complete the [perspective matrix](specs/testing/perspectives.md) and the [specific checks](specs/testing/field-checks.md) for each changed module. Record eligibility, denial, accessibility and handoff. |
| Q-E · Failure | Failure loses input, corrupts state, duplicates an effect, hides uncertainty, or leaves staff stranded | Competing clients, late or repeated messages, dependency outage, pre-commit failure, post-commit lost reply and actual recovery. Pick relevant boundaries and justify exclusions. |
| Q-F · Craft | Anything is confusing, clipped, misleading, inconsistent, unexpectedly slow, or difficult to use | Inspect the [detail checklist](specs/ui-ux/details.md) in context. Check real copy, keyboard path, narrow screen, long values, focus, print or export where relevant. Fix observed defects. |
| Q-G · Operability | A clean install, upgrade, diagnosis, restore, privacy action or rollback cannot be performed as documented | Reproduce on supported configurations with logs, migration or compatibility results, safe recovery steps, updated help and a regression test. |
| Q-H · Integrity | The builder changed the definition of success, or evidence belongs to another artifact | Independently rerun frozen checks against the exact proposed artifact. Compare checks, execution counts, missing cases and new exclusions to the baseline. |

## Make it difficult to fool the checks

A coding agent can edit its own tests. Treat its report as a claim. Before the first accepted build, configure an independent verification path under the repository operator's control. Apply the design in the chosen CI service without assuming a particular host.

1. Store acceptance IDs, expected outcomes, critical regression fixtures and the verification policy in a protected baseline. The ordinary implementation job has read access. A separate policy change must explain altered behavior, retain the original failing example, receive independent review and update the decision record. A product diff cannot silently replace this baseline.
2. Build a clean artifact from the candidate revision once. A separate verifier runs it with fresh temporary resources, no development switches and a production configuration. Use the protected test runner and real databases. Record revision, artifact digest, configuration identity, migration level and actual test discovery. Run untrusted candidate work without deployment credentials.
3. Generate some input values at verification time and keep a replayable seed. Vary time, order, language, permissions, volume and failures. Observe outside the component under test. For example, verify the second client's calendar, stored allocations and captured delivery count. Calculating the expected result with the same function as the feature proves little.
4. Prove a critical test can fail. First reproduce the defect on an old revision, or perturb one controlled fixture or effect in a disposable verification run. If the test stays green when the specified outcome is wrong, repair the test. Do not change production behavior to detect the verifier.
5. Reject skipped, focused, quarantined, empty or undiscovered required suites, unconditional assertions, unhandled console errors, swallowed exceptions, fixture-only routes, unapproved snapshots, broadened tolerances, removed checks, reduced coverage of the changed behavior and retry-only passes. Reruns retain the first failure. Diagnose and fix flakiness.
6. Have a reviewer reconstruct the result from the product goal before reading the builder's summary. Check scope, diff, data paths and a fresh scenario the builder did not choose. Use an independent verifier or separately authorized reviewer for acceptance. The same agent doing a second pass must label it self-review. Never invent a reviewer or an approval.
7. Make verification a required merge and release check. Store reports in CI-owned, access-controlled history. A new product revision invalidates mismatched proof. A material requirement, dependency, schema or environment change reopens affected cases. If isolated verification is unavailable, record local evidence, leave acceptance pending and continue other authorized work.

## Use the original acceptance inventory

The [initial inventory](specs/testing/baseline.json) gives the verifier explicit work IDs, dependencies, expected observations, review perspectives, phase gates and SHA-256 fingerprints of the source Markdown. It is a planning artifact. A locally edited manifest cannot certify its own integrity.

1. Before the builder changes requirements, retain the original package and its digest separately from the builder’s write access. At CI setup use a protected copy of the inventory and an independent read-only verification job. If no protected facility exists yet, keep local work moving and mark independent verification outstanding.
2. Compare the exact required ID sets and texts against the approved baseline. For a module require all its increments, three numbered observations and both field checks. Include applicable perspective evidence, joins, negative tests and all supported environments. A new regression case is additive. Never substitute five unrelated passing tests for a missing obligation.
3. Compare Markdown fingerprints to locate changes for review. A documentation fix can change a hash legitimately. Review the meaning of the change and separately approve a new baseline for any change in scope. Preserve prior versions, the reason and affected checks. Routine implementation work must not rewrite the reference to silence a difference.
4. Confirm evidence refers to the independently built revision. Inspect the captured result and rerun the scenario using a fresh fixture. A matching ID, digest or word count alone proves no behavior.

## Stop conditions and honest status

Use **planned → active → locally proven → independently verified** per increment and environment. **Blocked** identifies a concrete unmet prerequisite. **Failed** requires diagnosis, repair and rerun. **Deferred** has a named dependency and revisit gate. No other state counts as verified.

- A failed or missing required case keeps its parent open. An intentional absence needs a specific reason tied to the product, such as a café preset with appointments disabled. The enabled path still needs proof. A missing integration, skipped test or time pressure can never be called inapplicable.
- Close an increment only after its assigned cases pass. Close the capability only after A and all follow-ups, negative cases, cross-module joins, permissions and applicable configurations pass. Close a journey only after repeating it across surfaces and after recovery. Compute a release claim from verified evidence, never by averaging progress.
- Fix defects of any size inside the touched journey, including obvious awkwardness. Keep unrelated follow-up work precise and traceable. A known unresolved defect affecting that outcome prevents calling it finished. A long list of polish tasks for the owner is a failed handoff.
- During autonomous work give short factual updates at meaningful checkpoints. Report the useful outcome, evidence reference, exact remaining gap and next action. Continue without a permission loop inside the mandate. A final report distinguishes usable, independently proven, unverified and blocked scope.
