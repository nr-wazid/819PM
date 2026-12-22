# Work queue

**Current status** — specification draft in review. No K, M, X or J item has passed in software. Start with **R01**. Use [the handoff prompts](CODEX_PROMPT.md) and [engineering rules](AGENTS.md). This queue is the sequence for future authorized work.

## P0 · Finish review before implementation

| ID | Work | Evidence and stopping point |
| --- | --- | --- |
| R01 | Review [decisions](DECISIONS.md), [architecture](ARCHITECTURE.md), boundaries and first three [validation entries](VALIDATION.md) against the chosen target environment. | Record concrete runtime, package and database candidates with references. List conflicts, defaults and affected IDs. Leave version claims pending if the environment is unknown. |
| R02 | Trace J1 and J2 from user action through service, records, events, permissions, failure and restore. Review R01 choices against licensing, privacy and portability. | A reviewer can name the owner and transaction boundary of every write. Any incompatible requirement has a resolution or a narrowly scoped block. |
| R03 | Freeze K01 inputs, allowed paths, proof commands to introduce, expected outputs and failure policy in a [work packet](specs/testing/packet.md). | Record the reviewed packet and next ID. An autonomous implementation mandate already covers the next step. Stop after planning unless implementation is requested. |

## P1 · Technical foundation

| ID | Depends on | Exact outcome and ownership | Proof before moving on |
| --- | --- | --- | --- |
| K01 | R03 and implementation mandate | Pin the reviewed workspace tools. Create only web, shared contract and test paths needed for one embedded Hono readiness operation. Add the lockfile, deterministic build and CI checks. | A clean install, type check, build and production launch succeed. One web port answers an actual versioned request, returns a typed 404 for an unknown route and fails clearly on invalid config. V01 and the routing portion of V02. Complete the session checks with M50. |
| K02 | K01 | In database and core, establish one installation context, dialect migrations, unit of work, controlled clock, atomic audit and outbox storage. Introduce one real installation record with backup and restore instructions. | Migrate empty SQLite and PostgreSQL, re-run, force rollback, restore to a clean database and compare. Verify on-write failure leaves no orphan event. Run V03 and isolate the V04 experiment. |
| K03 | K02 | Wire one real worker task that checks installation health, a minimal policy boundary including the owner bootstrap port used by M50, idempotent execution, structured trace and durable due time. Keep the detailed job UI for M55. | Restart before dispatch and after commit. Observe one health result and one audit correlation. Demonstrate local and separate worker modes with the same persisted state. V05. |

## Reading the module queue

- Read top to bottom within each [phase](ROADMAP.md). A previous phase's exit is the default prerequisite. **Needs** lists additional direct first increments. All require K03. Use the first independent item when a particular provider or profile is blocked.
- Open the linked spec. **A** is the first complete user outcome. **B** onward are separate assignments in the last section. Each must include the stated check. Split an oversized increment into smaller proven outcomes in the packet. A named producer must exist before connecting it. Do not stub a later phase.
- For B and later, read the [acceptance inventory](specs/testing/baseline.json) entry by increment ID. Its `requires` list names the other increments that must be available in addition to the phase gate. The letters identify separate outcomes. Where no edge requires an earlier letter, proceed with whichever is ready. Deliver a needed subset of a shared boundary with its first caller, even if richer controls come later. For example, a reminder intent can be persisted in P3 before external mail delivery in P4.
- Do local follow-ups as soon as their dependencies allow. **Revisit** gives the gate for the last planned cross-module or provider check. At each gate take all rows revisited there, finish deferred increments and acceptance cases, run its X join, then run its J trial. Examples include M50 mail recovery in P4 and M17 deposits in P5. Profile qualification remains mandatory in P8.
- Track progress per case in [the evidence format](specs/testing/packet.md). Only close a module when every increment, acceptance case and relevant join passes. A spec, passing unit test or screenshot alone leaves it open.

## P1 · Foundation assignments

| Work | Needs | Further increments | Revisit |
| --- | --- | --- | --- |
| [M50.A · Authentication](specs/modules/50-authentication.md) | K03 | M50.B, M50.C | P4 |
| [M51.A · Authorization](specs/modules/51-authorization.md) | M50.A | M51.B, M51.C | P5 |
| [M53.A · Security](specs/modules/53-security.md) | M51.A | M53.B, M53.C | P5 |
| [M54.A · Module management](specs/modules/54-modules.md) | M51.A, M53.A | M54.B, M54.C | P7 |
| [M55.A · Background jobs](specs/modules/55-jobs.md) | M53.A, M54.A | M55.B, M55.C | P8 |
| [M52.A · Privacy](specs/modules/52-privacy.md) | M51.A, M53.A, M55.A | M52.B, M52.C | P8 |
| [M57.A · System health](specs/modules/57-health.md) | M55.A | M57.B, M57.C | P8 |
| [M56.A · Notifications](specs/modules/56-notifications.md) | M51.A, M55.A, M57.A | M56.B, M56.C | P4 |
| [M49.A · Integrations](specs/modules/49-integrations.md) | M51.A, M53.A, M55.A, M57.A | M49.B, M49.C | P7 |

