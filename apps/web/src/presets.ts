import { createHash } from "node:crypto";
import {
  type Preset,
  type PresetApplyDiff,
  type PresetApplyRequest,
  type PresetConfigurationSummary,
  type PresetPreservedContent,
  type PresetSummary,
  presetApplyDiffSchema,
  presetConfigurationSummarySchema,
  presetSchema,
  presetSummarySchema,
} from "@sbp/contracts";
import {
  type BuiltInPresetConfiguration,
  canonicalPresetValue,
  getBuiltInPresetConfiguration,
  getBuiltInPresetRevision,
  hasBuiltInPresetConfigurationKey,
  hasBuiltInPresetRevisionKey,
  PRESET_CONFIGURATIONS,
  PRESET_REVISIONS,
  samePresetCollectionFields,
  samePresetPageDefinition,
  samePresetTemplateDefinition,
  selectAdvertisedPresetPaths,
  validateStudioTree,
} from "@sbp/core";
import type {
  CmsCollectionRecord,
  CmsSchemaRecord,
  DesignRecord,
  PresetApplicationRecord,
  PresetRecord,
  TemplateRecord,
  TemplateVersionRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { applyTemplateInstantiation } from "./templates";

type ConflictResolution = "keep" | "replace" | "skip";
type ConflictOutcome = "preserved" | "updated" | "skipped";
type PresetCollectionDefinition = NonNullable<Preset["defaults"]["collections"]>[number];

interface ConflictState {
  readonly modified: boolean;
  readonly stale: boolean;
}

interface PresetConflictAnalysis extends ConflictState {
  readonly key: string;
  readonly kind: "page" | "template" | "collection";
  readonly label: string;
}

export function presetToContract(record: PresetRecord): Preset {
  return presetSchema.parse({
    key: record.key,
    number: record.number,
    title: record.title,
    description: record.description,
    modules: record.modules,
    vocabulary: record.vocabulary,
    templates: record.templates,
    pages: record.pages,
    defaults: record.defaults,
    createdAt: record.createdAt,
  });
}

export function builtInPresetToContract(definition: BuiltInPresetConfiguration): Preset {
  return presetSchema.parse({
    key: definition.key,
    number: definition.number,
    title: definition.title,
    description: definition.description,
    modules: definition.modules,
    vocabulary: definition.vocabulary,
    templates: definition.templates,
    pages: definition.pages,
    defaults: definition.defaults,
    createdAt: definition.createdAt,
  });
}

export interface PresetMissingModule {
  readonly path: string;
  readonly key: string;
}

interface PresetSummaryContext {
  readonly installedModules: ReadonlySet<string>;
  readonly defaultLocale: string;
  readonly designs: readonly DesignRecord[];
  readonly templates: readonly TemplateRecord[];
  readonly collections: readonly CmsCollectionRecord[];
  readonly applicationsByKey: ReadonlyMap<string, readonly PresetApplicationRecord[]>;
}

function sha256(value: unknown): string {
  return createHash("sha256").update(canonicalPresetValue(value)).digest("hex");
}

function templateMatchesDefinition(
  definition: Preset["templates"][number],
  version: TemplateVersionRecord,
): boolean {
  return samePresetTemplateDefinition(definition, {
    content: version.content,
    requires: version.requires,
    rights: version.rights,
  });
}

function previousApplicationFor(
  applications: readonly PresetApplicationRecord[],
): PresetApplicationRecord | null {
  return applications.length > 0 ? (applications[applications.length - 1] ?? null) : null;
}

async function resolvePresetByKeyVersion(
  tx: UnitOfWorkContext,
  key: string,
  number: number,
): Promise<Preset | null> {
  const record = await tx.presets.getPreset(key, number);
  if (record) return presetToContract(record);
  const configuration = getBuiltInPresetConfiguration(key, number);
  if (configuration) return builtInPresetToContract(configuration);
  const revision = getBuiltInPresetRevision(key, number);
  if (revision) return builtInPresetToContract(revision);
  return null;
}

async function previousPresetFromApplications(
  tx: UnitOfWorkContext,
  applications: readonly PresetApplicationRecord[],
): Promise<Preset | null> {
  const latest = previousApplicationFor(applications);
  if (!latest) return null;
  return resolvePresetByKeyVersion(tx, latest.presetKey, latest.presetNumber);
}

function presetPageGeneratedRevisionIds(
  applications: readonly PresetApplicationRecord[],
  pageKey: string,
): Set<string> {
  const ids = new Set<string>();
  for (const application of applications) {
    const report = application.report as Record<string, unknown>;
    const pages = Array.isArray(report.pages) ? report.pages : [];
    for (const raw of pages) {
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
      const page = raw as Record<string, unknown>;
      if (page.pageKey !== pageKey || !Array.isArray(page.revisionIds)) continue;
      for (const revisionId of page.revisionIds) {
        if (typeof revisionId === "string" && revisionId.length > 0) ids.add(revisionId);
      }
    }
  }
  return ids;
}

function templateConflictState(
  definition: Preset["templates"][number],
  previousDefinition: Preset["templates"][number] | null,
  latest: TemplateVersionRecord | null,
): ConflictState {
  if (!latest) return { modified: true, stale: true };
  const matchesPrevious = previousDefinition
    ? templateMatchesDefinition(previousDefinition, latest)
    : templateMatchesDefinition(definition, latest);
  return {
    modified: !matchesPrevious,
    stale: !templateMatchesDefinition(definition, latest),
  };
}

function collectionConflictState(
  definition: PresetCollectionDefinition,
  previousDefinition: PresetCollectionDefinition | null,
  active: CmsSchemaRecord | null,
): ConflictState {
  if (!active) return { modified: true, stale: true };
  const matchesPrevious = previousDefinition
    ? samePresetCollectionFields(previousDefinition.fields, active.fields)
    : samePresetCollectionFields(definition.fields, active.fields);
  return {
    modified: !matchesPrevious,
    stale: !samePresetCollectionFields(definition.fields, active.fields),
  };
}

function pageConflictState(
  preset: Preset,
  previousPreset: Preset | null,
  page: Preset["pages"][number],
  existing: DesignRecord,
  applications: readonly PresetApplicationRecord[],
): ConflictState {
  const generated = presetPageGeneratedRevisionIds(applications, page.pageKey);
  const unmodified = existing.headRevisionId !== null && generated.has(existing.headRevisionId);
  const previousPage = previousPreset?.pages.find((entry) => entry.pageKey === page.pageKey);
  const pageDefinitionChanged = previousPage
    ? !samePresetPageDefinition(previousPage, page)
    : false;
  let templateDefinitionChanged = false;
  for (const templateKey of page.templateKeys) {
    const target = preset.templates.find((entry) => entry.key === templateKey);
    if (!target) continue;
    const previous = previousPreset?.templates.find((entry) => entry.key === templateKey);
    if (!previous || !samePresetTemplateDefinition(previous, target)) {
      templateDefinitionChanged = true;
    }
  }
  return {
    modified: !unmodified,
    stale: previousPreset
      ? !unmodified || pageDefinitionChanged || templateDefinitionChanged
      : true,
  };
}

async function detectPresetConflicts(
  tx: UnitOfWorkContext,
  preset: Preset,
  previousPreset: Preset | null,
  applications: readonly PresetApplicationRecord[],
  context: {
    readonly designs: readonly DesignRecord[];
    readonly templates: readonly TemplateRecord[];
    readonly collections: readonly CmsCollectionRecord[];
    readonly defaultLocale: string;
  },
): Promise<PresetConflictAnalysis[]> {
  const conflicts: PresetConflictAnalysis[] = [];
  for (const page of preset.pages) {
    const existing = context.designs.find(
      (design) => design.pageKey === page.pageKey && design.locale === context.defaultLocale,
    );
    if (!existing) continue;
    const state = pageConflictState(preset, previousPreset, page, existing, applications);
    conflicts.push({
      key: `page:${page.pageKey}`,
      kind: "page",
      label: page.title,
      ...state,
    });
  }
  for (const definition of preset.templates) {
    const existing = context.templates.find((entry) => entry.key === definition.key);
    if (!existing) continue;
    const latest = await tx.templates.getLatestVersion(existing.id);
    const previousDefinition =
      previousPreset?.templates.find((entry) => entry.key === definition.key) ?? null;
    const state = templateConflictState(definition, previousDefinition, latest);
    conflicts.push({
      key: `template:${definition.key}`,
      kind: "template",
      label: definition.title,
      ...state,
    });
  }
  for (const definition of preset.defaults.collections ?? []) {
    const existing = context.collections.find((entry) => entry.key === definition.key);
    if (!existing) continue;
    const loaded = await tx.cms.getCollection(existing.key);
    const active = loaded?.[1] ?? null;
    const previousDefinition =
      previousPreset?.defaults.collections?.find((entry) => entry.key === definition.key) ?? null;
    const state = collectionConflictState(definition, previousDefinition, active);
    conflicts.push({
      key: `collection:${definition.key}`,
      kind: "collection",
      label: definition.key,
      ...state,
    });
  }
  return conflicts;
}

function summaryFields(
  preset: Preset,
  conflicts: readonly PresetConflictAnalysis[],
  context: PresetSummaryContext,
) {
  return {
    ...preset,
    conflicts: conflicts.map((conflict) => ({
      key: conflict.key,
      kind: conflict.kind,
      label: conflict.label,
      modified: conflict.modified,
      stale: conflict.stale,
    })),
    advertisedPaths: selectAdvertisedPresetPaths(
      preset.defaults.paths ?? [],
      context.installedModules,
    ),
    missingModules: preset.modules.required.filter((key) => !context.installedModules.has(key)),
  };
}

async function loadSummaryContext(tx: UnitOfWorkContext): Promise<PresetSummaryContext> {
  const modules = await tx.modules.list();
  const designs = await tx.studio.listDesigns();
  const templates = await tx.templates.listTemplates();
  const collections = await tx.cms.listCollections();
  const locales = await tx.localization.listLocales();
  const applications = await tx.presets.listApplications();
  const applicationsByKey = new Map<string, PresetApplicationRecord[]>();
  for (const application of applications) {
    const list = applicationsByKey.get(application.presetKey) ?? [];
    list.push(application);
    applicationsByKey.set(application.presetKey, list);
  }
  return {
    installedModules: new Set(modules.map((record) => record.key)),
    defaultLocale: locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? "en",
    designs,
    templates,
    collections,
    applicationsByKey,
  };
}

async function summarizePreset(
  tx: UnitOfWorkContext,
  preset: Preset,
  context: PresetSummaryContext,
): Promise<PresetSummary> {
  const applications = context.applicationsByKey.get(preset.key) ?? [];
  const previousPreset = await previousPresetFromApplications(tx, applications);
  const conflicts = await detectPresetConflicts(tx, preset, previousPreset, applications, context);
  return presetSummarySchema.parse(summaryFields(preset, conflicts, context));
}

export async function listPresetCatalog(tx: UnitOfWorkContext): Promise<{
  readonly presets: readonly PresetSummary[];
  readonly configurations: readonly PresetConfigurationSummary[];
  readonly revisions: readonly PresetConfigurationSummary[];
}> {
  const records = await tx.presets.listPresets();
  const context = await loadSummaryContext(tx);
  const presets: PresetSummary[] = [];
  for (const record of records) {
    const preset = presetToContract(record);
    presets.push(await summarizePreset(tx, preset, context));
  }
  const configurations: PresetConfigurationSummary[] = [];
  for (const definition of PRESET_CONFIGURATIONS) {
    const preset = builtInPresetToContract(definition);
    const materialized = records.some(
      (record) => record.key === definition.key && record.number === definition.number,
    );
    configurations.push(
      presetConfigurationSummarySchema.parse({
        ...(await summarizePreset(tx, preset, context)),
        materialized,
      }),
    );
  }
  const revisions: PresetConfigurationSummary[] = [];
  for (const definition of PRESET_REVISIONS) {
    const preset = builtInPresetToContract(definition);
    const materialized = records.some(
      (record) => record.key === definition.key && record.number === definition.number,
    );
    revisions.push(
      presetConfigurationSummarySchema.parse({
        ...(await summarizePreset(tx, preset, context)),
        materialized,
      }),
    );
  }
  return { presets, configurations, revisions };
}

export async function listPresetSummaries(
  tx: UnitOfWorkContext,
): Promise<readonly PresetSummary[]> {
  return (await listPresetCatalog(tx)).presets;
}

export type PresetResolution =
  | { readonly kind: "found"; readonly preset: Preset; readonly builtIn: boolean }
  | { readonly kind: "version_missing" }
  | { readonly kind: "preset_missing" };

export async function resolvePresetForApply(
  tx: UnitOfWorkContext,
  key: string,
  number: number,
): Promise<PresetResolution> {
  const record = await tx.presets.getPreset(key, number);
  if (record) return { kind: "found", preset: presetToContract(record), builtIn: false };
  const configuration = getBuiltInPresetConfiguration(key, number);
  if (configuration) {
    return { kind: "found", preset: builtInPresetToContract(configuration), builtIn: true };
  }
  const revision = getBuiltInPresetRevision(key, number);
  if (revision) {
    return { kind: "found", preset: builtInPresetToContract(revision), builtIn: true };
  }
  const latest = await tx.presets.getLatestPreset(key);
  if (latest || hasBuiltInPresetConfigurationKey(key) || hasBuiltInPresetRevisionKey(key)) {
    return { kind: "version_missing" };
  }
  return { kind: "preset_missing" };
}

export async function materializeBuiltInPreset(
  tx: UnitOfWorkContext,
  preset: Preset,
  at: number,
): Promise<PresetRecord> {
  const created = await tx.presets.insertPresetIfAbsent({
    key: preset.key,
    number: preset.number,
    title: preset.title,
    description: preset.description,
    modules: preset.modules as unknown as Record<string, unknown>,
    vocabulary: preset.vocabulary,
    templates: preset.templates as unknown as readonly Record<string, unknown>[],
    pages: preset.pages as unknown as readonly Record<string, unknown>[],
    defaults: preset.defaults as unknown as Record<string, unknown>,
    createdAt: at,
  });
  if (!created) throw new Error(`Preset ${preset.key} v${preset.number} could not be stored`);
  return created;
}

async function createBlankPageRevision(
  tx: UnitOfWorkContext,
  input: {
    readonly designId: string;
    readonly baseRevisionId: string | null;
    readonly title: string;
    readonly userId: string;
    readonly at: number;
  },
): Promise<string> {
  const tree = {
    schemaVersion: 1,
    root: {
      id: "root",
      type: "page",
      props: { title: input.title },
      children: [],
    },
  };
  const validation = validateStudioTree(
    tree as unknown as Parameters<typeof validateStudioTree>[0],
  );
  if (!validation.ok) {
    throw new Error(
      `Blank preset page tree failed validation: ${validation.issues[0]?.message ?? "invalid"}`,
    );
  }
  const created = await tx.studio.createRevision({
    designId: input.designId,
    baseRevisionId: input.baseRevisionId,
    schemaVersion: 1,
    tree,
    authorUserId: input.userId,
    issues: [],
    bindings: [],
    at: input.at,
  });
  if (created.status === "design_missing") {
    throw new Error(`Preset page design ${input.designId} disappeared`);
  }
  if (created.status === "conflict") {
    throw new Error(`Preset page design ${input.designId} changed concurrently`);
  }
  return created.revision.id;
}

interface PreservedState {
  readonly appointments: { readonly count: number; readonly digest: string };
  readonly contacts: { readonly count: number; readonly digest: string };
  readonly services: { readonly count: number; readonly digest: string };
  readonly cmsEntries: { readonly count: number; readonly digest: string };
  readonly business: { readonly present: boolean; readonly digest: string };
}

async function capturePreservedState(tx: UnitOfWorkContext): Promise<PreservedState> {
  const bookings = await tx.booking.listAllBookings();
  const contacts = await tx.crm.listContacts();
  const services = await tx.catalog.listServices();
  const business = await tx.business.getBusiness();
  const locations = await tx.business.listLocations();
  const collections = await tx.cms.listCollections();
  const cmsEntries: Record<string, unknown>[] = [];
  for (const collection of [...collections].sort((left, right) =>
    left.key.localeCompare(right.key),
  )) {
    const revisions = await tx.cms.listLatestEntryRevisions(collection.key);
    for (const row of revisions) {
      cmsEntries.push({
        collectionKey: collection.key,
        entryId: row.entry.id,
        revisionId: row.revision.id,
        schemaId: row.revision.schemaId,
        locale: row.revision.locale,
        status: row.revision.status,
        data: row.revision.data,
      });
    }
  }
  const appointmentRows = bookings.map((booking) => ({
    id: booking.id,
    holdId: booking.holdId,
    contactId: booking.contactId,
    serviceId: booking.serviceId,
    locationId: booking.locationId,
    startAt: booking.startAt,
    endAt: booking.endAt,
    occupiedFrom: booking.occupiedFrom,
    occupiedTo: booking.occupiedTo,
    zone: booking.zone,
    status: booking.status,
    seriesId: booking.seriesId,
    identityStatus: booking.identityStatus,
    cancelledAt: booking.cancelledAt,
    completedAt: booking.completedAt,
    revision: booking.revision,
  }));
  const contactRows = contacts.map((contact) => ({
    id: contact.id,
    display: contact.display,
    ownerUserId: contact.ownerUserId,
    state: contact.state,
    mergedIntoId: contact.mergedIntoId,
    fields: contact.fields,
    updatedAt: contact.updatedAt,
    revision: contact.revision,
  }));
  const serviceRows = services.map((service) => ({ ...service }));
  const locationRows = locations
    .map((location) => ({ ...location }))
    .sort((left, right) => left.id.localeCompare(right.id));
  return {
    appointments: { count: appointmentRows.length, digest: sha256(appointmentRows) },
    contacts: { count: contactRows.length, digest: sha256(contactRows) },
    services: { count: serviceRows.length, digest: sha256(serviceRows) },
    cmsEntries: { count: cmsEntries.length, digest: sha256(cmsEntries) },
    business: {
      present: business !== null,
      digest: sha256({
        business: business ? { ...business } : null,
        locations: locationRows,
      }),
    },
  };
}

function preservedContentFromState(state: PreservedState): PresetPreservedContent {
  return {
    appointments: { count: state.appointments.count, unchanged: true },
    contacts: { count: state.contacts.count, unchanged: true },
    services: { count: state.services.count, unchanged: true },
    cmsEntries: { count: state.cmsEntries.count, unchanged: true },
    business: { present: state.business.present, unchanged: true },
  };
}

function effectiveResolution(
  explicit: ConflictResolution | undefined,
  state: ConflictState,
): ConflictResolution {
  if (explicit) return explicit;
  return !state.modified && state.stale ? "replace" : "keep";
}

export type PresetApplyOutcome =
  | {
      readonly status: "missing_module";
      readonly missing: readonly PresetMissingModule[];
    }
  | {
      readonly status: "ok";
      readonly baseline: Record<string, unknown>;
      readonly diff: PresetApplyDiff;
    };

export async function applyPresetToConfig(
  tx: UnitOfWorkContext,
  input: {
    readonly preset: Preset;
    readonly choices?: PresetApplyRequest["choices"];
    readonly runId: string;
    readonly userId: string;
    readonly at: number;
  },
): Promise<PresetApplyOutcome> {
  const modules = await tx.modules.list();
  const moduleByKey = new Map(modules.map((record) => [record.key, record]));
  const missing: PresetMissingModule[] = [];
  for (const [index, key] of input.preset.modules.required.entries()) {
    const record = moduleByKey.get(key);
    if (!record) {
      missing.push({ path: `requires.modules[${index}]`, key });
      continue;
    }
    for (const dependency of record.requires) {
      const dependencyRecord = moduleByKey.get(dependency.key);
      if (!dependencyRecord) {
        missing.push({
          path: `requires.modules[${index}].requires`,
          key: `${dependency.key}@${dependency.version}`,
        });
      } else if (dependency.version !== "*" && dependencyRecord.version !== dependency.version) {
        missing.push({
          path: `requires.modules[${index}].requires`,
          key: `${dependency.key}@${dependency.version}`,
        });
      }
    }
  }
  if (missing.length > 0) return { status: "missing_module", missing };

  const templatesBefore = await tx.templates.listTemplates();
  const designsBefore = await tx.studio.listDesigns();
  const collectionsBefore = await tx.cms.listCollections();
  const brandBefore = await tx.brand.getPublishedRevision();
  const preservedBefore = await capturePreservedState(tx);
  const applications = await tx.presets.listApplications(input.preset.key);
  const previousPreset = await previousPresetFromApplications(tx, applications);
  const templateVersionsBefore: Array<{
    key: string;
    latestVersionId: string | null;
    latestNumber: number | null;
  }> = [];
  for (const template of templatesBefore) {
    const latest = await tx.templates.getLatestVersion(template.id);
    templateVersionsBefore.push({
      key: template.key,
      latestVersionId: latest?.id ?? null,
      latestNumber: latest?.number ?? null,
    });
  }
  const baseline: Record<string, unknown> = {
    modules: modules.map((record) => ({
      key: record.key,
      state: record.activation.state,
      generation: record.activation.generation,
    })),
    templates: templatesBefore.map((record) => record.key),
    templateVersions: templateVersionsBefore,
    designs: designsBefore.map((design) => ({
      id: design.id,
      pageKey: design.pageKey,
      locale: design.locale,
      headRevisionId: design.headRevisionId,
    })),
    collections: collectionsBefore.map((collection) => collection.key),
    collectionSchemas: collectionsBefore.map((collection) => ({
      key: collection.key,
      activeSchemaId: collection.activeSchemaId,
    })),
    brand: {
      revisionId: brandBefore?.id ?? null,
      logoVersionId: brandBefore?.logoVersionId ?? null,
    },
    preserved: preservedBefore,
  };

  const activated: string[] = [];
  const alreadyActive: string[] = [];
  for (const key of input.preset.modules.required) {
    const activation = await tx.modules.getActivation(key);
    if (!activation) {
      throw new Error(`Preset module ${key} activation disappeared`);
    }
    if (activation.state === "active") {
      alreadyActive.push(key);
      continue;
    }
    const outcome = await tx.modules.applyTransition({
      key,
      target: "active",
      expectedGeneration: activation.generation,
      at: input.at,
    });
    if (outcome.status !== "ok") {
      throw new Error(`Preset module activation failed for ${key}: ${outcome.status}`);
    }
    activated.push(key);
  }

  const conflicts: PresetApplyDiff["conflicts"] = [];
  const collectionsResult = {
    created: [] as string[],
    preserved: [] as string[],
    updated: [] as string[],
  };
  for (const definition of input.preset.defaults.collections ?? []) {
    const existing = await tx.cms.getCollection(definition.key);
    const conflictKey = `collection:${definition.key}`;
    if (existing) {
      const [, active] = existing;
      const previousDefinition =
        previousPreset?.defaults.collections?.find((entry) => entry.key === definition.key) ?? null;
      const state = collectionConflictState(definition, previousDefinition, active);
      const resolution = effectiveResolution(input.choices?.conflicts?.[conflictKey], state);
      collectionsResult.preserved.push(definition.key);
      let outcome: ConflictOutcome = resolution === "skip" ? "skipped" : "preserved";
      if (resolution === "replace" && active) {
        const fieldsWithIds = definition.fields.map((field) => {
          const key = String(field.key);
          const type = String(field.type);
          const match = active.fields.find(
            (current) => current.key === key && current.type === type,
          );
          return match ? { ...field, id: match.id } : field;
        });
        const updated = await tx.cms.updateSchema({
          collectionKey: definition.key,
          fields: fieldsWithIds as never,
          at: input.at,
        });
        if (updated.status === "collection_missing") {
          throw new Error(`Preset collection ${definition.key} disappeared`);
        }
        if (updated.status !== "ok") {
          throw new Error(`Preset collection schema update failed: ${updated.status}`);
        }
        if (updated.changed) {
          collectionsResult.updated.push(definition.key);
          outcome = "updated";
        }
      }
      conflicts.push({
        key: conflictKey,
        kind: "collection",
        resolution,
        modified: state.modified,
        stale: state.stale,
        outcome,
      });
      continue;
    }
    const created = await tx.cms.createCollection({
      key: definition.key,
      fields: definition.fields as never,
      at: input.at,
    });
    if (!created) throw new Error(`Preset collection ${definition.key} could not be created`);
    collectionsResult.created.push(definition.key);
  }

  const templatesResult = {
    created: [] as string[],
    preserved: [] as string[],
    replaced: [] as string[],
    skipped: [] as string[],
  };
  const templateEntries = new Map<
    string,
    {
      template: TemplateRecord;
      version: TemplateVersionRecord;
    }
  >();
  for (const definition of input.preset.templates) {
    const existing = await tx.templates.getTemplateByKey(definition.key);
    const conflictKey = `template:${definition.key}`;
    if (existing) {
      const latest = await tx.templates.getLatestVersion(existing.id);
      if (!latest) throw new Error(`Preset template ${definition.key} has no version`);
      const previousDefinition =
        previousPreset?.templates.find((entry) => entry.key === definition.key) ?? null;
      const state = templateConflictState(definition, previousDefinition, latest);
      const resolution = effectiveResolution(input.choices?.conflicts?.[conflictKey], state);
      let outcome: ConflictOutcome = resolution === "skip" ? "skipped" : "preserved";
      if (resolution === "skip") {
        templatesResult.skipped.push(definition.key);
        templateEntries.set(definition.key, { template: existing, version: latest });
      } else if (resolution === "replace" && state.stale) {
        const createdVersion = await tx.templates.createVersion({
          templateId: existing.id,
          content: definition.content as unknown as Record<string, unknown>,
          requires: definition.requires as unknown as Record<string, unknown>,
          rights: definition.rights,
          createdByUserId: input.userId,
          at: input.at,
        });
        if (createdVersion.status !== "ok") throw new Error("Preset template version failed");
        templatesResult.replaced.push(definition.key);
        templateEntries.set(definition.key, {
          template: existing,
          version: createdVersion.version,
        });
        outcome = "updated";
      } else {
        templatesResult.preserved.push(definition.key);
        templateEntries.set(definition.key, { template: existing, version: latest });
      }
      conflicts.push({
        key: conflictKey,
        kind: "template",
        resolution,
        modified: state.modified,
        stale: state.stale,
        outcome,
      });
      continue;
    }
    if (input.choices?.conflicts?.[conflictKey] === "skip") {
      templatesResult.skipped.push(definition.key);
      continue;
    }
    const created = await tx.templates.createTemplate({
      key: definition.key,
      kind: "section",
      title: definition.title,
      purpose: definition.purpose,
      industry: definition.industry,
      ownerUserId: null,
      content: definition.content as unknown as Record<string, unknown>,
      requires: definition.requires as unknown as Record<string, unknown>,
      rights: definition.rights,
      createdByUserId: input.userId,
      at: input.at,
    });
    if (created.status !== "ok") {
      throw new Error(`Preset template ${definition.key} could not be created`);
    }
    templatesResult.created.push(definition.key);
    templateEntries.set(definition.key, {
      template: created.template,
      version: created.version,
    });
  }

  const locales = await tx.localization.listLocales();
  const defaultLocale = locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? "en";
  const pagesResult: PresetApplyDiff["pages"] = [];
  for (const definition of input.preset.pages) {
    const currentDesigns = await tx.studio.listDesigns();
    const existing = currentDesigns.find(
      (design) => design.pageKey === definition.pageKey && design.locale === defaultLocale,
    );
    const conflictKey = `page:${definition.pageKey}`;
    if (existing) {
      const state = pageConflictState(
        input.preset,
        previousPreset,
        definition,
        existing,
        applications,
      );
      const resolution = effectiveResolution(input.choices?.conflicts?.[conflictKey], state);
      if (resolution === "replace") {
        const revisionIds: string[] = [];
        if (definition.templateKeys.length === 0) {
          revisionIds.push(
            await createBlankPageRevision(tx, {
              designId: existing.id,
              baseRevisionId: existing.headRevisionId,
              title: definition.title,
              userId: input.userId,
              at: input.at,
            }),
          );
        }
        let firstTemplate = true;
        for (const templateKey of definition.templateKeys) {
          const entry = templateEntries.get(templateKey);
          if (!entry?.template || !entry.version) continue;
          const applyRunId = `${input.runId}:page:${definition.pageKey}:${templateKey}:replace`;
          const outcome = await applyTemplateInstantiation(tx, {
            template: entry.template,
            version: entry.version,
            mode: "copy",
            target: existing.id,
            runId: applyRunId,
            userId: input.userId,
            at: input.at,
            resetTree: firstTemplate,
          });
          if (outcome.status !== "ok") {
            throw new Error(`Preset page replace failed: ${outcome.status}`);
          }
          await tx.templates.recordImport({
            runId: applyRunId,
            templateVersionId: entry.version.id,
            targetDesignId: existing.id,
            mode: "copy",
            result: outcome.response as unknown as Record<string, unknown>,
            mappings: outcome.mappings,
            at: input.at,
          });
          revisionIds.push(outcome.revisionId);
          firstTemplate = false;
        }
        pagesResult.push({
          pageKey: definition.pageKey,
          designId: existing.id,
          status: "replaced",
          revisionIds,
          templateKeys: [...definition.templateKeys],
        });
        conflicts.push({
          key: conflictKey,
          kind: "page",
          resolution,
          modified: state.modified,
          stale: state.stale,
          outcome: "updated",
        });
      } else if (resolution === "skip") {
        pagesResult.push({
          pageKey: definition.pageKey,
          designId: existing.id,
          status: "skipped",
          revisionIds: [],
          templateKeys: [...definition.templateKeys],
        });
        conflicts.push({
          key: conflictKey,
          kind: "page",
          resolution,
          modified: state.modified,
          stale: state.stale,
          outcome: "skipped",
        });
      } else {
        pagesResult.push({
          pageKey: definition.pageKey,
          designId: existing.id,
          status: "preserved",
          revisionIds: [],
          templateKeys: [...definition.templateKeys],
        });
        conflicts.push({
          key: conflictKey,
          kind: "page",
          resolution,
          modified: state.modified,
          stale: state.stale,
          outcome: "preserved",
        });
      }
      continue;
    }
    if (input.choices?.conflicts?.[conflictKey] === "skip") {
      pagesResult.push({
        pageKey: definition.pageKey,
        designId: null,
        status: "skipped",
        revisionIds: [],
        templateKeys: [...definition.templateKeys],
      });
      continue;
    }
    const designResult = await tx.studio.getOrCreateDesign({
      pageKey: definition.pageKey,
      locale: defaultLocale,
      at: input.at,
    });
    const revisionIds: string[] = [];
    if (definition.templateKeys.length === 0) {
      revisionIds.push(
        await createBlankPageRevision(tx, {
          designId: designResult.design.id,
          baseRevisionId: designResult.design.headRevisionId,
          title: definition.title,
          userId: input.userId,
          at: input.at,
        }),
      );
    }
    for (const templateKey of definition.templateKeys) {
      const entry = templateEntries.get(templateKey);
      if (!entry?.template || !entry.version) continue;
      const applyRunId = `${input.runId}:page:${definition.pageKey}:${templateKey}`;
      const outcome = await applyTemplateInstantiation(tx, {
        template: entry.template,
        version: entry.version,
        mode: "copy",
        target: designResult.design.id,
        runId: applyRunId,
        userId: input.userId,
        at: input.at,
      });
      if (outcome.status !== "ok") {
        throw new Error(
          `Preset page apply failed for ${definition.pageKey}/${templateKey}: ${outcome.status}`,
        );
      }
      await tx.templates.recordImport({
        runId: applyRunId,
        templateVersionId: entry.version.id,
        targetDesignId: designResult.design.id,
        mode: "copy",
        result: outcome.response as unknown as Record<string, unknown>,
        mappings: outcome.mappings,
        at: input.at,
      });
      revisionIds.push(outcome.revisionId);
    }
    pagesResult.push({
      pageKey: definition.pageKey,
      designId: designResult.design.id,
      status: "created",
      revisionIds,
      templateKeys: [...definition.templateKeys],
    });
  }

  const brandAfter = await tx.brand.getPublishedRevision();
  if (
    (brandAfter?.id ?? null) !== (brandBefore?.id ?? null) ||
    (brandAfter?.logoVersionId ?? null) !== (brandBefore?.logoVersionId ?? null)
  ) {
    throw new Error("Preset application changed the published brand");
  }
  const preservedAfter = await capturePreservedState(tx);
  if (canonicalPresetValue(preservedBefore) !== canonicalPresetValue(preservedAfter)) {
    throw new Error("Preset application changed preserved business records");
  }
  const diff = presetApplyDiffSchema.parse({
    presetKey: input.preset.key,
    version: input.preset.number,
    modules: { activated, alreadyActive },
    collections: collectionsResult,
    templates: templatesResult,
    pages: pagesResult,
    conflicts,
    booking: input.preset.defaults.booking,
    vocabulary: input.preset.vocabulary,
    brandPreserved: {
      revisionId: brandAfter?.id ?? null,
      logoVersionId: brandAfter?.logoVersionId ?? null,
    },
    preserved: preservedContentFromState(preservedAfter),
  });
  return { status: "ok", baseline, diff };
}
