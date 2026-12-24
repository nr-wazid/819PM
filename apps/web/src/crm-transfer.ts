import { createHash } from "node:crypto";
import type {
  CrmBulkApplyResponse,
  CrmBulkChanges,
  CrmBulkOutcome,
  CrmBulkPreviewRequest,
  CrmBulkPreviewResponse,
  CrmExportResponse,
  CrmImportRequest,
  CrmImportResponse,
  CrmImportRow,
  CrmImportRowOutcome,
  CrmTag,
  CrmTagSummary,
} from "@sbp/contracts";
import {
  applyContactFieldMasks,
  type CrmCustomFieldValue,
  mergeCrmCustomFields,
  type NormalizedCrmTag,
  newId,
  normalizeCrmCustomFields,
  normalizeCrmTag,
  normalizeCrmTags,
} from "@sbp/core";
import type {
  CrmContactRecord,
  CrmImportRunRecord,
  CrmTagRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { type PolicySnapshot, resolveActiveFieldMasks } from "@sbp/permissions";
import {
  type CrmAccess,
  normalizeCrmChannels,
  recalculateLeadScoresForContact,
  resolveCanonicalContact,
  resolveCrmAccess,
} from "./crm";
import { enqueueStaffContactSearchRefresh } from "./search-hooks";

export interface NormalizedContactChanges {
  readonly addTags: readonly NormalizedCrmTag[];
  readonly removeTags: readonly NormalizedCrmTag[];
  readonly fields: Readonly<Record<string, CrmCustomFieldValue | null>>;
}

export type NormalizeContactChangesResult =
  | { readonly ok: true; readonly changes: NormalizedContactChanges }
  | {
      readonly ok: false;
      readonly reason: "invalid_tag" | "invalid_field" | "empty_changes" | "tag_conflict";
    };

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      result[key] = canonicalValue(source[key]);
    }
    return result;
  }
  return value;
}

export function canonicalRequestHash(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalValue(value)))
    .digest("hex");
}

async function crmIdempotencyScope(
  tx: UnitOfWorkContext,
  userId: string,
): Promise<{ installationId: string; actorKey: string }> {
  const installation = await tx.installations.getSingleton();
  return {
    installationId: installation?.id ?? "",
    actorKey: `user:${userId}`,
  };
}

export function normalizeCrmBulkChanges(input: CrmBulkChanges): NormalizeContactChangesResult {
  const addResult = normalizeCrmTags(input.addTags ?? []);
  if (!addResult.ok) return { ok: false, reason: "invalid_tag" };
  const removeResult = normalizeCrmTags(input.removeTags ?? []);
  if (!removeResult.ok) return { ok: false, reason: "invalid_tag" };
  const removeSet = new Set(removeResult.tags.map((tag) => tag.normalized));
  if (addResult.tags.some((tag) => removeSet.has(tag.normalized))) {
    return { ok: false, reason: "tag_conflict" };
  }
  let fields: Readonly<Record<string, CrmCustomFieldValue | null>> = {};
  if (input.fields !== undefined) {
    const normalizedFields = normalizeCrmCustomFields(input.fields);
    if (!normalizedFields.ok) return { ok: false, reason: "invalid_field" };
    fields = normalizedFields.changes;
  }
  if (
    addResult.tags.length === 0 &&
    removeResult.tags.length === 0 &&
    Object.keys(fields).length === 0
  ) {
    return { ok: false, reason: "empty_changes" };
  }
  return {
    ok: true,
    changes: {
      addTags: addResult.tags,
      removeTags: removeResult.tags,
      fields,
    },
  };
}

export interface ResolvedContactChanges {
  readonly addTags: readonly NormalizedCrmTag[];
  readonly removeTags: readonly NormalizedCrmTag[];
  readonly fields: Record<string, unknown>;
  readonly changedFieldKeys: readonly string[];
  readonly fieldsChanged: boolean;
  readonly changed: boolean;
}

export async function resolveCrmContactChanges(
  tx: UnitOfWorkContext,
  contact: CrmContactRecord,
  changes: NormalizedContactChanges,
): Promise<ResolvedContactChanges> {
  const existingTags = await tx.crm.listTagsForContact(contact.id);
  const existingNormalized = new Set(existingTags.map((tag) => tag.normalized));
  const addTags = changes.addTags.filter((tag) => !existingNormalized.has(tag.normalized));
  const removeTags = changes.removeTags.filter((tag) => existingNormalized.has(tag.normalized));
  const merged = mergeCrmCustomFields(contact.fields, changes.fields);
  const fieldsChanged = merged.changedKeys.length > 0;
  return {
    addTags,
    removeTags,
    fields: merged.fields,
    changedFieldKeys: merged.changedKeys,
    fieldsChanged,
    changed: addTags.length > 0 || removeTags.length > 0 || fieldsChanged,
  };
}

function initialFieldsFromChanges(changes: Readonly<Record<string, CrmCustomFieldValue | null>>): {
  fields: Record<string, unknown>;
  count: number;
} {
  const fields: Record<string, unknown> = {};
  let count = 0;
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) continue;
    fields[key] = value;
    count += 1;
  }
  return { fields, count };
}

function tagToContract(tag: CrmTagRecord): CrmTag {
  return {
    id: tag.id,
    contactId: tag.contactId,
    label: tag.label,
    normalized: tag.normalized,
    createdAt: tag.createdAt,
  };
}

