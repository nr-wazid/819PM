import {
  CMS_FIELD_TYPES,
  type CmsFieldDefinition,
  newId,
  normalizeCmsUniqueValue,
  validateCmsValues,
} from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  CmsBindingCreateOutcome,
  CmsBindingRecord,
  CmsCollectionRecord,
  CmsEntryRecord,
  CmsEntryRevisionOutcome,
  CmsEntryRevisionRecord,
  CmsEntryStatus,
  CmsPublicationBindingRecord,
  CmsPublicationRecord,
  CmsPublicationRemovalRecord,
  CmsRelationRecord,
  CmsSchemaFieldRecord,
  CmsSchemaMigrationApplyOutcome,
  CmsSchemaMigrationRecord,
  CmsSchemaMigrationState,
  CmsSchemaRecord,
  CmsSchemaSubfieldRecord,
  CmsSchemaUpdateOutcome,
  CmsStoredFieldType,
  DatabaseDialect,
} from "./types";

export interface CmsSession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}

export interface CmsFieldInputRecord {
  readonly id?: string;
  readonly key: string;
  readonly label?: string;
  readonly type: CmsStoredFieldType;
  readonly required?: boolean;
  readonly unique?: boolean;
  readonly options?: readonly string[];
  readonly subfields?: readonly {
    readonly key: string;
    readonly label?: string;
    readonly type: CmsSchemaSubfieldRecord["type"];
    readonly required?: boolean;
    readonly options?: readonly string[];
    readonly min?: number;
    readonly max?: number;
  }[];
  readonly targetCollection?: string;
  readonly multiple?: boolean;
  readonly formula?: string;
  readonly readAbility?: string;
  readonly writeAbility?: string;
  readonly min?: number;
  readonly max?: number;
}

