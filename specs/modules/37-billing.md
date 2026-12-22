# M37 · Billing

**[P5 · Sales and retention](../../ROADMAP.md)  /  Sales & payments**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M37.A

An owner issues an invoice and can reconcile a partial payment and the remaining balance.

Requires [M36.A](./36-payments.md) · [M35.A](./35-orders.md). Shared logic uses [E11 Payment](../engines/README.md#e11-payment) · [E09 Template](../engines/README.md#e09-template) · [E14 Localization](../engines/README.md#e14-localization).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Invoice(sourceKey:str, number?:str U, contact:@Contact, currency:ccy, lines:json, total:minor, due:date, state:enum)`
- `ApplicationLine(invoice:@Invoice, movement:@Movement, amount:minor, U(invoice,movement))`
- `BillingReceipt(movement:@Movement U, number:str U, snapshot:json)`
- `Credit(invoice:@Invoice, number:str U, amount:minor, reason:str)`

## Rules and state changes

Allocate final numbers under a series lock at issue. Freeze issued line, seller and recipient snapshots. Apply only matching currency movements within available amount. Balance equals total less credits and net payments. Use explicit credit or reversal documents for corrections. Record overpayments for resolution.

## Interaction

Show draft, issued, partial, paid, overdue, credited and void outcomes with a readable balance breakdown. Present private receipts, download, reminder and correction history. Do not label an invoice paid while checkout is pending.

## Boundary

- Required ability  `billing.issue`
- [Operation](../api/README.md)  `POST /invoices/{id}/issue {expectedTotal} → {number,balance}`
- [Event](../api/events.md)  `invoice.issued.v1(invoiceId,number)`
- M36 owns settlement. M19 receives a private receipt and M41 recognizes actual movements.

## Acceptance evidence

Also run [the M37 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M37-1** Issue 10000, apply 3000 then 7000. Balance moves to 7000 then zero with two receipts.
- **M37-2** Cross-currency allocation is rejected.
- **M37-3** Replaying the first movement changes neither receipt count nor balance.

## Further increments

- **M37.B** Add refunds, credit notes, adjustments and due reminders. A refund and matching credit leave no phantom debt.
- **M37.C** Render localized receipts and export to accounting. A historical invoice retains its original address.
