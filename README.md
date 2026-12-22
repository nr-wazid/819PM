# Service Business Platform

**Specification and build plan · P0 review · no application implemented**

One self-hostable installation should let a service business publish a site, attract customers, manage appointments, deliver work, collect payment and bring people back. A coffee shop can run a menu and promotions without seeing appointment tools. A clinic can require staff and rooms. Both use the same underlying product.

This repository translates the [shared planning session](https://chatgpt.com/share/6b2aa1c7-1b70-83ee-9e36-a01d4daa7769?no_universal_links=1) into a specification for an autonomous build under human supervision. It preserves **62 capabilities in nine groups, 15 shared engines, 12 admin sections, 19 confirmed decisions and 11 delegated proposals**. The detailed designs and execution rules are proposed defaults. No runtime, external integration, license clearance or release is marked proven.

## Start here

| If you are… | Read first | Then |
| --- | --- | --- |
| Supervising the project | [Product outcomes](PRODUCT.md) and [roadmap](ROADMAP.md) | Review [what counts as done](QUALITY.md). Use the [handoff prompt](CODEX_PROMPT.md) when ready to authorize implementation. |
| The next coding agent | [AGENTS.md](AGENTS.md) and [work queue](TASKS.md) | Start with R01, or resume from evidence. Use the [assignment packet](specs/testing/packet.md), including its first K01 example. |
| Reviewing scope | [All capabilities](FEATURES.md) and [decisions](DECISIONS.md) | Open an individual module, its [contracts](specs/api/catalog.md) and its [two additional acceptance checks](specs/testing/field-checks.md). |
| Reviewing a build | [Quality rules](QUALITY.md) and [all perspectives](specs/testing/perspectives.md) | Run the [real journeys](specs/testing/journeys.md) on the candidate artifact. A builder's status report needs independent evidence. |

## How work moves

1. **Review** the remaining technology and environment assumptions before product coding. Record the evidence and take routine decisions autonomously. Escalate consequential conflicts and permission boundaries only.
2. **Prove the foundation** with a real web process, persisted installation, owner claim, durable job and recovery. Avoid creating 62 empty modules.
3. **Deliver complete user outcomes** in the eight stages. The first website gate is a working page an owner can publish and restore. Booking, outreach, sales, automation, AI and profile qualification follow their dependencies.
4. **Verify from every affected perspective** including real users, other people affected by changes, staff, operators, accessibility, privacy, integrations and maintainers. Fix issues through the last detail. Keep local proof distinct from independent acceptance.
5. **Keep going** during an authorized build. Maintain evidence, finish deferred joins and proceed to the next ready assignment. Never count missing external proof as a pass.

The [work queue](TASKS.md) contains **189 module increments** plus foundation and release work. Each module includes three numbered acceptance cases. The [field checks](specs/testing/field-checks.md) add another customer or operator observation and an independent system check per module. These are obligations for the future build, not test results or a percentage complete.

The [machine-readable acceptance inventory](specs/testing/baseline.json) fixes the initial 189 increment IDs and prerequisites, 310 expected module observations, review perspectives, phase gates and document fingerprints. [Use it for independent review](QUALITY.md#use-the-original-acceptance-inventory). It contains no application code or test results.

## Engineering reference

| Concern | Authoritative document |
| --- | --- |
| Scope and rationale | [Product](PRODUCT.md) · [Feature index](FEATURES.md) · [Decision register](DECISIONS.md) |
| System design | [Architecture](ARCHITECTURE.md) · [Technology stack](TECH_STACK.md) · [Technical validation](VALIDATION.md) |
| Reusable behavior | [Engine contracts](specs/engines/README.md) · [Studio and publication](specs/engines/publishing.md) |
| State and consistency | [Logical data model](specs/database/README.md) · [Transactions and race fixtures](specs/database/transactions.md) |
| Communication | [API rules](specs/api/README.md) · [Operation and event index](specs/api/catalog.md) · [Delivery and recovery](specs/api/events.md) |
| Human experience | [Navigation and interaction](specs/ui-ux/README.md) · [Small details](specs/ui-ux/details.md) |
| Trust and operations | [Security and privacy](specs/security/README.md) · [Deployment and recovery](specs/deployment/README.md) |
| Acceptance | [Verification plan](specs/testing/README.md) · [Perspective matrix](specs/testing/perspectives.md) · [Journeys and metric definitions](specs/testing/journeys.md) |

## Limits of the current handoff

The package specifies what to build, the order, the contracts that matter most and how to reject unfinished work. The domain records are logical designs. The operation catalog anchors each capability and still needs full typed endpoint and migration definitions per increment. CI enforcement, protected verification, runtime trials, provider accounts and production qualification belong to the future build. Written instructions alone cannot guarantee an agent's honesty. The [independent acceptance process](QUALITY.md) explains how to verify its claims.
