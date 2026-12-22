# Transactions, clocks and failure recovery

A repository must pass these behaviors with independent connections. Unit tests against a single in-memory client cannot establish them. The application asks for a domain operation, for example reserve capacity or promote a release. Each database adapter must implement the entire condition and write atomically or declare that pairing unqualified.

## Contention by backend

| Adapter | Proposed strategy | Test that can disqualify it |
| --- | --- | --- |
| SQLite | Start a short write transaction before reading contended state. Use an immediate transaction where supported. Bound busy retries and recompute inside each fresh attempt. Keep external I/O out. See [SQLite transactions](https://www.sqlite.org/lang_transaction.html). | Concurrent writers in separate processes, busy timeout, rollback and crash between allocation and history. |
| PostgreSQL | Lock stable resource or quota parent rows in sorted order before reading competing claims. Use the same discipline on every writer, including schedule edits. A lock on existing bookings alone misses an empty slot. Retry a whole aborted transaction with the same command key. See [PostgreSQL locking](https://www.postgresql.org/docs/current/explicit-locking.html). | Two sessions competing for an empty interval, opposite resource order and competing checkout or cancellation. |
| D1 | Design conditional statements and constraints for a single atomic batch. A zero-row conditional update is not itself a SQL error. Gate every dependent write on the successful reservation identity or cause the batch to fail by constraint. Prove success and failure under real contention, including outbox and audit. [D1 batch semantics](https://developers.cloudflare.com/d1/worker-api/d1-database/). | A losing reservation must leave no booking, payment intent, audit of success, allocation or outbox row. If the whole invariant cannot be expressed safely, keep D1 pending and qualify an appropriate PostgreSQL path separately. |

## Booking worked contract

**Proposed defaults for the first tests** — 15-minute start grid anchored to branch day, five-minute server-timed hold, no implicit deposit, explicit notice and booking window per offering. Use the configured interval and policy in production. Capture the clock once after locks. All intervals use inclusive start and exclusive end.

1. Resolve offering, price version, date, branch zone, staff preference, seats, selected add-ons and notice window. Expand recurring availability in local time. An invalid spring-forward time produces no slot. A repeated local hour produces distinct instants with offsets. Carry local dates through recurring series.
2. Compute service duration plus selected add-on minutes. Occupancy starts before the visit by its setup buffer and ends after cleanup. Require the full buffered interval inside allowed branch and resource windows, excluding breaks, exceptions, imported busy periods and blackout dates.
3. For each required resource type choose qualified active resources at the location using a stable tie-break. A candidate overlaps when its start is before the other end **and** its end is after the other start. Check capacity at each boundary in the proposed interval. Process ends before starts at equal instants. Count active bookings and unexpired holds once. Do not sum disjoint overlapping fragments as if simultaneous.
4. In one transaction lock all selected resources, affected schedule guards and quota rows in canonical order. Re-read terms, generation, policy and occupancy. Expire due holds logically even if the cleanup worker is down. Allocate all required resources or none. Save expiry, owner scope, contract version, quoted amounts, receipt and event.
5. Confirm only for the same authorized holder while unexpired and after any required verified deposit. Convert existing allocations once. A manual approval policy uses a bounded pending state with an expiry. Reject or expire by releasing allocations. A late payment becomes an explicit reconciliation item.
6. A move locks the union of old and new resource guards. Evaluate the replacement excluding only the original allocations being transferred. Preserve the old state if any requirement fails. Commit new allocation, old release, policy decision, history and reminder invalidation together. A cancellation releases future capacity exactly once. Check any fee or refund using the frozen agreement.
7. Confirmed → checked in → in service → completed is the normal path. Allow an authorized no-show after the configured grace time. Record reason, actor and version for overrides. A recurring series previews every occurrence. Confirm the explicit finite set or none. Partial acceptance requires a new reviewed set.

### Fixtures with exact expectations

- Monday 09:00–13:00, appointment 10:00–11:00 including its buffer, break 12:00–12:30, 30-minute visit and 15-minute cleanup, no setup. With no other restrictions the only starts are **09:00, 09:15, 11:00 and 11:15**. A start at 12:30 ends occupancy after closing.
- A room with capacity two has one person 09:00–09:30 and a different person 09:30–10:00. A single extra person for 09:00–10:00 fits. A second extra person does not. A required practitioner must separately be free.
- Twenty synchronized clients, one chair, one practitioner and identical start. Require one winning hold, nineteen typed conflicts and zero partial allocations. Retry the winning key and confirm twice. Require one booking, one confirmed event and one reminder intent. Repeat immediately after a stopped expiration worker.

## Other critical writes

| Operation | Inside the atomic boundary | After commit or on failure |
| --- | --- | --- |
| Setup | Verify single unused claim, identity and owner binding, or durably reserve an inaccessible pending claim with recovery if the auth adapter cannot enlist | Reject further owners. Resume a pending claim under the same installer authority. Never expose a half-provisioned installation. |
| Enquiry | Receipt, pinned schema, validated submission, consent evidence, authorized CRM link or review item, activity and outbox | A failed notification retries alone. An ambiguous contact remains private for review. |
| Release | Expected generation, reference validity, pointer, audit and outbox | Prepared immutable objects can be reclaimed later. Prior pointer survives failure. |
| Coupon, points, pack or gift | Lock balance or quota owner. Test settled usage plus active reservations, then append hold or movement and unique effect reference | One release or reversal per original operation. A provider failure cannot erase history. |
| Payment and invoice | Verify local payable and save intent. On verified settlement lock payment, apply one provider movement and attach one eligible allocation or a reconciliation case. Lock refund requests against captured amount less pending and paid refunds. | Contact the provider outside the lock with a stable key. A timeout gives unknown. Match the provider record before retrying. Apply invoice movement once. |
| Consent and dispatch | Read current suppression and plan state immediately before claiming a scoped delivery. Record the decision generation and effect ID. Recheck before provider handoff. | Withdrawal stops future handoffs. Report an already accepted message accurately. Never promise recall of a message in transit. |
