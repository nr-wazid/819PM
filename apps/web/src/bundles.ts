import {
  type BundleDocument,
  type BundleImportReport,
  type BundleKind,
  bundleDocumentSchema,
  cmsFieldSchema,
  type SiteManifest,
  siteManifestSchema,
  templateContentSchema,
  templateRequiresSchema,
} from "@sbp/contracts";
import {
  type CmsFieldDefinition,
  collectTemplateAssetVersionIds,
  deriveCmsFields,
  mediaContentTypeExtension,
  newId,
  type ObjectStorage,
  sha256HexBytes,
} from "@sbp/core";
import type { CmsSchemaFieldRecord, UnitOfWorkContext } from "@sbp/database";
import { digestManifest, sortManifest } from "./site-build";

export class BundleError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "BundleError";
    this.code = code;
  }
}

const MAX_BUNDLE_COLLECTIONS = 100;
const MAX_BUNDLE_ENTRIES = 2000;
const MAX_BUNDLE_TEMPLATES = 100;
const MAX_BUNDLE_ASSETS = 500;
const MAX_BUNDLE_BLOBS = 2000;
const MAX_BLOB_BYTES = 32 * 1024 * 1024;

function invalid(message: string): never {
  throw new BundleError("BUNDLE_INVALID", message);
}
function missing(message: string): never {
  throw new BundleError("BUNDLE_MISSING_DEPENDENCY", message);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    invalid(`${path} must be an object.`);
  }
  return value as Record<string, unknown>;
}
function array(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) invalid(`${path} must be an array.`);
  return value;
}
function text(value: unknown, path: string, maxLength = 500): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    invalid(`${path} must be a non-empty string.`);
  }
  return value;
}
function optionalText(value: unknown, path: string): string | null {
  if (value === null || value === undefined) return null;
  return text(value, path);
}
function num(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) invalid(`${path} must be a number.`);
  return value;
}
function optionalNumber(value: unknown, path: string): number | null {
  if (value === null || value === undefined) return null;
  return num(value, path);
}
function bool(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") invalid(`${path} must be a boolean.`);
  return value;
}
function stringArray(value: unknown, path: string): string[] {
  return array(value, path).map((entry, index) => text(entry, `${path}[${index}]`));
}
function toCoreField(field: CmsSchemaFieldRecord): CmsFieldDefinition {
  return {
    id: field.id,
    key: field.key,
    label: field.label,
    type: field.type,
    required: field.required,
    unique: field.unique,
    ...(field.options ? { options: field.options } : {}),
    ...(field.subfields
      ? {
          subfields: field.subfields.map((subfield) => ({
            key: subfield.key,
            label: subfield.label,
            type: subfield.type,
            required: subfield.required,
            ...(subfield.options ? { options: subfield.options } : {}),
            ...(subfield.min !== undefined ? { min: subfield.min } : {}),
            ...(subfield.max !== undefined ? { max: subfield.max } : {}),
          })),
        }
      : {}),
    ...(field.targetCollection ? { targetCollection: field.targetCollection } : {}),
    ...(field.multiple !== undefined ? { multiple: field.multiple } : {}),
    ...(field.formula ? { formula: field.formula } : {}),
    ...(field.readAbility ? { readAbility: field.readAbility } : {}),
    ...(field.writeAbility ? { writeAbility: field.writeAbility } : {}),
    ...(field.min !== undefined ? { min: field.min } : {}),
    ...(field.max !== undefined ? { max: field.max } : {}),
  };
}

function collectDataMediaVersionIds(
  fields: readonly CmsSchemaFieldRecord[],
  data: Readonly<Record<string, unknown>>,
  out: Set<string>,
): void {
  for (const field of fields) {
    const value = data[field.id];
    if (value === undefined) continue;
    if (field.type === "media" && typeof value === "string") {
      out.add(value);
    } else if (field.type === "repeater" && Array.isArray(value)) {
      for (const rawItem of value) {
        if (rawItem === null || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
        const item = rawItem as Record<string, unknown>;
        for (const subfield of field.subfields ?? []) {
          const subValue = item[subfield.key];
          if (subfield.type === "media" && typeof subValue === "string") out.add(subValue);
        }
      }
    }
  }
}

function remapCmsValue(
  field: CmsSchemaFieldRecord,
  value: unknown,
  assetVersionIds: ReadonlyMap<string, string>,
  entryIds: ReadonlyMap<string, string>,
): unknown {
  if (field.type === "media") {
    if (typeof value !== "string") return value;
    const mapped = assetVersionIds.get(value);
    if (!mapped) missing(`Asset version ${value} referenced by field ${field.key} is missing.`);
    return mapped;
  }
  if (field.type === "relation") {
    if (field.multiple) {
      if (!Array.isArray(value)) return value;
      return value.map((entry) => {
        if (typeof entry !== "string") return entry;
        const mapped = entryIds.get(entry);
        if (!mapped) missing(`Related entry ${entry} for field ${field.key} is missing.`);
        return mapped;
      });
    }
    if (typeof value !== "string") return value;
    const mapped = entryIds.get(value);
    if (!mapped) missing(`Related entry ${value} for field ${field.key} is missing.`);
    return mapped;
  }
  if (field.type === "repeater" && Array.isArray(value)) {
    const subfields = field.subfields ?? [];
    return value.map((rawItem) => {
      if (rawItem === null || typeof rawItem !== "object" || Array.isArray(rawItem)) {
        return rawItem;
      }
      const item = rawItem as Record<string, unknown>;
      const next: Record<string, unknown> = { ...item };
      for (const subfield of subfields) {
        if (subfield.type !== "media" || typeof item[subfield.key] !== "string") continue;
        const old = item[subfield.key] as string;
        const mapped = assetVersionIds.get(old);
        if (!mapped) {
          missing(`Media asset ${old} in repeater field ${field.key}.${subfield.key} is missing.`);
        }
        next[subfield.key] = mapped;
      }
      return next;
    });
  }
  return value;
}

interface RemapContext {
  readonly assetVersionIds: ReadonlyMap<string, string>;
  readonly assetIds?: ReadonlyMap<string, string>;
  readonly fieldIds: ReadonlyMap<string, ReadonlyMap<string, string>>;
  readonly templateIds?: ReadonlyMap<string, string>;
  readonly templateVersionIds?: ReadonlyMap<string, string>;
}

function remapBindings(value: unknown, ctx: RemapContext, path: string): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((raw, index) => {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return raw;
    const binding = raw as Record<string, unknown>;
    if (typeof binding.sourceKey !== "string" || typeof binding.fieldId !== "string") {
      invalid(`${path}[${index}] binding requires sourceKey and fieldId.`);
    }
    const fields = ctx.fieldIds.get(binding.sourceKey);
    if (!fields) missing(`Collection ${binding.sourceKey} for binding is missing.`);
    const mappedField = fields.get(binding.fieldId);
    if (!mappedField) {
      missing(`Field ${binding.fieldId} in collection ${binding.sourceKey} is missing.`);
    }
    return { ...binding, fieldId: mappedField };
  });
}

function remapTreeValue(value: unknown, ctx: RemapContext, path = "tree"): unknown {
  if (Array.isArray(value)) {
    return value.map((entry, index) => remapTreeValue(entry, ctx, `${path}[${index}]`));
  }
  if (value === null || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(source)) {
    if (key === "assetVersionId" && typeof entry === "string") {
      const mapped = ctx.assetVersionIds.get(entry);
      if (!mapped) missing(`Asset version ${entry} at ${path}.${key} is missing.`);
      result[key] = mapped;
      continue;
    }
    if (key === "bindings" && Array.isArray(entry)) {
      result[key] = remapBindings(entry, ctx, `${path}.bindings`);
      continue;
    }
    if (
      key === "templateLink" &&
      entry !== null &&
      typeof entry === "object" &&
      !Array.isArray(entry)
    ) {
      const link = { ...(entry as Record<string, unknown>) };
      if (typeof link.templateId === "string" && ctx.templateIds) {
        const mappedTemplate = ctx.templateIds.get(link.templateId);
        if (!mappedTemplate)
          missing(`Template ${link.templateId} referenced by templateLink is missing.`);
        link.templateId = mappedTemplate;
      }
      if (typeof link.templateVersionId === "string" && ctx.templateVersionIds) {
        const mappedVersion = ctx.templateVersionIds.get(link.templateVersionId);
        if (!mappedVersion) {
          missing(
            `Template version ${link.templateVersionId} referenced by templateLink is missing.`,
          );
        }
        link.templateVersionId = mappedVersion;
      }
      result[key] = link;
      continue;
    }
    result[key] = remapTreeValue(entry, ctx, `${path}.${key}`);
  }
  return result;
}