async function ensureImportChannels(
  tx: UnitOfWorkContext,
  input: {
    contactId: string;
    channels: readonly {
      readonly kind: "email" | "phone" | "subject";
      readonly normalized: string;
      readonly verified: boolean;
    }[];
    at: number;
  },
): Promise<number> {
  const existing = await tx.crm.listChannels(input.contactId);
  const keys = new Set(existing.map((channel) => `${channel.kind}:${channel.normalized}`));
  let added = 0;
  for (const channel of input.channels) {
    const key = `${channel.kind}:${channel.normalized}`;
    if (keys.has(key)) continue;
    await tx.crm.addChannel({
      contactId: input.contactId,
      kind: channel.kind,
      normalized: channel.normalized,
      verifiedAt: channel.verified ? input.at : null,
      at: input.at,
    });
    keys.add(key);
    added += 1;
  }
  return added;
}

async function resolveAccessibleContact(
  tx: UnitOfWorkContext,
  access: CrmAccess,
  contactId: string,
  lock: boolean,
): Promise<CrmContactRecord | null> {
  const resolved = await resolveCanonicalContact(tx, contactId);
  if (!resolved || resolved.state === "merged" || !access.canAccessContact(resolved)) return null;
  if (!lock) return resolved;
  const locked = await tx.crm.getContactForUpdate(resolved.id);
  if (!locked || locked.state === "merged" || !access.canAccessContact(locked)) return null;
  return locked;
}

export type CrmTagAddOutcome =
  | { readonly status: "ok"; readonly tag: CrmTagRecord; readonly created: boolean }
  | { readonly status: "invalid" }
  | { readonly status: "missing" }
  | { readonly status: "forbidden" };

export async function addCrmContactTag(
  tx: UnitOfWorkContext,
  input: {
    snapshot: PolicySnapshot;
    userId: string;
    contactId: string;
    label: string;
    at: number;
    traceId: string;
  },
): Promise<CrmTagAddOutcome> {
  const access = resolveCrmAccess(input.snapshot, input.userId);
  if (!access.hasAny) return { status: "forbidden" };
  const normalized = normalizeCrmTag(input.label);
  if (!normalized) return { status: "invalid" };
  const target = await resolveAccessibleContact(tx, access, input.contactId, true);
  if (!target) {
    const exists = await tx.crm.getContact(input.contactId);
    return exists ? { status: "forbidden" } : { status: "missing" };
  }
  const existing = await tx.crm.getTagForContact(target.id, normalized.normalized);
  if (existing) return { status: "ok", tag: existing, created: false };
  const tag = await tx.crm.createTag({
    contactId: target.id,
    label: normalized.label,
    normalized: normalized.normalized,
    at: input.at,
  });
  await tx.audit.append({
    actorKey: `user:${input.userId}`,
    action: "crm.tag_added",
    targetKey: `crm_contact:${target.id}`,
    outcome: "success",
    change: { contactId: target.id, tagId: tag.id },
    trace: input.traceId,
    at: input.at,
  });
  return { status: "ok", tag, created: true };
}

export type CrmTagRemoveOutcome =
  | { readonly status: "ok"; readonly removed: boolean }
  | { readonly status: "invalid" }
  | { readonly status: "missing" }
  | { readonly status: "forbidden" };

export async function removeCrmContactTag(
  tx: UnitOfWorkContext,
  input: {
    snapshot: PolicySnapshot;
    userId: string;
    contactId: string;
    label: string;
    at: number;
    traceId: string;
  },
): Promise<CrmTagRemoveOutcome> {
  const access = resolveCrmAccess(input.snapshot, input.userId);
  if (!access.hasAny) return { status: "forbidden" };
  const normalized = normalizeCrmTag(input.label);
  if (!normalized) return { status: "invalid" };
  const target = await resolveAccessibleContact(tx, access, input.contactId, true);
  if (!target) {
    const exists = await tx.crm.getContact(input.contactId);
    return exists ? { status: "forbidden" } : { status: "missing" };
  }
  const existing = await tx.crm.getTagForContact(target.id, normalized.normalized);
  if (!existing) return { status: "ok", removed: false };
  const removed = await tx.crm.removeTag(target.id, normalized.normalized);
  if (removed) {
    await tx.audit.append({
      actorKey: `user:${input.userId}`,
      action: "crm.tag_removed",
      targetKey: `crm_contact:${target.id}`,
      outcome: "success",
      change: { contactId: target.id, tagId: existing.id },
      trace: input.traceId,
      at: input.at,
    });
  }
  return { status: "ok", removed };
}

export async function listCrmContactTags(
  tx: UnitOfWorkContext,
  input: { snapshot: PolicySnapshot; userId: string; contactId: string },
): Promise<
  | { readonly status: "ok"; readonly tags: readonly CrmTag[] }
  | { readonly status: "missing" }
  | { readonly status: "forbidden" }
> {
  const access = resolveCrmAccess(input.snapshot, input.userId);
  if (!access.hasAny) return { status: "forbidden" };
  const resolved = await resolveCanonicalContact(tx, input.contactId);
  if (!resolved) return { status: "missing" };
  if (resolved.state === "merged") return { status: "missing" };
  if (!access.canAccessContact(resolved)) return { status: "forbidden" };
  const tags = await tx.crm.listTagsForContact(resolved.id);
  return { status: "ok", tags: tags.map(tagToContract) };
}

export async function listCrmTagSummaries(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  userId: string,
): Promise<readonly CrmTagSummary[]> {
  const access = resolveCrmAccess(snapshot, userId);
  if (!access.hasAny) return [];
  const visible = new Set(
    (await tx.crm.listContacts())
      .filter((contact) => contact.state !== "merged" && access.canAccessContact(contact))
      .map((contact) => contact.id),
  );
  const grouped = new Map<string, { label: string; normalized: string; contactIds: Set<string> }>();
  for (const tag of await tx.crm.listTags()) {
    if (!visible.has(tag.contactId)) continue;
    const entry = grouped.get(tag.normalized) ?? {
      label: tag.label,
      normalized: tag.normalized,
      contactIds: new Set<string>(),
    };
    entry.contactIds.add(tag.contactId);
    grouped.set(tag.normalized, entry);
  }
  return [...grouped.values()]
    .sort((left, right) => left.normalized.localeCompare(right.normalized))
    .map((entry) => ({
      label: entry.label,
      normalized: entry.normalized,
      contactCount: entry.contactIds.size,
    }));
}

