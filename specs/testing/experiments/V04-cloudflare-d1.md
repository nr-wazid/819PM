# V04 · Cloudflare Workers / D1 atomic-write experiment (isolated, unrun)

**Status:** **unrun / isolated.** No Cloudflare account, Workers runtime, Wrangler login or D1 database is configured in this workspace. This document fixes the experiment that K02 deliberately did not claim; local SQLite and PostgreSQL proof does not substitute for D1 proof.

**Decision impact:** D05 (Workers serverless profile), D10 (Cloudflare Queues as an optional later queue adapter), D11 (R2 for Workers), V04, Q3/Q4. Until this experiment and the Workers packaging trial pass, the Cloudflare profile must remain **unqualified**.

## What must be proven

1. **Conditional multi-write atomicity:** two independent Clients/Workers race to claim one scarce resource (booking-style hold) through a D1 batch containing capacity condition, allocation write, audit/outbox row and business mutation. Exactly one client is accepted; the loser sees a typed conflict; no partial allocation, outbox event or audit row of success exists for the losing write.
2. **Zero-row conditional updates:** establish whether a zero-row `UPDATE ... WHERE` is distinguishable from a SQL error and how the batch fails safe so a dependent insert cannot commit unless the reservation row was won.
3. **D1 batch semantics and limits:** verify statement ordering, transaction/batch rollback behavior, return values (`meta.changes`), uniqueness violations and size/statement limits using current Cloudflare documentation and the actual runtime.
4. **Queue/callback duplicates:** combine with duplicate Queue delivery and expired lease handling before any queue adapter claim (V05).
5. **Next.js packaging:** test the chosen Workers packaging path for Next.js with an embedded Hono route and `/api/v1/version` + probes; record beta/vinext vs OpenNext compatibility limits.

## Disqualifiers and fallback

- Any race where a losing writer leaves an outbox event, audit row or partial allocation disqualifies D1 for that invariant.
- If the invariant cannot be expressed in a single atomic batch/constraint strategy, keep D1 pending and qualify the PostgreSQL path separately; never silently relax the business invariant or emulate transactions unsafely.
- Any packaging path that cannot prove one address with tagged 404/config behavior keeps the serverless profile open until fixed.

## Revisit points

- Before any Workers/D1 release claim (P8/Q3).
- Before the first queue adapter claim using Cloudflare Queues (M55.C).
- If a Cloudflare account/toolchain is provisioned, create a disposable D1 experiment database and record results in a new packet/evidence file with exact versions and commands.
