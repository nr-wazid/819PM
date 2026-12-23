# Verification workflow and lint policy

## Targeted verification first

Do not run the entire incremental verifier suite for every slice. Use logic-based affected selection and reserve full sweeps for milestone boundaries or shared release gates.

- `bun scripts/verify-selected.ts --concurrency=2 m38a m58a m50` runs only the named verifiers in parallel and writes per-verifier logs under `/tmp/opencode/verify-selected/` by default. Use `--out=specs/testing/evidence/<ID>/selected` for retained evidence. Omitting names runs every `scripts/*-verify.ts` script; use that only at a milestone boundary.
- Selection logic: pair a slice's verifier with scripts covering changed shared boundaries — schema/journal bumps (`m58a`), permission or owner-rule counts (`m50`), worker runtime/jobs (`m39b` or `m04b`), and help/navigation (`m61a`/`m61c`). Do not rerun unrelated module scripts whose boundaries did not change.
- Always run fast checks first: `bun run lint`, `bun run typecheck`, `bun run test`, then `bun run build` only when server/UI/schema packages changed, plus `bun run smoke` for route/startup changes. Cache/skip build when only docs/tests changed.
- Keep one fresh production build for the selected verifier run; do not rebuild while a verifier is running. Parallel verifier workers use isolated ports and temporary databases.

## Lint is actionable

`bun run lint` (`biome check .`) must finish with 0 errors and 0 warnings. The configuration enforces `noUnusedVariables` and `noUnusedImports` as errors, processes large files up to 2 MiB so the legacy HTTP entry point is checked, and turns off three noisy stylistic rules (`useOptionalChain`, `noNonNullAssertion`, `noImgElement`). The legacy `apps/web/src/http/app.ts` has formatter and `noImplicitAnyLet` overrides only while it is being split; new routes must live in focused modules under `apps/web/src/http/routes/` and use shared helpers from `apps/web/src/http/core.ts` rather than duplicating auth/error/validation code.

## End-to-end journey evidence

`bun run verify:e2e` runs the production-build critical journey script (`scripts/e2e-critical-verify.ts`) on SQLite and PostgreSQL 19.0. It records joined outcomes for:

- **J1** competing owner claims, worker reminder idempotency and restart continuity;
- **J3** booking race, single confirmation, portal/reception consistency, failed/valid moves and portal cancellation freeing a slot;
- **J5 (document slice)** private upload/quarantine/scan/review, exact-byte download, cross-customer isolation and grant revocation.

Remaining journeys (full J2 publishing/media, J4 campaigns, J5 payments/orders, J6 automation, J7 assistance/extensions, J8 multi-business/restore) stay open until their dependent increments exist. Browser automation and independent verification also remain open.