export type CrmFieldsUpdateOutcome =
  | {
      readonly status: "ok";
      readonly contactId: string;
      readonly changedFieldCount: number;
      readonly revision: number;
    }
  | { readonly status: "invalid" }
  | { readonly status: "missing" }
  | { readonly status: "forbidden" };

export async function updateCrmContactFields(
  tx: UnitOfWorkContext,
  input: {
    snapshot: PolicySnapshot;
    userId: string;
    contactId: string;
    fields: Record<string, unknown>;
    at: number;
    traceId: string;
  },
): Promise<CrmFieldsUpdateOutcome> {
  const access = resolveCrmAccess(input.snapshot, input.userId);
  if (!access.hasAny) return { status: "forbidden" };
  const normalized = normalizeCrmCustomFields(input.fields);
  if (!normalized.ok || Object.keys(normalized.changes).length === 0) {
    return { status: "invalid" };
  }
  const target = await resolveAccessibleContact(tx, access, input.contactId, true);
  if (!target) {
    const exists = await tx.crm.getContact(input.contactId);
    return exists ? { status: "forbidden" } : { status: "missing" };
  }
  const resolved = await resolveCrmContactChanges(tx, target, {
    addTags: [],
    removeTags: [],
    fields: normalized.changes,
  });
  if (!resolved.fieldsChanged) {
    return {
      status: "ok",
      contactId: target.id,
      changedFieldCount: 0,
      revision: target.revision,
    };
  }
  const updated = await tx.crm.updateContact({
    id: target.id,
    fields: resolved.fields,
    at: input.at,
  });
  if (!updated) return { status: "missing" };
  await enqueueStaffContactSearchRefresh(tx, {
    contactId: updated.id,
    at: input.at,
    trace: input.traceId,
  });
  await tx.audit.append({
    actorKey: `user:${input.userId}`,
    action: "crm.contact_fields_updated",
    targetKey: `crm_contact:${updated.id}`,
    outcome: "success",
    change: {
      contactId: updated.id,
      changedFieldCount: resolved.changedFieldKeys.length,
      revision: updated.revision,
    },
    trace: input.traceId,
    at: input.at,
  });
  return {
    status: "ok",
    contactId: updated.id,
    changedFieldCount: resolved.changedFieldKeys.length,
    revision: updated.revision,
  };
}

export type CrmBulkPreviewServiceOutcome =
  | { readonly status: "ok"; readonly response: CrmBulkPreviewResponse }
  | { readonly status: "invalid" }
  | { readonly status: "forbidden" };

export async function previewCrmBulk(
  tx: UnitOfWorkContext,
  input: {
    snapshot: PolicySnapshot;
    userId: string;
    request: CrmBulkPreviewRequest;
  },
): Promise<CrmBulkPreviewServiceOutcome> {
  const access = resolveCrmAccess(input.snapshot, input.userId);
  if (!access.hasAny) return { status: "forbidden" };
  const normalized = normalizeCrmBulkChanges(input.request.changes);
  if (!normalized.ok) return { status: "invalid" };
  const outcomes: Array<{
    targetId: string;
    outcome: "would_update" | "would_skip";
    reason: string | null;
    tagsAdded: number;
    tagsRemoved: number;
    fieldsChanged: number;
  }> = [];
  for (const targetId of input.request.targetIds) {
    const contact = await resolveCanonicalContact(tx, targetId);
    if (!contact || contact.state === "merged" || !access.canAccessContact(contact)) {
      outcomes.push({
        targetId,
        outcome: "would_skip",
        reason: "contact_unavailable",
        tagsAdded: 0,
        tagsRemoved: 0,
        fieldsChanged: 0,
      });
      continue;
    }
    const resolved = await resolveCrmContactChanges(tx, contact, normalized.changes);
    if (!resolved.changed) {
      outcomes.push({
        targetId,
        outcome: "would_skip",
        reason: "no_change",
        tagsAdded: 0,
        tagsRemoved: 0,
        fieldsChanged: 0,
      });
      continue;
    }
    outcomes.push({
      targetId,
      outcome: "would_update",
      reason: null,
      tagsAdded: resolved.addTags.length,
      tagsRemoved: resolved.removeTags.length,
      fieldsChanged: resolved.changedFieldKeys.length,
    });
  }
  const wouldUpdate = outcomes.filter((entry) => entry.outcome === "would_update").length;
  return {
    status: "ok",
    response: {
      wouldUpdate,
      skipped: outcomes.length - wouldUpdate,
      outcomes,
    },
  };
}

function bulkResponseFromOutcomes(input: {
  runId: string;
  idempotencyKey: string;
  replayed: boolean;
  outcomes: readonly CrmBulkOutcome[];
  updated: number;
  skipped: number;
  tagsAdded: number;
  tagsRemoved: number;
  fieldsChanged: number;
}): CrmBulkApplyResponse {
  return {
    runId: input.runId,
    idempotencyKey: input.idempotencyKey,
    replayed: input.replayed,
    updated: input.updated,
    skipped: input.skipped,
    tagsAdded: input.tagsAdded,
    tagsRemoved: input.tagsRemoved,
    fieldsChanged: input.fieldsChanged,
    outcomes: [...input.outcomes],
  };
}