function remapBrandSnapshot(
  value: unknown,
  ctx: RemapContext,
  oldBrandRevisionId: string | null,
  newBrandRevisionId: string | null,
): unknown {
  if (value === null || value === undefined) return null;
  const brand = record(value, "manifest.brand");
  const remapAssetRefs = (entry: unknown, path: string): unknown => {
    if (Array.isArray(entry)) {
      return entry.map((child, index) => remapAssetRefs(child, `${path}[${index}]`));
    }
    if (entry === null || typeof entry !== "object") return entry;
    const recordValue = entry as Record<string, unknown>;
    const mapped: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(recordValue)) {
      if (key === "assetVersionId" && typeof child === "string") {
        const next = ctx.assetVersionIds.get(child);
        if (!next) missing(`Brand asset version ${child} is missing.`);
        mapped[key] = next;
      } else if (key === "assetId" && typeof child === "string") {
        const next = ctx.assetIds?.get(child);
        if (!next) missing(`Brand asset ${child} is missing.`);
        mapped[key] = next;
      } else if (key === "versionId" && typeof child === "string" && path === "brand.logo") {
        const next = ctx.assetVersionIds.get(child);
        if (!next) missing(`Brand logo version ${child} is missing.`);
        mapped[key] = next;
      } else {
        mapped[key] = remapAssetRefs(child, `${path}.${key}`);
      }
    }
    return mapped;
  };
  const mapped = remapAssetRefs(brand, "brand") as Record<string, unknown>;
  if (
    mapped.revision !== null &&
    typeof mapped.revision === "object" &&
    !Array.isArray(mapped.revision)
  ) {
    const revision = { ...(mapped.revision as Record<string, unknown>) };
    if (newBrandRevisionId) {
      revision.id = newBrandRevisionId;
      revision.parentId = null;
      revision.state = "published";
      revision.revision = 1;
      if (typeof revision.logoVersionId === "string") {
        const nextLogo = ctx.assetVersionIds.get(revision.logoVersionId);
        if (!nextLogo) missing(`Brand snapshot logo ${revision.logoVersionId} is missing.`);
        revision.logoVersionId = nextLogo;
      }
    } else if (oldBrandRevisionId && revision.id === oldBrandRevisionId) {
      missing("Brand snapshot references a missing brand revision.");
    }
    mapped.revision = revision;
  }
  return mapped;
}

export type BundleExportOutcome =
  | {
      readonly status: "ok";
      readonly bundle: BundleDocument;
      readonly counts: BundleCounts;
    }
  | { readonly status: "failed"; readonly code: string; readonly message: string };

export interface BundleCounts {
  readonly assets: number;
  readonly assetVersions: number;
  readonly blobs: number;
  readonly variants: number;
  readonly templates: number;
  readonly templateVersions: number;
  readonly collections: number;
  readonly entries: number;
  readonly entryRevisions: number;
  readonly designs: number;
  readonly designRevisions: number;
  readonly menus: number;
  readonly menuRevisions: number;
  readonly fonts: number;
  readonly icons: number;
  readonly translationSources: number;
  readonly translations: number;
  readonly localPaths: number;
}

const EMPTY_COUNTS: BundleCounts = {
  assets: 0,
  assetVersions: 0,
  blobs: 0,
  variants: 0,
  templates: 0,
  templateVersions: 0,
  collections: 0,
  entries: 0,
  entryRevisions: 0,
  designs: 0,
  designRevisions: 0,
  menus: 0,
  menuRevisions: 0,
  fonts: 0,
  icons: 0,
  translationSources: 0,
  translations: 0,
  localPaths: 0,
};

function remapBrandTokensForImport(
  tokens: Readonly<Record<string, unknown>>,
  assetVersionIds: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const visit = (value: unknown, path: string): unknown => {
    if (Array.isArray(value)) return value.map((entry, index) => visit(entry, `${path}[${index}]`));
    if (value === null || typeof value !== "object") return value;
    const mapped: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (key === "assetVersionId" && typeof entry === "string") {
        mapped[key] = assetVersionIds.get(entry) ?? entry;
      } else {
        mapped[key] = visit(entry, `${path}.${key}`);
      }
    }
    return mapped;
  };
  return visit(tokens, "brand.tokens") as Record<string, unknown>;
}

