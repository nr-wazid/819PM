# M43 · Tracking tools

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Marketing**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M43.A

A café prints one QR code and can change its destination without replacing the print.

Requires [M01.A](./01-website.md) · [M52.A](./52-privacy.md). Shared logic uses [E08 Event](../engines/README.md#e08-event) · [E04 Rules](../engines/README.md#e04-rules) · [E14 Localization](../engines/README.md#e14-localization).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `ShortLink(slug:str U, target:str, utm:json, expires?:ts, enabled:bool)`
- `QR(link:@ShortLink, format:str, version:int)`
- `Touch(link:@ShortLink, visitKey:str, occurred:ts, sourceKey:str U)`

## Rules and state changes

Use normalized approved destinations and reserved paths. Reject redirect loops and personal fields in tracking parameters. Resolve the destination at scan time. Add only approved campaign parameters. Respect consent even when counting clicks. Expiration and disable override cached redirects.

## Interaction

Preview the final URL, campaign parameters and printable QR. Include a plain text link and a scan test. Warn about changing an existing print's destination. Show expired links explicitly.

## Boundary

- Required ability  `links.manage`
- [Operation](../api/README.md)  `POST /links {slug,target,utm,expires?} → {linkId,url}`
- [Event](../api/events.md)  `link.followed.v1(linkId,touchId)`
- Public GET /r/{slug} redirects without depending on analytics. Only allowed touches feed M41.

## Acceptance evidence

Also run [the M43 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M43-1** Scan a printed code before and after a destination edit. Both reach the intended version.
- **M43-2** A loop or reserved path fails validation.
- **M43-3** A visitor declining measurement reaches the page with no stored touch.

## Further increments

- **M43.B** Add branded domains, UTM presets and lossless QR export. Resolve a code on two real viewport sizes.
- **M43.C** Associate M20 campaigns and validated conversion events. Refreshing a receipt does not produce a second conversion.