function bulkResponseFromRecord(
  record: {
    readonly id: string;
    readonly idempotencyKey: string;
    readonly updatedCount: number;
    readonly skippedCount: number;
    readonly tagsAdded: number;
    readonly tagsRemoved: number;
    readonly fieldsChanged: number;
    readonly outcomes: readonly Record<string, unknown>[];
  },
  replayed: boolean,
): CrmBulkApplyResponse {
  return bulkResponseFromOutcomes({
    runId: record.id,
    idempotencyKey: record.idempotencyKey,
    replayed,
    outcomes: record.outcomes as unknown as readonly CrmBulkOutcome[],
    updated: record.updatedCount,
    skipped: record.skippedCount,
    tagsAdded: record.tagsAdded,
    tagsRemoved: record.tagsRemoved,
    fieldsChanged: record.fieldsChanged,
  });
}

export type CrmBulkApplyServiceOutcome =
  | { readonly status: "ok"; readonly response: CrmBulkApplyResponse }
  | { readonly status: "invalid" }
  | { readonly status: "forbidden" }
  | { readonly status: "conflict" };

export async function applyCrmBulk(
  tx: UnitOfWorkContext,
  input: {
    snapshot: PolicySnapshot;
    userId: string;
    idempotencyKey: string;
    targetIds: readonly string[];
    changes: CrmBulkChanges;
    requestHashSource?: unknown;
    at: number;
    traceId: string;
  },
): Promise<CrmBulkApplyServiceOutcome> {
  const access = resolveCrmAccess(input.snapshot, input.userId);
  if (!access.hasAny) return { status: "forbidden" };
  const normalized = normalizeCrmBulkChanges(input.changes);
  if (!normalized.ok) return { status: "invalid" };
  const requestHash =
    input.requestHashSource !== undefined
      ? canonicalRequestHash(input.requestHashSource)
      : canonicalRequestHash({ targetIds: input.targetIds, changes: input.changes });
  const scope = await crmIdempotencyScope(tx, input.userId);
  const existing = await tx.crm.getBulkRunByIdempotencyKey({
    ...scope,
    idempotencyKey: input.idempotencyKey,
  });
  if (existing) {
    if (existing.requestHash !== requestHash) return { status: "conflict" };
    return { status: "ok", response: bulkResponseFromRecord(existing, true) };
  }
  const runId = newId();
  const outcomes: CrmBulkOutcome[] = [];
  for (const targetId of input.targetIds) {
    const contact = await resolveCanonicalContact(tx, targetId);
    if (!contact || contact.state === "merged" || !access.canAccessContact(contact)) {
      outcomes.push({
        targetId,
        outcome: "skipped",
        reason: "contact_unavailable",
        contactId: null,
        revision: null,
        tagsAdded: 0,
        tagsRemoved: 0,
        fieldsChanged: 0,
      });
      continue;
    }
    const locked = await tx.crm.getContactForUpdate(contact.id);
    if (!locked || locked.state === "merged" || !access.canAccessContact(locked)) {
      outcomes.push({
        targetId,
        outcome: "skipped",
        reason: "contact_unavailable",
        contactId: null,
        revision: null,
        tagsAdded: 0,
        tagsRemoved: 0,
        fieldsChanged: 0,
      });
      continue;
    }
    const resolved = await resolveCrmContactChanges(tx, locked, normalized.changes);
    if (!resolved.changed) {
      outcomes.push({
        targetId,
        outcome: "skipped",
        reason: "no_change",
        contactId: null,
        revision: null,
        tagsAdded: 0,
        tagsRemoved: 0,
        fieldsChanged: 0,
      });
      continue;
    }
    let updated = locked;
    if (resolved.fieldsChanged) {
      const changed = await tx.crm.updateContact({
        id: locked.id,
        fields: resolved.fields,
        at: input.at,
      });
      if (!changed) {
        outcomes.push({
          targetId,
          outcome: "skipped",
          reason: "contact_unavailable",
          contactId: null,
          revision: null,
          tagsAdded: 0,
          tagsRemoved: 0,
          fieldsChanged: 0,
        });
        continue;
      }
      updated = changed;
      await enqueueStaffContactSearchRefresh(tx, {
        contactId: changed.id,
        at: input.at,
        trace: input.traceId,
      });
    }
    for (const tag of resolved.addTags) {
      await tx.crm.createTag({
        contactId: locked.id,
        label: tag.label,
        normalized: tag.normalized,
        at: input.at,
      });
    }
    for (const tag of resolved.removeTags) {
      await tx.crm.removeTag(locked.id, tag.normalized);
    }
    outcomes.push({
      targetId,
      outcome: "updated",
      reason: null,
      contactId: locked.id,
      revision: updated.revision,
      tagsAdded: resolved.addTags.length,
      tagsRemoved: resolved.removeTags.length,
      fieldsChanged: resolved.changedFieldKeys.length,
    });
  }
  const updatedCount = outcomes.filter((entry) => entry.outcome === "updated").length;
  const skippedCount = outcomes.length - updatedCount;
  const tagsAdded = outcomes.reduce((sum, entry) => sum + entry.tagsAdded, 0);
  const tagsRemoved = outcomes.reduce((sum, entry) => sum + entry.tagsRemoved, 0);
  const fieldsChanged = outcomes.reduce((sum, entry) => sum + entry.fieldsChanged, 0);
  await tx.crm.createBulkRun({
    ...scope,
    id: runId,
    idempotencyKey: input.idempotencyKey,
    requestHash,
    targetCount: outcomes.length,
    updatedCount,
    skippedCount,
    tagsAdded,
    tagsRemoved,
    fieldsChanged,
    outcomes: outcomes.map((entry) => ({ ...entry })),
    at: input.at,
  });
  for (const skipped of outcomes.filter((entry) => entry.outcome === "skipped")) {
    await tx.audit.append({
      actorKey: `user:${input.userId}`,
      action: "crm.bulk_target_skipped",
      targetKey: `crm_contact:${skipped.targetId}`,
      outcome: "success",
      change: {
        runId,
        targetId: skipped.targetId,
        reason: skipped.reason,
      },
      trace: input.traceId,
      at: input.at,
    });
  }
  await tx.audit.append({
    actorKey: `user:${input.userId}`,
    action: "crm.bulk_updated",
    targetKey: `crm_bulk_run:${runId}`,
    outcome: "success",
    change: {
      runId,
      targetCount: outcomes.length,
      updatedCount,
      skippedCount,
      tagsAdded,
      tagsRemoved,
      fieldsChanged,
    },
    trace: input.traceId,
    at: input.at,
  });
  await tx.outbox.append({
    aggregateType: "crm_bulk_run",
    aggregateId: runId,
    streamSequence: 1,
    eventType: "crm.bulk.completed",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: {
      runId,
      targetCount: outcomes.length,
      updatedCount,
      skippedCount,
      tagsAdded,
      tagsRemoved,
      fieldsChanged,
    },
    availableAt: input.at,
  });
  return {
    status: "ok",
    response: bulkResponseFromOutcomes({
      runId,
      idempotencyKey: input.idempotencyKey,
      replayed: false,
      outcomes,
      updated: updatedCount,
      skipped: skippedCount,
      tagsAdded,
      tagsRemoved,
      fieldsChanged,
    }),
  };
}

