# Payments and deposits (M36.A)

`payments.collect` is an owner bootstrap ability (owner role now has 43 explicit rules; delegable at installation scope). Migration `0072_payments` (schema level 73) adds `payment`, `payment_attempt_ref`, `payment_movement` and `payment_refund`.

## Payable snapshots, intents and hosted links

- A connected M49 `payments` connection using the local `test` provider with non-empty `config.paymentAccount` is the payment account. `POST /api/v1/payments` body `{sourceKey,purpose,pricingVersion}` requires session + `payments.collect` and validates the server-side payable snapshot before creating anything:
  - `purpose:"booking_deposit:<bookingId>"` requires a confirmed booking and resolves the positive deposit amount/currency from frozen policy (`depositMinor`/`depositCurrency`) or the booking location's catalog offering; `pricingVersion` must be `deposit:<amount>:<currency>` (`400 PAYMENT_AMOUNT_MISMATCH`/`PAYMENT_CURRENCY_MISMATCH`, `409 PAYMENT_PRICING_MISMATCH`).
  - `purpose:"order_payment:<orderId>"` requires a frozen order agreement total/currency/digest; `pricingVersion` must be `order:<revisionDigest>`.
- The intent is stored (`pending`) with unique `sourceKey`, random hashed checkout token, 30-minute link expiry and an `AttemptRef` keyed `payment:<id>:1` with unique provider reference. Only the first response exposes `checkoutUrl` (`/pay/<token>`); replaying the same `sourceKey` returns the same payment with `checkoutUrl:null` and creates no second intent/attempt. Audit `payment.created` contains ids/amount/currency/purpose type/expiry only.
- `GET /api/v1/public/payments/:token` and `/pay/:token` show amount, purpose, expiry, authoritative state and reconciliation/action-required message. Browser return/reload does not confirm payment; only signed provider events processed through M49 inbound update state.

## Verified provider events, late deposits and refunds

- M49 inbound (`POST /api/v1/integrations/inbound/:connectionId`) verifies the provider HMAC, dedupes first receipts, then calls the payment handler inside the same transaction. Events carry `{providerId,type,paymentId,providerRef,amountMinor,currency,accountRef[,refundRequestKey]}`.
- For `payment.settled`, the attempt reference must belong to the inbound connection and the account, amount and currency must match the stored intent. Any mismatch sets `state:"unknown"` + explicit `reconciliationReason` (`account_mismatch`, `amount_mismatch`, `currency_mismatch`) with audit `payment.reconciliation_required` and creates no movement; later valid events may still settle. A valid charge posts one `charge` movement under unique `external_key:"charge:<providerId>"`, sets `settled` (or `late` with `booking_not_confirmed`/`order_cancelled` when the booking/order is no longer active — without creating or changing any booking/order), audits `payment.settled`, and emits outbox `payment.posted` v1 `{paymentId,movementId}` on aggregate `payment:<id>`. Replayed provider receipts/movements cannot post twice.
- `refund.succeeded` validates the matching pending refund, amount and currency, posts one negative `refund` movement keyed `refund:<providerId>`, marks the refund succeeded and payment `partially_refunded`/`refunded`, and emits `payment.posted`.
- `GET /api/v1/payments` and `GET /api/v1/payments/:id` require `payments.collect` and show attempts, movement history, net/refundable amount, refunds, reconciliation reason and link expiry. `POST /api/v1/payments/:id/refund-preview {amountMinor}` returns an explicit allowed/reason preview without writes. `POST /api/v1/payments/:id/refunds {requestKey,amountMinor}` locks the payment, replays an identical request key idempotently, rejects conflicting reuse (`409 REFUND_REQUEST_CONFLICT`), subtracts all pending refunds from settled net, and refuses any request above that `409 REFUND_EXCEEDS_AVAILABLE`, so competing refunds cannot exceed settlement.

## UI and limits

- `/admin/payments` (linked from `/` and `/account`) creates links, shows verified state/movements/reconciliation and gives explicitly authorized preview/request refund controls. `/pay/[token]` is the hosted customer view with amount, purpose, expiry and authoritative status.
- Verification: `bun run verify:m36a` runs production-build SQLite + PostgreSQL 19.0 scenarios. M36.B (full payment, expired links, dispute reconciliation/full refund variants), M36.C real provider sandbox qualification, browser automation, independent verification/protected CI and remaining increments remain open.
