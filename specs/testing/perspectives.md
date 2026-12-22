# Review a feature from every affected perspective

Use this before implementation and again with a running artifact. For **every row** write the person's job, one observable positive check, one thing they must be protected from and an evidence reference. For a truly unrelated role, state the excluded interaction and how its absence or isolation was verified. Add any missing real participant, such as the recipient of a gift or the employee losing a shift. A universal checklist cannot anticipate every context.

| Perspective | Questions the implementation must answer |
| --- | --- |
| First-time visitor | Can I tell what is offered, where, at what price, at which time and how to act? Can I decline optional tracking and still finish? What if I land on an expired link? |
| Returning customer | Is this still my current information after a refresh, device change, retry or cancellation? Can I correct a mistake? What happens when my session expires halfway through? |
| Other affected person | If someone else claims the last resource, am I told why my action changed, given a usable alternative and protected from seeing their personal details? |
| Mobile, keyboard, screen reader and low vision users | Can I reach, understand, operate and recover without a mouse, precise touch, color recognition or animation? Does focus land somewhere meaningful after an error or dismissal? |
| Different locale or connection | Does my name fit? Are dates, fees, language, phone, direction and daylight changes unambiguous? Does a slow, intermittent connection leave an intelligible state? |
| Owner and manager | Can I set this up and teach it without knowing internal names? Can I see consequences, verify the result, delegate safely, intervene and undo a bad change? |
| Reception, staff or assignee | Is today's queue accurate under concurrency? What deserves attention next? Can a new shift pick up a half-finished task without asking the previous person? |
| Restricted or departing staff | Are my old tabs, saved exports, search counts, links, notifications and queued actions unable to exceed my current rights? |
| Editor, designer or translator | Can I preview a real example, locate a broken dependency, compare revisions, correct copy and undo without modifying the live experience prematurely? |
| Campaign or service operator | Can I distinguish scheduled, queued, sent, received, suppressed, pending and failed? Can I resolve a single failed item without replaying successful ones? |
| Finance and records | Do the total, currency, discounts, due amount, reversals, exported records and history reconcile? Can I explain a discrepancy without modifying historical evidence? |
| Privacy and safety | Why is each field needed? Who can read it? Where else does it appear? Can I withdraw consent, export, correct or remove data while preserving justified holds? |
| Support and on-call operator | Can I find the exact failure from a non-sensitive reference, determine whether the action committed and recover without improvising a database edit? |
| Installer or hosting operator | What must be configured, backed up, monitored and restored? What happens under storage pressure, a stopped worker, a central outage or mixed versions? |
| Engineer and maintainer | Is there one owner, a documented contract and migration path, reproducible tests and a bounded failure mode? Would changing a rule leave a second implementation behind? |
| Integration, workflow or AI caller | Can I discover permitted actions, handle typed failures, retry safely and prove the final effect? Does the same policy apply if I bypass the visual interface? |
| Independent reviewer | Can I disprove the claim using a different valid path, unexpected order of operations, older data or an omitted role? Would a user still need to ask for a fix after delivery? |

## Trace the ripple from one change

For a new or changed state, list **all** downstream surfaces that can expose it. Check the creator, a second actor, a previously loaded session, a permitted API, a denied API, a background reader, search, reports, notifications, export, cached content and a restore. Mark the required update as immediate, bounded eventual with a freshness indicator, immutable historical snapshot or forbidden. Test each distinct behavior.

An appointment moved from Monday to Tuesday illustrates the distinction. The slot inventory and personal itinerary change at commit. An email may arrive later and must reference the new version. A previously issued receipt preserves its original terms. A public visitor sees availability and never the customer's name. A cancelled reminder must stay cancelled after recovery.

Use the [module-specific review cases](field-checks.md) and [interaction details](../ui-ux/details.md) as minimum checks. Record the findings in [the evidence packet](packet.md).
