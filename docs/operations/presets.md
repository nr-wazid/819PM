# Industry presets (M46.A)

`presets.apply` is an owner bootstrap ability (owner role now has 20 explicit rules; delegable at `installation` scope). Migration `0027_presets` (schema level 28) adds `preset(key,number)` and `preset_application(run_key unique,baseline,report)`, registers an inactive `website` module manifest (requires `authorization@1.0.0`, no routes) through M54, and seeds the café preset versions 1 and 2.

## Preset records and comparison

- Preset records hold `modules` (`required` key list + setup questions), menu-oriented `vocabulary`, section `templates` (M45 template definitions requiring collection `menu`), `pages` (`home` with two sections, `menu` with one), and `defaults` (`booking {enabled:false,hidden:true}`, vocabulary, collection `menu` fields). Version 2 deliberately requires the not-yet-installed `booking` module and enables booking in its defaults, acting as the unavailable-requirement fixture.
- `GET /api/v1/presets` (session + `presets.apply`) returns `{presets:[{key,number,title,description,modules,vocabulary,templates,pages,defaults,createdAt,conflicts}]}`. `conflicts` lists existing default-locale Studio designs (`page:<pageKey>`), M45 templates (`template:<key>`) and CMS collections (`collection:<key>`) so callers can choose `keep`, `replace` or `skip` per item before applying.

## Apply

`POST /api/v1/presets/:key/apply` body `{version, choices?:{runKey?, conflicts?: Record<conflictKey,"keep"|"replace"|"skip">}}`:
- Revalidates session + `presets.apply`. Missing preset → `404 PRESET_NOT_FOUND`; missing version → `404 PRESET_VERSION_NOT_FOUND`; invalid body/key → `400 INVALID_REQUEST`.
- Idempotent `runKey` (or generated `preset-<id>`): an existing application for the same preset/version returns the stored response (`200`); reuse for a different preset/version → `409 PRESET_RUN_CONFLICT`.
- Preflights all required modules and their manifest dependencies/versions before any write. Any missing module returns `409 PRESET_MISSING_MODULE` with exact path/key (for café v2: `requires.modules[5] (module=booking)`), audits `preset.apply.rejected`, and leaves modules, collections, templates, designs, applications and outbox unchanged.
- Activates missing required modules through M54 `applyTransition` (café v1 activates `website` from generation 1 to 2).
- Creates missing preset CMS collections (`menu`) with fields (`item`, `description`, `price`); existing collections are preserved (or schema-updated on explicit `replace`).
- Creates missing M45 section templates (`cafe-menu-hero`, `cafe-menu-list`) as version 1; existing templates are preserved by default (`replace` creates a new immutable version, `skip` leaves existing versions untouched). Skipped missing templates are not created.
- For each preset page, calls M45 `applyTemplateInstantiation` into a Studio design draft (copy mode, fresh IDs/remapped references) and records M45 import maps/results. Existing default-locale pages are preserved by default, skipped on `skip`, or get an additive new draft revision on `replace`. Nothing is released, activated as a campaign/workflow, sent externally, or seeded as fictional people/contacts/business profile. Draft trees contain only café menu copy ("Fresh coffee and seasonal menus", "Today's menu", "Espresso", "Flat white", "View menu") and no booking actions; booking remains hidden (`enabled:false,hidden:true`).
- Brand configuration is never modified; `diff.brandPreserved` reports the current published brand revision and logo version so reapplying after a logo edit preserves the new logo.
- Persists `preset_application` with baseline snapshot (module states/generations, template keys, design heads, collection keys, brand revision/logo), audits `preset.applied` with safe counts only (no vocabulary/copy), and appends outbox `preset.applied` v1 payload `{runId,presetKey}` on aggregate `preset:<key>:<version>` with a sequenced stream and request trace. Response `201 {runId,diff}` (diff includes modules activated/already active, collections/templates created/preserved/replaced/skipped, page statuses/revision IDs, conflicts/resolutions, booking visibility, vocabulary and brand preserved).

## UI and limits

- `/admin/presets` (linked from `/` and `/account`) compares preset versions (resulting pages, setup questions, included templates, features/verbosity), shows conflicts with keep/replace/skip selects, supports optional runKey and displays the apply diff/import report. SSR 200/headings are verified locally; browser automation is unavailable.
- M46.B (dental, clinic, café, consultancy, immigration and custom configurations advertising only installed-module paths) and M46.C (revised preset application to working business with conflict records preserving appointments/contacts/edited content) remain open, as do browser automation, independent verifier/protected CI and remaining increments.
