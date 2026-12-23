# Navigation menus, accessible rendering and release-time page-link resolution (M05.A/B/C)

`navigation.edit` is an owner bootstrap ability (owner role now has 14 rules; delegable at `installation` scope). Migration `0021_navigation` (schema level 22) adds `menu`, `menu_revision` and `menu_target`.

## Menu trees and validation

- `@sbp/core/navigation` (also `@sbp/core/navigation` subpath for the editor) owns menu adaptation, validation and reorder logic:
  - Nested canonical tree `{items:[{id,label,target,children}]}` or flat drag tree `{nodes:[{id,label,target,parentId}]}`. Both adapt to the canonical tree; flat trees detect parent cycles with the complete chain (`parent -> child -> parent`) and missing parents.
  - Supported targets: `{kind:"subject", subject}` (stable localized page subject), `{kind:"collection", collection, entryId}` (stable CMS entry) and `{kind:"external", url}` (`http:`/`https:` only). Action/unsafe targets (`kind:"action"`, `javascript:` etc.) are rejected as inaccessible.
  - Validation enforces unique node IDs, non-empty labels, max three nesting levels by default, valid target shapes/URLs and no inaccessible actions. Invalid trees return `400 INVALID_REQUEST` with code/node/path context and never change the saved head/revisions.
- `POST /api/v1/menus` body `{key, locale?}` (session + `navigation.edit`) gets or creates the unique `(key, locale)` menu (`201`/`200`; locale validated against M08 locale config). Menus are bilingual by having one `(key, locale)` row per locale sharing the same key. Audit `menu.created`.
- `GET /api/v1/menus` lists menus; `GET /api/v1/menus/{id}` returns `{menu, headRevision, revisions}` where each revision includes `{layout:"bar"|"dropdown"|"mega"|"drawer", tree, unresolved, targets, status, publishedAt}` and `targets:[{nodeId, subject, kind, destination}]`.

## Revisions, target resolution and publication

- `POST /api/v1/menus/{id}/revisions` body `{base?, tree, layout?}` requires `navigation.edit`; optional `base` must equal the menu head (`409 REVISION_CONFLICT` otherwise). Trees are validated by the shared core module, then every node target is resolved for the menu locale:
  - `subject`: requires an M08 translation source and `local_path` for the subject in the menu locale; destination is the localized path. Missing source yields `missing_target`; missing locale path yields `missing_translation`.
  - `collection`: requires the CMS collection/entry, a revision of that entry in the menu locale, and resolves destination `collection:{collection}:{entryId}` (`missing_target`/`missing_translation` otherwise).
  - `external`: destination is the validated URL.
  Every node gets a frozen `menu_target` row (subject identifier, kind, destination or null) and unresolved targets are frozen as `{nodeId, code, targetKind, targetKey, message}` on the revision.
- Saving creates an immutable draft revision, advances menu head, records audit `menu.revised` (ids/layout/counts/status only, never labels/targets) and outbox `menu.revised` v1 `{menuId, revisionId}` on aggregate `menu:{menuId}` with the request trace; response `201 {revisionId, unresolved}`. Drafts may retain unresolved targets for editor repair.
- `POST /api/v1/menus/{id}/revisions/{revisionId}/publish` requires the current head (`409 REVISION_CONFLICT` otherwise) and zero unresolved targets. Unresolved targets return `409 MENU_UNRESOLVED_TARGETS` naming affected node/code/message and leave the revision draft; other locale menus publish independently. Success marks the revision `published`/`publishedAt`, supersedes the previous published revision, records audit `menu.published` and outbox `menu.published` v1; repeat publish is idempotent. Missing menu/revision return `404 MENU_NOT_FOUND`/`REVISION_NOT_FOUND`.

## Accessible layout rendering (M05.B)

- Core `@sbp/core` `navigation-render.ts` renders one published/frozen manifest menu revision (`layout`, `tree`, `targets`) into semantic HTML with `renderAccessibleMenuHtml`: `bar`/`dropdown` render nested `<details class="nav-disclosure"><summary>` disclosures, `mega` renders `<section class="nav-mega-column">` columns inside `.nav-mega-columns`, and `drawer` wraps the compact list in `<details class="nav-drawer"><summary>Menu</summary>`. Every target destination is emitted as an `<a href>` with HTML escaping; unresolved targets render as `aria-disabled` spans and never as links; current path gets `aria-current="page"`; no hover/`onmouseover` behavior is used, so disclosure works with keyboard/native details toggling.
- `GET /api/v1/public/navigation/{menuKey}?locale=&currentPath=` (public, no auth, `Cache-Control: no-store`, `text/html; charset=utf-8`) selects the live release's frozen menu for the requested/default locale and returns the rendered fragment. Invalid locale/currentPath returns `400 INVALID_REQUEST`; missing live release/menu returns `404 MENU_NOT_FOUND`. Reading the endpoint writes no audit/outbox. Because it consumes the frozen manifest menu, layout changes are tied to the menu revision carried in each immutable release; rollback restores the prior layout/markup and all destinations remain present.

## Release-time page rename resolution (M05.C)

- When M01 prepares a site release, `apps/web/src/site-build.ts` re-resolves every manifest menu subject target (`kind:"subject"`, stored in menu targets as `subject:{subject}`) against the current M08 `local_path` for the menu locale, including menus copied forward from the live manifest and menus supplied as published revisions. Updated destinations and `local_path:{locale}:{path} -> menu:{key}:{locale}` dependencies are frozen into the new immutable release.
- If a targeted subject has no valid localized path at release preparation, the release fails with `menu_target_unresolved` and the live release remains unchanged. Dependency cleanup replaces stale `local_path` dependencies for menus and rebuilt pages, and old `brand_revision` dependencies for the new brand snapshot, so a renamed page does not leave stale dependencies in the new manifest while old immutable releases retain their old dependencies.
- Renaming a page path in M08 (`PUT /api/v1/translations/{subject}/{locale}` with a new `path`) does not mutate the live release or frozen menu revisions: the live release continues serving the old path/links until a new site release is prepared. That new release converges header/footer menu destinations (and any other menu locale targets) to the renamed path via the affected released page revision, and rollback/reactivation restores each release's frozen menu links together with its page paths.

## UI and limits

- `/admin/navigation` (linked from `/account` and `/`) manages menus/locales, layout and tree JSON (nested/flat), top-level item addition, Move up/Move down reorder buttons, drag handles with parent/child drop reparenting (cycle rejection leaves the tree intact), unresolved target badges, save/publish status, revision history, current-page marker, and a mobile preview: Tab traverses links/openers, Enter toggles submenus, Escape closes the current level and restores focus to its opener; missing translations are explained inline.
- Browser automation/Playwright for keyboard traversal and drag-and-drop remains unavailable; validation/move/cycle behavior and accessible layout HTML are unit-tested and persistence/preview states are API-verified. Remaining P1 B/C and P2–P8 increments, independent verifier and protected CI remain open.
- **Verification:** `bun run verify:m05a`, `bun run verify:m05b` and `bun run verify:m05c` run local production-build SQLite + PostgreSQL 19.0 checks; see `specs/testing/evidence/M05A.md`, `specs/testing/evidence/M05B.md` and `specs/testing/evidence/M05C.md`.
