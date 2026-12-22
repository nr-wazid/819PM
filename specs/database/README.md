# Logical records and schema rules

The [62 module pages](../../FEATURES.md) define each owner's minimum logical records. This is a design for review. It deliberately leaves physical Drizzle declarations, generated provider tables and migrations to the implementation. Reuse equivalent records where responsibilities coincide. For every new write fill in the precise physical details in the [work packet](../testing/packet.md) and validate against the real drivers.

## Reading a record

| Notation | Contract |
| --- | --- |
| Implicit fields | Each entity has an opaque immutable `id`, `createdAt:ts`, `updatedAt:ts` and positive integer concurrency revision starting at 1. For append-only facts use ID and creation time only. An explicit PK replaces the implicit ID. Use a separate row revision if a declared version means a document or schema version. |
| `field:type`, `field?:type` | Required and non-null unless marked optional. Optional defaults to absent. Require explicit values for prices, permissions and domain state. Never infer consent from a default. |
| `str`, `bool`, `int`, `decimal` | Bounded Unicode, strict Boolean, bounded integer and exact decimal respectively. Define lengths, range and units for each use. Preserve display text, normalize a separate comparison key. |
| `minor`, `ccy` | Exact integer minor units, ISO currency code. Serialize amounts as integer strings over JSON, validate scale per currency, and define checked arithmetic and rounding before persistence. No floating-point money. |
| `date`, `time`, `ts`, `zone`, `locale` | Calendar day, local wall time, UTC instant at millisecond precision, IANA time zone and language tag. Preserve zone and selected offset for ambiguous user choices. Local dates do not pass through midnight UTC. |
| `enum`, `json` | Constrained state set or versioned validated payload. Derive allowed values and transitions from the owner contract and specify defaults before coding. Never hide amounts, resource uniqueness or permission predicates inside unrestricted JSON. |
| `@Name`, `U`, `I`, `PK` | Reference by stable ID, unique key, index, primary key. Scope names to the owner. `@User` references the Better Auth user mapping. Use a same-owner foreign key where possible and a validated public reference across owners. No cross-owner cascade delete. |
| `singleton:bool PK` | The sole permitted value is true. Enforce one installation, profile or pointer in that database. |
| Keys and indexes | Unique tuples use all listed values. Optional provider IDs are unique only when known. For every list add a stable ID tie-break and an index for its permission scope, filters and order. Verify with representative query plans. |

## Kernel-owned records

| Record | Required attributes and constraints |
| --- | --- |
| Installation | Stable installation ID, verified domain mappings, environment class, database identity, schema level, operating state. Resolve outside request payloads. |
| CommandReceipt | Principal scope, operation, key, normalized request fingerprint, status, resource reference, safe response, timestamps. Unique triplet of scope, operation and key in the installation. Keep financial and delivery references durable beyond receipt expiry. |
| Outbox | Event ID, aggregate type and ID, stream sequence, event type and version, occurred time, trace, payload, available time. Unique event ID and unique stream sequence. Index undispatched due rows. |
| ConsumerReceipt | Consumer, event ID, disposition, effect reference, processed time. Unique consumer and event. Atomic with a local effect. |
| ExternalEffect | Owner, intent ID, external key, state, attempts, provider reference, next check, last safe error. Unique connection and intent. Track uncertainty across restarts. |
| Blob | ID, object namespace and key, immutable version, byte count, detected media type, digest, classification, inspection state, retention and available time. Unique namespace, key and version. Raw bytes remain outside domain rows. |
| SchemaJournal | Dialect, ordered migration ID, checksum, application compatibility range, started and completed times, disposition. One successful record per migration. |

## Relationships that matter

- A contact can exist without a login. A user can work at different branches. A portal association needs independent verification. Never infer that a contact, staff profile and actor with the same email are interchangeable.
- A branch owns hours. A service offering combines branch and service. Qualifications and requirements constrain resources. A hold reserves one or more resources. A booking adopts the hold. History remains readable after staff and catalog changes.
- A visitor may remain anonymous. Where permitted, a touch references a journey that links to a submission or confirmed appointment. CRM resolution may produce a review item. It must never disclose existing contacts to an anonymous caller.
- A proposal version fixes the agreement. An order fixes fulfilment. Invoice applications point to verified money movements. Keep one-to-many payment and refund relationships. Preserve original currency and amounts through credits, partial payments and restores.
- A form, design, translation, CMS entry, template, workflow or release references the version it used. Current heads can move. Historical records remain inspectable subject to retention and withdrawal.

## Portability and evolution

Use one repository contract and explicit SQLite, PostgreSQL and D1 mappings. Bind parameters and allowlist query fields. For a simple portable starting schema, map opaque IDs to text, UTC instants to checked integer milliseconds or lossless native timestamps, booleans to checks or native booleans, and exact monetary units to checked integers with lossless driver handling. Preserve nullable uniqueness, collation, foreign key behavior and ordering in the shared test suite.

For dynamic collections keep typed indexed projections for searchable fields plus versioned value documents, relation edges and normalized unique claims. On schema changes, stage new projections, compare read results, update bindings by stable ID and switch the schema head only after the checks pass. Denormalized search data never overrides current access.

Apply migrations by an explicit installation job under a lease. Add compatible structures, backfill in resumable batches, compare, switch readers and retire old fields only after the recovery window. Test empty install, prior release, interrupted backfill, repeated run, restored backup and SQLite-to-PostgreSQL migration. Compare counts, constraints, orphan sets, balances, normalized key collisions, object hashes and sampled scoped queries. See [transactions](transactions.md) and [recovery](../deployment/README.md).
