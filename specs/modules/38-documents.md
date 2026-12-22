# M38 · Documents

**[P5 · Sales and retention](../../ROADMAP.md)  /  Customers**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M38.A

An adviser requests a private file, reviews it and asks for a corrected version.

Requires [M19.A](./19-portal.md) · [M53.A](./53-security.md) · [M55.A](./55-jobs.md). Shared logic uses [E15 Storage](../engines/README.md#e15-storage) · [E13 Permission](../engines/README.md#e13-permission) · [E08 Event](../engines/README.md#e08-event).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Checklist(contact:@Contact, owner:@User, due?:ts, state:enum)`
- `RequirementItem(list:@Checklist, label:str, required:bool, state:enum)`
- `DocumentVersion(item:@RequirementItem, number:int, blob:@Blob, digest:str, state:enum, U(item,number))`
- `FileGrant(version:@DocumentVersion, subject:str, expires:ts, revokedAt?:ts)`
- `Signature(version:@DocumentVersion, signer:str, evidence:json, signedAt:ts, U(version,signer))`

## Rules and state changes

Requested, uploaded, quarantined, ready for review, accepted or needs changes. Private objects stay separate from M04. Check active grant on every read. A new upload never inherits a prior signature. Expiration, withdrawal and legal holds are distinct. Keep minimal access evidence.

## Interaction

Staff see missing, rejected and due items with reasons. Customers see only their checklist, allowed types, upload progress and clear resubmission steps. A signature view presents the precise immutable bytes and records explicit intent.

## Boundary

- Required ability  `documents.review`
- [Operation](../api/README.md)  `POST /document-versions/{id}/review {decision,reason?} → {itemState}`
- [Event](../api/events.md)  `document.reviewed.v1(itemId,versionId,state)`
- M19 serves authorized downloads through a revocable gateway. M39 can request missing items.

## Acceptance evidence

Also run [the M38 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M38-1** Upload, reject and replace. Only the accepted version completes the required item.
- **M38-2** A different client and a revoked link cannot read stored bytes.
- **M38-3** A scanner outage keeps a file quarantined until a successful recheck.

## Further increments

- **M38.B** Add deadline reminders and scoped sharing. Revocation takes effect on the next read and survives backup restoration.
- **M38.C** Add signature evidence tied to signer, time and version. Changing a proposal requires fresh review. Enable regulated uses only after applicable review.
