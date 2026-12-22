# M31 · Referrals

**[P5 · Sales and retention](../../ROADMAP.md)  /  Marketing**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M31.A

An existing customer shares a link and earns a reward only after a qualifying referral.

Requires [M43.A](./43-tracking.md) · [M30.A](./30-loyalty.md) · [M36.A](./36-payments.md). Shared logic uses [E04 Rules](../engines/README.md#e04-rules) · [E08 Event](../engines/README.md#e08-event) · [E07 Audience](../engines/README.md#e07-audience).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Invite(referrer:@Contact, link:@ShortLink U, until:ts, rule:json)`
- `Attribution(invite:@Invite, referred:@Contact, campaignKey:str, state:enum, U(referred,campaignKey))`
- `ReferralReward(attribution:@Attribution, side:enum, entry?:@Points, state:enum, U(attribution,side))`

## Rules and state changes

Use the first eligible verified referral within the configured window. Exclude self-referral and previous customers per frozen policy. Recheck canonical IDs after merges. Hold rewards until the qualifying payment or service and configured reversal period. Reverse by reference.

## Interaction

Show a share action, eligibility, pending and earned totals without disclosing another customer's purchase or contact data. Staff see conflict reasons and can record an exception.

## Boundary

- Required ability  `referrals.create`
- [Operation](../api/README.md)  `POST /referrals {programId} → {inviteId,url}`
- [Event](../api/events.md)  `referral.qualified.v1(attributionId)`
- M43 supplies the public token. M36 or M35 verifies a conversion and M30 records any reward.

## Acceptance evidence

Also run [the M31 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M31-1** Two links clicked before a first purchase grant one eligible referral reward.
- **M31-2** The same canonical customer on both sides receives none.
- **M31-3** Repeated conversion callbacks cannot duplicate either side's grant.

## Further increments

- **M31.B** Add campaign and partner codes. Attribution remains stable after link expiry for an already eligible purchase.
- **M31.C** Handle reversals and customer merges. A refunded order cannot leave a newly spendable reward.