## P2 · Website platform assignments

| Work | Needs | Further increments | Revisit |
| --- | --- | --- | --- |
| [M13.A · Business profile](specs/modules/13-business-profile.md) | M51.A, M53.A | M13.B, M13.C | P3 |
| [M08.A · Localization](specs/modules/08-localization.md) | M13.A | M08.B, M08.C | P2 |
| [M04.A · Media](specs/modules/04-media.md) | M53.A, M55.A | M04.B, M04.C | P2 |
| [M44.A · Brand management](specs/modules/44-brand.md) | M04.A | M44.B, M44.C | P2 |
| [M03.A · CMS](specs/modules/03-cms.md) | M08.A, M04.A | M03.B, M03.C, M03.D | P2 |
| [M02.A · Studio](specs/modules/02-studio.md) | M03.A, M44.A | M02.B, M02.C | P8 |
| [M05.A · Navigation](specs/modules/05-navigation.md) | M08.A, M51.A | M05.B, M05.C | P2 |
| [M01.A · Website engine](specs/modules/01-website.md) | M02.A, M05.A, M55.A | M01.B, M01.C | P2 |
| [M62.A · Website administration](specs/modules/62-site-admin.md) | M01.A, M52.A, M53.A | M62.B, M62.C | P2 |
| [M06.A · SEO](specs/modules/06-seo.md) | M01.A, M13.A, M62.A | M06.B, M06.C | P2 |
| [M07.A · Search](specs/modules/07-search.md) | M01.A, M51.A, M52.A, M55.A | M07.B, M07.C | P8 |
| [M45.A · Template library](specs/modules/45-templates.md) | M01.A, M03.A, M44.A | M45.B, M45.C | P6 |
| [M46.A · Industry presets](specs/modules/46-presets.md) | M45.A, M54.A, M13.A | M46.B, M46.C | P5 |
| [M47.A · Onboarding](specs/modules/47-onboarding.md) | M46.A, M13.A, M01.A, M49.A | M47.B, M47.C | P5 |
| [M61.A · Help center](specs/modules/61-help.md) | M47.A, M54.A | M61.B, M61.C | P8 |

## P3 · Business operations assignments

| Work | Needs | Further increments | Revisit |
| --- | --- | --- | --- |
| [M14.A · Service catalog](specs/modules/14-catalog.md) | M13.A, M08.A, M04.A | M14.B, M14.C | P5 |
| [M15.A · Staff and resources](specs/modules/15-resources.md) | M14.A, M49.A | M15.B, M15.C | P3 |
| [M16.A · CRM](specs/modules/16-crm.md) | M51.A, M52.A, M53.A | M16.B, M16.C | P4 |
| [M17.A · Booking](specs/modules/17-booking.md) | M14.A, M15.A, M16.A, M55.A | M17.B, M17.C, M17.D | P5 |
| [M18.A · Queue management](specs/modules/18-queues.md) | M17.A, M56.A | M18.B, M18.C | P4 |
| [M19.A · Customer portal](specs/modules/19-portal.md) | M17.A, M50.A, M51.A | M19.B, M19.C | P5 |
| [M39.A · Tasks](specs/modules/39-tasks.md) | M16.A, M56.A | M39.B, M39.C | P6 |

## P4 · Engagement and communication assignments

| Work | Needs | Further increments | Revisit |
| --- | --- | --- | --- |
| [M43.A · Tracking tools](specs/modules/43-tracking.md) | M01.A, M52.A | M43.B, M43.C | P6 |
| [M10.A · Forms](specs/modules/10-forms.md) | M03.A, M16.A, M52.A, M55.A | M10.B, M10.C | P5 |
| [M11.A · Interactive content](specs/modules/11-interactive.md) | M10.A | M11.B, M11.C | P4 |
| [M09.A · Engagement](specs/modules/09-engagement.md) | M01.A, M10.A, M43.A, M52.A | M09.B, M09.C | P4 |
| [M21.A · Funnels](specs/modules/21-funnels.md) | M43.A, M10.A, M17.A | M21.B, M21.C | P6 |
| [M22.A · Promotions](specs/modules/22-promotions.md) | M14.A, M16.A, M17.A | M22.B, M22.C | P5 |
| [M20.A · Campaigns](specs/modules/20-campaigns.md) | M43.A, M21.A, M22.A, M16.A | M20.B, M20.C, M20.D | P6 |
| [M12.A · Experimentation](specs/modules/12-experiments.md) | M09.A, M21.A, M52.A | M12.B, M12.C | P6 |
| [M23.A · Email marketing](specs/modules/23-email.md) | M20.A, M49.A, M52.A | M23.B, M23.C | P4 |
| [M24.A · SMS and WhatsApp](specs/modules/24-messaging.md) | M20.A, M49.A, M52.A | M24.B, M24.C | P6 |
| [M25.A · Social marketing](specs/modules/25-social.md) | M20.A, M49.A, M04.A | M25.B, M25.C | P6 |
| [M26.A · Unified inbox](specs/modules/26-inbox.md) | M23.A, M24.A, M16.A | M26.B, M26.C | P5 |
| [M27.A · Live chat](specs/modules/27-chat.md) | M26.A, M52.A | M27.B, M27.C | P7 |
| [M29.A · Reputation](specs/modules/29-reputation.md) | M17.A, M23.A, M52.A | M29.B, M29.C | P4 |

