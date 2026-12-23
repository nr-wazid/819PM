# Loyalty points (M30.A)

`loyalty.redeem` is an owner bootstrap ability (owner role now has 46 explicit rules; delegable at installation scope). Migration `0075_loyalty` (schema level 76) adds `loyalty_account`, `loyalty_program`, `loyalty_reward`, `loyalty_points` and `loyalty_points_consumption`.

## Programs and rewards

- `POST /api/v1/loyalty/programs` requires session + `loyalty.redeem` and creates an immutable version with `{version, earnRules:{spendMinor,points,currency?}, expiry:{mode:"never"}|{mode:"days",days}}`; duplicate versions fail `409 LOYALTY_PROGRAM_VERSION_EXISTS`.
- `POST /api/v1/loyalty/programs/:id/activate` locks the chosen version, deactivates previous active versions, audits `loyalty.program_activated`, and makes it the rule for future earnings. `GET /api/v1/loyalty/programs` lists versions.
- `POST /api/v1/loyalty/rewards` adds `{programId,cost,benefit:{label,description?}}`; `GET /api/v1/loyalty/rewards?programId=` lists them. Historical points entries keep their original `program_id`/version even after another version becomes active.

## Earning, reversal and explanation

- Completing a service order (`transitionOrder` to `completed`) calls the loyalty hook inside the same transaction. The active program evaluates the frozen order agreement: `spendMinor`, `points`, optional `currency`. Whole qualifying units award `floor(totalMinor / spendMinor) * points` once under unique source key `order_completed:<orderId>`. Replaying completion, reopening/re-completing, or duplicate hooks return the existing entry without another award.
- Non-qualifying completions append `loyalty.award_skipped` with reason (`no_active_program`, `missing_order_total`, `invalid_order_terms`, `currency_mismatch`, `below_threshold`) and award nothing. `POST /api/v1/loyalty/qualification-preview {orderId}` returns `{qualifies,reason,points,programVersion}` for staff explanation.
- When a full M36 refund settles (`payment.state === "refunded"`) for an order payment, the hook creates one append-only `reverse` entry with `change = -originalEarn`, same `program_id` (original rule), `reverses_id` set to the original earn entry, and unique source key `order_refund:<paymentId>`. If the balance becomes negative the ledger flags `deficit` and all redemption is blocked with `409 LOYALTY_DEFICIT` until adjustments cover it.

## Ledger, adjustments and redemption

- `GET /api/v1/loyalty/contacts/:contactId` returns contact display, active program, balance, earned/redeemed/reversed/adjusted/expiring/available totals, deficit flag, chronological entries with running `balanceAfter`, and active-program rewards. Headers are `private, no-store`.
- `POST /api/v1/loyalty/contacts/:contactId/adjustments` body `{sourceKey,points,reason}` records a separate `adjust` entry tied to the active program, replayed by `sourceKey`; source conflicts fail `409 LOYALTY_SOURCE_CONFLICT`. Adjustments have no expiry and carry their reason in ledger/audit.
- `POST /api/v1/loyalty/rewards/:id/redeem` body `{contactId,sourceKey}` locks the contact's `loyalty_account` row, refuses inactive programs (`LOYALTY_PROGRAM_INACTIVE`), deficits (`LOYALTY_DEFICIT`) and insufficient points (`LOYALTY_INSUFFICIENT_POINTS`), then records a negative `redeem` entry and allocates consumption rows against positive points lots sorted by earliest expiry, then creation order. Replaying `sourceKey` returns the original entry and records no extra consumption. Successful redemption audits `loyalty.redeemed` and emits outbox `reward.redeemed` v1 `{entryId,rewardId}`.

## UI and limits

- `/admin/loyalty` (linked from home/account navigation and help) provides program version creation/activation, reward setup, contact ledger lookup, balances including expiring/deficit, reward redemption with source-key idempotence, staff adjustment with reason, qualification explanation and chronological entries.
- Verification: `bun run verify:m30a` covers local production SQLite + PostgreSQL 19.0. M30.B expiry allocation/reminders, M30.C correction workflows, portal ledger display, browser automation and independent/protected CI verification remain open.