export async function exportBundle(
  tx: UnitOfWorkContext,
  input: {
    readonly kind: BundleKind;
    readonly storage: ObjectStorage;
    readonly canReadCmsField: (field: CmsSchemaFieldRecord) => boolean;
    readonly at: number;
  },
): Promise<BundleExportOutcome> {
  try {
    // Templates and versions.
    const templateRecords = await tx.templates.listTemplates();
    const bundleTemplates: Record<string, unknown>[] = [];
    const templateAssetIds = new Set<string>();
    let templateVersionCount = 0;
    for (const template of templateRecords) {
      const versions = await tx.templates.listVersions(template.id);
      const bundleVersions: Record<string, unknown>[] = [];
      for (const version of versions) {
        const content = record(version.content, "template.content");
        const requires = record(version.requires, "template.requires");
        const validatedContent = templateContentSchema.parse(content);
        const validatedRequires = templateRequiresSchema.parse(requires);
        for (const assetEntry of validatedRequires.assets ?? []) {
          templateAssetIds.add(assetEntry.assetVersionId);
        }
        for (const assetId of collectTemplateAssetVersionIds(validatedContent.node)) {
          templateAssetIds.add(assetId);
        }
        bundleVersions.push({
          id: version.id,
          number: version.number,
          content: validatedContent,
          requires: validatedRequires,
          rights: version.rights,
          createdAt: version.createdAt,
        });
        templateVersionCount += 1;
      }
      bundleTemplates.push({
        id: template.id,
        key: template.key,
        kind: template.kind,
        title: template.title,
        purpose: template.purpose,
        industry: template.industry,
        createdAt: template.createdAt,
        updatedAt: template.updatedAt,
        versions: bundleVersions,
      });
    }

    // Collections, schemas and readable latest entry revisions.
    const collectionRecords = (await tx.cms.listCollections()).slice(0, MAX_BUNDLE_COLLECTIONS);
    const bundleCollections: Record<string, unknown>[] = [];
    const dataAssetIds = new Set<string>();
    let entryCount = 0;
    let revisionCount = 0;
    for (const collection of collectionRecords) {
      const loaded = await tx.cms.getCollection(collection.key);
      if (!loaded || !loaded[1]) missing(`Collection ${collection.key} has no active schema.`);
      const schema = loaded[1];
      const latest = await tx.cms.listLatestEntryRevisions(collection.key);
      const byEntry = new Map<string, Record<string, unknown>[]>();
      for (const row of latest.slice(0, MAX_BUNDLE_ENTRIES)) {
        const coreFields = schema.fields.map(toCoreField);
        const derived = deriveCmsFields(coreFields, row.revision.data, {
          readable: (field) => {
            const recordField = schema.fields.find((entry) => entry.id === field.id);
            return recordField ? input.canReadCmsField(recordField) : false;
          },
        });
        const data: Record<string, unknown> = {};
        for (const field of schema.fields) {
          if (field.type === "computed") continue;
          if (!input.canReadCmsField(field)) continue;
          if (derived[field.id] !== undefined) data[field.id] = derived[field.id];
        }
        collectDataMediaVersionIds(schema.fields, data, dataAssetIds);
        const revisions = byEntry.get(row.entry.id) ?? [];
        revisions.push({
          locale: row.revision.locale,
          data,
          status: row.revision.status,
        });
        byEntry.set(row.entry.id, revisions);
        revisionCount += 1;
      }
      const entries: Record<string, unknown>[] = [];
      for (const [entryId, revisions] of byEntry.entries()) {
        entries.push({ id: entryId, revisions });
        entryCount += 1;
      }
      bundleCollections.push({
        key: collection.key,
        schema: {
          number: schema.number,
          fields: schema.fields.map((field) => ({
            id: field.id,
            key: field.key,
            label: field.label,
            type: field.type,
            required: field.required,
            unique: field.unique,
            ...(field.options ? { options: [...field.options] } : {}),
            ...(field.subfields
              ? {
                  subfields: field.subfields.map((subfield) => ({
                    key: subfield.key,
                    label: subfield.label,
                    type: subfield.type,
                    required: subfield.required,
                    ...(subfield.options ? { options: [...subfield.options] } : {}),
                    ...(subfield.min !== undefined ? { min: subfield.min } : {}),
                    ...(subfield.max !== undefined ? { max: subfield.max } : {}),
                  })),
                }
              : {}),
            ...(field.targetCollection ? { targetCollection: field.targetCollection } : {}),
            ...(field.multiple !== undefined ? { multiple: field.multiple } : {}),
            ...(field.formula ? { formula: field.formula } : {}),
            ...(field.readAbility ? { readAbility: field.readAbility } : {}),
            ...(field.writeAbility ? { writeAbility: field.writeAbility } : {}),
            ...(field.min !== undefined ? { min: field.min } : {}),
            ...(field.max !== undefined ? { max: field.max } : {}),
          })),
        },
        entries,
      });
    }

    // Brand (website only) and site manifest data.
    const assetIds = new Set<string>([...templateAssetIds, ...dataAssetIds]);
    let brandBundle: Record<string, unknown> | null = null;
    let siteBundle: Record<string, unknown> | null = null;
    if (input.kind === "website") {
      const publishedBrand = await tx.brand.getPublishedRevision();
      if (publishedBrand) {
        const fonts = await tx.brand.listFontFaces();
        const icons = await tx.brand.listIcons();
        for (const font of fonts) assetIds.add(font.assetVersionId);
        for (const icon of icons) assetIds.add(icon.assetVersionId);
        if (publishedBrand.logoVersionId) assetIds.add(publishedBrand.logoVersionId);
        brandBundle = {
          id: publishedBrand.id,
          tokens: publishedBrand.tokens,
          logoVersionId: publishedBrand.logoVersionId,
          fonts: fonts.map((font) => ({
            family: font.family,
            weight: font.weight,
            assetVersionId: font.assetVersionId,
            rightsRef: font.rightsRef,
            reviewed: font.reviewed,
          })),
          icons: icons.map((icon) => ({
            key: icon.key,
            assetVersionId: icon.assetVersionId,
          })),
        };
      }
      const live = await tx.site.getLive();
      let manifest: SiteManifest | null = null;
      if (live.releaseId) {
        const release = await tx.site.getRelease(live.releaseId);
        const rawManifest = await tx.site.getReleaseManifest(live.releaseId);
        if (!release || release.state !== "active" || !rawManifest) {
          return {
            status: "failed",
            code: "BUNDLE_EXPORT_FAILED",
            message: "The active live site release has no readable manifest.",
          };
        }
        const parsed = siteManifestSchema.safeParse(rawManifest);
        if (!parsed.success) {
          return {
            status: "failed",
            code: "BUNDLE_EXPORT_FAILED",
            message: "The active live site manifest is invalid.",
          };
        }
        manifest = parsed.data;
      }
      for (const asset of manifest?.assets ?? []) assetIds.add(asset.assetVersionId);
      const manifestBrand = manifest?.brand ?? null;
      if (manifestBrand) {
        if (manifestBrand.logo) assetIds.add(manifestBrand.logo.versionId);
        for (const font of manifestBrand.fonts) assetIds.add(font.assetVersionId);
        for (const icon of manifestBrand.icons) assetIds.add(icon.assetVersionId);
      }
      // Studio released revisions.
      const bundleDesigns: Record<string, unknown>[] = [];
      const designRecords = await tx.studio.listDesigns();
      let designRevisionCount = 0;
      for (const design of designRecords) {
        const revisions = (await tx.studio.listRevisions(design.id)).filter(
          (revision) => revision.status === "released",
        );
        if (revisions.length === 0) continue;
        for (const revision of revisions) {
          for (const assetVersionId of collectTreeAssetIds(revision.tree)) {
            assetIds.add(assetVersionId);
          }
          designRevisionCount += 1;
        }
        bundleDesigns.push({
          pageKey: design.pageKey,
          locale: design.locale,
          revisions: revisions.map((revision) => ({
            id: revision.id,
            schemaVersion: revision.schemaVersion,
            tree: revision.tree,
            releasedAt: revision.releasedAt,
            createdAt: revision.createdAt,
            updatedAt: revision.updatedAt,
          })),
        });
      }
      // Navigation published revisions.
      const bundleMenus: Record<string, unknown>[] = [];
      let menuRevisionCount = 0;
      for (const menu of await tx.navigation.listMenus()) {
        const revisions = (await tx.navigation.listRevisions(menu.id)).filter(
          (revision) => revision.status === "published",
        );
        if (revisions.length === 0) continue;
        const menuRevisions = [];
        for (const revision of revisions) {
          const targets = await tx.navigation.listTargets(revision.id);
          menuRevisions.push({
            id: revision.id,
            layout: revision.layout,
            tree: revision.tree,
            unresolved: revision.unresolved,
            publishedAt: revision.publishedAt,
            targets: targets.map((target) => ({
              nodeId: target.nodeId,
              subject: target.subject,
              kind: target.kind,
              destination: target.destination,
            })),
          });
          menuRevisionCount += 1;
        }
        bundleMenus.push({
          key: menu.key,
          locale: menu.locale,
          revisions: menuRevisions,
        });
      }
      // Site page configs and localization (sources, translations, paths).
      const sitePages = (await tx.site.listPages()).map((page) => ({
        key: page.key,
        access: page.access,
        layoutKey: page.layoutKey,
        passwordHash: page.passwordHash,
      }));
      const locales = await tx.localization.listLocales();
      const sources = await tx.localization.listSources();
      const translations = await tx.localization.listTranslations();
      const paths: Array<{ locale: string; path: string; subject: string }> = [];
      for (const source of sources) {
        for (const locale of locales) {
          const path = await tx.localization.getLocalPathForSubject(source.subject, locale.tag);
          if (path) paths.push({ locale: locale.tag, path: path.path, subject: source.subject });
        }
      }
      siteBundle = {
        manifest,
        pages: sitePages,
        localization: {
          sources: sources.map((source) => ({
            subject: source.subject,
            fields: source.fields,
            requiredFields: source.requiredFields,
          })),
          translations: translations.map((translation) => ({
            subject: translation.subject,
            locale: translation.locale,
            fieldKey: translation.fieldKey,
            value: translation.value,
          })),
          paths,
        },
      };
      siteBundle.designs = bundleDesigns;
      siteBundle.menus = bundleMenus;
      siteBundle.counts = {
        designs: bundleDesigns.length,
        designRevisions: designRevisionCount,
        menus: bundleMenus.length,
        menuRevisions: menuRevisionCount,
        fonts: brandBundle ? (brandBundle.fonts as unknown[]).length : 0,
        icons: brandBundle ? (brandBundle.icons as unknown[]).length : 0,
        translationSources: sources.length,
        translations: translations.length,
        localPaths: paths.length,
      };
    }

    // Pinned media assets and blob bytes.
    const bundleBlobs = new Map<string, Record<string, unknown>>();
    const bundleAssets: Record<string, unknown>[] = [];
    const addBlob = async (
      blobKey: string,
      meta: {
        digest: string;
        visibility: "public" | "restricted";
        size: number;
        contentType: string;
        width: number | null;
        height: number | null;
      },
    ): Promise<void> => {
      if (bundleBlobs.has(blobKey)) return;
      let bytes: Uint8Array;
      try {
        bytes = await input.storage.getObject(blobKey);
      } catch {
        missing(`Source storage object ${blobKey} is missing.`);
      }
      if (bytes.byteLength !== meta.size || sha256HexBytes(bytes) !== meta.digest) {
        return Promise.reject(
          new BundleError(
            "BUNDLE_EXPORT_FAILED",
            `Source storage object ${blobKey} failed checksum verification.`,
          ),
        );
      }
      if (bytes.byteLength > MAX_BLOB_BYTES) {
        return Promise.reject(
          new BundleError("BUNDLE_EXPORT_FAILED", `Source object ${blobKey} exceeds bundle limit.`),
        );
      }
      bundleBlobs.set(blobKey, {
        key: blobKey,
        digest: meta.digest,
        visibility: meta.visibility,
        size: meta.size,
        contentType: meta.contentType,
        width: meta.width,
        height: meta.height,
        bytesBase64: Buffer.from(bytes).toString("base64"),
      });
    };
    let variantCount = 0;
    let assetVersionCount = 0;
    for (const assetVersionId of [...assetIds].sort()) {
      const version = await tx.media.getVersion(assetVersionId);
      if (!version) missing(`Asset version ${assetVersionId} is missing.`);
      const asset = await tx.media.getAsset(version.assetId);
      if (!asset) missing(`Asset ${version.assetId} is missing.`);
      const blob = await tx.media.getBlob(version.blobId);
      if (!blob) missing(`Blob ${version.blobId} is missing.`);
      await addBlob(blob.blobKey, {
        digest: blob.digest,
        visibility: blob.visibility,
        size: blob.size,
        contentType: blob.contentType,
        width: blob.width,
        height: blob.height,
      });
      const variants = await tx.media.listVariants(version.id);
      const bundleVariants = [];
      for (const variant of variants) {
        const variantBlob = await tx.media.getBlob(variant.blobId);
        if (!variantBlob) missing(`Variant blob ${variant.blobId} is missing.`);
        await addBlob(variant.blobKey, {
          digest: variant.digest,
          visibility: variantBlob.visibility,
          size: variant.size,
          contentType: variant.contentType,
          width: variant.width,
          height: variant.height,
        });
        bundleVariants.push({
          recipe: variant.recipe,
          blobKey: variant.blobKey,
          digest: variant.digest,
          size: variant.size,
          contentType: variant.contentType,
          width: variant.width,
          height: variant.height,
        });
        variantCount += 1;
      }
      let existing = bundleAssets.find((entry) => entry.id === asset.id);
      if (!existing) {
        existing = {
          id: asset.id,
          kind: asset.kind,
          title: asset.title,
          alt: asset.alt,
          tags: [...asset.tags],
          visibility: asset.visibility,
          currentVersionId: asset.currentVersionId,
          createdAt: asset.createdAt,
          updatedAt: asset.updatedAt,
          versions: [],
        };
        bundleAssets.push(existing);
      }
      (existing.versions as Record<string, unknown>[]).push({
        id: version.id,
        blobKey: blob.blobKey,
        digest: version.digest,
        focus: version.focus,
        crop: version.crop,
        processing: version.processing,
        createdAt: version.createdAt,
        updatedAt: version.updatedAt,
        variants: bundleVariants,
      });
      assetVersionCount += 1;
    }
    const siteCounts = (siteBundle?.counts as Record<string, number> | undefined) ?? {};
    delete siteBundle?.counts;
    const counts: BundleCounts = {
      ...EMPTY_COUNTS,
      assets: bundleAssets.length,
      assetVersions: assetVersionCount,
      blobs: bundleBlobs.size,
      variants: variantCount,
      templates: bundleTemplates.length,
      templateVersions: templateVersionCount,
      collections: bundleCollections.length,
      entries: entryCount,
      entryRevisions: revisionCount,
      designs: siteCounts.designs ?? 0,
      designRevisions: siteCounts.designRevisions ?? 0,
      menus: siteCounts.menus ?? 0,
      menuRevisions: siteCounts.menuRevisions ?? 0,
      fonts: siteCounts.fonts ?? 0,
      icons: siteCounts.icons ?? 0,
      translationSources: siteCounts.translationSources ?? 0,
      translations: siteCounts.translations ?? 0,
      localPaths: siteCounts.localPaths ?? 0,
    };
    const content: Record<string, unknown> = {
      templates: bundleTemplates,
      collections: bundleCollections,
      assets: bundleAssets,
      blobs: [...bundleBlobs.values()].sort((left, right) =>
        String(left.key).localeCompare(String(right.key)),
      ),
    };
    if (input.kind === "website") {
      content.brand = brandBundle;
      content.site = siteBundle;
    }
    const bundle = bundleDocumentSchema.parse({
      format: "sbp.bundle",
      version: 1,
      kind: input.kind,
      exportedAt: input.at,
      content,
    });
    return { status: "ok", bundle, counts };
  } catch (error) {
    if (error instanceof BundleError) {
      return { status: "failed", code: error.code, message: error.message };
    }
    return {
      status: "failed",
      code: "BUNDLE_EXPORT_FAILED",
      message: error instanceof Error ? error.message : "Bundle export failed.",
    };
  }
}