## P5 · Sales and retention assignments

| Work | Needs | Further increments | Revisit |
| --- | --- | --- | --- |
| [M38.A · Documents](specs/modules/38-documents.md) | M19.A, M53.A, M55.A | M38.B, M38.C | P8 |
| [M34.A · Quotes](specs/modules/34-quotes.md) | M14.A, M16.A, M38.A | M34.B, M34.C | P5 |
| [M35.A · Service orders](specs/modules/35-orders.md) | M34.A, M39.A | M35.B, M35.C | P5 |
| [M36.A · Payments](specs/modules/36-payments.md) | M49.A, M17.A, M35.A | M36.B, M36.C | P5 |
| [M37.A · Billing](specs/modules/37-billing.md) | M36.A, M35.A | M37.B, M37.C | P5 |
| [M30.A · Loyalty](specs/modules/30-loyalty.md) | M35.A, M36.A, M16.A | M30.B, M30.C | P5 |
| [M31.A · Referrals](specs/modules/31-referrals.md) | M43.A, M30.A, M36.A | M31.B, M31.C | P5 |
| [M32.A · Memberships](specs/modules/32-memberships.md) | M14.A, M17.A, M36.A, M37.A | M32.B, M32.C | P5 |
| [M33.A · Gift cards](specs/modules/33-gift-cards.md) | M36.A, M37.A | M33.B, M33.C | P5 |

## P6 · Automation and analytics assignments

| Work | Needs | Further increments | Revisit |
| --- | --- | --- | --- |
| [M40.A · Automation](specs/modules/40-automation.md) | M55.A, M49.A, M16.A, M39.A | M40.B, M40.C | P6 |
| [M41.A · Analytics](specs/modules/41-analytics.md) | M43.A, M20.A, M17.A, M36.A, M52.A | M41.B, M41.C | P6 |
| [M42.A · Behavior analytics](specs/modules/42-behavior.md) | M41.A, M52.A, M62.A | M42.B, M42.C | P6 |

## P7 · AI and extensibility assignments

| Work | Needs | Further increments | Revisit |
| --- | --- | --- | --- |
| [M60.A · Developer tools](specs/modules/60-developer.md) | M54.A, M49.A, M53.A | M60.B, M60.C | P7 |
| [M48.A · AI assistant](specs/modules/48-assistant.md) | M60.A, M40.A, M02.A | M48.B, M48.C | P7 |
| [M28.A · AI chatbot](specs/modules/28-chatbot.md) | M27.A, M48.A, M07.A | M28.B, M28.C | P7 |

## P8 · Production readiness assignments

| Work | Needs | Further increments | Revisit |
| --- | --- | --- | --- |
| [M58.A · Backup and recovery](specs/modules/58-backup.md) | M55.A, M57.A, M52.A | M58.B, M58.C | P8 |
| [M59.A · Update management](specs/modules/59-updates.md) | M58.A, M54.A, M57.A | M59.B, M59.C | P8 |

## Final P8 assignments

| ID | Work | Exit |
| --- | --- | --- |
| Q1 | Run the standalone matrix, including native and container modes, restored object storage, optional Redis, native search and both database dialects. | Record exact versions, logs, sizes, load, backup age, recovery time and failures by pairing. |
| Q2 | Repeat on managed hosting with separate business databases, shared process isolation tests and optional control-plane loss. | Demonstrate revocation, scoped operations, independent export and restore, queue and CDN separation under concurrent traffic. |
| Q3 | Repeat on real Workers with R2, scheduled execution, Queues and supported D1 and PostgreSQL configurations. | Record runtime gaps and provider limits. No silent emulation accepted for release evidence. |
| Q4 | Review all 62 rows, X1–X8, J1–J8, security, licensing, accessibility and recovery. | Publish a support matrix with explicit omissions. Require evidence for every claimed outcome and an operator recovery rehearsal. |
