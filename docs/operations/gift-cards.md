# Gift cards (M33.A)

`cards.apply` is an owner bootstrap ability (owner role now has 45 explicit rules; delegable at installation scope). Migration `0074_gift_cards` (schema level 75) adds `gift_card`, `gift_card_entry` and `gift_card_hold`.

## Issuing and funding

- `POST /api/v1/gift-cards` body `{sourceKey,currency,amountMinor,expiresAt?,funding}` requires session + `cards.apply`.
- `funding` is either `{kind:"verified_movement",movementId}` or `{kind:"adjustment",reason}`. Verified funding requires a settled positive charge movement from M36 in the same currency; total card credits recorded against that movement cannot exceed its captured amount (`CARD_FUNDING_INSUFFICIENT`). Other currencies fail `CARD_CURRENCY_MISMATCH`, non-settled/refunded states fail `CARD_FUNDING_UNAVAILABLE`, missing movements fail `CARD_FUNDING_NOT_FOUND`, and adjustments require an explicit reason.
- The server generates a random `GC-XXXX-...` code, stores only a SHA-256 lookup digest and last-four suffix, appends one immutable `credit` entry and audits `card.issued` or `card.adjusted_issue`. The raw code is returned only in the first creation response as controlled delivery; it is never stored, audited, emitted in events, or returned by later views. Replaying `sourceKey` returns the existing masked card and `code: null`; conflicting terms fail `409 CARD_SOURCE_CONFLICT`.
- `GET /api/v1/gift-cards` lists masked cards with derived balances/state; `GET /api/v1/gift-cards/:id` returns masked detail, append-only entries and reservations. `POST /api/v1/public/gift-cards/lookup` body `{proof}` accepts the full code as proof and returns a masked preview with balance, available amount, entries and reservations while omitting internal IDs and order references; unknown proofs fail `404 CARD_NOT_FOUND` with `Cache-Control: no-store`.

## Reservations, capture and release

- `POST /api/v1/gift-cards/applications` body `{proof,orderKey,amountMinor}` requires session + `cards.apply`. The card row is locked; active expired holds are expired, card expiry/state (`CARD_EXPIRED`, `CARD_UNAVAILABLE`) and available balance (`balanceMinor - active holds`) are checked, then a 15-minute hold is created under `U(card,orderKey)` (`409 CARD_ORDER_CONFLICT` for a different amount on the same key). Replaying the same active/captured reservation returns the same id and current remaining amount without another hold.
- `POST /api/v1/gift-cards/reservations/:id/capture` locks the card and hold, posts exactly one `debit` entry (`capture:<holdId>` unique), marks the hold captured, audits `card.redeemed`, and emits outbox `card.redeemed` v1 `{cardId,entryId}`. Replaying capture returns the same entry without another debit; captured transactions are not auto-released.
- `POST /api/v1/gift-cards/reservations/:id/release` releases an active hold once, audits `card.hold_released`, and restores available value; replaying release or an already-expired hold returns the same state without changing value. Captured reservations fail `409 CARD_HOLD_CAPTURED`.
- Holds expire after 15 minutes and are marked `expired` on the next locked card operation, releasing reserved availability. Expired cards are marked `expired` lazily and reject new reservations/captures. Capturing a card to zero balance records state `empty`.

## UI and limits

- `/admin/gift-cards` provides issuance from a settled movement or explicit adjustment, once-only controlled code delivery with copy/hide controls, state filtering, masked card history, ledger entries, reservations and capture/release actions, with loading/empty/error/conflict states and preserved inputs.
- `/gift-cards` lets a recipient preview a card from its full code proof without putting the code in the URL; it shows masked identity, remaining/held amounts, expiry, activity and reservation status.
- Verification: `bun run verify:m33a` runs local production-build SQLite + PostgreSQL 19.0 scenarios. M33.B split tender/expiry/reversals and M33.C revocation/replacement remain open, along with invoice tender integration, automated delivery status and browser/independent verification.
