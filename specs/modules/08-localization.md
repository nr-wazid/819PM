# M08 · Localization

**[P2 · Website platform](../../ROADMAP.md)  /  Website**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M08.A

An editor defines two locales with independent slugs and explicit fallback.

Requires [M13.A](./13-business-profile.md). Shared logic uses [E14 Localization](../engines/README.md#e14-localization).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `LocaleConfig(tag:locale U, fallback?:locale, enabled:bool, default:bool)`
- `Translation(entityKey:str, fieldKey:str, locale:locale, sourceVersion:int, value:json, state:enum, U(entityKey,fieldKey,locale))`
- `LocalPath(locale:locale, path:str, subject:str, U(locale,path))`

## Rules and state changes

Keep one default. Reject fallback cycles and collisions after path normalization. A source edit marks translations stale. Fail publication for missing required legal copy. Use explicit fallback for descriptive fields only. Formatting currency never converts value.

## Interaction

Show a side-by-side translation queue with missing, stale and approved counts. The language switcher resolves the same subject, signals fallback and preserves appropriate direction and keyboard order.

## Boundary

- Required ability  `locales.edit`
- [Operation](../api/README.md)  `PUT /translations/{subject}/{locale} {sourceVersion,fields,path} → {state}`
- [Event](../api/events.md)  `translation.saved.v1(subject,locale,sourceVersion)`
- M01 owns the final route reservation. M06 consumes localized alternatives.

## Acceptance evidence

Also run [the M08 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M08-1** Different slugs resolve to the same subject with the selected language.
- **M08-2** A fallback loop and duplicate path both fail before save.
- **M08-3** Updating the source during translation preserves the editor's draft and flags a conflict.

## Further increments

- **M08.B** Format money, numbers, dates and visitor versus branch time. A locale switch preserves the amount and instant.
- **M08.C** Publish right-to-left and long-string fixtures. Switching languages never links to an unpublished revision.
