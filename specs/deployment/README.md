# Installation, deployment and recovery

Every row describes a target topology. No pairing is certified yet. A passing row needs the exact release artifact, version matrix, [validation results](../../VALIDATION.md) and [journey evidence](../testing/journeys.md).

| Dimension | Standalone | Managed | Serverless |
| --- | --- | --- | --- |
| Runtime | Docker-first Node.js, native Node and qualified Bun path. Embedded or separate worker. | Shared web and worker pools with one resolved context per operation. Private per-business option. | Cloudflare Workers with tested Next.js packaging and scheduled execution |
| Authority | One SQLite file on durable local storage or a dedicated PostgreSQL database | Isolated business databases, PostgreSQL preferred for shared process scaling | Isolated D1 or qualified PostgreSQL path |
| Objects | RustFS and separate off-host recovery copy | RustFS with scoped namespaces and independent recovery | R2 and independently recoverable copies |
| Work | Persistent DB queue first, BullMQ optional | BullMQ and Redis with per-business limits, durable obligations in business DB | Queues with scheduled dispatch and durable intent, reconciliation and deduplication |
| Cache and search | In-process cache, native search, optional Redis or search engine | Shared Redis with isolated keys, native or dedicated external search | Cache API or KV only for suitable data and tested search adapter |
| Control | Local operations available offline from central management | Optional administration, health, updates and backup coordination | Deployment bindings and optional remote supervision |
| Failure drill | Reboot host, stop worker, lose external provider, restore to another host | Simultaneous businesses, stale route, noisy neighbor, control outage, export and detach one business | Evicted instance, duplicate messages, delayed schedule, cache lag, database contention and object failure |

## Installation contract

1. Pin build and dependency versions. Validate domain ownership, trusted proxy, TLS, storage namespace, database target, key source, outbound provider choices, clock, disk and recovery destination. Show missing required settings separately from optional ones. Never bake business credentials into images or client bundles.
2. Acquire a migration lease. Check compatibility before opening traffic. Prepare isolated storage and least-privileged service identities. Run migrations once and create the unclaimed installation. A restart resumes safely.
3. Start web and execution role. A single-process deployment still needs a scheduler without visitor traffic. Check liveness, schema readiness, durable write/read, private object access, worker heartbeat and outbox delay. Prevent two schedulers from producing the same logical occurrence.
4. Claim the first owner with local authority. Complete [onboarding](../modules/47-onboarding.md). Exercise public, private and service interactions. Configure recovery and verify a restore before accepting real business data.
5. A later version must include exact install, configuration, backup, restore, update, rollback and uninstall instructions validated by a clean operator run. Record OS and tool versions, volumes, ports, permissions, log locations and expected outputs. A successful developer server alone is insufficient.

## Recovery and upgrade rehearsal

| Step | Required observable result |
| --- | --- |
| Establish a recovery point | Record source release, business identity, schema journal, consistent database snapshot, object-version manifest, digests, configuration versions and job or event checkpoint. Use [SQLite's backup mechanism](https://www.sqlite.org/backup.html) or another verified database-native method. Never depend on a live file copy alone. |
| Protect and verify | Preserve the referenced immutable objects during copy. Encrypt independently from the host. Keep recovery keys separately accessible to authorized operators. Check readability, integrity, required versions and off-host availability. Keep the last proven good set. |
| Restore into isolation | Disable external mail, payment, callbacks, public routes and scheduler. Provision a clean target. Check database integrity, asset digests, grants, active release, appointments, quotas, notes and balances. Verify permitted and denied reads. |
| Reconcile later activity | Replay required erasures and consent withdrawals, review new grants and revoked sessions, identify subsequent writes, reconcile external movements and deliveries, park uncertain jobs. Stop if safe reconciliation cannot be established. |
| Cut over | Quiesce the source, apply the final delta under a write fence, check the single active writer, switch verified routing and enable consumers in stages. Confirm no duplicate effects. Keep a safe reverse path. |
| Prove recovery | Measure actual lost-data interval and elapsed restoration time. Record the supported target and failure gaps. Complete J8 on a fresh host and retain the report before describing a backup as verified. |
| Update | Verify provenance, disk, dependencies, compatible readers and backup. Drain work, apply ordered migrations, smoke test the candidate and promote gradually. Revert the binary only while data remains compatible. Otherwise forward-fix or restore and reconcile. |

**Proposed initial operating targets for testing** — daily off-host recovery points and a four-hour clean restore for a small, non-sensitive trial. Verify actual times and adopt a tighter loss budget for live schedules and payments before enabling them. A daily database snapshot alone cannot account for newer settlements or withdrawals.

## Optional supervision and isolation

Store installation ID, known domains, desired and reported version, coarse health and authorized operation status in central management. Enroll explicitly. Remote operations are authenticated, scoped, expiring, replay-safe and audited locally. Disconnection neither stops serving nor suppresses critical local work. Shared infrastructure limits queues, connection pools, storage and diagnostics per installation. Test duplicate IDs in two databases, isolation across cache and real-time connections and independent restore while the other installation continues serving.

A business must be able to obtain a portable export, move media, rebind a domain and run independently. Recheck rights, credentials and consent after the move. Recovery artifacts and customer-requested personal data exports are different products with different recipients.
