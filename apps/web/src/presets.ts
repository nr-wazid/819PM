import {
  type Preset,
  type PresetApplyDiff,
  type PresetApplyRequest,
  type PresetSummary,
  presetApplyDiffSchema,
  presetSchema,
  presetSummarySchema,
} from "@sbp/contracts";
import type { PresetRecord, UnitOfWorkContext } from "@sbp/database";
import { applyTemplateInstantiation } from "./templates";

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

export interface PresetMissingModule {
  readonly path: string;
  readonly key: string;
}

export async function listPresetSummaries(
  tx: UnitOfWorkContext,
): Promise<readonly PresetSummary[]> {
  const records = await tx.presets.listPresets();
  const designs = await tx.studio.listDesigns();
  const templates = await tx.templates.listTemplates();
  const collections = await tx.cms.listCollections();
  const locales = await tx.localization.listLocales();
  const defaultLocale = locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? "en";
  const summaries: PresetSummary[] = [];
  for (const record of records) {
    const preset = presetToContract(record);
    const conflicts: PresetSummary["conflicts"] = [];
    for (const page of preset.pages) {
      if (
        designs.some((design) => design.pageKey === page.pageKey && design.locale === defaultLocale)
      ) {
        conflicts.push({ key: `page:${page.pageKey}`, kind: "page", label: page.title });
      }
    }
    for (const template of preset.templates) {
      if (templates.some((entry) => entry.key === template.key)) {
        conflicts.push({
          key: `template:${template.key}`,
          kind: "template",
          label: template.title,
        });
      }
    }
    for (const collection of preset.defaults.collections ?? []) {
      if (collections.some((entry) => entry.key === collection.key)) {
        conflicts.push({
          key: `collection:${collection.key}`,
          kind: "collection",
          label: collection.key,
        });
      }
    }
    summaries.push(presetSummarySchema.parse({ ...preset, conflicts }));
  }
  return summaries;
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
  const templates = await tx.templates.listTemplates();
  const designs = await tx.studio.listDesigns();
  const collections = await tx.cms.listCollections();
  const brandBefore = await tx.brand.getPublishedRevision();
  const baseline: Record<string, unknown> = {
    modules: modules.map((record) => ({
      key: record.key,
      state: record.activation.state,
      generation: record.activation.generation,
    })),
    templates: templates.map((record) => record.key),
    designs: designs.map((design) => ({
      id: design.id,
      pageKey: design.pageKey,
      locale: design.locale,
      headRevisionId: design.headRevisionId,
    })),
    collections: collections.map((collection) => collection.key),
    brand: {
      revisionId: brandBefore?.id ?? null,
      logoVersionId: brandBefore?.logoVersionId ?? null,
    },
  };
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
  };
  for (const definition of input.preset.defaults.collections ?? []) {
    const existing = await tx.cms.getCollection(definition.key);
    const conflictKey = `collection:${definition.key}`;
    const resolution = input.choices?.conflicts?.[conflictKey] ?? "keep";
    if (existing) {
      conflicts.push({ key: conflictKey, kind: "collection", resolution });
      if (resolution === "replace") {
        const updated = await tx.cms.updateSchema({
          collectionKey: definition.key,
          fields: definition.fields as never,
          at: input.at,
        });
        if (updated.status !== "ok" && updated.status !== "collection_missing") {
          throw new Error(`Preset collection schema update failed: ${updated.status}`);
        }
      }
      collectionsResult.preserved.push(definition.key);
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
      template: Awaited<ReturnType<UnitOfWorkContext["templates"]["getTemplate"]>>;
      version: Awaited<ReturnType<UnitOfWorkContext["templates"]["getLatestVersion"]>>;
    }
  >();
  for (const definition of input.preset.templates) {
    const existing = await tx.templates.getTemplateByKey(definition.key);
    const conflictKey = `template:${definition.key}`;
    if (existing) {
      const resolution = input.choices?.conflicts?.[conflictKey] ?? "keep";
      conflicts.push({ key: conflictKey, kind: "template", resolution });
      if (resolution === "replace") {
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
      } else if (resolution === "skip") {
        templatesResult.skipped.push(definition.key);
        const latest = await tx.templates.getLatestVersion(existing.id);
        if (latest) templateEntries.set(definition.key, { template: existing, version: latest });
      } else {
        templatesResult.preserved.push(definition.key);
        const latest = await tx.templates.getLatestVersion(existing.id);
        if (!latest) throw new Error(`Preset template ${definition.key} has no version`);
        templateEntries.set(definition.key, { template: existing, version: latest });
      }
      continue;
    }
    const resolution = input.choices?.conflicts?.[conflictKey];
    if (resolution === "skip") {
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
      const resolution = input.choices?.conflicts?.[conflictKey] ?? "keep";
      conflicts.push({ key: conflictKey, kind: "page", resolution });
      if (resolution === "replace") {
        const revisionIds: string[] = [];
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
        }
        pagesResult.push({
          pageKey: definition.pageKey,
          designId: existing.id,
          status: "replaced",
          revisionIds,
          templateKeys: [...definition.templateKeys],
        });
      } else if (resolution === "skip") {
        pagesResult.push({
          pageKey: definition.pageKey,
          designId: existing.id,
          status: "skipped",
          revisionIds: [],
          templateKeys: [...definition.templateKeys],
        });
      } else {
        pagesResult.push({
          pageKey: definition.pageKey,
          designId: existing.id,
          status: "preserved",
          revisionIds: [],
          templateKeys: [...definition.templateKeys],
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
  });
  return { status: "ok", baseline, diff };
}
