# Section templates and import reports (M45.A)

`templates.use` is an owner bootstrap ability (owner role now has 19 explicit rules; delegable at `installation` scope). Migration `0026_templates` (schema level 27) adds `template`, immutable `template_version`, `template_import_map(run_id,source,destination)` and auxiliary `template_import_result` for idempotent replay of a run.

## Templates and immutable versions

- Shared `@sbp/core` `templates.ts` owns section-node validation (wrapped in a page tree and validated with `validateStudioTree`), component type collection, recursive `assetVersionId` collection, forbidden-data scanning (sensitive keys, email addresses, phone numbers, live secret patterns) and `instantiateTemplateNode` (fresh node IDs + remapping `@node:<oldId>` string references; optional `templateLink` marker).
- `POST /api/v1/templates` body `{key, kind:"section", title, purpose?, industry?, rights, content:{schemaVersion:1,node}, requires:{schemaVersion:1,components?,collections?,assets?}}` requires `templates.use`. It validates schema version (unsupported → `400 TEMPLATE_UNSUPPORTED_VERSION`), forbidden content/requirements (`400 TEMPLATE_FORBIDDEN_CONTENT` with offending path), section tree validity (`400 TEMPLATE_INVALID`), creates template + immutable version 1, audits `template.created` (ids/counts only) and returns `201 {template, version}`. Duplicate key → `409 TEMPLATE_KEY_CONFLICT`.
- `POST /api/v1/templates/:id/versions` body `{rights, content, requires}` validates the same rules, appends version `max(number)+1` (`201 {version}`), audits `template.version.created`; versions are never updated or deleted.
- `GET /api/v1/templates?purpose=&industry=` browses summaries (latest version + count), `GET /api/v1/templates/:id` returns `{template, versions}`, all requiring `templates.use`. Missing template/version → `404 TEMPLATE_NOT_FOUND` / `TEMPLATE_VERSION_NOT_FOUND`.

## Preview and dependency resolution

- `GET /api/v1/templates/:id/versions/:number/preview` returns `{template, version, brand:{revisionId,resolvedTokens,components}, missing, modes:{copy,linked}, valid}` using the current published M44 brand revision. Missing dependencies are listed with exact paths and keys:
  - unsupported component type in `requires.components[i]` or content node;
  - missing M03 collection `requires.collections[i]`;
  - unknown CMS field in a node binding (`content.node.bindings[i].fieldId`);
  - missing/unready M04 asset version `requires.assets[i]` (version exists, asset ready, blob clean, at least one variant) or content-referenced `assetVersionId`.
- `POST /api/v1/templates/:version/apply` (version ID) body `{target, mode:"copy"|"linked", idempotencyKey?}` (also accepts `Idempotency-Key` header) requires `templates.use`:
  - Validates content/requires, resolves components/collections/assets before writing. Any missing dependency returns `409 TEMPLATE_MISSING_DEPENDENCY` naming every path/key and creates no design revision, import map/result row or `template.applied` event; audit `template.apply.rejected` records safe counts/paths only.
  - Target is a Studio design ID; missing target → `404 DESIGN_NOT_FOUND`, head conflict → `409 REVISION_CONFLICT`, invalid final tree → `400 TEMPLATE_APPLY_FAILED`.
  - On success it appends the instantiated section to the target design's latest tree, validates again, creates one new **draft** Studio revision (never releases, activates campaigns or workflows), and records `template_import_map` rows for node/collection/asset mappings plus `template_import_result`.
  - `copy` mode yields an independent editable section with fresh node IDs and remapped `@node:` references; `linked` mode adds `props.templateLink = {templateId, templateVersionId, versionNumber, linked:true}` on the inserted section root so deliberate links are distinguishable from editable copies.
  - Response `201 {draftIds:[revisionId], report:{templateId,templateKey,versionId,versionNumber,target,mode,designId,revisionId,draftIds,nodeIds,copiedNodeCount,linkedNodeIds,dependencies:{components,collections,assets},runId}}`.
  - Audit `template.applied` records IDs/counts only; outbox `template.applied` v1 payload `{versionId, runId}` on aggregate `template_version:<versionId>` with a unique stream sequence and request trace.
