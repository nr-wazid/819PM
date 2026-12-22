# M16 · CRM

**[P3 · Business operations](../../ROADMAP.md)  /  Customers**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M16.A

A receptionist recognizes a returning contact and records a new enquiry without merging two people who share a phone.

Requires [M51.A](./51-authorization.md) · [M52.A](./52-privacy.md) · [M53.A](./53-security.md). Shared logic uses [E02 Schema](../engines/README.md#e02-schema) · [E07 Audience](../engines/README.md#e07-audience) · [E10 Search](../engines/README.md#e10-search) · [E13 Permission](../engines/README.md#e13-permission).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Contact(display:str, owner?:@User, state:enum, fields:json, mergedInto?:@Contact)`
- `Channel(contact:@Contact, kind:enum, normalized:str, verifiedAt?:ts, I(kind,normalized))`
- `Lead(contact:@Contact, stage:@Stage, source:str, score:int, assigned?:@User)`
- `Stage(pipeline:str, label:str, position:int)`
- `Activity(contact:@Contact, sourceKey:str U, kind:str, at:ts, summary:json, I(contact,at))`
- `Note(contact:@Contact, author:@User, visibility:enum, body:str)`

## Rules and state changes

Resolve verified subject links first. Treat an unverified match as a candidate and quarantine ambiguous links for staff review. A merge locks both roots, retains aliases and source attribution, preserves the most restrictive consent and emits a reversible mapping. Deduplicate activities by source.

## Interaction

Provide searchable contacts, pipeline board and list, timeline, tags, filters, bulk preview, merge diff and scoped notes. Flag possible duplicates without disclosing another person's details to the submitter.

## Boundary

- Required ability  `crm.manage`
- [Operation](../api/README.md)  `POST /contacts/{id}/merge {sourceId,sourceVersion,choices} → {canonicalId}`
- [Event](../api/events.md)  `contact.merged.v1(sourceId,canonicalId)`
- M52 owns consent. Other modules resolve canonical IDs through CRM and retain original references.

## Acceptance evidence

Also run [the M16 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M16-1** Two visits by a verified subject show two activities on one contact.
- **M16-2** A shared family phone produces a review task and no automatic merge.
- **M16-3** Replay a form event after merging. Attribution appears once and the existing opt-out persists.

## Further increments

- **M16.B** Add configurable stages, lead scoring, staff assignment, dynamic segments and private notes. A reassigned lead leaves the former restricted owner's view.
- **M16.C** Import and export multiple channels, tags and custom fields with per-row outcomes. Bulk changes recheck each target and audit skips.
