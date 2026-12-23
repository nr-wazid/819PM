# Localization and translations (M08.A)

`locales.edit` is an owner bootstrap ability (owner role now has 9 rules; delegable to other roles at `installation` scope). Migration `0016_localization` (schema level 17) adds `locale_config`, `translation_source`, `translation` and `local_path`, and seeds `en` as the default enabled locale.

## Locale configuration

- `GET /api/v1/locales` (session + `locales.edit`) returns `{locales, defaultLocale}` with each locale `{tag, fallback, enabled, default, createdAt, updatedAt, revision}`.
- `PUT /api/v1/locales/{tag}` body `{fallback?, enabled?, default?}` creates or updates a locale. Tags are lowercase BCP-47-like (`en`, `fr`, `fr-ca`). Rules:
  - exactly one default locale must remain; setting `default: true` atomically unsets the previous default, and disabling or unsetting the default returns `409 DEFAULT_LOCALE_REQUIRED`;
  - `fallback` must reference an existing locale (`409 FALLBACK_MISSING`) and cannot loop back (`409 FALLBACK_CYCLE`, message includes the exact cycle path such as `fr -> de -> fr`); rejected changes leave saved locale configs untouched;
  - audit `locale.updated` records tag/fallback/enabled/default/revision only.
- `GET /api/v1/public/locales` (no auth) lists enabled locales `{tag, fallback, default}` and `defaultLocale` for switchers.
- Changing the default locale redirects source-field resolution: source fields always represent the default locale.

## Source content

- `PUT /api/v1/translation-sources/{subject}` body `{fields, requiredFields?}` requires `locales.edit`. `fields` must contain at least one key; `requiredFields` must be unique keys present in `fields`. Each save increments `version` (first save version 1), stores safe audit `translation.source_updated` (ids/counts/version only), and marks all existing translation rows for that subject `stale` while preserving their `value` and prior `sourceVersion` so editor drafts are never lost.
- `GET /api/v1/translation-sources` lists sources (requires `locales.edit`).

## Translations, paths and approval

- `PUT /api/v1/translations/{subject}/{locale}` body `{sourceVersion, fields, path?}` requires `locales.edit`; at least one field or `path` is required.
  - `sourceVersion` older than the current source saves each supplied field with state `stale` (keeping the draft value) and returns `{state:"stale", conflict:true, currentSourceVersion, path}`; a future version returns `409 SOURCE_CONFLICT`. A matching version saves fields as `draft` (`conflict:false`).
  - `path` is normalized (trim/NFC/lowercase ASCII, leading slash, collapsed slashes, no trailing slash except `/`; whitespace, query/fragment, dot segments and length >200 rejected). Paths are unique per locale: a collision with another subject returns `409 PATH_CONFLICT` before any translation, path, audit or outbox write; independent slugs for the same subject in different locales are allowed. Saving a new path replaces that subject's prior path in the same locale only.
  - Disabled locales reject writes with `409 LOCALE_DISABLED`; unknown locales `404 LOCALE_NOT_FOUND`; unknown subjects `404 SUBJECT_NOT_FOUND`.
  - Audit `translation.saved` stores subject/locale/sourceVersion/state/conflict/fieldCount/path (never localized values) with the request trace; outbox `translation.saved` v1 on aggregate `translation:{subject}:{locale}` carries `{subject, locale, sourceVersion, state}`.
- `POST /api/v1/translations/{subject}/{locale}/approve` body `{sourceVersion}` requires the supplied version to equal the current source version and every saved row to be at the current source version (otherwise `409 SOURCE_CONFLICT`; drafts stay preserved). Every required field must have a current, non-blank saved value (`409 REQUIRED_TRANSLATION_MISSING` listing the fields). On success all rows for that subject/locale become `approved`; audit `translation.approved` stores counts only.
- `GET /api/v1/translations/queue` (requires `locales.edit`) returns side-by-side `{subjects:[{subject, version, requiredFields, fields:[{key, required, value}], locales:[{locale, enabled, state, conflict, sourceVersion, path, values, counts:{missing, draft, stale, approved}, staleFields, missingRequired}]}]}`. The default locale shows source fields as approved; other locales report field-level counts and preserve draft values.

## Public resolution

