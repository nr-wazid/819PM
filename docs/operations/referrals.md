# Referrals (M31.A)

`referrals.create` is an owner bootstrap ability (owner role now has 47 explicit rules; delegable at installation scope). Configuration, conversion verification and reward release use the existing `loyalty.redeem` management ability. Migration `0076_referrals` (schema level 77) adds `referral_program_rule`, `referral_invite`, `referral_attribution` and `referral_reward`.

## Rules and invite links

- `PUT /api/v1/referrals/programs/:programId/rule` (session + `loyalty.redeem`) sets `{referrerPoints,referredPoints,holdDays,newCustomerOnly,expiresDays}` for future invites; `GET` returns the effective rule (defaults 500/250 points, 7-day hold, new customers only, 30-day validity). Rules are stored per loyalty program version and copied into each invite as frozen JSON, so later rule edits never rewrite existing invites.
- `POST /api/v1/referrals {programId}` requires session + `referrals.create` + an active verified portal link to the referrer contact (otherwise `403 REFERRAL_REFERRER_REQUIRED`); the program must exist and be active (`REFERRAL_PROGRAM_NOT_FOUND`/`REFERRAL_PROGRAM_INACTIVE`). The server creates a unique M43 short link `/r/ref-...` expiring with the invite, targeting `/` with approved `utm_source=referral/utm_medium=invite/utm_campaign=program-<version>` parameters, then freezes the rule in `referral_invite`. The returned `{inviteId,url,invite}` is the customer share link.
- Clicking an active referral `/r/{slug}` still redirects through M43 and additionally sets an HttpOnly `sbp_referral=<inviteId>` cookie bounded by the invite's remaining lifetime. Link analytics/privacy behavior remains owned by M43.
- `GET /api/v1/referrals/me` (session + `referrals.create` + active portal link) returns only the linked customer's own contact display, active program, effective rule, own invite URLs and referrer-side pending (`held`) and earned (`granted`) points. It never exposes referred contacts, purchases or contact details of other customers. `GET /api/v1/referrals` (session + `loyalty.redeem`) returns staff overview invites and attributions with displays but no emails.

## Conversion, conflicts and rewards

- `POST /api/v1/referrals/conversions` (session + `loyalty.redeem`) body `{inviteId,referredContactId,qualifying:{kind:"order",orderId}|{kind:"payment",paymentId}}` verifies a completed M35 order owned by the referred contact (or a settled M36 `order_payment` whose order belongs to that contact and is not cancelled); invalid facts fail `409 REFERRAL_NOT_QUALIFIED`. Contacts are resolved to canonical IDs through CRM merge pointers before attribution.
- The first attribution per canonical referred contact and campaign key `program:<programId>` wins under the unique `(referred_contact_id,campaign_key)` constraint and a row lock on the referred contact; repeated callbacks and second invite links return the existing attribution with `replayed:true` and create no duplicate rewards. A second link clicked before the first purchase therefore cannot multiply rewards.
- Eligibility checks record a rejected attribution with an explicit conflict reason instead of reward rows: `self_referral` (same canonical contact on both sides), `existing_customer` when `newCustomerOnly` and the referred contact predates the invite, or `invite_expired`. Staff overview exposes these reasons.
- A qualified attribution creates two `referral_reward` rows (`referrer`, `referred`) under the invite's frozen points. If `holdSeconds` is zero, both are `granted` immediately through M30's loyalty ledger (`loyalty.points_granted`, kind `adjust`, source keys `referral_reward:<attributionId>:<side>`). If positive, both start `held` with `releaseAt`; `POST /api/v1/referrals/attributions/:id/release` refuses early release (`409 REFERRAL_REWARD_NOT_RELEASABLE`) and, once due, grants each held reward once idempotently. Qualified conversion audits `referral.qualified` and emits outbox `referral.qualified` v1 `{attributionId}` once.
- Only M31.A scope is implemented here: campaign/partner codes, click-to-conversion automatic ingestion, merge recomputation and refund/reversal clawbacks belong to M31.B/C.

## UI and limits

- `/referrals` (linked from portal) shows the signed-in customer's active program, frozen rule, pending/earned totals, creates share links via `{programId}` and lists/copies their own URLs without exposing other customers.
- `/admin/referrals` (linked from home/account/help) provides per-program rule configuration, conversion verification, attribution/conflict review, reward status/release and customer invite URLs.
- Verification: `bun run verify:m31a` runs local production SQLite + PostgreSQL 19.0 scenarios. Browser automation, independent verification/protected CI, M31.B/C and remaining increments remain open.
