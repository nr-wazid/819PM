# Offers and promotions operations (M22.A)

Migration `0065_offers` (schema level 66) adds `offer` and `offer_redemption` in SQLite and PostgreSQL. Required abilities: `offers.manage` (create/list/detail/archive) and `offers.reserve` (quote/reserve/consume/release), both owner-bootstrap and delegable. Admin UI: `/admin/offers`; public active-offer list: `/offers`.

## Offer definition

`POST /api/v1/offers` (session `offers.manage`) body `{code, kind:"percent"|"fixed", amount, currency?, rule?, starts, ends, totalLimit?, personLimit?}`:

- `code` is normalized to 3–40 uppercase letters/digits/hyphens/underscores and unique (`409 OFFER_CODE_CONFLICT`).
- `percent` uses basis points (`amount` 1–10000; 1250 = 12.5%); `fixed` requires a 3-letter currency and uses minor units. `ends` must be later than `starts`.
- `rule` is strict: optional `services` IDs, `minSubtotal` (default 0), `minQuantity` (default 1), `reservationMinutes` (1–120, default 15). Invalid rules return `400 OFFER_INVALID_RULE`.
- States are computed from the offer window and archive timestamp: `scheduled`, `active`, `expired`, `archived`. `GET /api/v1/offers`, `GET /api/v1/offers/:id` (with redemption history) and `POST /api/v1/offers/:id/archive` are staff-only. Archiving stops new quotes/reservations but preserves all redemption history; archive replay does not duplicate audit.

## Trusted basket, quote and exclusions

`POST /api/v1/offers/quote` (session `offers.reserve`) body `{items:[{serviceId, locationId, quantity}], code?}` reads each line's price from the active catalog service, active location and visible catalog offering (`amount` must be present; one shared currency). Client-supplied prices are never accepted. Response includes the itemized trusted basket, `best` eligible offer (highest discount, ties by offer ID) or null, all eligible offers sorted, and `exclusions` with reasons (`archived`, `not_started`, `expired`, `currency_mismatch`, `no_eligible_items`, `min_subtotal_not_met`, `min_quantity_not_met`, `code_mismatch`).

Discount calculation lives in `@sbp/core` `offers.ts`: service scope selects eligible lines; minimum subtotal/quantity apply to eligible lines; percent uses `floor((subtotal * bps + 5000) / 10000)` (half-up) capped at subtotal with a zero floor; fixed is `min(amount, eligibleSubtotal)`. M22-1: 12.5% on 999 minor units saves 125.

## Reservations, consumption, release and expiry

`POST /api/v1/offers/:id/reservations` (session `offers.reserve`) body `{orderKey, pricingVersion, customerKey?, items}`:

1. Locks the offer row (`FOR UPDATE` on PostgreSQL; serialized transaction on SQLite) and checks idempotent `(offer,orderKey)`: same pricing version returns the existing reservation with `replayed:true` (no extra quota, audit or event); different pricing version returns `409 OFFER_ORDER_CONFLICT`; expired/released orders return their state errors.
2. Rebuilds the trusted basket and evaluates eligibility; then checks `totalLimit` and `personLimit` against live usage: `state='consumed'` plus `state='reserved' AND until > now`. Expired reservations stop counting immediately, so capacity is restored once without a background job.
3. Inserts a `reserved` redemption with `discount`, `subtotal`, `currency`, `until = now + reservationMinutes`, and appends audit `offer.reservation_created` (IDs/amounts only). Response `201 {reservationId, offerId, discount, until, state, currency, orderKey, pricingVersion, subtotal, replayed:false}`. Concurrent claims for the last use serialize on the offer lock so only one succeeds (`409 OFFER_LIMIT_REACHED` for the other; `OFFER_PERSON_LIMIT_REACHED` for per-customer).

`POST /api/v1/offers/reservations/:id/consume` (session `offers.reserve`) body `{orderKey, pricingVersion?}` locks the redemption and checks order/pricing. Reserving/consuming an expired hold marks it `expired` and returns `409 OFFER_RESERVATION_EXPIRED`; released/consumed states return explicit errors except consumption replay: an already consumed redemption returns `200` with the same `redeemedAt`/discount and `replayed:true` without a second quota charge, audit or outbox event. A valid first consumption transitions once to `consumed`, audits `offer.redeemed`, and emits outbox `offer.redeemed` v1 payload `{redemptionId, orderKey}` in the same transaction.

`POST /api/v1/offers/reservations/:id/release` (session `offers.reserve`) body `{orderKey}` transitions reserved → `released` once (idempotent replay returns `releasedAt`); consumed/expired reservations return explicit conflicts. Release frees capacity immediately.

## Surfaces and boundaries

`/admin/offers` creates offers, shows remaining use and redemption history, previews example baskets from trusted prices with exclusions/savings, and can reserve/consume/release a basket. `/offers` lists currently active offers from `GET /api/v1/public/offers` (no-store, no private fields) and highlights `?offer=CODE`; M09 offer actions route only when the offer exists and is active, otherwise delivery skips `action_unavailable`.

Booking/sale settlement with M17/M35 and refunds with M36 remain open; M22.B packages/automatic offers/campaign association and M22.C refunds remain open. Browser/Playwright evidence, independent verification and protected CI remain open.
