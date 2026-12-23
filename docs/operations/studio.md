# Studio design editor (M02.A)

`studio.edit` is an owner bootstrap ability (owner role now has 13 rules; delegable at `installation` scope). Migration `0020_studio` (schema level 21) adds `design`, `design_revision` and `design_binding`.

## Platform-owned tree and versioned adapter

- Canonical tree (`schemaVersion: 1`): `{schemaVersion, root}` where every node has `{id, type, props, overrides?, bindings?, children}`. Supported component types and allowed child slots: `page -> section`, `section -> heading|text|button|card|image`, `card -> heading|text|button|image`; leaf types have no children.
- `@sbp/core/studio` owns the adapter and validation (`adaptStudioTree`, `validateStudioTree`, `moveStudioNode`, `StudioHistory`), shared by the server and the editor UI:
  - Canonical trees are validated/normalized directly.
  - Puck-style input (`{root:{props}, content:[{type, props}]}`) is adapted into the same canonical tree: known types map case-insensitively, unknown types are preserved as text nodes with `props.originalType` and all original props, `breakpointOverrides`/`overrides` become `overrides.mobile`/`overrides.tablet`, stable `props.id` becomes node id, and root props are preserved on the page node.
  - Validation enforces unique stable node IDs, root page type, allowed child slots, max depth 32, JSON-serializable props, allowed breakpoint overrides (`tablet`/`mobile`), override keys existing on the base node with matching primitive types, and unique binding props per node. Structural/type violations reject the save with `400 INVALID_REQUEST` naming the code/path/node and do not move the design head.

## Designs, revisions and release

- `POST /api/v1/designs` body `{pageKey, locale?}` requires `studio.edit`; gets or creates the unique `(pageKey, locale)` design (`201` create/`200` existing; `404 LOCALE_NOT_FOUND`, `409 LOCALE_DISABLED`). Audit `design.created`.
- `GET /api/v1/designs` lists designs; `GET /api/v1/designs/{id}` returns `{design, headRevision, revisions}` with full frozen trees, issues and statuses (`404 DESIGN_NOT_FOUND`).
- `POST /api/v1/designs/{id}/revisions` body `{base, tree}` requires `studio.edit`; `base` is the head revision observed by the editor (nullable for a new design):
  - If `base` does not equal the current head, the save is rejected with `409 REVISION_CONFLICT` including the current head id; head/revision rows/outbox are unchanged so a competing tab remains recoverable (reload head and rebase, local tree preserved in UI).
  - Node bindings are checked against CMS collections: `{prop, fieldId, sourceKey}` must reference an existing collection active-schema field id. Missing fields record `missing_field` error issues with exact `nodeId`, `fieldId`, `sourceKey`, and message; the draft revision is still saved and becomes head, but only valid bindings are persisted in `design_binding`.
  - Saving creates an immutable `design_revision` (tree, schema version, base, author, issues, status `draft`), updates the design head atomically, writes audit `design.saved` (ids/counts/status only, never tree content) and outbox `design.saved` v1 `{designId, revisionId}` on aggregate `design:{designId}` with the request trace. Returns `201 {revisionId, issues}`.
- `POST /api/v1/designs/{id}/revisions/{revisionId}/release` requires `studio.edit`:
  - only the current head can be released (`409 REVISION_CONFLICT` for older revisions); missing design/revision return `404 DESIGN_NOT_FOUND`/`REVISION_NOT_FOUND`;
  - any error-severity issue (e.g., `missing_field`) blocks release with `409 DESIGN_ISSUES_BLOCK_RELEASE`, message naming the exact node/field/source, leaving status `draft`/`releasedAt:null`;
  - success sets status `released`/`releasedAt`, records audit `design.released` and outbox `design.released` v1; repeat release is idempotent (no duplicate audit/outbox).

## UI and limits

- `/admin/studio` (linked from `/account` and `/`) lists/creates designs, renders the tree outline with keyboard-accessible Move up/Move down buttons, Undo/Redo gesture history (`StudioHistory` keeps the selected node across moves), inspector JSON for props/mobile override/bindings, save status, conflict message with Reload design head, revision history with load-as-working-copy, and Release head with issue/node reporting.
- Browser automation/Playwright for keyboard clicks and drag behaviors remains unavailable; `moveStudioNode`/`StudioHistory` are unit-tested and persisted movement/undo/reload behavior is API-verified. M02.B (nested repeaters/shared sections/affected page inspection) and M02.C (restricted developer components/scoped CSS/script isolation with M62/M60) remain open, as do remaining P1 B/C and P2–P8 increments, independent verifier and protected CI.