function collectTreeAssetIds(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const entry of value) collectTreeAssetIds(entry, out);
    return out;
  }
  if (value === null || typeof value !== "object") return out;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === "assetVersionId" && typeof entry === "string") out.add(entry);
    else collectTreeAssetIds(entry, out);
  }
  return out;
}

function extractTreeBindings(tree: unknown): Array<{
  nodeId: string;
  prop: string;
  fieldId: string;
  sourceKey: string;
}> {
  const out: Array<{ nodeId: string; prop: string; fieldId: string; sourceKey: string }> = [];
  const seen = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (value === null || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    if (typeof node.id === "string" && Array.isArray(node.bindings)) {
      for (const raw of node.bindings) {
        if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
        const binding = raw as Record<string, unknown>;
        if (
          typeof binding.prop !== "string" ||
          typeof binding.fieldId !== "string" ||
          typeof binding.sourceKey !== "string"
        ) {
          continue;
        }
        const key = `${node.id}\u0000${binding.prop}\u0000${binding.fieldId}\u0000${binding.sourceKey}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          nodeId: node.id,
          prop: binding.prop,
          fieldId: binding.fieldId,
          sourceKey: binding.sourceKey,
        });
      }
    }
    for (const entry of Object.values(node)) {
      if (entry !== null && typeof entry === "object") visit(entry);
    }
  };
  visit(tree);
  return out;
}

export async function applyBundleImport(
  tx: UnitOfWorkContext,
  input: {
    readonly bundle: BundleDocument;
    readonly storage: ObjectStorage;
    readonly uploadedKeys: string[];
    readonly actorUserId: string;
    readonly actorKey: string;
    readonly traceId: string;
    readonly at: number;
  },
): Promise<BundleImportReport> {
  if (input.bundle.version !== 1) {
    throw new BundleError("BUNDLE_UNSUPPORTED_VERSION", "Only bundle version 1 is supported.");
  }
  const kind = input.bundle.kind;
  const content = input.bundle.content;
  const templateInputs = array(content.templates ?? [], "content.templates");
  const collectionInputs = array(content.collections ?? [], "content.collections");
  const assetInputs = array(content.assets ?? [], "content.assets");
  const blobInputs = array(content.blobs ?? [], "content.blobs");
  if (
    templateInputs.length > MAX_BUNDLE_TEMPLATES ||
    collectionInputs.length > MAX_BUNDLE_COLLECTIONS ||
    assetInputs.length > MAX_BUNDLE_ASSETS ||
    blobInputs.length > MAX_BUNDLE_BLOBS
  ) {
    throw new BundleError("BUNDLE_INVALID", "Bundle exceeds item limits.");
  }

  // Target must be clean before any write.
  const existingTemplates = await tx.templates.listTemplates();
  const existingCollections = await tx.cms.listCollections();
  if (existingTemplates.length > 0 || existingCollections.length > 0) {
    throw new BundleError(
      "BUNDLE_TARGET_NOT_EMPTY",
      "Bundle import requires a clean business without existing templates or collections.",
    );
  }
  if (kind === "website") {
    const live = await tx.site.getLive();
    const brandRevisions = await tx.brand.listRevisions();
    if (
      live.generation !== 0 ||
      live.releaseId !== null ||
      (await tx.site.listReleases()).length > 0 ||
      (await tx.studio.listDesigns()).length > 0 ||
      (await tx.navigation.listMenus()).length > 0 ||
      (await tx.site.listPages()).length > 0 ||
      (await tx.localization.listSources()).length > 0 ||
      brandRevisions.length > 0
    ) {
      throw new BundleError(
        "BUNDLE_TARGET_NOT_EMPTY",
        "Website bundle import requires a clean business with no site, designs, menus or brand history.",
      );
    }
  }

  // Validate and prepare media bytes before uploading anything.
  const entityId = (value: unknown, path: string, seen: Set<string>): string => {
    const id = text(value, path);
    if (seen.has(id)) invalid(`Duplicate id ${id} at ${path}.`);
    seen.add(id);
    return id;
  };
  const blobPlan = new Map<
    string,
    {
      readonly oldKey: string;
      readonly digest: string;
      readonly visibility: "public" | "restricted";
      readonly size: number;
      readonly contentType: string;
      readonly width: number | null;
      readonly height: number | null;
      readonly bytes: Uint8Array;
    }
  >();
  const blobByDigestVisibility = new Map<string, string>();
  for (const [index, rawBlob] of blobInputs.entries()) {
    const blob = record(rawBlob, `content.blobs[${index}]`);
    const oldKey = text(blob.key, `content.blobs[${index}].key`);
    if (blobPlan.has(oldKey)) invalid(`Duplicate blob key ${oldKey}.`);
    const digest = text(blob.digest, `content.blobs[${index}].digest`);
    const visibility = text(blob.visibility, `content.blobs[${index}].visibility`);
    if (visibility !== "public" && visibility !== "restricted") {
      invalid(`content.blobs[${index}].visibility is invalid.`);
    }
    const size = num(blob.size, `content.blobs[${index}].size`);
    const contentType = text(blob.contentType, `content.blobs[${index}].contentType`);
    const bytesBase64 = text(
      blob.bytesBase64,
      `content.blobs[${index}].bytesBase64`,
      MAX_BLOB_BYTES * 2,
    );
    if (bytesBase64.length > MAX_BLOB_BYTES * 2) invalid("Encoded blob exceeds bundle limit.");
    const bytes = new Uint8Array(Buffer.from(bytesBase64, "base64"));
    if (bytes.byteLength !== size || sha256HexBytes(bytes) !== digest) {
      invalid(`Blob ${oldKey} failed size or digest verification.`);
    }
    if (bytes.byteLength > MAX_BLOB_BYTES) invalid(`Blob ${oldKey} exceeds size limit.`);
    blobPlan.set(oldKey, {
      oldKey,
      digest,
      visibility,
      size,
      contentType,
      width: optionalNumber(blob.width, `content.blobs[${index}].width`),
      height: optionalNumber(blob.height, `content.blobs[${index}].height`),
      bytes,
    });
    blobByDigestVisibility.set(`${digest}\u0000${visibility}`, oldKey);
  }

  // Pre-generate fresh identifiers and target storage keys for blobs.
  const blobTargets = new Map<
    string,
    {
      readonly id: string;
      readonly key: string;
      readonly digest: string;
      readonly visibility: "public" | "restricted";
      readonly size: number;
      readonly contentType: string;
      readonly width: number | null;
      readonly height: number | null;
      readonly bytes: Uint8Array;
      readonly createdAt: number;
      readonly updatedAt: number;
    }
  >();
  const blobKeyMap = new Map<string, string>();
  const digestTargets = new Map<string, string>();
  for (const blob of blobPlan.values()) {
    const dedupeKey = `${blob.digest}\u0000${blob.visibility}`;
    const existingTarget = digestTargets.get(dedupeKey);
    if (existingTarget) {
      blobKeyMap.set(blob.oldKey, existingTarget);
      continue;
    }
    const id = newId();
    let ext = "bin";
    try {
      ext = mediaContentTypeExtension(
        blob.contentType as Parameters<typeof mediaContentTypeExtension>[0],
      );
    } catch {
      ext = "bin";
    }
    const key = `media/${blob.visibility}/imported/${id}.${ext}`;
    blobTargets.set(blob.oldKey, {
      ...blob,
      id,
      key,
      createdAt: input.at,
      updatedAt: input.at,
    });
    blobKeyMap.set(blob.oldKey, key);
    digestTargets.set(dedupeKey, key);
  }

  // Upload bytes first; record keys for cleanup on any later failure.
  for (const blob of blobTargets.values()) {
    try {
      const stored = await input.storage.putObject({
        key: blob.key,
        bytes: blob.bytes,
        contentType: blob.contentType,
      });
      input.uploadedKeys.push(stored.key);
    } catch (error) {
      throw new BundleError(
        "BUNDLE_STORAGE_FAILED",
        `Bundle storage upload failed: ${error instanceof Error ? error.message : "unknown error"}`,
      );
    }
  }

  // Assets map old ids -> fresh ids.
  const assetIdMap = new Map<string, string>();
  const assetVersionIdMap = new Map<string, string>();
  const seenAssetIds = new Set<string>();
  const seenVersionIds = new Set<string>();
  const preparedAssetIds: Array<{
    oldId: string;
    newId: string;
    asset: Record<string, unknown>;
    versions: Array<{
      oldId: string;
      newId: string;
      version: Record<string, unknown>;
      blobKey: string;
    }>;
  }> = [];
  for (const [assetIndex, rawAsset] of assetInputs.entries()) {
    const asset = record(rawAsset, `content.assets[${assetIndex}]`);
    const oldId = entityId(asset.id, `content.assets[${assetIndex}].id`, seenAssetIds);
    const oldVersions = array(asset.versions, `content.assets[${assetIndex}].versions`);
    const versions = [];
    for (const [versionIndex, rawVersion] of oldVersions.entries()) {
      const version = record(rawVersion, `content.assets[${assetIndex}].versions[${versionIndex}]`);
      const oldVersionId = entityId(
        version.id,
        `content.assets[${assetIndex}].versions[${versionIndex}].id`,
        seenVersionIds,
      );
      const newVersionId = newId();
      assetVersionIdMap.set(oldVersionId, newVersionId);
      const blobKey = text(
        version.blobKey,
        `content.assets[${assetIndex}].versions[${versionIndex}].blobKey`,
      );
      if (!blobKeyMap.has(blobKey))
        missing(`Asset version ${oldVersionId} blob ${blobKey} is missing.`);
      const variants = array(
        version.variants ?? [],
        `content.assets[${assetIndex}].versions[${versionIndex}].variants`,
      );
      for (const [variantIndex, rawVariant] of variants.entries()) {
        const variant = record(
          rawVariant,
          `content.assets[${assetIndex}].versions[${versionIndex}].variants[${variantIndex}]`,
        );
        const variantBlobKey = text(
          variant.blobKey,
          `content.assets[${assetIndex}].versions[${versionIndex}].variants[${variantIndex}].blobKey`,
        );
        if (!blobKeyMap.has(variantBlobKey)) {
          missing(`Variant blob ${variantBlobKey} is missing.`);
        }
      }
      versions.push({ oldId: oldVersionId, newId: newVersionId, version, blobKey });
    }
    const newIdValue = newId();
    if (versions.length === 0) invalid(`Asset ${oldId} has no versions.`);
    assetIdMap.set(oldId, newIdValue);
    preparedAssetIds.push({ oldId, newId: newIdValue, asset, versions });
  }

  // Collections: validate fields, remap field ids and create schemas.
  const seenCollectionKeys = new Set<string>();
  const fieldIdMaps = new Map<string, Map<string, string>>();
  const collectionPlans: Array<{
    key: string;
    fields: CmsSchemaFieldRecord[];
    entries: unknown[];
  }> = [];
  for (const [collectionIndex, rawCollection] of collectionInputs.entries()) {
    const collection = record(rawCollection, `content.collections[${collectionIndex}]`);
    const key = text(collection.key, `content.collections[${collectionIndex}].key`);
    if (seenCollectionKeys.has(key)) invalid(`Duplicate collection key ${key}.`);
    seenCollectionKeys.add(key);
    if (!/^[a-z][a-z0-9_-]{1,63}$/.test(key)) invalid(`Collection key ${key} is invalid.`);
    const schema = record(collection.schema, `content.collections[${collectionIndex}].schema`);
    const rawFields = array(schema.fields, `content.collections[${collectionIndex}].schema.fields`);
    const fieldMap = new Map<string, string>();
    const fields: CmsSchemaFieldRecord[] = [];
    const seenFieldKeys = new Set<string>();
    for (const [fieldIndex, rawField] of rawFields.entries()) {
      const parsed = cmsFieldSchema.safeParse(rawField);
      if (!parsed.success) {
        invalid(`content.collections[${collectionIndex}].schema.fields[${fieldIndex}] is invalid.`);
      }
      const field = parsed.data;
      if (seenFieldKeys.has(field.key.toLowerCase())) invalid(`Duplicate field key ${field.key}.`);
      seenFieldKeys.add(field.key.toLowerCase());
      const newFieldId = newId();
      fieldMap.set(field.id, newFieldId);
      fields.push({ ...(field as CmsSchemaFieldRecord), id: newFieldId });
    }
    fieldIdMaps.set(key, fieldMap);
    collectionPlans.push({
      key,
      fields,
      entries: array(collection.entries ?? [], `content.collections[${collectionIndex}].entries`),
    });
  }
  if (collectionPlans.length > MAX_BUNDLE_COLLECTIONS) invalid("Too many collections in bundle.");

  // Pre-generate entry ids so relations can be remapped in one pass.
  const entryIdMap = new Map<string, string>();
  const seenEntryIds = new Set<string>();
  const entryPlans: Array<{
    collectionKey: string;
    oldEntryId: string;
    newEntryId: string;
    revisions: Array<{ locale: string; data: Record<string, unknown> }>;
  }> = [];
  for (const collection of collectionPlans) {
    if (collection.entries.length > MAX_BUNDLE_ENTRIES) invalid("Too many entries in bundle.");
    for (const [entryIndex, rawEntry] of collection.entries.entries()) {
      const entry = record(rawEntry, `collection ${collection.key} entries[${entryIndex}]`);
      const oldEntryId = entityId(
        entry.id,
        `collection ${collection.key} entries[${entryIndex}].id`,
        seenEntryIds,
      );
      const newEntryId = newId();
      entryIdMap.set(oldEntryId, newEntryId);
      const revisions = [];
      for (const [revisionIndex, rawRevision] of array(
        entry.revisions ?? [],
        `collection ${collection.key} entries[${entryIndex}].revisions`,
      ).entries()) {
        const revision = record(
          rawRevision,
          `collection ${collection.key} entries[${entryIndex}].revisions[${revisionIndex}]`,
        );
        const locale = text(
          revision.locale,
          `collection ${collection.key} entries[${entryIndex}].revisions[${revisionIndex}].locale`,
        );
        const data = record(
          revision.data ?? {},
          `collection ${collection.key} entries[${entryIndex}].revisions[${revisionIndex}].data`,
        );
        revisions.push({ locale, data });
      }
      entryPlans.push({
        collectionKey: collection.key,
        oldEntryId,
        newEntryId,
        revisions,
      });
    }
  }

  // Create assets (blobs, versions, variants).
  const uploadedBlobRows: Array<{
    id: string;
    digest: string;
    visibility: "public" | "restricted";
    blobKey: string;
    size: number;
    contentType: string;
    width: number | null;
    height: number | null;
    createdAt: number;
    updatedAt: number;
  }> = [...blobTargets.values()].map((blob) => ({
    id: blob.id,
    digest: blob.digest,
    visibility: blob.visibility,
    blobKey: blob.key,
    size: blob.size,
    contentType: blob.contentType,
    width: blob.width,
    height: blob.height,
    createdAt: blob.createdAt,
    updatedAt: blob.updatedAt,
  }));
  for (const planned of preparedAssetIds) {
    const asset = planned.asset;
    const versions = [];
    const variants = [];
    for (const versionPlan of planned.versions) {
      const version = versionPlan.version;
      const oldBlobKey = versionPlan.blobKey;
      const targetBlobKey = blobKeyMap.get(oldBlobKey);
      const targetBlob = [...blobTargets.values()].find((blob) => blob.key === targetBlobKey);
      if (!targetBlob) missing(`Blob ${oldBlobKey} is missing.`);
      versions.push({
        id: versionPlan.newId,
        uploadId: `bundle:${versionPlan.newId}`,
        blobId: targetBlob.id,
        digest: text(version.digest, `asset ${planned.oldId} version digest`),
        focus: record(version.focus ?? {}, "version.focus"),
        crop: record(version.crop ?? {}, "version.crop"),
        processing: record(version.processing ?? {}, "version.processing"),
        createdAt: num(version.createdAt, "version.createdAt"),
        updatedAt: num(version.updatedAt, "version.updatedAt"),
      });
      for (const [variantIndex, rawVariant] of array(
        version.variants ?? [],
        "version.variants",
      ).entries()) {
        const variant = record(rawVariant, `variant[${variantIndex}]`);
        const oldVariantBlobKey = text(variant.blobKey, `variant[${variantIndex}].blobKey`);
        const targetVariantKey = blobKeyMap.get(oldVariantBlobKey);
        const targetVariantBlob = [...blobTargets.values()].find(
          (blob) => blob.key === targetVariantKey,
        );
        if (!targetVariantBlob) missing(`Variant blob ${oldVariantBlobKey} is missing.`);
        variants.push({
          id: newId(),
          versionId: versionPlan.newId,
          recipe: text(variant.recipe, `variant[${variantIndex}].recipe`),
          blobId: targetVariantBlob.id,
          blobKey: targetVariantBlob.key,
          digest: text(variant.digest, `variant[${variantIndex}].digest`),
          size: num(variant.size, `variant[${variantIndex}].size`),
          contentType: text(variant.contentType, `variant[${variantIndex}].contentType`),
          width: optionalNumber(variant.width, `variant[${variantIndex}].width`),
          height: optionalNumber(variant.height, `variant[${variantIndex}].height`),
          createdAt: input.at,
          updatedAt: input.at,
        });
      }
    }
    const rawCurrentVersionId = optionalText(asset.currentVersionId, "asset.currentVersionId");
    const currentVersionId = rawCurrentVersionId
      ? (assetVersionIdMap.get(rawCurrentVersionId) ?? null)
      : null;
    if (rawCurrentVersionId && !currentVersionId)
      missing(`Asset current version ${rawCurrentVersionId} is missing.`);
    await tx.media.importAsset({
      id: planned.newId,
      kind: text(asset.kind, "asset.kind"),
      title: text(asset.title, "asset.title"),
      alt: typeof asset.alt === "string" ? asset.alt : "",
      tags: stringArray(asset.tags ?? [], "asset.tags"),
      visibility: (() => {
        const visibility = text(asset.visibility, "asset.visibility");
        if (visibility !== "public" && visibility !== "restricted")
          invalid("Invalid asset visibility.");
        return visibility;
      })(),
      currentVersionId: currentVersionId ?? versions[0]?.id ?? null,
      createdAt: num(asset.createdAt ?? input.at, "asset.createdAt"),
      updatedAt: num(asset.updatedAt ?? input.at, "asset.updatedAt"),
      blobs: planned === preparedAssetIds[0] ? uploadedBlobRows : [],
      versions,
      variants,
    });
  }

  // Create collections first.
  const collectionSchemas = new Map<string, { id: string; fields: CmsSchemaFieldRecord[] }>();
  for (const plan of collectionPlans) {
    const created = await tx.cms.createCollection({
      key: plan.key,
      fields: plan.fields,
      at: input.at,
    });
    if (!created)
      throw new BundleError("BUNDLE_TARGET_NOT_EMPTY", `Collection ${plan.key} already exists.`);
    collectionSchemas.set(plan.key, { id: created.schema.id, fields: plan.fields });
  }
  // Entry stubs ensure relation targets exist during validation.
  for (const entry of entryPlans) {
    const stub = await tx.cms.createEntryStub({
      id: entry.newEntryId,
      collectionKey: entry.collectionKey,
      at: input.at,
    });
    if (!stub) {
      throw new BundleError("BUNDLE_INVALID", `Entry ${entry.oldEntryId} could not be created.`);
    }
  }
  const _remapCtx: RemapContext = {
    assetVersionIds: assetVersionIdMap,
    fieldIds: fieldIdMaps,
  };
  // Create revisions with remapped field ids, relations and media refs.
  for (const entry of entryPlans) {
    const schemaInfo = collectionSchemas.get(entry.collectionKey);
    if (!schemaInfo) missing(`Collection ${entry.collectionKey} is missing.`);
    for (const revision of entry.revisions) {
      const values: Record<string, unknown> = {};
      for (const [oldFieldId, rawValue] of Object.entries(revision.data)) {
        const newFieldId = fieldIdMaps.get(entry.collectionKey)?.get(oldFieldId);
        if (!newFieldId) {
          missing(`Field ${oldFieldId} in collection ${entry.collectionKey} is missing.`);
        }
        const field = schemaInfo.fields.find((candidate) => candidate.id === newFieldId);
        if (!field) missing(`Field ${oldFieldId} schema mapping is missing.`);
        if (field.type === "computed") continue;
        values[newFieldId] = remapCmsValue(field, rawValue, assetVersionIdMap, entryIdMap);
      }
      const outcome = await tx.cms.createEntryRevision({
        collectionKey: entry.collectionKey,
        entryId: entry.newEntryId,
        schemaId: schemaInfo.id,
        locale: revision.locale,
        values,
        at: input.at,
      });
      if (outcome.status === "unique_conflict") {
        throw new BundleError(
          "BUNDLE_INVALID",
          `Unique value conflict for field ${outcome.fieldKey} in collection ${entry.collectionKey}.`,
        );
      }
      if (outcome.status === "invalid_values") {
        invalid(
          `Bundle entry values are invalid: ${outcome.errors
            .map((error) => `${error.fieldKey}: ${error.message}`)
            .join("; ")}`,
        );
      }
      if (outcome.status !== "ok") {
        throw new BundleError("BUNDLE_INVALID", "Entry revision could not be imported.");
      }
    }
  }

  // Templates: remap field ids and asset versions, keep fresh template/version ids.
  const templateIdMap = new Map<string, string>();
  const templateVersionIdMap = new Map<string, string>();
  const templateRemapCtx: RemapContext = {
    assetVersionIds: assetVersionIdMap,
    fieldIds: fieldIdMaps,
    templateIds: templateIdMap,
    templateVersionIds: templateVersionIdMap,
  };
  const seenTemplateKeys = new Set<string>();
  const importedTemplateIds: string[] = [];
  const importedTemplateVersionIds: string[] = [];
  for (const [templateIndex, rawTemplate] of templateInputs.entries()) {
    const template = record(rawTemplate, `content.templates[${templateIndex}]`);
    const key = text(template.key, `content.templates[${templateIndex}].key`);
    if (seenTemplateKeys.has(key)) invalid(`Duplicate template key ${key}.`);
    seenTemplateKeys.add(key);
    const rawVersions = array(template.versions, `content.templates[${templateIndex}].versions`);
    if (rawVersions.length === 0) invalid(`Template ${key} has no versions.`);
    let currentTemplate: { id: string; versionId: string } | null = null;
    for (const [versionIndex, rawVersion] of rawVersions.entries()) {
      const version = record(
        rawVersion,
        `content.templates[${templateIndex}].versions[${versionIndex}]`,
      );
      const contentParsed = templateContentSchema.safeParse(version.content);
      const requiresParsed = templateRequiresSchema.safeParse(version.requires);
      if (!contentParsed.success || !requiresParsed.success) {
        invalid(`Template ${key} version ${versionIndex + 1} content or requires is invalid.`);
      }
      const rights = text(
        version.rights,
        `content.templates[${templateIndex}].versions[${versionIndex}].rights`,
      );
      const remappedContent = remapTreeValue(contentParsed.data, templateRemapCtx) as {
        schemaVersion: number;
        node: Record<string, unknown>;
      };
      const remappedRequires = remapTreeValue(requiresParsed.data, templateRemapCtx) as Record<
        string,
        unknown
      >;
      if (currentTemplate === null) {
        const created = await tx.templates.createTemplate({
          key,
          kind: "section",
          title: text(template.title, `content.templates[${templateIndex}].title`),
          purpose: typeof template.purpose === "string" ? template.purpose : "general",
          industry: typeof template.industry === "string" ? template.industry : "general",
          ownerUserId: input.actorUserId,
          content: remappedContent as unknown as Record<string, unknown>,
          requires: remappedRequires,
          rights,
          createdByUserId: input.actorUserId,
          at: input.at,
        });
        if (created.status === "key_conflict") {
          throw new BundleError("BUNDLE_TARGET_NOT_EMPTY", `Template ${key} already exists.`);
        }
        currentTemplate = { id: created.template.id, versionId: created.version.id };
        const oldTemplateId = typeof template.id === "string" ? template.id : "";
        if (oldTemplateId) templateIdMap.set(oldTemplateId, created.template.id);
        const oldVersionId = typeof version.id === "string" ? version.id : "";
        if (oldVersionId) templateVersionIdMap.set(oldVersionId, created.version.id);
        importedTemplateIds.push(created.template.id);
        importedTemplateVersionIds.push(created.version.id);
      } else {
        const created = await tx.templates.createVersion({
          templateId: currentTemplate.id,
          content: remappedContent as unknown as Record<string, unknown>,
          requires: remappedRequires,
          rights,
          createdByUserId: input.actorUserId,
          at: input.at,
        });
        if (created.status !== "ok") invalid(`Template ${key} version could not be created.`);
        const oldVersionId = typeof version.id === "string" ? version.id : "";
        if (oldVersionId) templateVersionIdMap.set(oldVersionId, created.version.id);
        currentTemplate.versionId = created.version.id;
        importedTemplateVersionIds.push(created.version.id);
      }
    }
  }

  let brandRevisionId: string | null = null;
  let siteReleaseId: string | null = null;
  const importedDesignIds: string[] = [];
  const importedDesignRevisionIds: string[] = [];
  const importedMenuIds: string[] = [];
  const importedMenuRevisionIds: string[] = [];
  const remapCtxWithTemplates: RemapContext = {
    assetVersionIds: assetVersionIdMap,
    assetIds: assetIdMap,
    fieldIds: fieldIdMaps,
    templateIds: templateIdMap,
    templateVersionIds: templateVersionIdMap,
  };
  if (kind === "website") {
    const brandInput =
      content.brand === null || content.brand === undefined
        ? null
        : record(content.brand, "content.brand");
    const siteInput =
      content.site === null || content.site === undefined
        ? null
        : record(content.site, "content.site");
    let oldBrandRevisionId: string | null = null;
    if (brandInput) {
      oldBrandRevisionId = optionalText(brandInput.id, "content.brand.id");
      for (const [fontIndex, rawFont] of array(
        brandInput.fonts ?? [],
        "content.brand.fonts",
      ).entries()) {
        const font = record(rawFont, `content.brand.fonts[${fontIndex}]`);
        const oldAssetVersionId = text(
          font.assetVersionId,
          `content.brand.fonts[${fontIndex}].assetVersionId`,
        );
        const mappedVersionId = assetVersionIdMap.get(oldAssetVersionId);
        if (!mappedVersionId) missing(`Brand font asset version ${oldAssetVersionId} is missing.`);
        await tx.brand.createFontFace({
          family: text(font.family, `content.brand.fonts[${fontIndex}].family`),
          weight: num(font.weight, `content.brand.fonts[${fontIndex}].weight`),
          assetVersionId: mappedVersionId,
          rightsRef: text(font.rightsRef, `content.brand.fonts[${fontIndex}].rightsRef`),
          reviewed: bool(font.reviewed, `content.brand.fonts[${fontIndex}].reviewed`),
          at: input.at,
        });
      }
      for (const [iconIndex, rawIcon] of array(
        brandInput.icons ?? [],
        "content.brand.icons",
      ).entries()) {
        const icon = record(rawIcon, `content.brand.icons[${iconIndex}]`);
        const oldAssetVersionId = text(
          icon.assetVersionId,
          `content.brand.icons[${iconIndex}].assetVersionId`,
        );
        const mappedVersionId = assetVersionIdMap.get(oldAssetVersionId);
        if (!mappedVersionId) missing(`Brand icon asset version ${oldAssetVersionId} is missing.`);
        await tx.brand.upsertIcon({
          key: text(icon.key, `content.brand.icons[${iconIndex}].key`),
          assetVersionId: mappedVersionId,
          at: input.at,
        });
      }
      const rawLogo = optionalText(brandInput.logoVersionId, "content.brand.logoVersionId");
      let mappedLogo: string | null = null;
      if (rawLogo) {
        mappedLogo = assetVersionIdMap.get(rawLogo) ?? null;
        if (!mappedLogo) missing(`Brand logo asset version ${rawLogo} is missing.`);
      }
      const tokens = record(brandInput.tokens ?? {}, "content.brand.tokens");
      // Validate token shape via brand revision creation later; strip old asset refs if any.
      const createdBrand = await tx.brand.createRevision({
        parentId: null,
        tokens: remapBrandTokensForImport(tokens, assetVersionIdMap),
        logoVersionId: mappedLogo,
        at: input.at,
      });
      if (createdBrand.status !== "ok") {
        throw new BundleError(
          "BUNDLE_INVALID",
          `Brand revision could not be imported: ${createdBrand.status}`,
        );
      }
      const publishedBrand = await tx.brand.publishRevision(createdBrand.revision.id, input.at);
      if (publishedBrand.status !== "ok") invalid("Brand revision could not be published.");
      brandRevisionId = createdBrand.revision.id;
    }

    // Localization before designs/site.
    const localization = record(siteInput?.localization ?? {}, "content.site.localization");
    const sourcePlans = array(localization.sources ?? [], "localization.sources");
    const translationPlans = array(localization.translations ?? [], "localization.translations");
    const pathPlans = array(localization.paths ?? [], "localization.paths");
    const locales = new Set(
      (await tx.localization.listLocales()).filter((l) => l.enabled).map((l) => l.tag),
    );
    const groupedTranslations = new Map<string, Record<string, unknown>>();
    for (const rawTranslation of translationPlans) {
      const tr = record(rawTranslation, "localization.translation");
      const subject = text(tr.subject, "localization.translation.subject");
      const locale = text(tr.locale, "localization.translation.locale");
      if (!locales.has(locale)) missing(`Locale ${locale} is not configured.`);
      const fieldKey = text(tr.fieldKey, "localization.translation.fieldKey");
      const key = `${subject}\u0000${locale}`;
      const fields = groupedTranslations.get(key) ?? {};
      fields[fieldKey] = tr.value;
      groupedTranslations.set(key, fields);
    }
    const pathsBySubjectLocale = new Map<string, string>();
    for (const rawPath of pathPlans) {
      const pathEntry = record(rawPath, "localization.path");
      const subject = text(pathEntry.subject, "localization.path.subject");
      const locale = text(pathEntry.locale, "localization.path.locale");
      if (!locales.has(locale)) missing(`Locale ${locale} is not configured.`);
      pathsBySubjectLocale.set(
        `${subject}\u0000${locale}`,
        text(pathEntry.path, "localization.path.path"),
      );
    }
    const sourceVersions = new Map<string, number>();
    for (const [index, rawSource] of sourcePlans.entries()) {
      const source = record(rawSource, `localization.sources[${index}]`);
      const subject = text(source.subject, `localization.sources[${index}].subject`);
      const saved = await tx.localization.saveSource({
        subject,
        fields: record(source.fields ?? {}, `localization.sources[${index}].fields`),
        requiredFields: stringArray(
          source.requiredFields ?? [],
          `localization.sources[${index}].requiredFields`,
        ),
        at: input.at,
      });
      sourceVersions.set(subject, saved.version);
    }
    const subjectLocales = new Set([
      ...[...groupedTranslations.keys()],
      ...[...pathsBySubjectLocale.keys()],
    ]);
    for (const key of subjectLocales) {
      const [subject, locale] = key.split("\u0000");
      if (!subject || !locale) continue;
      const sourceVersion = sourceVersions.get(subject);
      if (sourceVersion === undefined) missing(`Translation source ${subject} is missing.`);
      const path = pathsBySubjectLocale.get(key);
      const outcome = await tx.localization.saveTranslation({
        subject,
        locale,
        sourceVersion,
        fields: groupedTranslations.get(key) ?? {},
        ...(path ? { path } : {}),
        at: input.at,
      });
      if (outcome.status !== "ok") {
        invalid(`Translation ${subject}/${locale} could not be imported (${outcome.status}).`);
      }
    }

    // Designs and released revisions.
    const designs = array(siteInput?.designs ?? [], "content.site.designs");
    const designRevisionMap = new Map<string, string>();
    for (const [designIndex, rawDesign] of designs.entries()) {
      const design = record(rawDesign, `content.site.designs[${designIndex}]`);
      const pageKey = text(design.pageKey, `content.site.designs[${designIndex}].pageKey`);
      const locale = text(design.locale, `content.site.designs[${designIndex}].locale`);
      if (!locales.has(locale)) missing(`Locale ${locale} is not configured.`);
      const created = await tx.studio.getOrCreateDesign({ pageKey, locale, at: input.at });
      if (!created.created) {
        throw new BundleError(
          "BUNDLE_TARGET_NOT_EMPTY",
          `Design ${pageKey}/${locale} already exists.`,
        );
      }
      importedDesignIds.push(created.design.id);
      let headRevisionId: string | null = created.design.headRevisionId;
      for (const [revisionIndex, rawRevision] of array(
        design.revisions ?? [],
        `content.site.designs[${designIndex}].revisions`,
      ).entries()) {
        const revision = record(
          rawRevision,
          `content.site.designs[${designIndex}].revisions[${revisionIndex}]`,
        );
        const oldRevisionId = text(
          revision.id,
          `content.site.designs[${designIndex}].revisions[${revisionIndex}].id`,
        );
        const remappedTree = remapTreeValue(
          record(revision.tree, "design.tree"),
          remapCtxWithTemplates,
        ) as Record<string, unknown>;
        const bindings = extractTreeBindings(remappedTree);
        const createdRevision = await tx.studio.createRevision({
          designId: created.design.id,
          baseRevisionId: headRevisionId,
          schemaVersion: num(revision.schemaVersion ?? 1, "revision.schemaVersion"),
          tree: remappedTree,
          authorUserId: input.actorUserId,
          issues: [],
          bindings,
          at: input.at,
        });
        if (createdRevision.status !== "ok") {
          invalid(`Design revision could not be imported (${createdRevision.status}).`);
        }
        const releasedRevision = await tx.studio.releaseRevision({
          designId: created.design.id,
          revisionId: createdRevision.revision.id,
          at: input.at,
        });
        if (releasedRevision.status !== "ok") {
          invalid(`Design revision could not be released (${releasedRevision.status}).`);
        }
        headRevisionId = createdRevision.revision.id;
        designRevisionMap.set(oldRevisionId, createdRevision.revision.id);
        importedDesignRevisionIds.push(createdRevision.revision.id);
      }
    }

    // Menus and published revisions.
    const menus = array(siteInput?.menus ?? [], "content.site.menus");
    const menuRevisionMap = new Map<string, string>();
    for (const [menuIndex, rawMenu] of menus.entries()) {
      const menuInput = record(rawMenu, `content.site.menus[${menuIndex}]`);
      const key = text(menuInput.key, `content.site.menus[${menuIndex}].key`);
      const locale = text(menuInput.locale, `content.site.menus[${menuIndex}].locale`);
      if (!locales.has(locale)) missing(`Locale ${locale} is not configured.`);
      const menuResult = await tx.navigation.getOrCreateMenu({ key, locale, at: input.at });
      if (!menuResult.created) {
        throw new BundleError("BUNDLE_TARGET_NOT_EMPTY", `Menu ${key}/${locale} already exists.`);
      }
      importedMenuIds.push(menuResult.menu.id);
      let headRevisionId: string | null = menuResult.menu.headRevisionId;
      for (const [revisionIndex, rawRevision] of array(
        menuInput.revisions ?? [],
        `content.site.menus[${menuIndex}].revisions`,
      ).entries()) {
        const revision = record(
          rawRevision,
          `content.site.menus[${menuIndex}].revisions[${revisionIndex}]`,
        );
        const oldRevisionId = text(
          revision.id,
          `content.site.menus[${menuIndex}].revisions[${revisionIndex}].id`,
        );
        const layoutRaw = text(revision.layout, "menu.layout");
        if (
          layoutRaw !== "bar" &&
          layoutRaw !== "dropdown" &&
          layoutRaw !== "mega" &&
          layoutRaw !== "drawer"
        ) {
          invalid("Menu layout is invalid.");
        }
        const targets = array(revision.targets ?? [], "menu.targets").map((rawTarget, index) => {
          const target = record(rawTarget, `menu.targets[${index}]`);
          const kind = text(target.kind, `menu.targets[${index}].kind`);
          if (kind !== "subject" && kind !== "collection" && kind !== "external") {
            invalid("Menu target kind is invalid.");
          }
          return {
            nodeId: text(target.nodeId, `menu.targets[${index}].nodeId`),
            subject: text(target.subject, `menu.targets[${index}].subject`),
            kind,
            destination: optionalText(target.destination, `menu.targets[${index}].destination`),
          };
        }) as Array<{
          nodeId: string;
          subject: string;
          kind: "subject" | "collection" | "external";
          destination: string | null;
        }>;
        const _unresolved = array(revision.unresolved ?? [], "menu.unresolved").map(
          (raw, index) => {
            const entry = record(raw, `menu.unresolved[${index}]`);
            const code = text(entry.code, "menu.unresolved.code");
            const targetKind = text(entry.targetKind, "menu.unresolved.targetKind");
            if (
              (code !== "missing_target" && code !== "missing_translation") ||
              (targetKind !== "subject" && targetKind !== "collection" && targetKind !== "external")
            ) {
              invalid("Menu unresolved entry is invalid.");
            }
            return {
              nodeId: text(entry.nodeId, "menu.unresolved.nodeId"),
              code,
              targetKind,
              targetKey: text(entry.targetKey, "menu.unresolved.targetKey"),
              message: text(entry.message, "menu.unresolved.message"),
            };
          },
        ) as Array<{
          nodeId: string;
          code: "missing_target" | "missing_translation";
          targetKind: "subject" | "collection" | "external";
          targetKey: string;
          message: string;
        }>;
        const createdRevision = await tx.navigation.createRevision({
          menuId: menuResult.menu.id,
          baseRevisionId: headRevisionId,
          layout: layoutRaw,
          tree: record(revision.tree, "menu.tree"),
          unresolved: [],
          targets,
          at: input.at,
        });
        if (createdRevision.status !== "ok") {
          invalid(`Menu revision could not be imported (${createdRevision.status}).`);
        }
        const published = await tx.navigation.publishRevision({
          menuId: menuResult.menu.id,
          revisionId: createdRevision.revision.id,
          at: input.at,
        });
        if (published.status !== "ok") {
          invalid(`Menu revision could not be published (${published.status}).`);
        }
        headRevisionId = createdRevision.revision.id;
        menuRevisionMap.set(oldRevisionId, createdRevision.revision.id);
        importedMenuRevisionIds.push(createdRevision.revision.id);
      }
    }

    // Site page configs and live release reconstruction.
    for (const [pageIndex, rawPage] of array(
      siteInput?.pages ?? [],
      "content.site.pages",
    ).entries()) {
      const page = record(rawPage, `content.site.pages[${pageIndex}]`);
      const access = text(page.access, "site.page.access");
      if (access !== "public" && access !== "protected" && access !== "password") {
        invalid("Site page access is invalid.");
      }
      const passwordHash = optionalText(page.passwordHash, "site.page.passwordHash");
      await tx.site.upsertPage({
        key: text(page.key, "site.page.key"),
        access,
        layoutKey: text(page.layoutKey, "site.page.layoutKey"),
        passwordHash,
        at: input.at,
      });
    }
    const rawManifest = siteInput?.manifest;
    if (rawManifest !== null && rawManifest !== undefined) {
      const parsedManifest = siteManifestSchema.safeParse(rawManifest);
      if (!parsedManifest.success) invalid("content.site.manifest is invalid.");
      const sourceManifest = parsedManifest.data;
      const bindingCtx = remapCtxWithTemplates;
      // Remap manifest assets via source asset map and blob keys.
      const manifestAssets = sourceManifest.assets.map((asset) => {
        const mappedVersionId = assetVersionIdMap.get(asset.assetVersionId);
        const mappedAssetId = assetIdMap.get(asset.assetId);
        const mappedBlobKey = blobKeyMap.get(asset.blobKey);
        if (!mappedVersionId || !mappedAssetId || !mappedBlobKey) {
          missing(`Manifest asset ${asset.assetVersionId} is missing from imported media.`);
        }
        return {
          assetVersionId: mappedVersionId,
          assetId: mappedAssetId,
          digest: asset.digest,
          blobKey: mappedBlobKey,
          size: asset.size,
          contentType: asset.contentType,
          width: asset.width,
          height: asset.height,
          variants: asset.variants.map((variant) => {
            const mappedVariantBlob = blobKeyMap.get(variant.blobKey);
            if (!mappedVariantBlob) missing(`Manifest variant blob ${variant.blobKey} is missing.`);
            return {
              recipe: variant.recipe,
              blobKey: mappedVariantBlob,
              digest: variant.digest,
              size: variant.size,
              contentType: variant.contentType,
              width: variant.width,
              height: variant.height,
            };
          }),
        };
      });
      const remapDependencyKey = (sourceKey: string): string => {
        const [prefix, ...rest] = sourceKey.split(":");
        if (prefix === "design_revision" && rest[0]) {
          const mapped = designRevisionMap.get(rest[0]);
          if (!mapped) missing(`Manifest design revision ${rest[0]} is missing.`);
          return `design_revision:${mapped}`;
        }
        if (prefix === "asset" && rest[0]) {
          const mapped = assetVersionIdMap.get(rest[0]);
          if (!mapped) missing(`Manifest asset ${rest[0]} is missing.`);
          return `asset:${mapped}`;
        }
        if (prefix === "menu_revision" && rest[0]) {
          const mapped = menuRevisionMap.get(rest[0]);
          if (!mapped) missing(`Manifest menu revision ${rest[0]} is missing.`);
          return `menu_revision:${mapped}`;
        }
        if (prefix === "brand_revision" && rest[0]) {
          if (!brandRevisionId) missing(`Manifest brand revision ${rest[0]} is missing.`);
          return `brand_revision:${brandRevisionId}`;
        }
        if (prefix === "cms_entry" && rest[0]) {
          const mapped = entryIdMap.get(rest[0]);
          if (!mapped) missing(`Manifest CMS entry ${rest[0]} is missing.`);
          return `cms_entry:${mapped}:${rest.slice(1).join(":")}`;
        }
        return sourceKey;
      };
      const remappedManifestRaw = {
        pages: sourceManifest.pages.map((page) => {
          const mappedRevision = designRevisionMap.get(page.designRevisionId);
          if (!mappedRevision)
            missing(`Manifest page revision ${page.designRevisionId} is missing.`);
          const mappedTree = remapTreeValue(page.tree, bindingCtx) as Record<string, unknown>;
          return {
            ...page,
            designRevisionId: mappedRevision,
            tree: mappedTree,
          };
        }),
        menus: sourceManifest.menus.map((menu) => {
          const mappedRevision = menuRevisionMap.get(menu.revisionId);
          if (!mappedRevision) missing(`Manifest menu revision ${menu.revisionId} is missing.`);
          return { ...menu, revisionId: mappedRevision };
        }),
        routes: sourceManifest.routes.map((route) => ({ ...route })),
        assets: manifestAssets,
        dependencies: sourceManifest.dependencies.map((dependency) => ({
          sourceKey: remapDependencyKey(dependency.sourceKey),
          consumer: dependency.consumer,
        })),
        brand: remapBrandSnapshot(
          sourceManifest.brand,
          remapCtxWithTemplates,
          oldBrandRevisionId,
          brandRevisionId,
        ),
      };
      const parsedRemapped = siteManifestSchema.safeParse(remappedManifestRaw);
      if (!parsedRemapped.success) {
        invalid("Remapped site manifest failed validation.");
      }
      const sortedManifest = sortManifest(parsedRemapped.data);
      const digest = digestManifest(sortedManifest);
      const live = await tx.site.getLive();
      const createdRelease = await tx.site.createRelease({
        baseGeneration: live.generation,
        manifest: sortedManifest as unknown as Record<string, unknown>,
        digest,
        effectiveAt: null,
        mode: "active",
        routes: sortedManifest.routes.map((route) => ({
          locale: route.locale,
          path: route.path,
          kind: route.kind,
          targetKey: route.targetKey,
        })),
        dependencies: sortedManifest.dependencies.map((dependency) => ({
          sourceKey: dependency.sourceKey,
          consumer: dependency.consumer,
        })),
        at: input.at,
      });
      if (createdRelease.status !== "ok") {
        throw new BundleError(
          "BUNDLE_TARGET_NOT_EMPTY",
          `Site release could not be created (${createdRelease.status}).`,
        );
      }
      siteReleaseId = createdRelease.release.id;
      await tx.jobs.enqueue({
        kind: "search.reindex",
        dedupeKey: `search.reindex:public:bundle:${siteReleaseId}`,
        dueAt: input.at,
        payload: { audience: "public", reason: "bundle.import" },
        trace: input.traceId,
        now: input.at,
      });
    }
  }

  const counts: BundleImportReport["counts"] = {
    assets: preparedAssetIds.length,
    assetVersions: assetVersionIdMap.size,
    blobs: blobTargets.size,
    variants: preparedAssetIds.reduce(
      (sum, asset) =>
        sum +
        asset.versions.reduce((inner, version) => {
          const rawVariants = version.version.variants;
          return inner + (Array.isArray(rawVariants) ? rawVariants.length : 0);
        }, 0),
      0,
    ),
    templates: importedTemplateIds.length,
    templateVersions: importedTemplateVersionIds.length,
    collections: collectionPlans.length,
    entries: entryPlans.length,
    entryRevisions: entryPlans.reduce((sum, entry) => sum + entry.revisions.length, 0),
    designs: importedDesignIds.length,
    designRevisions: importedDesignRevisionIds.length,
    menus: importedMenuIds.length,
    menuRevisions: importedMenuRevisionIds.length,
    fonts:
      kind === "website" && content.brand
        ? array(record(content.brand, "brand").fonts ?? [], "fonts").length
        : 0,
    icons:
      kind === "website" && content.brand
        ? array(record(content.brand, "brand").icons ?? [], "icons").length
        : 0,
    translationSources:
      kind === "website" && content.site
        ? array(
            record(record(content.site, "site").localization ?? {}, "localization").sources ?? [],
            "sources",
          ).length
        : 0,
    translations:
      kind === "website" && content.site
        ? array(
            record(record(content.site, "site").localization ?? {}, "localization").translations ??
              [],
            "translations",
          ).length
        : 0,
    localPaths:
      kind === "website" && content.site
        ? array(
            record(record(content.site, "site").localization ?? {}, "localization").paths ?? [],
            "paths",
          ).length
        : 0,
  };
  return {
    kind,
    counts,
    mapped: {
      templateIds: importedTemplateIds,
      templateVersionIds: importedTemplateVersionIds,
      collectionKeys: collectionPlans.map((plan) => plan.key),
      entryIds: entryPlans.map((plan) => plan.newEntryId),
      assetIds: [...assetIdMap.values()],
      assetVersionIds: [...assetVersionIdMap.values()],
      designIds: importedDesignIds,
      designRevisionIds: importedDesignRevisionIds,
      menuIds: importedMenuIds,
      menuRevisionIds: importedMenuRevisionIds,
      brandRevisionId,
      siteReleaseId,
    },
  };
}
