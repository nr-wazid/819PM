# M45 · Template library

**[P2 · Website platform](../../ROADMAP.md)  /  Website**  ·  [Work order](../../TASKS.md)  ·  [Scope index](../../FEATURES.md)

## First outcome · M45.A

A designer saves a reusable section and inserts an independent copy with fresh identifiers.

Requires [M01.A](./01-website.md) · [M03.A](./03-cms.md) · [M44.A](./44-brand.md). Shared logic uses [E09 Template](../engines/README.md#e09-template) · [E01 Component](../engines/README.md#e01-component) · [E02 Schema](../engines/README.md#e02-schema).

## Owned records

[Record notation and constraints](../database/README.md) apply to all rows.

- `Template(kind:enum, key:str U, owner:@User)`
- `TemplateVersion(template:@Template, number:int, content:json, requires:json, rights:str, U(template,number))`
- `ImportMap(source:str, destination:str, run:str, U(run,source))`

## Rules and state changes

Version immutable templates. Resolve required components, schemas and assets, then remap all internal references in one import. Reject unsupported versions, secrets, live recipients and customer data. Distinguish an editable copy from a deliberately linked section.

## Interaction

Browse by purpose and industry. Preview with the current brand, list missing capabilities and show copy versus linked behavior. Open new content as a draft with an import report.

## Boundary

- Required ability  `templates.use`
- [Operation](../api/README.md)  `POST /templates/{version}/apply {target,mode} → {draftIds,report}`
- [Event](../api/events.md)  `template.applied.v1(versionId,runId)`
- Delegate validation to the owning editor. Never activate a campaign or workflow on import.

## Acceptance evidence

Also run [the M45 user and system checks](../testing/field-checks.md) and the [perspective review](../testing/perspectives.md). Apply the [completion rules](../../QUALITY.md) to the whole journey.

- **M45-1** Insert a section twice and edit only one copy.
- **M45-2** A missing dependency reports its path and creates no partial copy.
- **M45-3** Retry an import after interruption and get the previous result.

## Further increments

- **M45.B** Export and import whole website and component bundles in a clean business with different IDs. No original storage keys remain.
- **M45.C** Apply the same checks to M10 forms, M20 campaigns, M23 emails and M40 workflows. Imported actions start inactive.
