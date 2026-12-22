# Service Business Platform

A business should be able to open its doors online, win a customer, deliver a service and bring them back from one installation. The owner can start from their industry and spend their day on people and work. A designer can change the site without changing how bookings or money work. **Service Business Platform** is a working title. The directory name is not a brand decision.

## What success looks like

| Person | Job they can finish | Evidence that matters |
| --- | --- | --- |
| Café owner | Set hours, maintain a menu, print a QR link and schedule a weekend offer | Scanning tomorrow's printed link shows today's menu. The offer disappears on time. No appointment settings appear by default. |
| Dental receptionist | Find the next available practitioner and chair, check someone in, move a visit | The public and staff calendars agree. The old time stays reserved if the move fails. No diagnosis or treatment record is required. |
| Consultant | Turn a landing-page enquiry into a consultation, estimate and tracked order | One contact history explains the source, agreed revision, milestone and payment. The customer can see their next step. |
| Immigration adviser | Run an intake questionnaire, request missing files, share progress | The client sees only their own checklist. A withdrawn file stops being accessible. A questionnaire result does not decide legal eligibility. |
| Designer | Change a reusable section and preview two languages on mobile | They see affected pages and can publish or restore a coherent site without a deploy. |
| Operator | Move one business to another host | A clean restore works while disconnected from central management. |

These are proposed demonstration journeys using synthetic fixtures. They define outcomes for the [release trials](specs/testing/journeys.md).

## Product boundaries

- One business per installation and database. Multiple branches, staff, domains and languages belong to that business. A shared runtime comes later. A shared customer database is out of scope.
- Own discovery, content, conversion, scheduling, delivery coordination, customer communication, basic billing and retention. Integrate with specialist systems for accounting, tax, payroll and clinical or case work. Exclude general app generation, social feeds, a marketplace, inventory, POS and medical records.
- Basic publishing, enquiries, staff work and no-deposit booking work without a paid provider, AI, Redis or a connection to us. External delivery and payment collection require a configured provider. Tell the operator exactly what is unavailable. Never simulate success.
- All [62 capabilities](FEATURES.md) remain first-party scope. Optional activation changes the experience and workload of a particular installation. It never erases history or converts unfinished work into a delivered feature.

## First visit to steady operation

1. Claim the installation, choose a preset or custom setup and confirm name, language, local time, location, contact details and hours.
2. Pick an editable design. Add real services, a menu or an enquiry path. Invite only required staff. A preset selects capabilities, safe defaults, vocabulary and draft layouts. It must never fabricate prices, reviews, opening hours or people.
3. Connect a domain and any required channels. Separate blocking checks from suggestions. For example, a missing room blocks a room-dependent booking action. Missing marketing email does not block a menu.
4. Inspect the public journey as a visitor. Resolve broken links, required translations and missing actions. Publish one reviewed release. Show its address and a restore action.
5. Return to today's work. Show unhandled enquiries, appointments, failed deliveries and exceptions with a next action. Introduce advanced tools where they help. The [navigation guide](specs/ui-ux/README.md) keeps the dashboard within twelve sections.

## Scope and authority

The [shared planning conversation](https://chatgpt.com/share/6b2aa1c7-1b70-83ee-9e36-a01d4daa7769?no_universal_links=1) establishes the mission, capability inventory and first nineteen decisions. This package translates them into proposed contracts and a delivery order. The [decision register](DECISIONS.md) separates commitments from defaults. A release can verify a subset of journeys internally. Only the complete evidence matrix earns a claim of full product coverage.