function importResponseFromRecord(
  record: CrmImportRunRecord,
  replayed: boolean,
): CrmImportResponse {
  return {
    runId: record.id,
    idempotencyKey: record.idempotencyKey,
    replayed,
    totalRows: record.totalRows,
    created: record.createdCount,
    updated: record.updatedCount,
    candidates: record.candidateCount,
    skipped: record.skippedCount,
    errors: record.errorCount,
    rows: record.outcomes as unknown as CrmImportRowOutcome[],
  };
}

export type CrmImportServiceOutcome =
  | { readonly status: "ok"; readonly response: CrmImportResponse }
  | { readonly status: "forbidden" }
  | { readonly status: "conflict" };

interface ImportRowContext {
  readonly tx: UnitOfWorkContext;
  readonly access: CrmAccess;
  readonly userId: string;
  readonly idempotencyKey: string;
  readonly runId: string;
  readonly rowNumber: number;
  readonly rowKey: string;
  readonly row: CrmImportRow;
  readonly at: number;
  readonly traceId: string;
}

function importRowOutcome(
  input: Pick<ImportRowContext, "rowNumber" | "rowKey">,
  outcome: CrmImportRowOutcome["outcome"],
  fields: Partial<
    Pick<
      CrmImportRowOutcome,
      "reason" | "contactId" | "reviewId" | "channelsAdded" | "tagsAdded" | "fieldsChanged"
    >
  > = {},
): CrmImportRowOutcome {
  return {
    rowNumber: input.rowNumber,
    rowKey: input.rowKey,
    outcome,
    reason: fields.reason ?? null,
    contactId: fields.contactId ?? null,
    reviewId: fields.reviewId ?? null,
    channelsAdded: fields.channelsAdded ?? 0,
    tagsAdded: fields.tagsAdded ?? 0,
    fieldsChanged: fields.fieldsChanged ?? 0,
  };
}