function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value))) {
    return Number(value);
  }
  throw new Error(`Expected numeric database value for ${field}`);
}
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}
function mapCollection(row: Record<string, unknown>): CmsCollectionRecord {
  return {
    key: String(row.key),
    activeSchemaId: nullableString(row.active_schema_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapSchema(row: Record<string, unknown>): CmsSchemaRecord {
  const fields = toJson<unknown>(row.fields);
  return {
    id: String(row.id),
    collectionKey: String(row.collection_key),
    number: toNumber(row.number, "number"),
    fields: Array.isArray(fields) ? (fields as CmsSchemaFieldRecord[]) : [],
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapSchemaMigration(row: Record<string, unknown>): CmsSchemaMigrationRecord {
  const fields = toJson<unknown>(row.proposed_fields);
  const report = toJson<unknown>(row.report);
  return {
    id: String(row.id),
    collectionKey: String(row.collection_key),
    fromSchemaId: String(row.from_schema_id),
    proposedFields: Array.isArray(fields) ? (fields as CmsSchemaFieldRecord[]) : [],
    report:
      report !== null && typeof report === "object" && !Array.isArray(report)
        ? (report as Record<string, unknown>)
        : {},
    state: String(row.state) as CmsSchemaMigrationState,
    promotedSchemaId: nullableString(row.promoted_schema_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapEntry(row: Record<string, unknown>): CmsEntryRecord {
  return {
    id: String(row.id),
    collectionKey: String(row.collection_key),
    headRevisionId: nullableString(row.head_revision_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapEntryRevision(row: Record<string, unknown>): CmsEntryRevisionRecord {
  return {
    id: String(row.id),
    entryId: String(row.entry_id),
    schemaId: String(row.schema_id),
    locale: String(row.locale),
    data: toJson<Record<string, unknown>>(row.data),
    status: String(row.status) as CmsEntryStatus,
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapBinding(row: Record<string, unknown>): CmsBindingRecord {
  return {
    id: String(row.id),
    collectionKey: String(row.collection_key),
    fieldId: String(row.field_id),
    consumer: String(row.consumer),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapPublication(row: Record<string, unknown>): CmsPublicationRecord {
  return {
    id: String(row.id),
    collectionKey: String(row.collection_key),
    entryId: String(row.entry_id),
    revisionId: String(row.revision_id),
    locale: String(row.locale),
    templatePageKey: String(row.template_page_key),
    pageKey: String(row.page_key),
    slug: String(row.slug),
    path: String(row.path),
    state: String(row.state) as CmsPublicationRecord["state"],
    expiresAt:
      row.expires_at === null || row.expires_at === undefined
        ? null
        : toNumber(row.expires_at, "expires_at"),
    publishedAt: toNumber(row.published_at, "published_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapPublicationBinding(row: Record<string, unknown>): CmsPublicationBindingRecord {
  return {
    id: String(row.id),
    publicationId: String(row.publication_id),
    nodeId: String(row.node_id),
    prop: String(row.prop),
    fieldId: String(row.field_id),
    sourceKey: String(row.source_key),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

function mapRelation(row: Record<string, unknown>): CmsRelationRecord {
  return {
    id: String(row.id),
    sourceRevisionId: String(row.source_revision_id),
    fieldKey: String(row.field_key),
    targetKey: String(row.target_key),
    position: toNumber(row.position, "position"),
  };
}

function sharedSectionReferencesField(
  value: unknown,
  collectionKey: string,
  fieldId: string,
): boolean {
  if (Array.isArray(value)) {
    return value.some((entry) => sharedSectionReferencesField(entry, collectionKey, fieldId));
  }
  if (value === null || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.bindings)) {
    for (const rawBinding of record.bindings) {
      if (rawBinding === null || typeof rawBinding !== "object" || Array.isArray(rawBinding)) {
        continue;
      }
      const binding = rawBinding as Record<string, unknown>;
      if (binding.sourceKey === collectionKey && binding.fieldId === fieldId) return true;
    }
  }
  return Object.values(record).some((entry) =>
    sharedSectionReferencesField(entry, collectionKey, fieldId),
  );
}

function normalizeSubfields(
  inputs: NonNullable<CmsFieldInputRecord["subfields"]>,
): CmsSchemaSubfieldRecord[] {
  return inputs.map((input) => ({
    key: input.key,
    label: input.label ?? input.key,
    type: input.type,
    required: input.required ?? false,
    ...(input.options ? { options: [...input.options] } : {}),
    ...(input.min !== undefined ? { min: input.min } : {}),
    ...(input.max !== undefined ? { max: input.max } : {}),
  }));
}

function normalizeFields(
  inputs: readonly CmsFieldInputRecord[],
  _existingById: ReadonlyMap<string, CmsSchemaFieldRecord> | null,
): CmsSchemaFieldRecord[] {
  return inputs.map((input) => {
    const id = input.id ?? newId();
    return {
      id,
      key: input.key,
      label: input.label ?? input.key,
      type: input.type,
      required: input.required ?? false,
      unique: input.unique ?? false,
      ...(input.type === "select" ? { options: [...(input.options ?? [])] } : {}),
      ...(input.type === "repeater"
        ? { subfields: normalizeSubfields(input.subfields ?? []) }
        : {}),
      ...(input.type === "relation" && input.targetCollection
        ? { targetCollection: input.targetCollection }
        : {}),
      ...(input.type === "relation" && input.multiple !== undefined
        ? { multiple: input.multiple }
        : {}),
      ...(input.type === "computed" && input.formula ? { formula: input.formula } : {}),
      ...(input.readAbility ? { readAbility: input.readAbility } : {}),
      ...(input.writeAbility ? { writeAbility: input.writeAbility } : {}),
      ...(input.type === "number" && input.min !== undefined ? { min: input.min } : {}),
      ...(input.type === "number" && input.max !== undefined ? { max: input.max } : {}),
    };
  });
}
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function sameSchemaFields(
  left: readonly CmsSchemaFieldRecord[],
  right: readonly CmsSchemaFieldRecord[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((field, index) => {
    const other = right[index];
    if (!other) return false;
    return canonicalJson(field) === canonicalJson(other);
  });
}

function toCoreField(field: CmsSchemaFieldRecord): CmsFieldDefinition {
  if (!(CMS_FIELD_TYPES as readonly string[]).includes(field.type)) {
    throw new Error(`Unsupported stored field type ${String(field.type)}`);
  }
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

const COLLECTION_COLUMNS = sql`key, active_schema_id, created_at, updated_at, revision`;
const SCHEMA_COLUMNS = sql`id, collection_key, number, fields, created_at, updated_at`;
const ENTRY_COLUMNS = sql`id, collection_key, head_revision_id, created_at, updated_at, revision`;
const REVISION_COLUMNS = sql`id, entry_id, schema_id, locale, data, status, created_at, updated_at, revision`;
const BINDING_COLUMNS = sql`id, collection_key, field_id, consumer, created_at`;
const MIGRATION_COLUMNS = sql`id, collection_key, from_schema_id, proposed_fields, report, state, promoted_schema_id, created_at, updated_at, revision`;
const PUBLICATION_COLUMNS = sql`id, collection_key, entry_id, revision_id, locale, template_page_key, page_key, slug, path, state, expires_at, published_at, created_at, updated_at, revision`;
const PUBLICATION_BINDING_COLUMNS = sql`id, publication_id, node_id, prop, field_id, source_key, created_at`;

export interface CmsOperationHooks {
  readonly validateMedia?: (assetVersionId: string) => Promise<boolean>;
}

export function createCmsOperations(
  dialect: DatabaseDialect,
  session: CmsSession,
  hooks?: CmsOperationHooks,
) {
  const getCollectionRow = async (key: string): Promise<CmsCollectionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${COLLECTION_COLUMNS} FROM cms_collection WHERE key = ${key} LIMIT 1
    `);
    return rows[0] ? mapCollection(rows[0]) : null;
  };
  const getSchema = async (id: string): Promise<CmsSchemaRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SCHEMA_COLUMNS} FROM cms_schema WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapSchema(rows[0]) : null;
  };
  const getEntry = async (id: string): Promise<CmsEntryRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ENTRY_COLUMNS} FROM cms_entry WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapEntry(rows[0]) : null;
  };
  const getEntryRevision = async (id: string): Promise<CmsEntryRevisionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${REVISION_COLUMNS} FROM cms_entry_revision WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapEntryRevision(rows[0]) : null;
  };
  const getSchemaMigrationRow = async (id: string): Promise<CmsSchemaMigrationRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${MIGRATION_COLUMNS} FROM cms_schema_migration WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapSchemaMigration(rows[0]) : null;
  };
  const getPublicationRow = async (id: string): Promise<CmsPublicationRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${PUBLICATION_COLUMNS} FROM cms_publication WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapPublication(rows[0]) : null;
  };
  const listBindingsRows = async (
    publicationId: string,
  ): Promise<readonly CmsPublicationBindingRecord[]> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${PUBLICATION_BINDING_COLUMNS} FROM cms_publication_binding
      WHERE publication_id = ${publicationId}
      ORDER BY node_id ASC, prop ASC, field_id ASC, source_key ASC
    `);
    return rows.map(mapPublicationBinding);
  };
  const listFieldConsumersFor = async (
    collectionKey: string,
    fieldId: string,
  ): Promise<readonly string[]> => {
    const consumers = new Set<string>();
    const bindings = await session.all<Record<string, unknown>>(sql`
      SELECT ${BINDING_COLUMNS} FROM cms_field_binding
      WHERE collection_key = ${collectionKey} AND field_id = ${fieldId}
    `);
    for (const row of bindings) consumers.add(String(row.consumer));
    const designBindings = await session.all<Record<string, unknown>>(sql`
      SELECT DISTINCT revision_id FROM design_binding
      WHERE source_key = ${collectionKey} AND field_id = ${fieldId}
      ORDER BY revision_id ASC
    `);
    for (const row of designBindings) {
      consumers.add(`studio_revision:${String(row.revision_id)}`);
    }
    const publicationBindings = await session.all<Record<string, unknown>>(sql`
      SELECT DISTINCT publication_id FROM cms_publication_binding
      WHERE source_key = ${collectionKey} AND field_id = ${fieldId}
      ORDER BY publication_id ASC
    `);
    for (const row of publicationBindings) {
      consumers.add(`cms_publication:${String(row.publication_id)}`);
    }
    const sharedSections = await session.all<Record<string, unknown>>(sql`
      SELECT key, content FROM design_shared_section ORDER BY key ASC
    `);
    for (const row of sharedSections) {
      if (sharedSectionReferencesField(toJson<unknown>(row.content), collectionKey, fieldId)) {
        consumers.add(`shared_section:${String(row.key)}`);
      }
    }
    return [...consumers].sort();
  };
  const clearPublicationRow = async (
    publication: CmsPublicationRecord,
    state: "expired" | "removed",
    at: number,
  ): Promise<CmsPublicationRemovalRecord> => {
    const bindings = await listBindingsRows(publication.id);
    await session.run(sql`
      DELETE FROM cms_publication_binding WHERE publication_id = ${publication.id}
    `);
    await session.run(sql`
      UPDATE cms_publication
      SET state = ${state}, updated_at = ${at}, revision = revision + 1
      WHERE id = ${publication.id}
    `);
    await session.run(sql`
      UPDATE cms_entry_revision
      SET status = 'superseded', updated_at = ${at}, revision = revision + 1
      WHERE id = ${publication.revisionId} AND status = 'published'
    `);
    const updated = await getPublicationRow(publication.id);
    if (!updated) throw new Error("CMS publication clear failed");
    return { publication: updated, bindingCount: bindings.length };
  };
  const getActiveSchema = async (
    collection: CmsCollectionRecord,
  ): Promise<CmsSchemaRecord | null> => {
    if (!collection.activeSchemaId) return null;
    return getSchema(collection.activeSchemaId);
  };

  return {
    async listCollections(): Promise<readonly CmsCollectionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${COLLECTION_COLUMNS} FROM cms_collection ORDER BY key ASC
      `);
      return rows.map(mapCollection);
    },
    async getCollection(
      key: string,
    ): Promise<readonly [CmsCollectionRecord, CmsSchemaRecord | null] | null> {
      const collection = await getCollectionRow(key);
      if (!collection) return null;
      return [collection, await getActiveSchema(collection)] as const;
    },
    async createCollection(input: {
      key: string;
      fields: readonly CmsFieldInputRecord[];
      at: number;
    }): Promise<{ collection: CmsCollectionRecord; schema: CmsSchemaRecord } | null> {
      const existing = await getCollectionRow(input.key);
      if (existing) return null;
      const fields = normalizeFields(input.fields, null);
      const schemaId = newId();
      await session.run(sql`
        INSERT INTO cms_collection (key, active_schema_id, created_at, updated_at, revision)
        VALUES (${input.key}, NULL, ${input.at}, ${input.at}, 1)
      `);
      await session.run(sql`
        INSERT INTO cms_schema (id, collection_key, number, fields, created_at, updated_at)
        VALUES (${schemaId}, ${input.key}, 1, ${jsonValue(dialect, fields)}, ${input.at}, ${input.at})
      `);
      await session.run(sql`
        UPDATE cms_collection SET active_schema_id = ${schemaId} WHERE key = ${input.key}
      `);
      const collection = await getCollectionRow(input.key);
      const schema = await getSchema(schemaId);
      if (!collection || !schema) throw new Error("Collection create failed");
      return { collection, schema };
    },
    async updateSchema(input: {
      collectionKey: string;
      fields: readonly CmsFieldInputRecord[];
      at: number;
    }): Promise<CmsSchemaUpdateOutcome> {
      const collection = await getCollectionRow(input.collectionKey);
      if (!collection) return { status: "collection_missing" };
      const active = await getActiveSchema(collection);
      if (!active) return { status: "collection_missing" };
      const existingById = new Map(active.fields.map((field) => [field.id, field]));
      for (const inputField of input.fields) {
        if (!inputField.id) continue;
        const existing = existingById.get(inputField.id);
        if (!existing) return { status: "field_missing", fieldId: inputField.id };
        if (existing.type !== inputField.type) {
          return {
            status: "type_change",
            fieldId: existing.id,
            fieldKey: existing.key,
            previousType: existing.type,
            nextType: inputField.type,
          };
        }
      }
      const nextFields = normalizeFields(input.fields, existingById);
      const nextIds = new Set(nextFields.map((field) => field.id));
      for (const existing of active.fields) {
        if (nextIds.has(existing.id)) continue;
        const consumers = await listFieldConsumersFor(input.collectionKey, existing.id);
        if (consumers.length > 0) {
          return {
            status: "field_bound",
            fieldId: existing.id,
            consumers,
          };
        }
      }
      if (sameSchemaFields(nextFields, active.fields)) {
        return { status: "ok", schema: active, changed: false };
      }
      const schemaId = newId();
      await session.run(sql`
        INSERT INTO cms_schema (id, collection_key, number, fields, created_at, updated_at)
        VALUES (
          ${schemaId}, ${input.collectionKey}, ${active.number + 1},
          ${jsonValue(dialect, nextFields)}, ${input.at}, ${input.at}
        )
      `);
      await session.run(sql`
        UPDATE cms_collection
        SET active_schema_id = ${schemaId}, updated_at = ${input.at}, revision = revision + 1
        WHERE key = ${input.collectionKey}
      `);
      for (const existing of active.fields) {
        if (nextIds.has(existing.id)) continue;
        await session.run(sql`
          DELETE FROM cms_unique_value
          WHERE collection_key = ${input.collectionKey} AND field_id = ${existing.id}
        `);
      }
      const schema = await getSchema(schemaId);
      if (!schema) throw new Error("Schema insert failed");
      return { status: "ok", schema, changed: true };
    },
    getSchema,
    async listSchemas(collectionKey: string): Promise<readonly CmsSchemaRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCHEMA_COLUMNS} FROM cms_schema
        WHERE collection_key = ${collectionKey}
        ORDER BY number ASC
      `);
      return rows.map(mapSchema);
    },
    async listLatestEntryRevisions(
      collectionKey: string,
    ): Promise<
      readonly { readonly entry: CmsEntryRecord; readonly revision: CmsEntryRevisionRecord }[]
    > {
      const entryRows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ENTRY_COLUMNS} FROM cms_entry
        WHERE collection_key = ${collectionKey}
        ORDER BY created_at ASC, id ASC
      `);
      const results: Array<{ entry: CmsEntryRecord; revision: CmsEntryRevisionRecord }> = [];
      for (const entryRow of entryRows) {
        const entry = mapEntry(entryRow);
        const revisionRows = await session.all<Record<string, unknown>>(sql`
          SELECT ${REVISION_COLUMNS} FROM cms_entry_revision
          WHERE entry_id = ${entry.id}
          ORDER BY locale ASC, created_at ASC, id ASC
        `);
        const latestByLocale = new Map<string, CmsEntryRevisionRecord>();
        for (const row of revisionRows) {
          const revision = mapEntryRevision(row);
          latestByLocale.set(revision.locale, revision);
        }
        for (const revision of [...latestByLocale.values()].sort((left, right) =>
          left.locale.localeCompare(right.locale),
        )) {
          results.push({ entry, revision });
        }
      }
      return results;
    },
    async createSchemaMigration(input: {
      collectionKey: string;
      fromSchemaId: string;
      proposedFields: readonly CmsSchemaFieldRecord[];
      report: Record<string, unknown>;
      state: CmsSchemaMigrationState;
      at: number;
    }): Promise<CmsSchemaMigrationRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO cms_schema_migration (
          id, collection_key, from_schema_id, proposed_fields, report, state,
          promoted_schema_id, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.collectionKey}, ${input.fromSchemaId},
          ${jsonValue(dialect, input.proposedFields)}, ${jsonValue(dialect, input.report)},
          ${input.state}, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getSchemaMigrationRow(id);
      if (!created) throw new Error("CMS schema migration insert failed");
      return created;
    },
    getSchemaMigration: getSchemaMigrationRow,
    async listSchemaMigrations(
      collectionKey: string,
    ): Promise<readonly CmsSchemaMigrationRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${MIGRATION_COLUMNS} FROM cms_schema_migration
        WHERE collection_key = ${collectionKey}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapSchemaMigration);
    },
    async updateSchemaMigration(input: {
      id: string;
      state: CmsSchemaMigrationState;
      promotedSchemaId?: string | null;
      report?: Record<string, unknown>;
      at: number;
    }): Promise<CmsSchemaMigrationRecord | null> {
      const existing = await getSchemaMigrationRow(input.id);
      if (!existing) return null;
      const promotedSchemaId = Object.hasOwn(input, "promotedSchemaId")
        ? (input.promotedSchemaId ?? null)
        : existing.promotedSchemaId;
      const report = input.report ?? existing.report;
      await session.run(sql`
        UPDATE cms_schema_migration
        SET state = ${input.state}, promoted_schema_id = ${promotedSchemaId},
            report = ${jsonValue(dialect, report)}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getSchemaMigrationRow(input.id);
    },
    async applySchemaMigration(input: {
      collectionKey: string;
      fromSchemaId: string;
      fields: readonly CmsSchemaFieldRecord[];
      revisionUpdates: readonly {
        readonly revisionId: string;
        readonly entryId: string;
        readonly data: Record<string, unknown>;
      }[];
      uniqueClaims: readonly {
        readonly fieldId: string;
        readonly scope: string;
        readonly value: string;
        readonly ownerEntryId: string;
      }[];
      at: number;
    }): Promise<CmsSchemaMigrationApplyOutcome> {
      const collection = await getCollectionRow(input.collectionKey);
      if (!collection || !collection.activeSchemaId) {
        return { status: "collection_missing" };
      }
      if (collection.activeSchemaId !== input.fromSchemaId) {
        return { status: "schema_conflict" };
      }
      const active = await getSchema(input.fromSchemaId);
      if (!active || active.collectionKey !== input.collectionKey) {
        return { status: "schema_conflict" };
      }
      const schemaId = newId();
      await session.run(sql`
        INSERT INTO cms_schema (id, collection_key, number, fields, created_at, updated_at)
        VALUES (
          ${schemaId}, ${input.collectionKey}, ${active.number + 1},
          ${jsonValue(dialect, input.fields)}, ${input.at}, ${input.at}
        )
      `);
      await session.run(sql`
        UPDATE cms_collection
        SET active_schema_id = ${schemaId}, updated_at = ${input.at}, revision = revision + 1
        WHERE key = ${input.collectionKey}
      `);
      const updatedEntries = new Set<string>();
      for (const update of input.revisionUpdates) {
        await session.run(sql`
          UPDATE cms_entry_revision
          SET schema_id = ${schemaId}, data = ${jsonValue(dialect, update.data)},
              updated_at = ${input.at}, revision = revision + 1
          WHERE id = ${update.revisionId} AND entry_id = ${update.entryId}
        `);
        if (!updatedEntries.has(update.entryId)) {
          updatedEntries.add(update.entryId);
          await session.run(sql`
            UPDATE cms_entry
            SET updated_at = ${input.at}, revision = revision + 1
            WHERE id = ${update.entryId} AND collection_key = ${input.collectionKey}
          `);
        }
      }
      await session.run(sql`
        DELETE FROM cms_unique_value WHERE collection_key = ${input.collectionKey}
      `);
      for (const claim of input.uniqueClaims) {
        await session.run(sql`
          INSERT INTO cms_unique_value (
            id, collection_key, field_id, scope, value, owner_entry_id, created_at
          ) VALUES (
            ${newId()}, ${input.collectionKey}, ${claim.fieldId}, ${claim.scope},
            ${claim.value}, ${claim.ownerEntryId}, ${input.at}
          )
        `);
      }
      const schema = await getSchema(schemaId);
      if (!schema) throw new Error("CMS migrated schema insert failed");
      return { status: "ok", schema };
    },
    async createBinding(input: {
      collectionKey: string;
      fieldId: string;
      consumer: string;
      at: number;
    }): Promise<CmsBindingCreateOutcome> {
      const collection = await getCollectionRow(input.collectionKey);
      if (!collection) return { status: "collection_missing" };
      const active = await getActiveSchema(collection);
      if (!active || !active.fields.some((field) => field.id === input.fieldId)) {
        return { status: "field_missing" };
      }
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT ${BINDING_COLUMNS} FROM cms_field_binding
        WHERE collection_key = ${input.collectionKey} AND field_id = ${input.fieldId}
          AND consumer = ${input.consumer}
        LIMIT 1
      `);
      if (existing[0]) {
        return { status: "ok", binding: mapBinding(existing[0]), created: false };
      }
      const id = newId();
      await session.run(sql`
        INSERT INTO cms_field_binding (id, collection_key, field_id, consumer, created_at)
        VALUES (${id}, ${input.collectionKey}, ${input.fieldId}, ${input.consumer}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BINDING_COLUMNS} FROM cms_field_binding WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Binding insert failed");
      return { status: "ok", binding: mapBinding(rows[0]), created: true };
    },
    async listBindings(collectionKey: string): Promise<readonly CmsBindingRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${BINDING_COLUMNS} FROM cms_field_binding
        WHERE collection_key = ${collectionKey}
        ORDER BY field_id ASC, consumer ASC
      `);
      return rows.map(mapBinding);
    },
    listFieldConsumers: listFieldConsumersFor,
    async createEntryStub(input: {
      id: string;
      collectionKey: string;
      at: number;
    }): Promise<CmsEntryRecord | null> {
      const existing = await getEntry(input.id);
      if (existing) {
        return existing.collectionKey === input.collectionKey ? existing : null;
      }
      await session.run(sql`
        INSERT INTO cms_entry (
          id, collection_key, head_revision_id, created_at, updated_at, revision
        ) VALUES (${input.id}, ${input.collectionKey}, NULL, ${input.at}, ${input.at}, 1)
      `);
      return getEntry(input.id);
    },
    async createEntryRevision(input: {
      collectionKey: string;
      entryId?: string | null;
      schemaId?: string | null;
      locale: string;
      values: Readonly<Record<string, unknown>>;
      canWrite?: (field: CmsSchemaFieldRecord) => boolean;
      at: number;
    }): Promise<CmsEntryRevisionOutcome> {
      const collection = await getCollectionRow(input.collectionKey);
      if (!collection) return { status: "collection_missing" };
      const schema = input.schemaId
        ? await getSchema(input.schemaId)
        : await getActiveSchema(collection);
      if (!schema || schema.collectionKey !== input.collectionKey) {
        return { status: "schema_missing" };
      }
      const fieldRecordsById = new Map(schema.fields.map((field) => [field.id, field]));
      const validation = validateCmsValues(schema.fields.map(toCoreField), input.values, {
        canWrite: (coreField) => {
          if (!input.canWrite) return true;
          const record = fieldRecordsById.get(coreField.id);
          return record ? input.canWrite(record) : true;
        },
      });
      if (!validation.ok) {
        return { status: "invalid_values", errors: validation.errors };
      }
      const dependencyErrors: Array<{
        fieldId: string;
        fieldKey: string;
        message: string;
      }> = [];
      const relationTargets: Array<{ fieldKey: string; targetKeys: string[] }> = [];
      for (const field of schema.fields) {
        const value = validation.data[field.id];
        if (value === undefined) continue;
        if (field.type === "media" && hooks?.validateMedia) {
          const ready = await hooks.validateMedia(String(value));
          if (!ready) {
            dependencyErrors.push({
              fieldId: field.id,
              fieldKey: field.key,
              message: "Media asset version is missing or not ready.",
            });
          }
        } else if (field.type === "repeater" && hooks?.validateMedia) {
          const items = Array.isArray(value) ? value : [];
          for (const [index, rawItem] of items.entries()) {
            if (rawItem === null || typeof rawItem !== "object" || Array.isArray(rawItem)) continue;
            const item = rawItem as Record<string, unknown>;
            for (const subfield of field.subfields ?? []) {
              if (subfield.type !== "media") continue;
              const mediaValue = item[subfield.key];
              if (typeof mediaValue !== "string") continue;
              const ready = await hooks.validateMedia(mediaValue);
              if (!ready) {
                dependencyErrors.push({
                  fieldId: field.id,
                  fieldKey: `${field.key}[${index}].${subfield.key}`,
                  message: "Media asset version is missing or not ready.",
                });
              }
            }
          }
        } else if (field.type === "relation" && field.targetCollection) {
          const targetKeys = field.multiple
            ? Array.isArray(value)
              ? value.map((entry) => String(entry))
              : []
            : [String(value)];
          for (const targetKey of targetKeys) {
            const targets = await session.all<Record<string, unknown>>(sql`
              SELECT id FROM cms_entry
              WHERE id = ${targetKey} AND collection_key = ${field.targetCollection}
              LIMIT 1
            `);
            if (!targets[0]) {
              dependencyErrors.push({
                fieldId: field.id,
                fieldKey: field.key,
                message: `Related entry does not exist in ${field.targetCollection}.`,
              });
            }
          }
          relationTargets.push({ fieldKey: field.key, targetKeys });
        }
      }
      if (dependencyErrors.length > 0) {
        return { status: "invalid_values", errors: dependencyErrors };
      }
      let existingEntry: CmsEntryRecord | null = null;
      if (input.entryId) {
        existingEntry = await getEntry(input.entryId);
        if (!existingEntry || existingEntry.collectionKey !== input.collectionKey) {
          return { status: "entry_missing" };
        }
      }
      const data = validation.data;
      const uniqueFields = schema.fields.filter((field) => field.unique);
      const uniqueValues: Array<{ field: CmsSchemaFieldRecord; value: string }> = [];
      for (const field of uniqueFields) {
        const value = data[field.id];
        if (value === undefined) continue;
        const normalized = normalizeCmsUniqueValue(toCoreField(field), value);
        const occupied = await session.all<Record<string, unknown>>(sql`
          SELECT owner_entry_id FROM cms_unique_value
          WHERE collection_key = ${input.collectionKey} AND field_id = ${field.id}
            AND scope = ${input.locale} AND value = ${normalized}
          LIMIT 1
        `);
        if (occupied[0] && String(occupied[0].owner_entry_id) !== input.entryId) {
          return {
            status: "unique_conflict",
            fieldId: field.id,
            fieldKey: field.key,
            value: normalized,
          };
        }
        uniqueValues.push({ field, value: normalized });
      }
      const entryId = input.entryId ?? newId();
      const revisionId = newId();
      if (!existingEntry) {
        await session.run(sql`
          INSERT INTO cms_entry (id, collection_key, head_revision_id, created_at, updated_at, revision)
          VALUES (${entryId}, ${input.collectionKey}, ${revisionId}, ${input.at}, ${input.at}, 1)
        `);
      } else {
        await session.run(sql`
          DELETE FROM cms_unique_value
          WHERE collection_key = ${input.collectionKey} AND owner_entry_id = ${entryId}
            AND scope = ${input.locale}
        `);
      }
      await session.run(sql`
        INSERT INTO cms_entry_revision (
          id, entry_id, schema_id, locale, data, status, created_at, updated_at, revision
        ) VALUES (
          ${revisionId}, ${entryId}, ${schema.id}, ${input.locale},
          ${jsonValue(dialect, data)}, 'draft', ${input.at}, ${input.at}, 1
        )
      `);
      for (const relation of relationTargets) {
        for (const [position, targetKey] of relation.targetKeys.entries()) {
          await session.run(sql`
            INSERT INTO cms_relation (id, source_revision_id, field_key, target_key, position)
            VALUES (${newId()}, ${revisionId}, ${relation.fieldKey}, ${targetKey}, ${position})
          `);
        }
      }
      if (existingEntry) {
        await session.run(sql`
          UPDATE cms_entry
          SET head_revision_id = ${revisionId}, updated_at = ${input.at}, revision = revision + 1
          WHERE id = ${entryId}
        `);
      }
      for (const entry of uniqueValues) {
        await session.run(sql`
          INSERT INTO cms_unique_value (
            id, collection_key, field_id, scope, value, owner_entry_id, created_at
          ) VALUES (
            ${newId()}, ${input.collectionKey}, ${entry.field.id}, ${input.locale},
            ${entry.value}, ${entryId}, ${input.at}
          )
        `);
      }
      const savedEntry = await getEntry(entryId);
      const savedRevision = await getEntryRevision(revisionId);
      if (!savedEntry || !savedRevision) throw new Error("Entry revision create failed");
      return { status: "ok", entry: savedEntry, revision: savedRevision };
    },
    getEntry,
    getEntryRevision,
    async listRelationsForRevision(revisionId: string): Promise<readonly CmsRelationRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT id, source_revision_id, field_key, target_key, position
        FROM cms_relation WHERE source_revision_id = ${revisionId}
        ORDER BY field_key ASC, position ASC
      `);
      return rows.map(mapRelation);
    },
    async listEntryRevisions(entryId: string): Promise<readonly CmsEntryRevisionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REVISION_COLUMNS} FROM cms_entry_revision
        WHERE entry_id = ${entryId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapEntryRevision);
    },
    async listEntryRevisionsForCollection(
      collectionKey: string,
      locale?: string,
    ): Promise<readonly { entry: CmsEntryRecord; revision: CmsEntryRevisionRecord }[]> {
      const entryRows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ENTRY_COLUMNS} FROM cms_entry
        WHERE collection_key = ${collectionKey}
        ORDER BY created_at ASC, id ASC
      `);
      const results: Array<{ entry: CmsEntryRecord; revision: CmsEntryRevisionRecord }> = [];
      for (const row of entryRows) {
        const entry = mapEntry(row);
        const revisionRows = locale
          ? await session.all<Record<string, unknown>>(sql`
              SELECT ${REVISION_COLUMNS} FROM cms_entry_revision
              WHERE entry_id = ${entry.id} AND locale = ${locale}
              ORDER BY created_at DESC, id DESC LIMIT 1
            `)
          : await session.all<Record<string, unknown>>(sql`
              SELECT ${REVISION_COLUMNS} FROM cms_entry_revision
              WHERE entry_id = ${entry.id} AND id = ${entry.headRevisionId ?? ""}
              LIMIT 1
            `);
        if (revisionRows[0]) {
          results.push({ entry, revision: mapEntryRevision(revisionRows[0]) });
        }
      }
      return results;
    },
    async getLatestEntryRevisionForLocale(
      entryId: string,
      locale: string,
    ): Promise<CmsEntryRevisionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REVISION_COLUMNS} FROM cms_entry_revision
        WHERE entry_id = ${entryId} AND locale = ${locale}
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      `);
      return rows[0] ? mapEntryRevision(rows[0]) : null;
    },
    async getPublicationById(id: string): Promise<CmsPublicationRecord | null> {
      return getPublicationRow(id);
    },
    async getPublicationForEntryLocale(
      collectionKey: string,
      entryId: string,
      locale: string,
    ): Promise<CmsPublicationRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PUBLICATION_COLUMNS} FROM cms_publication
        WHERE collection_key = ${collectionKey} AND entry_id = ${entryId}
          AND locale = ${locale}
        LIMIT 1
      `);
      return rows[0] ? mapPublication(rows[0]) : null;
    },
    async listPublications(
      collectionKey: string,
      entryId?: string,
    ): Promise<readonly CmsPublicationRecord[]> {
      const rows = entryId
        ? await session.all<Record<string, unknown>>(sql`
            SELECT ${PUBLICATION_COLUMNS} FROM cms_publication
            WHERE collection_key = ${collectionKey} AND entry_id = ${entryId}
            ORDER BY locale ASC, id ASC
          `)
        : await session.all<Record<string, unknown>>(sql`
            SELECT ${PUBLICATION_COLUMNS} FROM cms_publication
            WHERE collection_key = ${collectionKey}
            ORDER BY entry_id ASC, locale ASC
          `);
      return rows.map(mapPublication);
    },
    async upsertPublication(input: {
      collectionKey: string;
      entryId: string;
      revisionId: string;
      locale: string;
      templatePageKey: string;
      pageKey: string;
      slug: string;
      path: string;
      expiresAt: number | null;
      at: number;
    }): Promise<CmsPublicationRecord> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT ${PUBLICATION_COLUMNS} FROM cms_publication
        WHERE collection_key = ${input.collectionKey} AND entry_id = ${input.entryId}
          AND locale = ${input.locale}
        LIMIT 1
      `);
      const id = existing[0] ? String(existing[0].id) : newId();
      if (existing[0]) {
        await session.run(sql`
          UPDATE cms_publication
          SET revision_id = ${input.revisionId}, template_page_key = ${input.templatePageKey},
              page_key = ${input.pageKey}, slug = ${input.slug}, path = ${input.path},
              state = 'published', expires_at = ${input.expiresAt},
              published_at = ${input.at}, updated_at = ${input.at}, revision = revision + 1
          WHERE id = ${id}
        `);
      } else {
        await session.run(sql`
          INSERT INTO cms_publication (
            id, collection_key, entry_id, revision_id, locale, template_page_key,
            page_key, slug, path, state, expires_at, published_at,
            created_at, updated_at, revision
          ) VALUES (
            ${id}, ${input.collectionKey}, ${input.entryId}, ${input.revisionId},
            ${input.locale}, ${input.templatePageKey}, ${input.pageKey}, ${input.slug},
            ${input.path}, 'published', ${input.expiresAt}, ${input.at},
            ${input.at}, ${input.at}, 1
          )
        `);
      }
      const saved = await getPublicationRow(id);
      if (!saved) throw new Error("CMS publication upsert failed");
      return saved;
    },
    async listPublicationBindings(
      publicationId: string,
    ): Promise<readonly CmsPublicationBindingRecord[]> {
      return listBindingsRows(publicationId);
    },
    async replacePublicationBindings(input: {
      publicationId: string;
      bindings: readonly {
        readonly nodeId: string;
        readonly prop: string;
        readonly fieldId: string;
        readonly sourceKey: string;
      }[];
      at: number;
    }): Promise<readonly CmsPublicationBindingRecord[]> {
      await session.run(sql`
        DELETE FROM cms_publication_binding WHERE publication_id = ${input.publicationId}
      `);
      const seen = new Set<string>();
      for (const binding of input.bindings) {
        const key = `${binding.nodeId}\u0000${binding.prop}\u0000${binding.fieldId}\u0000${binding.sourceKey}`;
        if (seen.has(key)) continue;
        seen.add(key);
        await session.run(sql`
          INSERT INTO cms_publication_binding (
            id, publication_id, node_id, prop, field_id, source_key, created_at
          ) VALUES (
            ${newId()}, ${input.publicationId}, ${binding.nodeId}, ${binding.prop},
            ${binding.fieldId}, ${binding.sourceKey}, ${input.at}
          )
        `);
      }
      return listBindingsRows(input.publicationId);
    },
    async publishEntryRevision(input: {
      entryId: string;
      revisionId: string;
      locale: string;
      at: number;
    }): Promise<CmsEntryRevisionRecord | null> {
      const revision = await getEntryRevision(input.revisionId);
      if (!revision || revision.entryId !== input.entryId || revision.locale !== input.locale) {
        return null;
      }
      await session.run(sql`
        UPDATE cms_entry_revision
        SET status = 'superseded', updated_at = ${input.at}, revision = revision + 1
        WHERE entry_id = ${input.entryId} AND locale = ${input.locale}
          AND status = 'published' AND id <> ${input.revisionId}
      `);
      await session.run(sql`
        UPDATE cms_entry_revision
        SET status = 'published', updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.revisionId}
      `);
      return getEntryRevision(input.revisionId);
    },
    async clearPublication(input: {
      publicationId: string;
      state: "expired" | "removed";
      at: number;
    }): Promise<CmsPublicationRemovalRecord | null> {
      const publication = await getPublicationRow(input.publicationId);
      if (!publication || publication.state !== "published") return null;
      return clearPublicationRow(publication, input.state, input.at);
    },
    async expirePublicationsForRemoval(input: {
      scope: "page" | "site";
      pageKey: string | null;
      locale: string | null;
      at: number;
    }): Promise<readonly CmsPublicationRemovalRecord[]> {
      let rows: Record<string, unknown>[];
      if (input.scope === "site") {
        rows = await session.all<Record<string, unknown>>(sql`
          SELECT ${PUBLICATION_COLUMNS} FROM cms_publication
          WHERE state = 'published'
          ORDER BY id ASC
        `);
      } else if (input.pageKey) {
        rows = input.locale
          ? await session.all<Record<string, unknown>>(sql`
              SELECT ${PUBLICATION_COLUMNS} FROM cms_publication
              WHERE state = 'published' AND page_key = ${input.pageKey}
                AND locale = ${input.locale}
              ORDER BY id ASC
            `)
          : await session.all<Record<string, unknown>>(sql`
              SELECT ${PUBLICATION_COLUMNS} FROM cms_publication
              WHERE state = 'published' AND page_key = ${input.pageKey}
              ORDER BY id ASC
            `);
      } else {
        rows = [];
      }
      const removed: CmsPublicationRemovalRecord[] = [];
      for (const row of rows) {
        const publication = mapPublication(row);
        removed.push(await clearPublicationRow(publication, "expired", input.at));
      }
      return removed;
    },
  };
}
