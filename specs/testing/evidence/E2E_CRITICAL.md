# Critical journeys end-to-end evidence (J1, J3, J5-document slice)

## Packet

| Field | Value |
| --- | --- |
| Assignment | Joined production-build execution of the currently implementable critical journeys: J1 recoverable installation basics, J3 one appointment through the working day, and the M38/M19 document slice of J5. |
| Scope | `scripts/e2e-critical-verify.ts` (`bun run verify:e2e`) on fresh SQLite and PostgreSQL 19.0 databases with production Next/Hono server, local RustFS object storage and worker CLI. |
| Excluded | Full J2 author/publish/media/theme, J4 campaigns/forms, J5 quotes/orders/payments, J6 automation, J7 assistance/extensions, J8 deployment/restore drills, browser/Playwright journeys, independent verifier and protected CI. |
| Checks | J1: wrong claim proof 403; concurrent valid claims one 201 + one 409 CLAIM_CONFLICT; owner sign-in; due task worker run twice yields one reminder; server restart preserves sign-in, notice and task audit. J3: two visitors race one slot (one 201, one 409); confirm replay one booking; staff and portal read same UTC instant; other customer gets 404; failed move to occupied time returns 409 without changing either booking; valid move updates allocations and portal reload; old slot becomes holdable; portal cancellation frees slot. J5-doc: staff creates required document item, customer uploads PDF privately, worker scan moves it to ready_for_review, staff accepts and completes checklist, grant allows exact-byte download, other customer gets 404, revoked grant blocks the next read. DB counts/schema 70 checked independently. |

## Result (2026-12-24)

**Status: locally passed on SQLite and PostgreSQL 19.0; self-review only.**

| Evidence | Result / location |
| --- | --- |
| Command | `bun scripts/e2e-critical-verify.ts` / `bun run verify:e2e` exit 0; 6 PASS lines (3 journeys × 2 dialects); log `specs/testing/evidence/E2E_CRITICAL/e2e-critical-verify.log`. |
| J1 proof | Claim race left one owner; worker rerun kept one reminder; restart preserved owner sign-in/session continuity, task audit and notice count. |
| J3 proof | One booking survived a same-slot race and confirm replay; portal/reception shared start and zone; occupied move failed safely; valid move freed old slot; portal cancellation freed new slot; other customer denied. |
| J5-doc proof | Private upload stayed quarantined until worker scan; accepted item completed checklist; exact bytes downloaded by granted owner only; revoked grant and other customer were blocked. |
| Independent DB read | 2 bookings (1 cancelled, 1 confirmed), 1 accepted document version, 1 `document.reviewed` audit, schema level 70. |
| Gaps | Full J2/J4/J5/J6/J7/J8 journeys require remaining module increments and/or external providers; Playwright/browser interaction, independent verifier and protected CI remain unavailable/open. |

**Policy:** full regression sweeps are deferred to milestone boundaries; targeted verifier results for the M38.A slice are in `specs/testing/evidence/M38A/selected/`. See `docs/operations/testing.md`.
