# M23 · Email marketing

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Marketing**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M23.A

An owner sends a reviewed newsletter to eligible recipients and can account for each delivery.

Requires [M20.A](./20-campaigns.md) · [M49.A](./49-integrations.md) · [M52.A](./52-privacy.md). Shared logic uses [E09 Template](../engines/README.md#e09-template) · [E07 Audience](../engines/README.md#e07-audience) · [E12 Integration](../engines/README.md#e12-integration) · [E05 Scheduling](../engines/README.md#e05-scheduling).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `EmailRevision(subject:str, blocks:json, text:str, html:str, locale:locale)`
- `Mailing(revision:@EmailRevision, plan?:@Plan, purpose:str, sendAt:ts)`
- `MailAttempt(mailing:@Mailing, targetKey:str, providerRef?:str, state:enum, U(mailing,targetKey))`
- `Suppression(destinationKey:str, reason:str, since:ts, U(destinationKey,reason))`

## Rules and state changes

Validate variables, sender identity, plain text alternative and marketing opt-out. Separate test, transactional and marketing purposes. Check suppression and M52 immediately before handoff. Distinguish accepted, delivered, bounced, complained and unknown. Reconcile ambiguous sends before retrying.

## Interaction

Offer a block designer, subject and preheader, mobile preview, addressed test, subscriber exclusions and send review. Provide SMTP diagnostics and domain setup guidance. Test sends never count as campaign results.

## Boundary

- Required ability  `email.send`
- [Operation](../api/README.md)  `POST /mailings/{id}/schedule {revisionId,audienceRef,at} → {runId}`
- [Event](../api/events.md)  `email.statusChanged.v1(attemptId,state)`
- M49 normalizes provider events. Unsubscribe updates M52 immediately and suppresses queued marketing.

## Acceptance evidence

Also run [the M23 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M23-1** A local mail sink receives one rendered multipart message per eligible target.
- **M23-2** Unsubscribe after scheduling suppresses marketing while an allowed booking notice still works.
- **M23-3** Duplicate bounce events create one suppression and never imply delivery.

## Further increments

- **M23.B** Add newsletter lists, dynamic audience previews, birthday and seasonal schedules. A changed template cannot alter queued mail.
- **M23.C** Qualify SMTP and selected API adapters for test, retry and delivery evidence. A timeout after uncertain handoff stays unknown.
