import type { CmsExportDocument, CmsImportReport, CmsSchemaMigrationReport } from "@sbp/contracts";
import {
  type CmsFieldDefinition,
  cmsCsvCellValue,
  convertCmsMigrationValue,
  newId,
  normalizeCmsUniqueValue,
  parseCsvCmsValue,
  parseCsvTable,
  stringifyCsvTable,
  validateCmsValues,
} from "@sbp/core";
import type {
  CmsCollectionRecord,
  CmsEntryRevisionRecord,
  CmsSchemaFieldRecord,
  CmsSchemaRecord,
  CmsSchemaSubfieldRecord,
  CmsStoredFieldType,
  UnitOfWorkContext,
} from "@sbp/database";

export interface CmsMigrationFieldInput {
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

export interface CmsMigrationRevisionUpdate {
  readonly revisionId: string;
  readonly entryId: string;
  readonly data: Record<string, unknown>;
}

export interface CmsMigrationUniqueClaim {
  readonly fieldId: string;
  readonly scope: string;
  readonly value: string;
  readonly ownerEntryId: string;
}

export type CmsMigrationPlanOutcome =
  | { readonly status: "collection_missing" }
  | { readonly status: "field_missing"; readonly fieldId: string }
  | {
      readonly status: "field_bound";
      readonly fieldId: string;
      readonly fieldKey: string;
      readonly consumers: readonly string[];
    }
  | {
      readonly status: "planned";
      readonly collection: CmsCollectionRecord;
      readonly schema: CmsSchemaRecord;
      readonly proposedFields: readonly CmsSchemaFieldRecord[];
      readonly report: CmsSchemaMigrationReport;
      readonly revisionUpdates: readonly CmsMigrationRevisionUpdate[];
      readonly uniqueClaims: readonly CmsMigrationUniqueClaim[];
    };

export function toCoreField(field: CmsSchemaFieldRecord): CmsFieldDefinition {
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

function normalizeFieldShape(field: CmsSchemaFieldRecord): CmsSchemaFieldRecord {
  return {
    id: field.id,
    key: field.key,
    label: field.label,
    type: field.type,
    required: field.required,
    unique: field.unique,
    ...(field.type === "select" ? { options: [...(field.options ?? [])] } : {}),
    ...(field.type === "repeater"
      ? {
          subfields: (field.subfields ?? []).map((subfield) => ({
            key: subfield.key,
            label: subfield.label,
            type: subfield.type,
            required: subfield.required,
            ...(subfield.type === "select" ? { options: [...(subfield.options ?? [])] } : {}),
            ...(subfield.min !== undefined ? { min: subfield.min } : {}),
            ...(subfield.max !== undefined ? { max: subfield.max } : {}),
          })),
        }
      : {}),
    ...(field.type === "relation" && field.targetCollection
      ? { targetCollection: field.targetCollection }
      : {}),
    ...(field.type === "relation" && field.multiple !== undefined
      ? { multiple: field.multiple }
      : {}),
    ...(field.type === "computed" && field.formula ? { formula: field.formula } : {}),
    ...(field.readAbility ? { readAbility: field.readAbility } : {}),
    ...(field.writeAbility ? { writeAbility: field.writeAbility } : {}),
    ...(field.type === "number" && field.min !== undefined ? { min: field.min } : {}),
    ...(field.type === "number" && field.max !== undefined ? { max: field.max } : {}),
  };
}

function normalizeProposedFields(
  inputs: readonly CmsMigrationFieldInput[],
): CmsSchemaFieldRecord[] {
  return inputs.map((input) => {
    const field: CmsSchemaFieldRecord = {
      id: input.id ?? newId(),
      key: input.key,
      label: input.label ?? input.key,
      type: input.type,
      required: input.type === "computed" ? false : (input.required ?? false),
      unique: input.type === "computed" ? false : (input.unique ?? false),
      ...(input.options ? { options: [...input.options] } : {}),
      ...(input.subfields
        ? {
            subfields: input.subfields.map((subfield) => ({
              key: subfield.key,
              label: subfield.label ?? subfield.key,
              type: subfield.type,
              required: subfield.required ?? false,
              ...(subfield.options ? { options: [...subfield.options] } : {}),
              ...(subfield.min !== undefined ? { min: subfield.min } : {}),
              ...(subfield.max !== undefined ? { max: subfield.max } : {}),
            })),
          }
        : {}),
      ...(input.targetCollection ? { targetCollection: input.targetCollection } : {}),
      ...(input.multiple !== undefined ? { multiple: input.multiple } : {}),
      ...(input.formula ? { formula: input.formula } : {}),
      ...(input.readAbility ? { readAbility: input.readAbility } : {}),
      ...(input.writeAbility ? { writeAbility: input.writeAbility } : {}),
      ...(input.min !== undefined ? { min: input.min } : {}),
      ...(input.max !== undefined ? { max: input.max } : {}),
    };
    return normalizeFieldShape(field);
  });
}

export async function planCmsSchemaMigration(
  tx: UnitOfWorkContext,
  collectionKey: string,
  inputs: readonly CmsMigrationFieldInput[],
): Promise<CmsMigrationPlanOutcome> {
  const loaded = await tx.cms.getCollection(collectionKey);
  if (!loaded || !loaded[1]) return { status: "collection_missing" };
  const [collection, active] = loaded as [CmsCollectionRecord, CmsSchemaRecord];
  const existingById = new Map(active.fields.map((field) => [field.id, field]));
  for (const input of inputs) {
    if (!input.id) continue;
    if (!existingById.has(input.id)) return { status: "field_missing", fieldId: input.id };
  }
  const proposedFields = normalizeProposedFields(inputs);
  const proposedIds = new Set(proposedFields.map((field) => field.id));
  const bindings = await tx.cms.listBindings(collectionKey);
  for (const existing of active.fields) {
    if (proposedIds.has(existing.id)) continue;
    const consumers = bindings
      .filter((binding) => binding.fieldId === existing.id)
      .map((binding) => binding.consumer)
      .sort();
    if (consumers.length > 0) {
      return {
        status: "field_bound",
        fieldId: existing.id,
        fieldKey: existing.key,
        consumers,
      };
    }
  }
  const proposedCoreFields = proposedFields.map(toCoreField);
  const typeChanges = new Map<
    string,
    {
      field: CmsSchemaFieldRecord;
      previousType: CmsSchemaFieldRecord["type"];
      convertedValues: number;
      failedValues: number;
    }
  >();
  for (const field of proposedFields) {
    const previous = existingById.get(field.id);
    if (previous && previous.type !== field.type) {
      typeChanges.set(field.id, {
        field: field,
        previousType: previous.type,
        convertedValues: 0,
        failedValues: 0,
      });
    }
  }
  const latest = await tx.cms.listLatestEntryRevisions(collectionKey);
  const failures: CmsSchemaMigrationReport["failures"][number][] = [];
  const failedRevisions = new Set<string>();
  const revisionUpdates: CmsMigrationRevisionUpdate[] = [];
  const claimOwners = new Map<string, string>();
  const uniqueClaims: CmsMigrationUniqueClaim[] = [];
  const uniqueFields = proposedFields.filter((field) => field.unique);
  let convertedRevisions = 0;

  for (const { entry, revision } of latest) {
    const converted: Record<string, unknown> = {};
    const failedFieldIds = new Set<string>();
    for (const field of proposedFields) {
      const oldValue = revision.data[field.id];
      if (oldValue === undefined) continue;
      const previous = existingById.get(field.id);
      if (previous && previous.type !== field.type) {
        const result = convertCmsMigrationValue({
          fromType: previous.type,
          toType: field.type,
          ...(field.options ? { options: field.options } : {}),
          value: oldValue,
        });
        const counter = typeChanges.get(field.id);
        if (!result.ok) {
          failures.push({
            entryId: entry.id,
            revisionId: revision.id,
            locale: revision.locale,
            fieldKey: field.key,
            message: result.message,
          });
          failedFieldIds.add(field.id);
          if (counter) counter.failedValues += 1;
          continue;
        }
        if (counter) counter.convertedValues += 1;
        if (!result.omit) converted[field.id] = result.value;
      } else {
        converted[field.id] = oldValue;
      }
    }
    let rowFailed = failedFieldIds.size > 0;
    const validation = validateCmsValues(proposedCoreFields, converted);
    if (!validation.ok) {
      for (const issue of validation.errors) {
        if (failedFieldIds.has(issue.fieldId)) continue;
        failures.push({
          entryId: entry.id,
          revisionId: revision.id,
          locale: revision.locale,
          fieldKey: issue.fieldKey,
          message: issue.message,
        });
        failedFieldIds.add(issue.fieldId);
        rowFailed = true;
      }
    }
    if (rowFailed || !validation.ok) {
      failedRevisions.add(revision.id);
      continue;
    }
    const rowClaims: CmsMigrationUniqueClaim[] = [];
    let uniqueConflict: string | null = null;
    for (const field of uniqueFields) {
      const value = validation.data[field.id];
      if (value === undefined) continue;
      const normalized = normalizeCmsUniqueValue(toCoreField(field), value);
      const claimKey = `${field.id}\u0000${revision.locale}\u0000${normalized}`;
      const owner = claimOwners.get(claimKey);
      if (owner && owner !== entry.id) {
        uniqueConflict = field.key;
        break;
      }
      rowClaims.push({
        fieldId: field.id,
        scope: revision.locale,
        value: normalized,
        ownerEntryId: entry.id,
      });
    }
    if (uniqueConflict !== null) {
      failures.push({
        entryId: entry.id,
        revisionId: revision.id,
        locale: revision.locale,
        fieldKey: uniqueConflict,
        message: `Unique value is already claimed in locale ${revision.locale}.`,
      });
      failedRevisions.add(revision.id);
      continue;
    }
    for (const claim of rowClaims) {
      const key = `${claim.fieldId}\u0000${claim.scope}\u0000${claim.value}`;
      if (!claimOwners.has(key)) {
        claimOwners.set(key, claim.ownerEntryId);
        uniqueClaims.push(claim);
      }
    }
    convertedRevisions += 1;
    revisionUpdates.push({
      revisionId: revision.id,
      entryId: entry.id,
      data: validation.data,
    });
  }
  const addedFields = proposedFields.filter((field) => !existingById.has(field.id)).length;
  const removedFields = active.fields.filter((field) => !proposedIds.has(field.id)).length;
  const renamedFields = proposedFields.filter((field) => {
    const previous = existingById.get(field.id);
    return previous !== undefined && previous.key !== field.key;
  }).length;
  const report: CmsSchemaMigrationReport = {
    collectionKey,
    fromSchemaId: active.id,
    fromSchemaNumber: active.number,
    toSchemaNumber: active.number + 1,
    canPromote: failures.length === 0,
    summary: {
      fieldsAdded: addedFields,
      fieldsRemoved: removedFields,
      fieldsRenamed: renamedFields,
      fieldsTypeChanged: typeChanges.size,
      latestRevisions: latest.length,
      convertedRevisions,
      failedRevisions: failedRevisions.size,
    },
    changes: [...typeChanges.entries()].map(([fieldId, entry]) => ({
      fieldId,
      fieldKey: entry.field.key,
      fromType: entry.previousType,
      toType: entry.field.type,
      convertedValues: entry.convertedValues,
      failedValues: entry.failedValues,
    })),
    failures,
  };
  return {
    status: "planned",
    collection,
    schema: active,
    proposedFields,
    report,
    revisionUpdates,
    uniqueClaims,
  };
}

export type CmsExportOutcome =
  | { readonly status: "collection_missing" }
  | {
      readonly status: "ok";
      readonly schema: CmsSchemaRecord;
      readonly document: CmsExportDocument;
      readonly csv: string;
    };

export async function buildCmsExport(
  tx: UnitOfWorkContext,
  input: {
    readonly collectionKey: string;
    readonly locale: string | null;
    readonly at: number;
    readonly canRead?: (field: CmsSchemaFieldRecord) => boolean;
  },
): Promise<CmsExportOutcome> {
  const loaded = await tx.cms.getCollection(input.collectionKey);
  if (!loaded || !loaded[1]) return { status: "collection_missing" };
  const schema = loaded[1];
  const exportFields = schema.fields.filter(
    (field) => field.type !== "computed" && (input.canRead ? input.canRead(field) : true),
  );
  const fieldsById = new Map(exportFields.map((field) => [field.id, field]));
  const latest = await tx.cms.listLatestEntryRevisions(input.collectionKey);
  const selected = input.locale
    ? latest.filter((row) => row.revision.locale === input.locale)
    : latest;
  const toFields = (revision: CmsEntryRevisionRecord): Record<string, unknown> => {
    const result: Record<string, unknown> = {};
    for (const [fieldId, value] of Object.entries(revision.data)) {
      const field = fieldsById.get(fieldId);
      if (!field) continue;
      result[field.key] = value;
    }
    return result;
  };
  const document: CmsExportDocument = {
    format: "json",
    collectionKey: input.collectionKey,
    schemaId: schema.id,
    schemaNumber: schema.number,
    locale: input.locale,
    exportedAt: input.at,
    fields: exportFields.map((field) => ({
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
    entries: selected
      .slice()
      .sort(
        (left, right) =>
          left.entry.createdAt - right.entry.createdAt ||
          left.entry.id.localeCompare(right.entry.id) ||
          left.revision.locale.localeCompare(right.revision.locale),
      )
      .map((row) => ({
        locale: row.revision.locale,
        status: row.revision.status,
        fields: toFields(row.revision),
      })),
  };
  const headers = ["locale", ...exportFields.map((field) => field.key)];
  const csvRows = document.entries.map((entry) => [
    entry.locale,
    ...exportFields.map((field) => cmsCsvCellValue(entry.fields[field.key])),
  ]);
  return {
    status: "ok",
    schema,
    document,
    csv: stringifyCsvTable(headers, csvRows),
  };
}

export type CmsImportOutcome =
  | { readonly status: "collection_missing" }
  | { readonly status: "invalid_data"; readonly message: string }
  | { readonly status: "ok"; readonly report: CmsImportReport };

export async function runCmsImport(
  tx: UnitOfWorkContext,
  input: {
    readonly collectionKey: string;
    readonly format: "csv" | "json";
    readonly data: string;
    readonly defaultLocale: string;
    readonly configuredLocales: ReadonlySet<string>;
    readonly dryRun: boolean;
    readonly actorUserId: string;
    readonly traceId: string;
    readonly canWrite?: (field: CmsSchemaFieldRecord) => boolean;
    readonly at: number;
  },
): Promise<CmsImportOutcome> {
  const loaded = await tx.cms.getCollection(input.collectionKey);
  if (!loaded || !loaded[1]) return { status: "collection_missing" };
  const schema = loaded[1];
  const coreFields = schema.fields.map(toCoreField);
  const uniqueFields = schema.fields.filter((field) => field.unique);
  const existingLatest = await tx.cms.listLatestEntryRevisions(input.collectionKey);
  const existingClaims = new Map<string, string>();
  for (const row of existingLatest) {
    for (const field of uniqueFields) {
      const value = row.revision.data[field.id];
      if (value === undefined) continue;
      const normalized = normalizeCmsUniqueValue(toCoreField(field), value);
      existingClaims.set(
        `${field.id}\u0000${row.revision.locale}\u0000${normalized}`,
        row.entry.id,
      );
    }
  }
  interface ParsedRow {
    readonly row: number;
    readonly localeValue: string | null;
    readonly values: Record<string, unknown>;
    readonly issues: Array<{ fieldKey: string; message: string }>;
  }
  let parsedRows: ParsedRow[];
  if (input.format === "csv") {
    const table = parseCsvTable(input.data);
    if (!table.ok) return { status: "invalid_data", message: table.message };
    const allowed = new Set(["locale", ...schema.fields.map((field) => field.key)]);
    for (const header of table.headers) {
      if (!allowed.has(header)) {
        return {
          status: "invalid_data",
          message: `Unknown CSV column ${header}; expected locale or a field key.`,
        };
      }
    }
    parsedRows = table.rows.map((cells, index) => {
      const byHeader = new Map<string, string>();
      table.headers.forEach((header, column) => {
        byHeader.set(header, cells[column] ?? "");
      });
      const rawLocale = (byHeader.get("locale") ?? "").trim();
      const localeCandidate = rawLocale.length > 0 ? rawLocale : input.defaultLocale;
      const localeValue = input.configuredLocales.has(localeCandidate) ? localeCandidate : null;
      const values: Record<string, unknown> = {};
      const issues: Array<{ fieldKey: string; message: string }> = [];
      if (localeValue === null) {
        issues.push({
          fieldKey: "locale",
          message: "Locale is not configured or enabled.",
        });
      }
      for (const field of schema.fields) {
        const raw = byHeader.get(field.key) ?? "";
        const parsed = parseCsvCmsValue(toCoreField(field), raw);
        if (!parsed.ok) {
          issues.push({ fieldKey: field.key, message: parsed.message });
        } else if (!parsed.omit) {
          values[field.id] = parsed.value;
        }
      }
      return { row: index + 1, localeValue, values, issues };
    });
  } else {
    let payload: unknown;
    try {
      payload = JSON.parse(input.data);
    } catch {
      return { status: "invalid_data", message: "JSON data must be valid JSON." };
    }
    const entries = Array.isArray(payload)
      ? payload
      : payload !== null &&
          typeof payload === "object" &&
          !Array.isArray(payload) &&
          Array.isArray((payload as Record<string, unknown>).entries)
        ? ((payload as Record<string, unknown>).entries as unknown[])
        : null;
    if (!entries) {
      return {
        status: "invalid_data",
        message: "JSON import must be an array of entries or an object with an entries array.",
      };
    }
    parsedRows = entries.map((entry, index) => {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        return {
          row: index + 1,
          localeValue: null,
          values: {},
          issues: [{ fieldKey: "entry", message: "Each imported entry must be a JSON object." }],
        };
      }
      const record = entry as Record<string, unknown>;
      const rawLocale = typeof record.locale === "string" ? record.locale.trim() : "";
      const localeCandidate = rawLocale.length > 0 ? rawLocale : input.defaultLocale;
      const localeValue = input.configuredLocales.has(localeCandidate) ? localeCandidate : null;
      const issues: Array<{ fieldKey: string; message: string }> = [];
      if (localeValue === null) {
        issues.push({
          fieldKey: "locale",
          message: "Locale is not configured or enabled.",
        });
      }
      const fieldsRaw = record.fields;
      if (fieldsRaw === null || typeof fieldsRaw !== "object" || Array.isArray(fieldsRaw)) {
        issues.push({ fieldKey: "fields", message: "Entry must include a fields object." });
        return { row: index + 1, localeValue, values: {}, issues };
      }
      return {
        row: index + 1,
        localeValue,
        values: { ...(fieldsRaw as Record<string, unknown>) },
        issues,
      };
    });
  }

  const rows: CmsImportReport["rows"] = [];
  let acceptedRows = 0;
  for (const parsed of parsedRows) {
    const issues = [...parsed.issues];
    let validData: Record<string, unknown> | null = null;
    const rowClaims: Array<{ key: string; fieldId: string; scope: string; value: string }> = [];
    if (issues.length === 0 && parsed.localeValue !== null) {
      const schemaFieldsById = new Map(schema.fields.map((field) => [field.id, field]));
      const validation = validateCmsValues(coreFields, parsed.values, {
        canWrite: (coreField) => {
          if (!input.canWrite) return true;
          const record = schemaFieldsById.get(coreField.id);
          return record ? input.canWrite(record) : true;
        },
      });
      if (!validation.ok) {
        for (const issue of validation.errors) {
          issues.push({ fieldKey: issue.fieldKey, message: issue.message });
        }
      } else {
        for (const field of uniqueFields) {
          const value = validation.data[field.id];
          if (value === undefined) continue;
          const normalized = normalizeCmsUniqueValue(toCoreField(field), value);
          const key = `${field.id}\u0000${parsed.localeValue}\u0000${normalized}`;
          if (existingClaims.has(key)) {
            issues.push({
              fieldKey: field.key,
              message: `Unique value is already claimed in locale ${parsed.localeValue}.`,
            });
            break;
          }
          rowClaims.push({
            key,
            fieldId: field.id,
            scope: parsed.localeValue,
            value: normalized,
          });
        }
        if (issues.length === 0) validData = validation.data;
      }
    }
    if (issues.length > 0 || validData === null || parsed.localeValue === null) {
      rows.push({
        row: parsed.row,
        action: "rejected",
        entryId: null,
        revisionId: null,
        locale: parsed.localeValue,
        issues,
      });
      continue;
    }
    if (input.dryRun) {
      for (const claim of rowClaims) existingClaims.set(claim.key, "preview");
      acceptedRows += 1;
      rows.push({
        row: parsed.row,
        action: "accepted",
        entryId: null,
        revisionId: null,
        locale: parsed.localeValue,
        issues: [],
      });
      continue;
    }
    const outcome = await tx.cms.createEntryRevision({
      collectionKey: input.collectionKey,
      schemaId: schema.id,
      locale: parsed.localeValue,
      values: validData,
      ...(input.canWrite ? { canWrite: input.canWrite } : {}),
      at: input.at,
    });
    if (outcome.status === "invalid_values") {
      rows.push({
        row: parsed.row,
        action: "rejected",
        entryId: null,
        revisionId: null,
        locale: parsed.localeValue,
        issues: outcome.errors.map((issue) => ({
          fieldKey: issue.fieldKey,
          message: issue.message,
        })),
      });
      continue;
    }
    if (outcome.status === "unique_conflict") {
      rows.push({
        row: parsed.row,
        action: "rejected",
        entryId: null,
        revisionId: null,
        locale: parsed.localeValue,
        issues: [
          {
            fieldKey: outcome.fieldKey,
            message: `Unique value is already claimed in locale ${parsed.localeValue}.`,
          },
        ],
      });
      continue;
    }
    if (outcome.status !== "ok") {
      rows.push({
        row: parsed.row,
        action: "rejected",
        entryId: null,
        revisionId: null,
        locale: parsed.localeValue,
        issues: [{ fieldKey: "entry", message: "Entry could not be imported." }],
      });
      continue;
    }
    for (const claim of rowClaims) existingClaims.set(claim.key, outcome.entry.id);
    await tx.audit.append({
      actorKey: `user:${input.actorUserId}`,
      action: "cms.revised",
      targetKey: `cms_entry:${outcome.entry.id}`,
      outcome: "success",
      change: {
        entryId: outcome.entry.id,
        revisionId: outcome.revision.id,
        collectionKey: input.collectionKey,
        schemaId: outcome.revision.schemaId,
        locale: outcome.revision.locale,
        valueCount: Object.keys(outcome.revision.data).length,
        status: outcome.revision.status,
      },
      trace: input.traceId,
      at: input.at,
    });
    const streamSequence = await tx.outbox.nextStreamSequence("cms_entry", outcome.entry.id);
    await tx.outbox.append({
      aggregateType: "cms_entry",
      aggregateId: outcome.entry.id,
      streamSequence,
      eventType: "cms.revised",
      eventVersion: 1,
      occurredAt: input.at,
      trace: input.traceId,
      payload: { entryId: outcome.entry.id, revisionId: outcome.revision.id },
      availableAt: input.at,
    });
    acceptedRows += 1;
    rows.push({
      row: parsed.row,
      action: "created",
      entryId: outcome.entry.id,
      revisionId: outcome.revision.id,
      locale: parsed.localeValue,
      issues: [],
    });
  }
  return {
    status: "ok",
    report: {
      collectionKey: input.collectionKey,
      format: input.format,
      dryRun: input.dryRun,
      schemaId: schema.id,
      schemaNumber: schema.number,
      defaultLocale: input.defaultLocale,
      totalRows: rows.length,
      acceptedRows,
      rejectedRows: rows.length - acceptedRows,
      rows,
    },
  };
}
