# M29 · Reputation

**[P4 · Engagement and communication](../../ROADMAP.md)  /  Customers**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M29.A

A completed visit can request feedback and a separate publication grant turns an approved response into a testimonial.

Requires [M17.A](./17-booking.md) · [M23.A](./23-email.md) · [M52.A](./52-privacy.md). Shared logic uses [E09 Template](../engines/README.md#e09-template) · [E05 Scheduling](../engines/README.md#e05-scheduling) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `ReviewInvitation(booking:@Booking, purpose:str, expires:ts, state:enum, U(booking,purpose))`
- `Feedback(invitation:@ReviewInvitation U, rating:int, text:str, assets:json, visibility:enum)`
- `Testimonial(feedback:@Feedback U, revision:int, consent:@Consent, approvedBy:@User, state:enum)`

## Rules and state changes

Schedule once after completion, recheck eligibility and respect opt-out. Keep feedback private by default. Require a specific release for text, name and media. Moderation cannot change the rating. Withdrawal removes public use, including cached widgets and search.

## Interaction

Offer an accessible scale and optional comment. Staff see review requests, private follow-ups, consent scope and a preview of exactly what will publish. Distinguish verified visits from imported reviews.

## Boundary

- Required ability  `reviews.moderate`
- [Operation](../api/README.md)  `POST /feedback/{id}/publish {revision,consentId} → {testimonialId}`
- [Event](../api/events.md)  `testimonial.changed.v1(testimonialId,state)`
- Consume completed visits. M01 and M07 enforce withdrawal immediately even on rollback.

## Acceptance evidence

Also run [the M29 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M29-1** A completed visit yields one request and only approved, consented copy appears online.
- **M29-2** A no-show or expired invitation cannot create a verified review.
- **M29-3** Withdrawing consent removes a cached testimonial and its search entry.

## Further increments

- **M29.B** Add image and video permission checks via M04. An unapproved attachment stays private.
- **M29.C** Add supported review source imports and M11 satisfaction surveys. Reimporting the same review cannot inflate rating counts.
