# CMS collections and entries (M03.A)

`cms.write` is an owner bootstrap ability (owner role now has 12 rules; delegable at `installation` scope). Migration `0019_cms` (schema level 20) adds `cms_collection`, `cms_schema`, `cms_entry`, `cms_entry_revision`, `cms_field_binding`, `cms_unique_value` and `cms_relation` (placeholder for M03.B). Collection and schema changes are data-only versions and never require a new database migration.

## Collections and schema versions

- `GET /api/v1/collection-presets` returns available presets; `blog` is a preset with `title`, unique `slug`, `excerpt`, `body`.
- `POST /api/v1/collections` body `{key, fields}` or `{key, preset:"blog"}` creates a collection with schema version 1 (`201 {collection}` where `activeSchema` contains fields with stable server-generated IDs). Duplicate keys return `409 COLLECTION_EXISTS`; invalid/duplicate field keys or invalid select options return `400 INVALID_REQUEST`. Audit `cms.collection.created` records key/schema id/field count only.
- `GET /api/v1/collections`, `GET /api/v1/collections/{key}` list/read collections with active schema.
- `PUT /api/v1/collections/{key}/schema` body `{fields}` creates a new immutable schema version (`number + 1`) when fields change, or returns the existing schema with `changed:false` when identical (comparison is key-order independent across SQLite/PostgreSQL JSON storage). Field inputs carry existing field `id`s to preserve identity on rename; omitted ids create new fields.
  - Renaming a field keeps its `id`; bindings and entry data keyed by field id remain intact.
  - Removing a field bound to any consumer fails `409 FIELD_BOUND` with the field id and affected consumers in the message before any write; schema versions/counts remain unchanged.
  - Changing a field's type fails `409 FIELD_TYPE_CHANGE_REQUIRES_MIGRATION` (dry-run migration/comparison/promotion arrive with M03.C).
  - Unknown field ids return `404 SCHEMA_NOT_FOUND`; missing collections `404 COLLECTION_NOT_FOUND`.
- Bindings: `POST /api/v1/collections/{key}/bindings` body `{fieldId, consumer}` binds a consumer to a field id (idempotent; returns 201 on create/200 on repeat), audit `cms.binding.created`. `GET /api/v1/collections/{key}/bindings` lists bindings. Binding references survive field renames because they use field ids.

## Entries, validation and unique claims

- `POST /api/v1/collections/{key}/entries` body `{schemaId?, locale?, values}` creates a draft entry (`201 {entryId, revisionId}`). `schemaId` defaults to the active schema; if supplied it must belong to the collection. `locale` defaults to the installation default locale and must be configured and enabled (`404 LOCALE_NOT_FOUND`, `409 LOCALE_DISABLED`).
- `values` keys may be field keys or field ids; values are stored in revision `data` keyed by stable field id. Validation is typed and field-level: `text` string (max 5000), `number` finite number, `boolean` boolean, `select` one of declared options; required fields must be present/non-empty; unknown fields and duplicate field aliases are rejected with `400 INVALID_REQUEST` and a message listing each `fieldKey: message`.
- Unique fields claim a value in `cms_unique_value` scoped by locale (`scope = locale`), normalized per type (text trimmed/lowercased). Claims use the database unique index `(collection, field, scope, value)` so concurrent equal slugs yield exactly one success and one `409 UNIQUE_VALUE_CONFLICT`; failed transactions roll back entry/revision/claim rows atomically.
- `POST /api/v1/collections/{key}/entries/{entryId}/revisions` creates another draft revision for an existing entry (same validation/schema rules); prior revisions remain readable history, entry `headRevisionId` advances, and unique claims are updated atomically (a conflicting update rolls back and preserves prior claims/revisions).
- `GET /api/v1/collections/{key}/entries/{entryId}` returns `{entry, headRevision, revisions}`; each revision includes stored `data` keyed by field id and derived `fields` keyed by current active field keys (falling back to field id for removed fields), so renaming a field preserves and exposes existing draft data.
- `GET /api/v1/collections/{key}/entries` supports `locale`, typed `filter=field:op:value` (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `contains`; numbers parsed numerically, booleans true/false, text/select eq/neq/contains), `limit` 1–100 (default 20) and opaque `cursor` keyset paging ordered by entry creation. Response `{entries:[{entryId, revisionId, schemaId, locale, status, fields, createdAt}], nextCursor}`.
- Every entry revision appends audit `cms.revised` with ids/counts/locale/status only (never entry values) and outbox `cms.revised` v1 `{entryId, revisionId}` on aggregate `cms_entry:{entryId}` with the request trace. Schema/collection/binding writes record safe audit events.

## UI and limits

- `/admin/cms` (linked from `/account` and `/`) provides collection creation with Blog preset/custom fields, schema JSON editing, field bindings, draft entry form with typed fields, typed filtering, cursor paging, draft reopen/history and field-level errors.
- M03.B (rich text, media, repeaters, relations, custom fields, computed/denied fields), M03.C (CSV/JSON round-trip and dry-run schema migrations for type changes), M03.D (localized published pages/scheduling/removal projection) remain open. `cms_relation` exists as a placeholder. Playwright interaction evidence, independent verifier and CI remain unavailable; remaining P1 B/C and P2–P8 increments remain open.