async function processImportRow(input: ImportRowContext): Promise<CrmImportRowOutcome> {
  const { tx, access, row, rowNumber, rowKey, at, traceId } = input;
  const base = { rowNumber, rowKey };
  const hasMutation =
    row.display !== undefined ||
    (row.channels !== undefined && row.channels.length > 0) ||
    (row.tags !== undefined && row.tags.length > 0) ||
    (row.fields !== undefined && Object.keys(row.fields).length > 0);
  if (!hasMutation) {
    return importRowOutcome(base, "error", { reason: "empty_row" });
  }
  const tagResult = normalizeCrmTags(row.tags ?? []);
  if (!tagResult.ok) return importRowOutcome(base, "error", { reason: "invalid_tag" });
  let fieldChanges: Readonly<Record<string, CrmCustomFieldValue | null>> = {};
  if (row.fields !== undefined) {
    const normalizedFields = normalizeCrmCustomFields(row.fields);
    if (!normalizedFields.ok) {
      return importRowOutcome(base, "error", { reason: "invalid_field" });
    }
    fieldChanges = normalizedFields.changes;
  }
  const normalizedChannels = normalizeCrmChannels(
    (row.channels ?? []).map((channel) => ({
      kind: channel.kind,
      value: channel.value,
      ...(channel.verified !== undefined ? { verified: channel.verified } : {}),
    })),
  );
  if (!normalizedChannels.ok) {
    return importRowOutcome(base, "error", { reason: "invalid_channel" });
  }
  let display: string | null = null;
  if (row.display !== undefined) {
    const trimmed = row.display.trim();
    if (trimmed.length === 0 || trimmed.length > 200) {
      return importRowOutcome(base, "error", { reason: "invalid_display" });
    }
    display = trimmed;
  }
  const verifiedSubject = normalizedChannels.channels.find(
    (channel) => channel.kind === "subject" && channel.verified,
  );

  let targetContact: CrmContactRecord | null = null;
  const quarantineIds = new Set<string>();
  let ambiguousVerifiedSubject = false;
  if (row.contactId !== undefined) {
    const canonical = await resolveCanonicalContact(tx, row.contactId);
    if (!canonical || canonical.state === "merged" || !access.canAccessContact(canonical)) {
      return importRowOutcome(base, "skipped", { reason: "contact_unavailable" });
    }
    targetContact = canonical;
  } else if (verifiedSubject) {
    const matches = await tx.crm.findChannelMatches("subject", verifiedSubject.normalized);
    const unique = new Map<string, CrmContactRecord>();
    for (const match of matches) {
      if (match.channel.verifiedAt === null) continue;
      const canonical = await resolveCanonicalContact(tx, match.contact.id);
      if (canonical && canonical.state !== "merged") unique.set(canonical.id, canonical);
    }
    if (unique.size > 1) {
      ambiguousVerifiedSubject = true;
      for (const id of unique.keys()) quarantineIds.add(id);
    } else {
      const matched = [...unique.values()][0] ?? null;
      if (matched) {
        if (!access.canAccessContact(matched)) {
          return importRowOutcome(base, "skipped", { reason: "contact_unavailable" });
        }
        targetContact = matched;
      }
    }
  }
  if (targetContact === null && quarantineIds.size === 0) {
    for (const channel of normalizedChannels.channels) {
      const matches = await tx.crm.findChannelMatches(channel.kind, channel.normalized);
      for (const match of matches) {
        const canonical = await resolveCanonicalContact(tx, match.contact.id);
        if (canonical && canonical.state !== "merged") quarantineIds.add(canonical.id);
      }
    }
  }

  if (targetContact) {
    const locked = await tx.crm.getContactForUpdate(targetContact.id);
    if (!locked || locked.state === "merged" || !access.canAccessContact(locked)) {
      return importRowOutcome(base, "skipped", { reason: "contact_unavailable" });
    }
    const resolved = await resolveCrmContactChanges(tx, locked, {
      addTags: tagResult.tags,
      removeTags: [],
      fields: fieldChanges,
    });
    const existingChannels = await tx.crm.listChannels(locked.id);
    const existingKeys = new Set(
      existingChannels.map((channel) => `${channel.kind}:${channel.normalized}`),
    );
    const newChannels = normalizedChannels.channels.filter(
      (channel) => !existingKeys.has(`${channel.kind}:${channel.normalized}`),
    );
    const displayChanged = display !== null && display !== locked.display;
    const changed = resolved.changed || displayChanged || newChannels.length > 0;
    if (!changed) {
      return importRowOutcome(base, "skipped", { reason: "no_change" });
    }
    const updated =
      displayChanged || resolved.fieldsChanged
        ? await tx.crm.updateContact({
            id: locked.id,
            ...(displayChanged && display !== null ? { display } : {}),
            ...(resolved.fieldsChanged ? { fields: resolved.fields } : {}),
            at,
          })
        : locked;
    if (!updated) {
      return importRowOutcome(base, "skipped", { reason: "contact_unavailable" });
    }
    for (const tag of resolved.addTags) {
      await tx.crm.createTag({
        contactId: locked.id,
        label: tag.label,
        normalized: tag.normalized,
        at,
      });
    }
    const channelsAdded = await ensureImportChannels(tx, {
      contactId: locked.id,
      channels: newChannels,
      at,
    });
    if (displayChanged || resolved.fieldsChanged || channelsAdded > 0) {
      await enqueueStaffContactSearchRefresh(tx, {
        contactId: locked.id,
        at,
        trace: traceId,
      });
    }
    await recalculateLeadScoresForContact(tx, locked.id, at);
    await tx.audit.append({
      actorKey: `user:${input.userId}`,
      action: "crm.contact_import_updated",
      targetKey: `crm_contact:${locked.id}`,
      outcome: "success",
      change: {
        runId: input.runId,
        rowNumber,
        contactId: locked.id,
        channelCount: channelsAdded,
        tagCount: resolved.addTags.length,
        fieldCount: resolved.changedFieldKeys.length,
        sharedFieldsUpdated: resolved.fieldsChanged || displayChanged,
        revision: updated.revision,
      },
      trace: traceId,
      at,
    });
    return importRowOutcome(base, "updated", {
      contactId: locked.id,
      channelsAdded,
      tagsAdded: resolved.addTags.length,
      fieldsChanged: resolved.changedFieldKeys.length,
    });
  }

  const initialFields = initialFieldsFromChanges(fieldChanges);
  if (quarantineIds.size > 0) {
    const candidateDisplay = display ?? "Unverified enquiry";
    const contact = await tx.crm.createContact({
      display: candidateDisplay,
      ownerUserId: access.full ? null : input.userId,
      state: "candidate",
      fields: initialFields.fields,
      at,
    });
    const channelsAdded = await ensureImportChannels(tx, {
      contactId: contact.id,
      channels: normalizedChannels.channels,
      at,
    });
    for (const tag of tagResult.tags) {
      await tx.crm.createTag({
        contactId: contact.id,
        label: tag.label,
        normalized: tag.normalized,
        at,
      });
    }
    const review = await tx.crm.createReview({
      kind: quarantineIds.size > 1 ? "ambiguous_channel" : "duplicate_candidate",
      candidateContactIds: [...quarantineIds].sort(),
      newContactId: contact.id,
      sourceKey: `import:${input.idempotencyKey}:${rowNumber}`.slice(0, 200),
      detail: {
        candidateCount: quarantineIds.size,
        matchedChannelKinds: [
          ...new Set(normalizedChannels.channels.map((channel) => channel.kind)),
        ].sort(),
        source: "import",
        rowNumber,
        ...(ambiguousVerifiedSubject ? { ambiguousSubject: true } : {}),
      },
      at,
    });
    await enqueueStaffContactSearchRefresh(tx, { contactId: contact.id, at, trace: traceId });
    await tx.audit.append({
      actorKey: `user:${input.userId}`,
      action: "crm.contact_imported",
      targetKey: `crm_contact:${contact.id}`,
      outcome: "success",
      change: {
        runId: input.runId,
        rowNumber,
        contactId: contact.id,
        state: contact.state,
        channelCount: channelsAdded,
        tagCount: tagResult.tags.length,
        fieldCount: initialFields.count,
        reviewId: review.id,
      },
      trace: traceId,
      at,
    });
    await tx.audit.append({
      actorKey: `user:${input.userId}`,
      action: "crm.review_opened",
      targetKey: `crm_review:${review.id}`,
      outcome: "success",
      change: {
        runId: input.runId,
        reviewId: review.id,
        kind: review.kind,
        newContactId: contact.id,
        candidateCount: review.candidateContactIds.length,
        source: "import",
      },
      trace: traceId,
      at,
    });
    await tx.outbox.append({
      aggregateType: "crm_contact",
      aggregateId: contact.id,
      streamSequence: 1,
      eventType: "crm.contact.created",
      eventVersion: 1,
      occurredAt: at,
      trace: traceId,
      payload: { contactId: contact.id, state: contact.state },
      availableAt: at,
    });
    return importRowOutcome(base, "candidate", {
      contactId: contact.id,
      reviewId: review.id,
      channelsAdded,
      tagsAdded: tagResult.tags.length,
      fieldsChanged: initialFields.count,
    });
  }
  if (display === null) {
    return importRowOutcome(base, "error", { reason: "missing_display" });
  }
  const contact = await tx.crm.createContact({
    display,
    ownerUserId: access.full ? null : input.userId,
    state: "active",
    fields: initialFields.fields,
    at,
  });
  const channelsAdded = await ensureImportChannels(tx, {
    contactId: contact.id,
    channels: normalizedChannels.channels,
    at,
  });
  for (const tag of tagResult.tags) {
    await tx.crm.createTag({
      contactId: contact.id,
      label: tag.label,
      normalized: tag.normalized,
      at,
    });
  }
  await enqueueStaffContactSearchRefresh(tx, { contactId: contact.id, at, trace: traceId });
  await tx.audit.append({
    actorKey: `user:${input.userId}`,
    action: "crm.contact_imported",
    targetKey: `crm_contact:${contact.id}`,
    outcome: "success",
    change: {
      runId: input.runId,
      rowNumber,
      contactId: contact.id,
      state: contact.state,
      channelCount: channelsAdded,
      tagCount: tagResult.tags.length,
      fieldCount: initialFields.count,
    },
    trace: traceId,
    at,
  });
  await tx.outbox.append({
    aggregateType: "crm_contact",
    aggregateId: contact.id,
    streamSequence: 1,
    eventType: "crm.contact.created",
    eventVersion: 1,
    occurredAt: at,
    trace: traceId,
    payload: { contactId: contact.id, state: contact.state },
    availableAt: at,
  });
  return importRowOutcome(base, "created", {
    contactId: contact.id,
    channelsAdded,
    tagsAdded: tagResult.tags.length,
    fieldsChanged: initialFields.count,
  });
}

