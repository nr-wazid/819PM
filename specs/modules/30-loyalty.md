# M30 · Loyalty

**[P5 · Sales and retention](../../ROADMAP.md)  /  Marketing**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M30.A

A regular customer earns points for a qualifying visit and redeems a reward once.

Requires [M35.A](./35-orders.md) · [M36.A](./36-payments.md) · [M16.A](./16-crm.md). Shared logic uses [E04 Rules](../engines/README.md#e04-rules) · [E11 Payment](../engines/README.md#e11-payment) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Program(version:int U, earnRules:json, expiry:json, active:bool)`
- `Points(contact:@Contact, program:@Program, change:int, sourceKey:str U, expires?:ts, reverses?:@Points, I(contact,expires))`
- `Reward(program:@Program, cost:int, benefit:json)`

## Rules and state changes

Post immutable entries against a verified qualifying fact. Serialize redemption by account. Spend earliest-expiring lots first and track consumption. Reverse refunded earnings by reference. Flag a deficit after reversal and block further redemption until covered. Never treat points as cash.

## Interaction

Display earned, spent, expiring and available points with the earning source and next reward. Explain why a transaction did not qualify. Separate a staff adjustment with reason from normal earning.

## Boundary

- Required ability  `loyalty.redeem`
- [Operation](../api/README.md)  `POST /rewards/{id}/redeem {contactRef,sourceKey} → {entryId,balance}`
- [Event](../api/events.md)  `reward.redeemed.v1(entryId,rewardId)`
- M35 or M36 contributes the configured qualifying fact once. M19 displays the ledger.

## Acceptance evidence

Also run [the M30 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M30-1** A qualifying completed order earns points exactly once after replay.
- **M30-2** Two competing redemptions against one reward balance produce one success.
- **M30-3** A full refund reverses the original earning under its original rule.

## Further increments

- **M30.B** Add expiry allocation and reminders. Expiring a partly consumed lot removes only its unspent part.
- **M30.C** Version earning policies and approved manual corrections. New ratios cannot rewrite historical entries.