- `GET /api/v1/public/localization/resolve?locale={tag}&path={localizedPath}` or `?locale={tag}&subject={subject}` (no auth; `locale` defaults to the default locale; `path` normalized the same way as writes).
  - Path lookup uses the requested locale's `local_path`, so different slugs (`/home` and `/accueil`) resolve to the same subject with the selected language; unknown path/subject returns `404 SUBJECT_NOT_FOUND`, unknown/disabled locale returns `404 LOCALE_NOT_FOUND` / `409 LOCALE_DISABLED`.
  - Default locale returns the source fields directly (`usedFallback:false`).
  - Non-default locales use approved rows at the current source version. Required fields never fall back: missing or stale required legal copy returns `409 REQUIRED_TRANSLATION_MISSING`. Descriptive fields follow only the locale's explicit fallback chain (`fr -> de -> en ...`); a fallback value from another non-default locale must be approved at the current source version, and the default locale contributes its source fields. The response reports `fallbackFields:[{field, fromLocale}]`, `usedFallback`, resolved `fields`, normalized subject `path` and `sourceVersion`.
- Response shape: `{subject, locale, requestedLocale, defaultLocale, path, fields, fallbackFields, usedFallback, sourceVersion}`.

## UI and limits

- `/admin/localization` (linked from `/account` and `/`) manages locales, source fields, side-by-side translation drafts, approval and paths; `/localized` renders a public language switcher resolving the same subject across locales and shows fallback notices.
- M08.B formatting (money/numbers/dates/visitor vs branch time) and M08.C RTL/publication revision linking remain open. Localized content uses source-version and approved-state gating; browser click/screenshot evidence, independent verifier and CI are not yet available.

## Localized formatting (M08.B)

- Shared `@sbp/core` `localization-format.ts` (+ unit tests) owns RTL/LTR direction detection (`ar`, `he`, `fa`, `ur`, etc.), currency minor-unit digit resolution via `Intl.NumberFormat` (e.g. USD 2 digits, JPY 0 digits), money formatting (divides minor units by the currency's minor digit factor without converting currency/value), localized number grouping/decimal formatting, and locale date/time formatting with explicit IANA time zones (`isValidTimeZone`).
- `GET /api/v1/public/localization/format` (no auth) query parameters: `locale` (default default locale, must be configured), `minorAmount` (safe integer, default 1234), `currency` (3-letter uppercase, default USD), `number` (finite, default 1234.5), `instant` (non-negative epoch ms, default current clock), `visitorZone` (default UTC), `branchZone` (default first active M13 location zone else UTC). Invalid values return `400 INVALID_REQUEST`. Response `{locale,direction,money:{minorAmount,currency,formatted},number:{value,formatted},instant:{epochMs,isoUtc,visitor,branch,visitorZone,branchZone},longTextSample}`.
- Switching `locale` preserves `money.minorAmount`/`currency`, `number.value` and `instant.epochMs`/`isoUtc` exactly while localized formatted strings/direction change; visitor and branch formatted times differ when the zones represent different local dates/times. The `/localized` UI fetches the format preview alongside resolved content and renders direction, money, number, visitor/branch instant and long-string sample. M08.C RTL/long-string publication fixtures and unpublished-language switch guards remain open.

## Published-only language links and RTL/long-string fixtures (M08.C)

- `GET /api/v1/public/localization/links?subject=&locale=` (no auth) requires a valid translation subject and configured locale; it reads the active live M01 release and frozen manifest and returns `{subject,locale,revisionId,generation,links:[{locale,path,direction}]}` only for pages with matching pageKey, public access and a `kind=page` route in the live manifest. Directions use `localeDirection` (`ar`/`he`/`fa`/`ur` etc. = `rtl`). Draft or unreleased Studio revisions, unpublished locale paths/titles and protected pages are never linked; before any active release links are empty.
- `/localized` language switcher now fetches and renders only these published links with `dir` direction (or "No published language alternatives for this subject." when none), so switching languages cannot navigate to an unpublished revision. Long unbroken text and Arabic RTL content publish and serve through the normal M08 source/translation + M02 Studio + M01 release path; public locale formatting preview from M08.B remains displayed with the resolved language direction.
- M08.D/remaining localization extensions, browser automation, independent verifier/protected CI remain open.