export async function importCrmContacts(
  tx: UnitOfWorkContext,
  input: {
    snapshot: PolicySnapshot;
    userId: string;
    request: CrmImportRequest;
    at: number;
    traceId: string;
  },
): Promise<CrmImportServiceOutcome> {
  const access = resolveCrmAccess(input.snapshot, input.userId);
  if (!access.hasAny) return { status: "forbidden" };
  const requestHash = canonicalRequestHash({ rows: input.request.rows });
  const scope = await crmIdempotencyScope(tx, input.userId);
  const existing = await tx.crm.getImportRunByIdempotencyKey({
    ...scope,
    idempotencyKey: input.request.idempotencyKey,
  });
  if (existing) {
    if (existing.requestHash !== requestHash) return { status: "conflict" };
    return { status: "ok", response: importResponseFromRecord(existing, true) };
  }
  const runId = newId();
  const seenRowKeys = new Set<string>();
  const rows: CrmImportRowOutcome[] = [];
  for (const [index, row] of input.request.rows.entries()) {
    const rowNumber = index + 1;
    const rowKey = row.rowKey ?? `row-${rowNumber}`;
    if (seenRowKeys.has(rowKey)) {
      rows.push(importRowOutcome({ rowNumber, rowKey }, "error", { reason: "duplicate_row_key" }));
      continue;
    }
    seenRowKeys.add(rowKey);
    rows.push(
      await processImportRow({
        tx,
        access,
        userId: input.userId,
        idempotencyKey: input.request.idempotencyKey,
        runId,
        rowNumber,
        rowKey,
        row,
        at: input.at,
        traceId: input.traceId,
      }),
    );
  }
  const created = rows.filter((entry) => entry.outcome === "created").length;
  const updated = rows.filter((entry) => entry.outcome === "updated").length;
  const candidates = rows.filter((entry) => entry.outcome === "candidate").length;
  const skipped = rows.filter((entry) => entry.outcome === "skipped").length;
  const errors = rows.filter((entry) => entry.outcome === "error").length;
  const run = await tx.crm.createImportRun({
    ...scope,
    id: runId,
    idempotencyKey: input.request.idempotencyKey,
    requestHash,
    totalRows: rows.length,
    createdCount: created,
    updatedCount: updated,
    candidateCount: candidates,
    skippedCount: skipped,
    errorCount: errors,
    outcomes: rows.map((entry) => ({ ...entry })),
    at: input.at,
  });
  for (const outcome of rows) {
    if (outcome.outcome !== "skipped" && outcome.outcome !== "error") continue;
    await tx.audit.append({
      actorKey: `user:${input.userId}`,
      action: "crm.import_row_skipped",
      targetKey: `crm_import_run:${runId}`,
      outcome: outcome.outcome === "error" ? "failure" : "success",
      change: {
        runId,
        rowNumber: outcome.rowNumber,
        outcome: outcome.outcome,
        reason: outcome.reason,
      },
      trace: input.traceId,
      at: input.at,
    });
  }
  await tx.audit.append({
    actorKey: `user:${input.userId}`,
    action: "crm.import_completed",
    targetKey: `crm_import_run:${runId}`,
    outcome: "success",
    change: {
      runId,
      totalRows: rows.length,
      createdCount: created,
      updatedCount: updated,
      candidateCount: candidates,
      skippedCount: skipped,
      errorCount: errors,
    },
    trace: input.traceId,
    at: input.at,
  });
  await tx.outbox.append({
    aggregateType: "crm_import_run",
    aggregateId: runId,
    streamSequence: 1,
    eventType: "crm.import.completed",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: {
      runId,
      totalRows: rows.length,
      createdCount: created,
      updatedCount: updated,
      candidateCount: candidates,
      skippedCount: skipped,
      errorCount: errors,
    },
    availableAt: input.at,
  });
  return {
    status: "ok",
    response: {
      runId: run.id,
      idempotencyKey: input.request.idempotencyKey,
      replayed: false,
      totalRows: rows.length,
      created,
      updated,
      candidates,
      skipped,
      errors,
      rows,
    },
  };
}

