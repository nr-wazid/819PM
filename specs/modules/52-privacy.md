# M52 · Privacy

**[P1 · Foundation](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M52.A

A visitor can withdraw a purpose-specific choice and see the decision take effect immediately.

Requires [M51.A](./51-authorization.md) · [M53.A](./53-security.md) · [M55.A](./55-jobs.md). Shared logic uses [E13 Permission](../engines/README.md#e13-permission) · [E08 Event](../engines/README.md#e08-event) · [E05 Scheduling](../engines/README.md#e05-scheduling).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Policy(purpose:str, version:int, textRef:str, U(purpose,version))`
- `Consent(subject:str, channel:str, purpose:str, version:int, choice:enum, source:str, at:ts, I(subject,purpose,channel,at))`
- `Preference(subject:str, purpose:str, channel:str, decision:@Consent, U(subject,purpose,channel))`
- `DataRequest(subject:str, kind:enum, due:ts, state:enum, holdReason?:str)`

## Rules and state changes

Record immutable decisions and replace the current pointer together. Unknown optional purposes are off. Keep evidence per purpose, destination and policy. A new contact merge must preserve suppression. Stop future collection on withdrawal and apply configured retention or hold rules to prior data.

## Interaction

Offer equally accessible accept, reject and customize actions. Staff see provenance and request status. Explain retained categories when an erasure is partial.

## Boundary

- Required ability  `privacy.choose`
- [Operation](../api/README.md)  `PUT /preferences/{purpose} {channel,choice,policyVersion} → {effective,at}`
- [Event](../api/events.md)  `consent.changed.v1(decisionId,purpose)`
- Resolve subject from session or limited preference link. Consumers reread the current pointer before any optional effect.

## Acceptance evidence

Also run [the M52 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M52-1** Reject analytics, reload and observe no analytics collection.
- **M52-2** A stale policy cannot silently grant new purposes.
- **M52-3** A withdrawal before a scheduled send suppresses that delivery only for the affected purpose.

## Further increments

- **M52.B** Verify request identity and compile a scoped export via module contributors. Its private link expires.
- **M52.C** Exercise retention, deletion, holds and restore-time erasure replay. A preserved invoice does not revive marketing consent.
