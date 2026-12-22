# M46 · Industry presets

**[P2 · Website platform](../../ROADMAP.md)  /  Settings**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M46.A

An owner chooses a café preset and receives a relevant draft with booking initially hidden.

Requires [M45.A](./45-templates.md) · [M54.A](./54-modules.md) · [M13.A](./13-business-profile.md). Shared logic uses [E09 Template](../engines/README.md#e09-template) · [E04 Rules](../engines/README.md#e04-rules).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Preset(key:str, number:int, modules:json, vocabulary:json, templates:json, defaults:json, U(key,number))`
- `Application(preset:@Preset, runKey:str U, baseline:json, report:json)`

## Rules and state changes

Compute the dependency closure and a previewable diff against saved configuration. Apply only missing or still-unmodified defaults. Leave conflicts to the owner. Never activate external sends or seed fictional people. Present unavailable requirements before changing anything.

## Interaction

Compare presets by resulting pages, setup questions and enabled features. Show keep, replace or skip on individual conflicts. Custom setup can start with a blank editable design.

## Boundary

- Required ability  `presets.apply`
- [Operation](../api/README.md)  `POST /presets/{key}/apply {version,choices} → {runId,diff}`
- [Event](../api/events.md)  `preset.applied.v1(runId,presetKey)`
- M54 activates allowed dependencies and M45 produces drafts. Domain services never branch on a preset name.

## Acceptance evidence

Also run [the M46 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M46-1** The café shell shows menu-oriented copy and omits booking actions.
- **M46-2** A missing required module leaves configuration unchanged.
- **M46-3** Reapply after a logo edit and preserve the new logo without duplicate pages.

## Further increments

- **M46.B** Deliver dental, clinic, café, consultancy, immigration and custom configurations. Each advertises only functional paths from installed modules.
- **M46.C** Apply a revised preset to a working business. Record conflicts and preserve appointments, contacts and edited content.