export async function getCrmImportRun(
  tx: UnitOfWorkContext,
  input: { snapshot: PolicySnapshot; userId: string; runId: string },
): Promise<
  | {
      readonly status: "ok";
      readonly run: {
        readonly runId: string;
        readonly idempotencyKey: string;
        readonly totalRows: number;
        readonly created: number;
        readonly updated: number;
        readonly candidates: number;
        readonly skipped: number;
        readonly errors: number;
        readonly rows: readonly Record<string, unknown>[];
        readonly createdAt: number;
      };
    }
  | { readonly status: "forbidden" }
  | { readonly status: "missing" }
> {
  const access = resolveCrmAccess(input.snapshot, input.userId);
  if (!access.full) return { status: "forbidden" };
  const record = await tx.crm.getImportRun(input.runId);
  if (!record) return { status: "missing" };
  return {
    status: "ok",
    run: {
      runId: record.id,
      idempotencyKey: record.idempotencyKey,
      totalRows: record.totalRows,
      created: record.createdCount,
      updated: record.updatedCount,
      candidates: record.candidateCount,
      skipped: record.skippedCount,
      errors: record.errorCount,
      rows: record.outcomes,
      createdAt: record.createdAt,
    },
  };
}

export type CrmExportServiceOutcome =
  | { readonly status: "ok"; readonly response: CrmExportResponse }
  | { readonly status: "invalid" }
  | { readonly status: "forbidden" };

export async function exportCrmContacts(
  tx: UnitOfWorkContext,
  input: {
    snapshot: PolicySnapshot;
    userId: string;
    tag?: string;
    at: number;
    traceId: string;
  },
): Promise<CrmExportServiceOutcome> {
  const access = resolveCrmAccess(input.snapshot, input.userId);
  if (!access.hasAny) return { status: "forbidden" };
  let tagFilter: string | null = null;
  if (input.tag !== undefined) {
    const normalized = normalizeCrmTag(input.tag);
    if (!normalized) return { status: "invalid" };
    tagFilter = normalized.normalized;
  }
  const maskRules = resolveActiveFieldMasks(input.snapshot, { userId: input.userId })
    .filter((mask) => mask.resourceType === "contact")
    .map((mask) => ({ fieldKey: mask.fieldKey, mode: mask.mode }));
  const maskedFields = new Set<string>();
  const rows: CrmExportResponse["rows"] = [];
  const contacts = (await tx.crm.listContacts()).filter(
    (contact) => contact.state !== "merged" && access.canAccessContact(contact),
  );
  for (const contact of contacts) {
    const tags = await tx.crm.listTagsForContact(contact.id);
    if (tagFilter !== null && !tags.some((tag) => tag.normalized === tagFilter)) continue;
    const channels = await tx.crm.listChannels(contact.id);
    const masked = applyContactFieldMasks(contact, channels, maskRules, { alwaysOmit: true });
    for (const field of masked.maskedFields) maskedFields.add(field);
    rows.push({
      contactId: masked.contact.id,
      display: masked.contact.display,
      state: masked.contact.state,
      ownerUserId: masked.contact.ownerUserId,
      tags: tags.map((tag) => tag.label),
      channels: masked.channels.map((channel) => ({
        kind: channel.kind,
        value: channel.normalized,
        verified: channel.verifiedAt !== null,
      })),
      fields: masked.contact.fields,
      createdAt: masked.contact.createdAt,
      updatedAt: masked.contact.updatedAt,
      revision: masked.contact.revision,
    });
  }
  const scope = access.full ? ("installation" as const) : ("assigned" as const);
  await tx.audit.append({
    actorKey: `user:${input.userId}`,
    action: "crm.contacts_exported",
    targetKey: `crm_export:${scope === "installation" ? "installation" : `user:${input.userId}`}`,
    outcome: "success",
    change: {
      rowCount: rows.length,
      tagFiltered: tagFilter !== null,
      maskedFieldCount: maskedFields.size,
      scope,
    },
    trace: input.traceId,
    at: input.at,
  });
  return {
    status: "ok",
    response: {
      format: "crm.contacts",
      version: 1,
      generatedAt: input.at,
      scope,
      rowCount: rows.length,
      maskedFields: [...maskedFields].sort(),
      rows,
    },
  };
}
