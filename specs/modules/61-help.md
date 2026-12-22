# M61 · Help center

**[P2 · Website platform](../../ROADMAP.md)  /  Overview**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M61.A

An owner opens help for a failed publishing check and returns to the same draft.

Requires [M47.A](./47-onboarding.md) · [M54.A](./54-modules.md). Shared logic uses [E10 Search](../engines/README.md#e10-search) · [E14 Localization](../engines/README.md#e14-localization).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Article(key:str, locale:locale, releaseRange:str, body:str, U(key,locale,releaseRange))`
- `Walkthrough(key:str U, steps:json, requires:json)`
- `Progress(user:@User, guide:@Walkthrough, step:str, U(user,guide))`

## Rules and state changes

Resolve articles by surface, error code, enabled features and version. Fall back to local documentation. A guide advances on a verified action or explicit skip. It never performs a business action or grants access.

## Interaction

Use a dismissible side panel with search and related actions. Restore focus on close. Allow keyboard-only navigation, resume and reset. Keep missing translations distinguishable.

## Boundary

- Required ability  `help.read`
- [Operation](../api/README.md)  `GET /help?context&locale → {articles,guides}`
- [Event](../api/events.md)  `guide.completed.v1(guideId,userId)`
- Link M47 issues to actual routes. Filter suggestions by M51 before rendering.

## Acceptance evidence

Also run [the M61 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M61-1** A broken page reference opens the correct fix and leaves unsaved content intact.
- **M61-2** A disabled module has no linked administrative shortcut.
- **M61-3** Local guides remain usable with external networking disabled.

## Further increments

- **M61.B** Add versioned walkthroughs for publishing, receiving a booking and restoring backups. A renamed control cannot trap the user.
- **M61.C** Localize articles and check every documented route against the release's enabled navigation.