- Idempotency: `runId = idempotencyKey ?? newId()`. Retrying with the same key after success (including after a server restart) returns the stored previous response (`200`, identical JSON) without creating revisions, import maps or events. Reusing a key for a different version, target or mode → `409 TEMPLATE_RUN_CONFLICT`.

## Cross-business bundles (M45.B)

- `POST /api/v1/bundles/export` body `{kind:"website"|"components"}` requires `templates.use` (website also requires `site.publish`). It returns `{bundle}` where `bundle` is a strict `sbp.bundle` version `1` document: `{format:"sbp.bundle", version:1, kind, exportedAt, content}`.
  - `components` bundles contain templates with every immutable version, CMS collections with active schemas and latest readable entry revisions (denied fields excluded using the caller's `cms.read`/private field policy), media assets/versions/variants and base64 blob bytes verified against stored size/digest.
  - `website` bundles include components plus published brand revision (tokens, logo, fonts, icons), released Studio designs/revisions, published navigation menus/revisions/targets, localization sources/translations/paths, site page access/layout configs and the active live site manifest. Export is read-only and audits `bundle.exported` with counts only.
- `POST /api/v1/bundles/import` body `{bundle}` requires `templates.use` and `cms.write` (website also requires `site.publish` and `brand.edit`). Workflow:
  - Strict contract validation (`BUNDLE_INVALID`), version check (`BUNDLE_UNSUPPORTED_VERSION` for anything other than `1`), item/size limits (max 100 collections/templates, 2,000 entries/blobs, 500 assets, 32 MiB per blob).
  - Clean-target precheck: templates and collections must be empty; a website import also requires generation `0`, no live release or release history, no designs, menus, site pages, localization sources or brand revisions. Otherwise `409 BUNDLE_TARGET_NOT_EMPTY` before writes.
  - Every base64 blob is decoded and checked for exact byte size and SHA-256 digest (`BUNDLE_INVALID`). Every asset version/variant blob, CMS media/relation reference, template field/asset reference, brand font/icon/logo, design tree binding/asset, menu target, manifest page/menu/asset/dependency and brand snapshot reference must resolve (`409 BUNDLE_MISSING_DEPENDENCY`).
  - All IDs are regenerated (templates/versions, collection field IDs, entry IDs, asset/version/blob/variant IDs, design/revision IDs, menu/revision IDs, brand revision/font/icon IDs, site release ID). Field/source/binding references and manifest dependencies are remapped; logical keys, slugs, paths and routes are preserved.
  - Blob bytes are uploaded under fresh keys `media/{visibility}/imported/{newBlobId}.{ext}`; no original storage key remains. Database writes occur in one transaction; any validation/storage/transaction failure rolls back all rows and the route deletes uploaded storage keys. Blob rows are inserted clean and assets ready with all imported versions/variants (no re-encoding).
  - CMS entries are created as stubs first so cross-collection/self relations validate, then revisions are replayed with remapped media/relation values using core validation (unique conflicts/invalid values fail closed). Templates are recreated with fresh IDs and remapped field/asset references. Website import publishes the remapped brand revision, creates released design revisions and published menu revisions, saves localization and page configs, sorts/digests the remapped manifest and creates/activates a fresh live site release (generation advances) plus a public `search.reindex` job.
  - Success returns `201 {report:{kind,counts,mapped}}` with counts only per area plus new IDs; audits `bundle.imported` and appends outbox `bundle.imported` v1 with counts and brand/site IDs only (no blobs, storage keys, field values or source IDs).
- Error codes: `400 BUNDLE_INVALID`, `400 BUNDLE_UNSUPPORTED_VERSION`, `409 BUNDLE_TARGET_NOT_EMPTY`, `409 BUNDLE_MISSING_DEPENDENCY`, `409/500 BUNDLE_EXPORT_FAILED`, `500 BUNDLE_STORAGE_FAILED`. No new migration (schema level 51).

## UI and limits

- `/admin/templates` (linked from `/` and `/account`) provides purpose/industry browsing filters, preview with published brand colors, missing capability paths, copy vs linked descriptions, create template/version forms and apply-as-draft with idempotency key and import report. SSR 200/headings are verified locally; browser automation remains unavailable.
- M45.C (forms/campaigns/emails/workflows with inactive imported actions) remains open, as do browser automation, independent verifier/protected CI and remaining increments.
