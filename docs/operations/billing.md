# Billing and invoices (M37.A)

`billing.issue` is an owner bootstrap ability (owner role now has 44 explicit rules; delegable at installation scope). Migration `0073_billing` (schema level 74) adds `invoice`, `invoice_application`, `billing_receipt`, `invoice_credit` and the `billing_series` counter rows.

## Draft creation and issuing

- `POST /api/v1/invoices` body `{sourceKey, contactId, currency, lines:[{description,quantity,unitPriceMinor}], dueDate}` requires session + `billing.issue`. Server recomputes line amounts and positive total, stores the draft, and replays an existing `sourceKey` without duplicating.
- `POST /api/v1/invoices/:id/issue` body `{expectedTotal}` requires `billing.issue`. A total mismatch fails `409 INVOICE_TOTAL_MISMATCH`; otherwise the server allocates the next `INV-000001` style number under the `billing_series` row lock, freezes seller (business + locations/contact) and recipient (contact + channels) snapshots, sets `issued`, audits `invoice.issued` with ids/counts, and emits outbox `invoice.issued` v1 `{invoiceId,number}`. Replaying issue with the same total returns the existing number and balance without another event; void invoices fail `409 INVOICE_ALREADY_VOID`.
- Issued invoice lines are immutable; later business/contact changes do not alter the stored invoice or receipt snapshots.

## Applying movements, receipts, credits and balances

- `POST /api/v1/invoices/:id/applications` body `{movementId}` requires `billing.issue`. Draft/void invoices fail `INVOICE_NOT_ISSUED`; only positive `charge` payment movements with matching currency are accepted (`INVOICE_CURRENCY_MISMATCH`, `INVOICE_MOVEMENT_INVALID`). The server locks the invoice, applies at most the available movement amount and outstanding balance, records `invoice_application(invoice,movement)`, allocates a unique `RCT-000001` number under the series lock, stores an immutable receipt snapshot (seller/recipient/lines, applied amount, overpayment, balance after), marks the invoice `partial` or `paid`, and audits `invoice.movement_applied` (plus `invoice.overpayment_recorded` when relevant). Replaying the same movement returns the same application/receipt with no extra rows or audit.
- `GET /api/v1/invoices?contactId=&state=` and `GET /api/v1/invoices/:id` require `billing.issue` and show draft/issued/partial/paid/overdue/credited/void status, balance breakdown (`total`, payments, credits, balance), frozen snapshots, applications, receipts and credits. Overdue is derived when an issued/partial invoice has an outstanding balance past its due date.
- `POST /api/v1/invoices/:id/void` body `{reason}` voids an unpaid issued/overdue invoice with no payments or credits, rejects draft invoices (`INVOICE_NOT_ISSUED`) and settled/credited/partially paid invoices (`INVOICE_NOT_VOIDABLE`), audits `invoice.voided`, and is idempotent on repeat.
- `POST /api/v1/invoices/:id/credits` body `{amountMinor,reason}` requires `billing.issue`, allocates `CRD-000001`, rejects credits above balance (`INVOICE_CREDIT_EXCEEDS_BALANCE`), and updates the balance; `GET /api/v1/billing/receipts/:id` returns a private receipt snapshot.
- `GET /api/v1/portal/invoices`, `GET /api/v1/portal/invoices/:id` and `GET /api/v1/portal/receipts/:id` require portal session + `portal.self` + verified link; they return only the linked contact's non-draft invoices and receipts with zero-store private headers, hiding other contacts (`404`).

## UI and limits

- `/admin/invoices` (linked from `/` and `/account`) provides multi-line draft creation with server recomputation, status filtering, invoice detail/balance breakdown, issue confirmation with expected total, movement application, credits, voiding of unpaid invoices with explicit reason, receipt viewing/printing, loading/empty/error/conflict states and preserved form inputs on failure.
- `/portal/invoices` (linked from `/portal`) shows the customer's issued invoices, balance breakdown, seller snapshot details, receipt list and printable private receipt view, with explicit pending/unpaid wording and no staff-only data.
- Verification: `bun run verify:m37a` runs local production-build SQLite + PostgreSQL 19.0 scenarios. M37.B refunds/credit notes/adjustments/reminders, M37.C localized/accounting exports, browser automation, independent verification/protected CI and remaining increments remain open.
