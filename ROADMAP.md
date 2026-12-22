# Delivery order

The project is at **P0, specification review**. No software or runtime evidence exists yet. Use the [ordered queue](TASKS.md) for assignments, the [validation register](VALIDATION.md) for risky dependencies and the [journey tests](specs/testing/journeys.md) for handoff. Phases express dependency order. A calendar estimate before the first few accepted increments would have no basis.

## What to demonstrate before advancing

| Stage | Work that matters first | Exit evidence | Keep out of this checkpoint |
| --- | --- | --- | --- |
| P0 · Review | Trace scope, settle boundaries and define the first reproducible experiments | R01–R03 produce one bounded K01 assignment, explicit assumptions, proof criteria and fallback decisions | Product code, dependencies, design mockups masquerading as the app |
| P1 · Foundation | Prove runtime, data and worker basics, then secure one owner-operated installation | J1 passes on local SQLite and PostgreSQL. Unauthorized actions fail. A job and audit record survive restart. A clean recovery rehearsal works. | Shared hosting, a generic plugin marketplace, speculative packages |
| P2 · Website platform | Set up a business, edit structured content, publish and roll back | J2 passes. A person can publish an accessible localized page from a clean installation, change it and recover. No redeploy. | Booking, payment or lead buttons until their paths exist |
| P3 · Business operations | Connect catalog, staff, customer, allocation, desk and portal | J3 passes, including competing clients and a failed move on both databases. Self-service recovery is demonstrated. | Mandatory deposits, marketing send assumptions |
| P4 · Engagement and communication | Connect a campaign to a real enquiry, appointment and follow-up | J4 passes with a working mail sink and supported provider trials. Suppression takes effect before dispatch. No fake delivery or metrics. | Revenue claims and automatic workflow actions before their owners exist |
| P5 · Sales and retention | Collect documents, approve a quote, deliver the service and settle the account | J5 passes. Every movement, entitlement, gift balance and reversal reconciles. Customer and staff views agree. | Financial or legal claims beyond the approved use and jurisdiction |
| P6 · Automation and analytics | Turn recorded events into bounded workflows and explainable reports | J6 passes. Pause, crash, replay, deletion and reporting rebuild preserve specified outcomes. | AI authority or tracking without controls |
| P7 · AI and extensibility | Expose reviewed operations through tools, extensions and approved knowledge | J7 passes. Denial, stale approval, disabled extension and provider outage all leave normal workflows usable. | Privileged shortcuts or unsupervised consequential actions |
| P8 · Production readiness | Complete backup and updates, qualify every deployment path, exercise failure and recovery | J8 passes per release profile. Every scope row has evidence or remains visibly open. Complete release requires all rows. | Untested portability, scale, compliance and uptime guarantees |

## Work that starts earlier than its main phase

1. **Identity, privacy and recovery start with the first durable write.** Put audit, credentials, restore procedure and denial checks in K02–K03. M53 and M58 add the operational controls. Never wait for P8 to attempt a restore.
2. **Test the hard boundaries before scaling their use.** Run the first Workers route and database experiment alongside K01–K03. Run editor round-trip before a block library, a resource race before a calendar UI and test settlement before hosted checkout. A failed adapter blocks its own qualification. Escalate a contradiction in a shared invariant immediately.
3. **Persist real facts where they originate.** Capture permitted event IDs, purpose, time and attribution when each feature ships. Build reporting in P6 from those facts. A dashboard may say measurement is off or no data exists.
4. **Qualify providers incrementally.** M49 establishes the connection boundary in P1. Add channel operations with their owners. M60 opens the developer surface in P7. Qualify storage, search, queue, cache and real-time alternatives as their tests become available.
5. **Keep the public site usable at every stage.** After P2 exercise the previous stage's journey after each change. Leave unavailable actions off published pages. Partial internal demos must identify exactly which path works.

## Cross-module joins

A join may start when the named first increments and local validations are proven. Complete it before claiming the indicated gate. See [work order](TASKS.md) for deferrals when the consumer comes later.

| ID | Earliest gate | Required behavior |
| --- | --- | --- |
| X1 | P1 | Bootstrap claim and grant together. Revocation invalidates views, queued actions and search access. Local diagnostics point to a failed job. |
| X2 | P2 | Preset → setup → branch → media → CMS → Studio → coherent release → discoverable search result. A withdrawn item disappears from all public paths. |
| X3 | P3 | A roster or price change updates public bindings and fresh availability without rewriting an existing appointment. Queue invitation, confirmation, portal move and reminder share one appointment history. |
| X4 | P4 | Printed QR → offer → accessible form → one contact activity → booking → reminder. Connect external embeds, consent, review requests and human handoff. A visitor can finish without optional tracking. |
| X5 | P5 | Quote signature, one order, private file, verified deposit, eligible promotion, entitlement and receipt flow through owner contracts. Test late payment and reversal. |
| X6 | P6 | An abandoned visit schedules one eligible follow-up. A late booking cancels it. Correct reporting and replay of the same facts agree. |
| X7 | P7 | A proposed site change, scoped API operation and a reviewed extension all go through the same service and permission checks as a human edit. |
| X8 | P8 | Move a populated installation between hosts. Isolate a second business, disconnect management, restore and upgrade without duplicated effects. |

## Scheduling discipline

Use one accepted outcome per work session. Re-estimate remaining work after K03, J2 and J3 using completed work, blocked time and observed integration cost. Schedule the next dependency-ready task while a provider is pending. Keep deferred cases visible. Production use requires the applicable privacy review, recovery drill, performance evidence, deployment matrix and release checks even for a limited pilot.
