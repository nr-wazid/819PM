# End-to-end release trials

These are executable scenarios for future implementation. They are not test results. Run with synthetic fixtures at the normal product entry point. Keep two independent sessions, record the observed identity and use a separate read, delivery sink or storage inspection for proof. Repeat earlier applicable trials on each later release. At each phase execute the corresponding [X join](../../ROADMAP.md).

## J1 · A recoverable installation

1. Begin with empty storage. Install without a central service, Redis, payment or AI account. Claim the first owner, reject a competing claim and sign in again after restart.
2. Grant a branch-limited staff ability using two test scope IDs against the policy boundary. Repeat with real branches after M13. Verify allowed and denied actions through the same service and API. Remove the grant from another tab and verify the next request is denied.
3. Schedule a health job, stop the worker with its lease and restart. Observe a single successful outcome, no permanent busy state and readable correlation across audit, outbox and handler.
4. Restore this installation on a clean target. Check owner identity, current grants, health and job history. Repeat for SQLite and PostgreSQL. Keep the test's database and restore reports.

## J2 · Author, publish and recover

A café owner chooses the preset, sets branch hours and a local exception, uploads a real image, provides their own copy, creates a translated collection item and builds a page using a bound section. Check the page on mobile before publishing. A visitor cannot see the draft. Publish without deploying. Verify navigation, alt text, alternate URLs, sitemap, public search, time zone and the absence of unfinished actions.

An editor in a second tab tries a stale save. Preserve both versions and offer a recoverable conflict. Prepare a bad release with an unavailable image. The previous page remains usable at its original address. Publish a valid change and roll it back. Confirm the page, asset and menu match the retained version. After P3 add a real priced menu. After P4 scan a printed QR, close a targeted banner by keyboard and watch the offer expire.

## J3 · One appointment through the working day

A dental office defines a service, practitioner, chair, closure and break. Compare generated slots to [the exact fixtures](../database/transactions.md). A visitor books while reception attempts the same time. Verify one confirmation, no orphan allocation, an honest conflict and usable alternative. The signed-in customer and receptionist see the same instant from different time zones.

Attempt a move to an occupied time. Confirm the old slot remains protected. Complete a valid move, reload both devices, check the old time is available and verify a stale reminder cannot run. Cancel and offer the vacancy to the waitlist. Check in the next person and display only their ticket number. Verify another client cannot read the appointment. After P5 include a late deposit, group capacity and a package redemption.

## J4 · Campaign to enquiry and response

A consultant schedules a weekend offer and landing page. Enter via the QR link on a phone, reject analytics and complete the form using the keyboard. Change a conditional answer, interrupt the response and submit again. Staff should find one visible lead activity, no hidden answer and no optional tracking. Repeat with consent and find the authorized source attribution.

Assign the thread, reply and reopen on a new message. Switch from live chat to offline callback. Check that internal notes remain private. Schedule an eligible mailing, then withdraw marketing consent before dispatch. Verify the mail sink has no marketing message for that destination and exactly one permitted transactional reminder. Compare outcomes for supported external channels. An unavailable provider must leave truthful diagnostics.

## J5 · File, agreement, service and money

An adviser requests two documents. Reject one, replace it, revoke the old link and verify another customer cannot access either file. Revise a quoted service before approval. Only the current version can be signed. Duplicate acceptance must leave one order. Complete one private and one shared milestone. Compare staff view with portal view.

Issue an invoice for 10000 minor units. Apply 3000 and 7000. Replay the first callback, then race two refunds of 6000. At most one refund may commit. With one refund and matching credit of 6000, verify net receipts of 4000, net invoice of 4000 and zero balance. Inspect receipts and export. Repeat a held-slot payment after expiration and require reconciliation. Check the last coupon, points, referral, package visit and gift balance using their own concurrency cases.

## J6 · Durable follow-up and honest reporting

Configure a delayed task for an unassigned enquiry. Stop the worker, assign one of two leads and restart. Require the task only for the still-eligible lead. Replay both triggers. Change a graph in flight and verify the pinned run and approval rules. Recover a failed step without rerunning a successful effect.

### Metric dictionary for consistent tests

| Measure | Initial definition |
| --- | --- |
| Eligible visitor and session | A visitor is a consented pseudonymous identifier in the measured population. A session starts at first permitted activity or after at least 30 minutes of inactivity. Disclose unmeasured traffic. Exclude previews, internal tests and known automated traffic. |
| Lead and conversion | Count a distinct created lead by ID. Define goal by an accepted server fact, such as a confirmed booking. Count each eligible converting session once per goal and reporting window. Keep operational counts separate. |
| Campaign | Attribute to the last eligible tracked touch in a proposed 30-day window preceding the verified conversion. Preserve first touch separately. Unmatched stays unattributed. Cost per lead uses actual spend divided by attributed leads. Return on spend uses attributed net receipts divided by spend. |
| Engagement and search | Count an actual visible exposure and one click per exposure for click-through rate. Zero-result rate is completed permitted searches returning zero divided by all completed permitted searches. Keep raw private terms out. |
| Booking and staff | Show confirmed, completed, cancelled and no-show counts with explicit cohort. Utilization is occupied resource-minutes divided by available resource-minutes for that resource and time window, adjusted for capacity and closures. |
| Cash and retention | Sum settled movements less reversals per currency and posting day. Count distinct returning customers with a prior completed visit before this window. Define churn only for a declared renewing cohort and time period. |

Use two measured sessions, one converting twice by replay, one unmeasured visit and one unconfirmed form start. Expect **one measured conversion out of two**, no extra conversion and no unmeasured tracking. A zero denominator shows unavailable. Post a late refund, replay the event log and compare daily totals and CSV. Test an opt-in public scroll followed by a private route. No private interaction or synthetic sensitive marker may leave the client.

## J7 · Safe assistance and extension

An editor requests revised homepage copy. Verify the exact change, edit the target from another tab, then try the stale approval. Nothing changes. Approve a fresh diff, repeat the request and verify a single draft change with no automatic publication. A user lacking publication rights cannot obtain them through a tool, workflow or extension.

A visitor asks about opening hours. Withdraw the source and try again. Confirm the handoff to staff, one thread and no claim based on unavailable information. Turn off the AI provider and finish the same operations manually. Install and disable a declarative extension. Inspect registration removal, API explorer and minimized webhook trace.

## J8 · Operate, recover and leave

Run the [deployment drills](../deployment/README.md) for each claimed pairing. Operate two businesses with overlapping record IDs. Publish and restore one while the other serves traffic. Disconnect optional management. Verify the web, worker, search, cache, assets, recovery and notification boundaries. Move one installation to standalone. Interrupt an upgrade and exercise the documented return path.

Check an erased contact, a withdrawn grant, a pending appointment, a previously delivered campaign, an invoice and a private file after restoration. No revoked access returns and no external side effect repeats. Compare recovery time and data loss to the recorded objective. A second operator must be able to reproduce this from the guide.
