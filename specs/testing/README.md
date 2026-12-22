# Verification and release gates

Use the [acceptance inventory](baseline.json), [completion rules](../../QUALITY.md), [perspectives](perspectives.md), [module checks](field-checks.md), [journeys](journeys.md) and [the packet](packet.md) together. A checklist is an obligation to observe behavior. It is never evidence on its own.

## Build the verification path with the product

K01 must provide repeatable commands for a clean locked install, format check, lint, type checks, boundary checks, fast tests, production build, startup and smoke test. Add database migrations and real integration suites with K02, worker restart with K03, browser tests with the first user surface and any required additional suites when their subjects arrive. Record actual commands and expected artifacts in the repository. These commands do not yet exist.

| Layer | Scope | Minimum evidence |
| --- | --- | --- |
| Pure rules · Vitest | Permissions, state transitions, date generation, amounts, validation, routing, scoring, expression evaluation | Deterministic examples plus generated boundary cases. Explicit clock, locale and repeatable seed. Negative and unchanged-state assertions. |
| Repository and service | Both real databases, object store, durable queues, current and previous schema | Independent connections. Atomicity, unique conflicts, unsupported writes, concurrent calls, restart, crash and retry. Compare effect counts. |
| HTTP, schema and events | Hono handler, scoped caller, generated contracts, provider fixture and real supported test endpoint | Parse success and errors. Verify forbidden fields absent, stable error codes, older version behavior, signature validation using provider tooling and safe idempotency. |
| Components · Storybook | Shared design primitives and feature states | Relevant empty, disabled, long-text, loading, failed, conflict and recovered states. Light, dark, reduced motion and localization coverage. |
| Browser · Playwright | Real production routes and services | Use accessible role or label selectors, visible entry point, two independent contexts, fresh login, reload, deep link, back navigation and independent state check. No mocked core success path. |
| Visual and accessibility | Public, admin, editor, portal and delivered artifacts | Inspect narrow, tablet and desktop layouts, 200 percent zoom, keyboard, screen reader and contrast. Check focus, copy, clipping and printed or delivered output. Keep reviewed visual diffs. |
| Recovery and portability | Setup, migration, backup, restore, process and provider loss | Exact supported profile, media hashes, grant checks, journal, delivery reconciliation, real timings and working journey after restore. |
| Performance · k6 and browser measures | Representative traffic and stored volumes | Cold and warm results, error count, percentiles, resource usage, job delay, repeated test comparison and equipment details. Include latency introduced by dependencies. |
| Supply chain and privacy | Dependencies, assets, configuration and produced artifacts | License and provenance inventory, dependency review, no credentials in bundles or logs, data minimization, withdrawal, role and access checks with synthetic identities. |

## A measurable first performance budget

These are proposed engineering targets for controlled staging. Record hardware, client, cache, fixture size and network before comparing runs. Changes to these numbers require evidence and review.

- Test a small single location and a larger fixture with 10,000 contacts, 5,000 appointments, 500 pages and 100,000 permitted event facts. No demo records ship to a real business. Test a quiet installation as well as realistic growth.
- For a 15-minute initial test use 20 concurrent visitors, two staff members, one publisher and an active worker. Target p95 under 500 ms for internal reads and 1 s for ordinary writes measured at the service boundary. Measure external provider latency separately. Verify zero lost or duplicate effects and report unexpected errors separately from deliberate conflicts.
- Aim for public page p75 largest contentful paint at or below 2.5 s, interaction to next paint at or below 200 ms and cumulative layout shift no higher than 0.1 on the documented mobile setup. Label lab data separately from actual field results. Inspect the public bundle for editor, chart or provider code that should be lazy-loaded.
- Stop a worker during mixed traffic, restart it and report oldest due work, recovery time and duplicates. Perform independent synchronized races for scarce resources. Averages cannot hide a data integrity failure.

## Required status logic

1. Freeze scope and expected evidence IDs before changing code. Select impacted cases from the original requirements and the dependency graph including consumers. Shared schema, access, ledger, deployment and renderer changes require broad regression.
2. In a fresh process test the release artifact and both new and upgraded data. Run the changed and previous journeys. Retain filtered traces, external receipts, database invariants, screenshots, visual review and logs in an access-controlled evidence location. No customer data in fixtures or public links.
3. A required check that did not execute is missing. A failing, missing, flaky or stale required check blocks its claim. Count discovered, executed, passed, failed, skipped, retried and applicable cases. Compare IDs as sets. A high coverage percentage cannot satisfy an omitted acceptance case.
4. The isolated verifier recomputes the evidence against a protected baseline. Compare the diff in test definitions, exclusions, snapshots, fixtures, retry behavior and job configuration. Use a separate review for changed requirements. Verify the verifier with a controlled negative case.
5. Before announcing release, demonstrate installation from the operator guide, J1–J8 for each supported profile, migration with rollback or forward recovery, and no open defects in the claimed paths. Publish a capability and configuration matrix. An internal preview is described by the outcomes it can demonstrate.
