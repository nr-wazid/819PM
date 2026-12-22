# M34 · Quotes

**[P5 · Sales and retention](../../ROADMAP.md)  /  Sales & payments**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M34.A

A consultant sends an itemized estimate that a customer can approve exactly once.

Requires [M14.A](./14-catalog.md) · [M16.A](./16-crm.md) · [M38.A](./38-documents.md). Shared logic uses [E09 Template](../engines/README.md#e09-template) · [E11 Payment](../engines/README.md#e11-payment) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Quote(contact:@Contact, current?:@QuoteRevision, status:enum)`
- `QuoteRevision(quote:@Quote, number:int, lines:json, currency:ccy, total:minor, validUntil:ts, terms:str, U(quote,number))`
- `Decision(revision:@QuoteRevision U, actor:str, outcome:enum, at:ts, evidence?:@Signature)`

## Rules and state changes

Compute line amounts server-side. Freeze the sent revision. A revision invalidates prior approval links. Accept or decline only the current, unexpired version by the verified recipient. Preserve the signed document and final terms. A new offer after acceptance requires a separate amendment.

## Interaction

Preview line quantities, adjustments, totals, expiry and terms as the recipient. Clearly distinguish draft, sent, accepted, superseded, declined and expired. Show a receipt on repeated access.

## Boundary

- Required ability  `quotes.decide`
- [Operation](../api/README.md)  `POST /quote-revisions/{id}/decision {outcome,evidenceId?} → {quoteId,status}`
- [Event](../api/events.md)  `quote.accepted.v1(quoteId,revisionId)`
- M38 supplies required evidence. M35 consumes the immutable agreement.

## Acceptance evidence

Also run [the M34 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M34-1** An approved quote retains price and description after catalog edits.
- **M34-2** An expired or superseded link cannot commit an approval.
- **M34-3** Simultaneous acceptance and decline result in one decision.

## Further increments

- **M34.B** Add proposal templates, configurable approval requirements and private PDF export. The download matches the reviewed version.
- **M34.C** Create one M35 order from the accepted revision and expose its customer-safe progress.
