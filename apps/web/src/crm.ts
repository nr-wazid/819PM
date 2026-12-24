import {
  type CrmChannelInput,
  type CrmChannelKind,
  type CrmIntakeRequest,
  type CrmSegmentRules,
  PRIVACY_CHANNEL_DEFAULTS,
} from "@sbp/contracts";
import { normalizeCrmChannelValue } from "@sbp/core";
import type {
  CrmActivityRecord,
  CrmChannelRecord,
  CrmContactRecord,
  CrmLeadRecord,
  CrmScoreRuleRecord,
  CrmStageRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { canAccessOwnedResource, evaluatePolicy, type PolicySnapshot } from "@sbp/permissions";
import { enqueueBusinessAlert } from "./business-alerts";
import { enqueueStaffContactSearchRefresh } from "./search-hooks";

export interface NormalizedCrmChannel {
  readonly kind: CrmChannelKind;
  readonly normalized: string;
  readonly verified: boolean;
}

export type NormalizeChannelsResult =
  | { readonly ok: true; readonly channels: NormalizedCrmChannel[] }
  | { readonly ok: false; readonly message: string };

export function normalizeCrmChannels(inputs: readonly CrmChannelInput[]): NormalizeChannelsResult {
  const byKey = new Map<string, NormalizedCrmChannel>();
  for (const input of inputs) {
    const normalized = normalizeCrmChannelValue(input.kind, input.value);
    if (normalized === null) {
      return { ok: false, message: `Invalid ${input.kind} channel value.` };
    }
    const key = `${input.kind}:${normalized}`;
    const verified = input.kind === "subject" ? input.verified !== false : input.verified === true;
    const existing = byKey.get(key);
    if (existing) {
      if (verified && !existing.verified) {
        byKey.set(key, { ...existing, verified: true });
      }
      continue;
    }
    byKey.set(key, { kind: input.kind, normalized, verified });
  }
  return { ok: true, channels: [...byKey.values()] };
}

export async function resolveCanonicalContact(
  tx: UnitOfWorkContext,
  contactId: string,
): Promise<CrmContactRecord | null> {
  let current = await tx.crm.getContact(contactId);
  const seen = new Set<string>();
  while (current && current.mergedIntoId !== null && !seen.has(current.id)) {
    seen.add(current.id);
    const next = await tx.crm.getContact(current.mergedIntoId);
    if (!next) break;
    current = next;
  }
  return current;
}

export async function findVerifiedSubjectConflict(
  tx: UnitOfWorkContext,
  subject: string,
  excludeContactId?: string,
): Promise<string | null> {
  const matches = await tx.crm.findChannelMatches("subject", subject);
  for (const match of matches) {
    if (match.channel.verifiedAt === null) continue;
    if (match.contact.id === excludeContactId) continue;
    const canonical = await resolveCanonicalContact(tx, match.contact.id);
    if (canonical && canonical.id !== excludeContactId && canonical.state !== "merged") {
      return canonical.id;
    }
  }
  return null;
}

async function ensureContactChannels(
  tx: UnitOfWorkContext,
  contactId: string,
  channels: readonly NormalizedCrmChannel[],
  at: number,
): Promise<void> {
  const existing = await tx.crm.listChannels(contactId);
  const keys = new Set(existing.map((channel) => `${channel.kind}:${channel.normalized}`));
  for (const channel of channels) {
    const key = `${channel.kind}:${channel.normalized}`;
    if (keys.has(key)) continue;
    await tx.crm.addChannel({
      contactId,
      kind: channel.kind,
      normalized: channel.normalized,
      verifiedAt: channel.verified ? at : null,
      at,
    });
    keys.add(key);
  }
}

async function ensureLead(
  tx: UnitOfWorkContext,
  contact: CrmContactRecord,
  source: string,
  at: number,
  traceId?: string,
): Promise<readonly CrmLeadRecord[]> {
  const existing = await tx.crm.listLeadsForContact(contact.id);
  if (existing.length > 0) return existing;
  const stage = await tx.crm.getDefaultStage();
  if (!stage) throw new Error("Default CRM stage is missing");
  const lead = await tx.crm.createLead({
    contactId: contact.id,
    stageId: stage.id,
    source: source.slice(0, 120),
    score: 0,
    assignedUserId: contact.ownerUserId,
    at,
  });
  if (traceId) {
    await enqueueBusinessAlert(tx, {
      kind: "business.new_lead",
      sourceKey: `business.new_lead:${lead.id}`,
      target: `/admin/crm?lead=${lead.id}`,
      severity: "info",
      traceId,
      at,
    });
  }
  return tx.crm.listLeadsForContact(contact.id);
}

export type CrmIntakeOutcome =
  | {
      readonly ok: true;
      readonly resolution: "verified" | "known" | "created" | "candidate" | "replayed";
      readonly replayed: boolean;
      readonly contact: CrmContactRecord;
      readonly channels: readonly {
        readonly id: string;
        readonly contactId: string;
        readonly kind: CrmChannelKind;
        readonly normalized: string;
        readonly verifiedAt: number | null;
        readonly createdAt: number;
      }[];
      readonly activity: {
        readonly id: string;
        readonly contactId: string;
        readonly sourceKey: string;
        readonly kind: string;
        readonly at: number;
        readonly summary: Record<string, unknown>;
        readonly createdAt: number;
      };
      readonly leads: readonly CrmLeadRecord[];
      readonly reviewId: string | null;
      readonly candidateCount: number;
    }
  | { readonly ok: false; readonly message: string };

async function processCrmIntakeInternal(
  tx: UnitOfWorkContext,
  input: {
    request: CrmIntakeRequest;
    at: number;
    traceId: string;
    actorKey: string;
    knownContactId?: string;
  },
): Promise<CrmIntakeOutcome> {
  const { request, at, traceId, actorKey } = input;
  const channelInputs: CrmChannelInput[] = [...(request.channels ?? [])];
  if (request.verifiedSubject !== undefined) {
    channelInputs.push({ kind: "subject", value: request.verifiedSubject, verified: true });
  }
  const normalized = normalizeCrmChannels(channelInputs);
  if (!normalized.ok) return normalized;
  const activityKind = request.activity.kind ?? "enquiry";
  const activityAt = request.activity.at !== undefined ? Math.min(request.activity.at, at) : at;
  const sourceKey = request.activity.sourceKey;
  const summary = request.activity.summary ?? {};

  if (input.knownContactId) {
    const known = await resolveCanonicalContact(tx, input.knownContactId);
    if (!known || known.state === "merged") {
      return { ok: false, message: "Known contact is missing." };
    }
    const createdActivity = await tx.crm.createActivityIfAbsent({
      contactId: known.id,
      sourceKey,
      kind: activityKind,
      at: activityAt,
      summary,
      createdAt: at,
    });
    if (!createdActivity.created) {
      const current = await resolveCanonicalContact(tx, createdActivity.activity.contactId);
      if (!current) return { ok: false, message: "Replayed activity contact is missing." };
      return {
        ok: true,
        resolution: "replayed",
        replayed: true,
        contact: current,
        channels: await tx.crm.listChannels(current.id),
        activity: createdActivity.activity,
        leads: await tx.crm.listLeadsForContact(current.id),
        reviewId: null,
        candidateCount: 0,
      };
    }
    const leads = await ensureLead(tx, known, request.source ?? "intake", at, traceId);
    const channels = await tx.crm.listChannels(known.id);
    await tx.audit.append({
      actorKey,
      action: "crm.activity_recorded",
      targetKey: `crm_contact:${known.id}`,
      outcome: "success",
      change: {
        contactId: known.id,
        activityId: createdActivity.activity.id,
        sourceKey,
        kind: activityKind,
        resolution: "known",
        replayed: false,
      },
      trace: traceId,
      at,
    });
    return {
      ok: true,
      resolution: "known",
      replayed: false,
      contact: known,
      channels,
      activity: createdActivity.activity,
      leads,
      reviewId: null,
      candidateCount: 0,
    };
  }

  const existingActivity = await tx.crm.getActivityBySourceKey(sourceKey);
  if (existingActivity) {
    const canonical = await resolveCanonicalContact(tx, existingActivity.contactId);
    if (!canonical) return { ok: false, message: "Existing activity contact is missing." };
    const channels = await tx.crm.listChannels(canonical.id);
    const leads = await ensureLead(tx, canonical, request.source ?? "intake", at, traceId);
    const canonicalActivity =
      existingActivity.contactId === canonical.id
        ? existingActivity
        : { ...existingActivity, contactId: canonical.id };
    return {
      ok: true,
      resolution: "replayed",
      replayed: true,
      contact: canonical,
      channels,
      activity: canonicalActivity,
      leads,
      reviewId: null,
      candidateCount: 0,
    };
  }

  const subjectChannel = normalized.channels.find((channel) => channel.kind === "subject");
  let verifiedContact: CrmContactRecord | null = null;
  let ambiguousVerifiedIds: string[] = [];
  if (subjectChannel && subjectChannel.verified) {
    const matches = await tx.crm.findChannelMatches("subject", subjectChannel.normalized);
    const unique = new Map<string, CrmContactRecord>();
    for (const match of matches) {
      if (match.channel.verifiedAt === null) continue;
      const canonical = await resolveCanonicalContact(tx, match.contact.id);
      if (canonical && canonical.state !== "merged") unique.set(canonical.id, canonical);
    }
    if (unique.size === 1) {
      verifiedContact = [...unique.values()][0] ?? null;
    } else if (unique.size > 1) {
      ambiguousVerifiedIds = [...unique.keys()].sort();
    }
  }

  if (verifiedContact) {
    const canonical = verifiedContact;
    await ensureContactChannels(tx, canonical.id, normalized.channels, at);
    const createdActivity = await tx.crm.createActivityIfAbsent({
      contactId: canonical.id,
      sourceKey,
      kind: activityKind,
      at: activityAt,
      summary,
      createdAt: at,
    });
    if (!createdActivity.created) {
      const current = await resolveCanonicalContact(tx, createdActivity.activity.contactId);
      if (!current) return { ok: false, message: "Replayed activity contact is missing." };
      return {
        ok: true,
        resolution: "replayed",
        replayed: true,
        contact: current,
        channels: await tx.crm.listChannels(current.id),
        activity: createdActivity.activity,
        leads: await tx.crm.listLeadsForContact(current.id),
        reviewId: null,
        candidateCount: 0,
      };
    }
    const leads = await ensureLead(tx, canonical, request.source ?? "intake", at, traceId);
    const channels = await tx.crm.listChannels(canonical.id);
    await tx.audit.append({
      actorKey,
      action: "crm.activity_recorded",
      targetKey: `crm_contact:${canonical.id}`,
      outcome: "success",
      change: {
        contactId: canonical.id,
        activityId: createdActivity.activity.id,
        sourceKey,
        kind: activityKind,
        resolution: "verified",
        replayed: false,
      },
      trace: traceId,
      at,
    });
    return {
      ok: true,
      resolution: "verified",
      replayed: false,
      contact: canonical,
      channels,
      activity: createdActivity.activity,
      leads,
      reviewId: null,
      candidateCount: 0,
    };
  }

  // Find unverified channel matches (resolving merged chains to canonical contacts).
  const matchIds = new Set<string>(ambiguousVerifiedIds);
  if (ambiguousVerifiedIds.length === 0) {
    for (const channel of normalized.channels) {
      const matches = await tx.crm.findChannelMatches(channel.kind, channel.normalized);
      for (const match of matches) {
        const canonical = await resolveCanonicalContact(tx, match.contact.id);
        if (canonical && canonical.state !== "merged") matchIds.add(canonical.id);
      }
    }
  }
  const candidateContactIds = [...matchIds].sort();
  const verifiedNew = subjectChannel !== undefined && subjectChannel.verified;
  if (candidateContactIds.length > 0 && (!verifiedNew || ambiguousVerifiedIds.length > 0)) {
    const candidateContact = await tx.crm.createContact({
      display: request.display ?? "Unverified enquiry",
      ownerUserId: null,
      state: "candidate",
      fields: {},
      at,
    });
    await ensureContactChannels(tx, candidateContact.id, normalized.channels, at);
    const createdActivity = await tx.crm.createActivityIfAbsent({
      contactId: candidateContact.id,
      sourceKey,
      kind: activityKind,
      at: activityAt,
      summary,
      createdAt: at,
    });
    if (!createdActivity.created) {
      const current = await resolveCanonicalContact(tx, createdActivity.activity.contactId);
      if (!current) return { ok: false, message: "Replayed activity contact is missing." };
      return {
        ok: true,
        resolution: "replayed",
        replayed: true,
        contact: current,
        channels: await tx.crm.listChannels(current.id),
        activity: createdActivity.activity,
        leads: await tx.crm.listLeadsForContact(current.id),
        reviewId: null,
        candidateCount: 0,
      };
    }
    const leads = await ensureLead(tx, candidateContact, request.source ?? "intake", at, traceId);
    const review = await tx.crm.createReview({
      kind: candidateContactIds.length > 1 ? "ambiguous_channel" : "duplicate_candidate",
      candidateContactIds,
      newContactId: candidateContact.id,
      sourceKey,
      detail: {
        candidateCount: candidateContactIds.length,
        matchedChannelKinds: [...new Set(normalized.channels.map((channel) => channel.kind))],
        source: request.source ?? "intake",
      },
      at,
    });
    await tx.audit.append({
      actorKey,
      action: "crm.review_opened",
      targetKey: `crm_review:${review.id}`,
      outcome: "success",
      change: {
        reviewId: review.id,
        kind: review.kind,
        newContactId: candidateContact.id,
        candidateCount: review.candidateContactIds.length,
        sourceKey,
      },
      trace: traceId,
      at,
    });
    await tx.audit.append({
      actorKey,
      action: "crm.activity_recorded",
      targetKey: `crm_contact:${candidateContact.id}`,
      outcome: "success",
      change: {
        contactId: candidateContact.id,
        activityId: createdActivity.activity.id,
        sourceKey,
        kind: activityKind,
        resolution: "candidate",
        replayed: false,
      },
      trace: traceId,
      at,
    });
    return {
      ok: true,
      resolution: "candidate",
      replayed: false,
      contact: candidateContact,
      channels: await tx.crm.listChannels(candidateContact.id),
      activity: createdActivity.activity,
      leads,
      reviewId: review.id,
      candidateCount: review.candidateContactIds.length,
    };
  }

  // New contact (verified subject unmatched or no existing channel matches).
  const contact = await tx.crm.createContact({
    display: request.display ?? "Unnamed contact",
    ownerUserId: null,
    state: "active",
    fields: {},
    at,
  });
  await ensureContactChannels(tx, contact.id, normalized.channels, at);
  const createdActivity = await tx.crm.createActivityIfAbsent({
    contactId: contact.id,
    sourceKey,
    kind: activityKind,
    at: activityAt,
    summary,
    createdAt: at,
  });
  if (!createdActivity.created) {
    const current = await resolveCanonicalContact(tx, createdActivity.activity.contactId);
    if (!current) return { ok: false, message: "Replayed activity contact is missing." };
    return {
      ok: true,
      resolution: "replayed",
      replayed: true,
      contact: current,
      channels: await tx.crm.listChannels(current.id),
      activity: createdActivity.activity,
      leads: await tx.crm.listLeadsForContact(current.id),
      reviewId: null,
      candidateCount: 0,
    };
  }
  const leads = await ensureLead(tx, contact, request.source ?? "intake", at, traceId);
  const channels = await tx.crm.listChannels(contact.id);
  await tx.audit.append({
    actorKey,
    action: "crm.contact_created",
    targetKey: `crm_contact:${contact.id}`,
    outcome: "success",
    change: {
      contactId: contact.id,
      state: contact.state,
      channelCount: channels.length,
      verifiedSubject: verifiedNew,
    },
    trace: traceId,
    at,
  });
  await tx.audit.append({
    actorKey,
    action: "crm.activity_recorded",
    targetKey: `crm_contact:${contact.id}`,
    outcome: "success",
    change: {
      contactId: contact.id,
      activityId: createdActivity.activity.id,
      sourceKey,
      kind: activityKind,
      resolution: "created",
      replayed: false,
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
  return {
    ok: true,
    resolution: "created",
    replayed: false,
    contact,
    channels,
    activity: createdActivity.activity,
    leads,
    reviewId: null,
    candidateCount: 0,
  };
}

export async function processCrmIntake(
  tx: UnitOfWorkContext,
  input: Parameters<typeof processCrmIntakeInternal>[1],
): Promise<CrmIntakeOutcome> {
  const outcome = await processCrmIntakeInternal(tx, input);
  if (outcome.ok) {
    await enqueueStaffContactSearchRefresh(tx, {
      contactId: outcome.contact.id,
      at: input.at,
      trace: input.traceId,
    });
  }
  return outcome;
}

export type CrmMergeOutcome =
  | { readonly status: "missing" }
  | { readonly status: "conflict"; readonly message: string }
  | {
      readonly status: "ok";
      readonly mergeId: string;
      readonly canonical: CrmContactRecord;
      readonly source: CrmContactRecord;
      readonly moved: {
        readonly channels: number;
        readonly activities: number;
        readonly leads: number;
        readonly notes: number;
      };
      readonly consentAdjusted: number;
      readonly mapping: Record<string, unknown>;
    };

async function applyMostRestrictiveConsent(
  tx: UnitOfWorkContext,
  sourceSubjects: readonly string[],
  targetSubject: string | null,
  input: { at: number; traceId: string; actorKey: string },
): Promise<number> {
  if (!targetSubject) return 0;
  let adjusted = 0;
  const policies = await tx.privacy.listPolicies();
  for (const otherSubject of sourceSubjects) {
    if (otherSubject === targetSubject) continue;
    for (const policy of policies) {
      const channels = PRIVACY_CHANNEL_DEFAULTS[policy.purpose] ?? ["web"];
      for (const channel of channels) {
        const sourceDecision = await tx.privacy.getDecision({
          subject: otherSubject,
          purpose: policy.purpose,
          channel,
        });
        if (sourceDecision.effective !== "denied" || sourceDecision.decisionId === null) {
          continue;
        }
        const targetDecision = await tx.privacy.getDecision({
          subject: targetSubject,
          purpose: policy.purpose,
          channel,
        });
        if (targetDecision.effective === "granted" && targetDecision.policyVersion !== null) {
          const outcome = await tx.privacy.setPreference({
            subject: targetSubject,
            purpose: policy.purpose,
            channel,
            choice: "denied",
            policyVersion: targetDecision.policyVersion,
            source: "crm.merge",
            at: input.at,
          });
          if (outcome.status === "ok") {
            adjusted += 1;
            await tx.audit.append({
              actorKey: input.actorKey,
              action: "consent.changed",
              targetKey: `subject:${targetSubject}`,
              outcome: "success",
              change: {
                decisionId: outcome.decisionId,
                purpose: policy.purpose,
                channel,
                choice: "denied",
                policyVersion: outcome.policyVersion,
                source: "crm.merge",
              },
              trace: input.traceId,
              at: input.at,
            });
            await tx.outbox.append({
              aggregateType: "consent",
              aggregateId: outcome.decisionId,
              streamSequence: 1,
              eventType: "consent.changed",
              eventVersion: 1,
              occurredAt: input.at,
              trace: input.traceId,
              payload: { decisionId: outcome.decisionId, purpose: policy.purpose },
              availableAt: input.at,
            });
          }
        }
      }
    }
  }
  return adjusted;
}

export async function mergeCrmContacts(
  tx: UnitOfWorkContext,
  input: {
    canonicalId: string;
    sourceId: string;
    sourceVersion: number;
    choices: Record<string, unknown>;
    at: number;
    traceId: string;
    actorKey: string;
  },
): Promise<CrmMergeOutcome> {
  if (input.canonicalId === input.sourceId) {
    return { status: "conflict", message: "A contact cannot be merged into itself." };
  }
  const lockOrder = [input.canonicalId, input.sourceId].sort();
  for (const id of lockOrder) {
    await tx.crm.getContactForUpdate(id);
  }
  const canonical = await tx.crm.getContact(input.canonicalId);
  const source = await tx.crm.getContact(input.sourceId);
  if (!canonical || !source) return { status: "missing" };
  if (canonical.state === "merged" || source.state === "merged" || source.mergedIntoId !== null) {
    return { status: "conflict", message: "Both contacts must be active roots to merge." };
  }
  if (source.revision !== input.sourceVersion) {
    return { status: "conflict", message: "Source contact changed; refresh before merging." };
  }
  const canonicalChannels = await tx.crm.listChannels(canonical.id);
  const sourceChannels = await tx.crm.listChannels(source.id);
  const subjects = new Set<string>();
  for (const channel of [...canonicalChannels, ...sourceChannels]) {
    if (channel.kind === "subject") subjects.add(channel.normalized);
  }
  const targetSubject =
    canonicalChannels.find((channel) => channel.kind === "subject")?.normalized ??
    sourceChannels.find((channel) => channel.kind === "subject")?.normalized ??
    null;
  const canonicalTags = await tx.crm.listTagsForContact(canonical.id);
  const sourceTags = await tx.crm.listTagsForContact(source.id);
  const canonicalTagKeys = new Set(canonicalTags.map((tag) => tag.normalized));
  const movedTagIds: string[] = [];
  const dedupedSourceTags: Array<{ id: string; label: string; normalized: string }> = [];
  for (const tag of sourceTags) {
    if (canonicalTagKeys.has(tag.normalized)) {
      await tx.crm.removeTag(source.id, tag.normalized);
      dedupedSourceTags.push({ id: tag.id, label: tag.label, normalized: tag.normalized });
      continue;
    }
    canonicalTagKeys.add(tag.normalized);
    movedTagIds.push(tag.id);
  }
  if (movedTagIds.length > 0) {
    await tx.crm.moveTagsByIds(movedTagIds, canonical.id);
  }
  const tagStateAfter = {
    canonical: (await tx.crm.listTagsForContact(canonical.id)).map((tag) => tag.id).sort(),
    source: (await tx.crm.listTagsForContact(source.id)).map((tag) => tag.id).sort(),
  };
  const channelIds = await tx.crm.reassignChannels(input.sourceId, input.canonicalId);
  const activityIds = await tx.crm.reassignActivities(input.sourceId, input.canonicalId);
  const leadIds = await tx.crm.reassignLeads(input.sourceId, input.canonicalId);
  const noteIds = await tx.crm.reassignNotes(input.sourceId, input.canonicalId);
  const consentAdjusted = await applyMostRestrictiveConsent(tx, [...subjects], targetSubject, {
    at: input.at,
    traceId: input.traceId,
    actorKey: input.actorKey,
  });
  const display = input.choices.display === "source" ? source.display : canonical.display;
  const mergedFields = { ...source.fields, ...canonical.fields };
  const updatedCanonical = await tx.crm.updateContact({
    id: canonical.id,
    display,
    fields: mergedFields,
    at: input.at,
  });
  if (!updatedCanonical) return { status: "missing" };
  const updatedSource = await tx.crm.updateContact({
    id: source.id,
    state: "merged",
    mergedIntoId: canonical.id,
    at: input.at,
  });
  if (!updatedSource) return { status: "missing" };
  const mapping: Record<string, unknown> = {
    channelIds,
    activityIds,
    leadIds,
    noteIds,
    tagIds: movedTagIds,
    dedupedSourceTags,
    tagStateAfter,
    sourceBefore: {
      display: source.display,
      fields: source.fields,
      state: source.state,
      mergedIntoId: source.mergedIntoId,
      revision: source.revision,
    },
    canonicalBefore: {
      display: canonical.display,
      fields: canonical.fields,
      revision: canonical.revision,
    },
    canonicalRevisionAfter: updatedCanonical.revision,
    sourceRevisionAfter: updatedSource.revision,
    subjects: [...subjects].sort(),
    targetSubject,
    consentAdjusted,
  };
  const merge = await tx.crm.createMerge({
    canonicalContactId: canonical.id,
    sourceContactId: source.id,
    choices: input.choices,
    mapping,
    at: input.at,
  });
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "crm.contact_merged",
    targetKey: `crm_contact:${canonical.id}`,
    outcome: "success",
    change: {
      mergeId: merge.id,
      canonicalId: canonical.id,
      sourceId: source.id,
      channelCount: channelIds.length,
      activityCount: activityIds.length,
      leadCount: leadIds.length,
      noteCount: noteIds.length,
      tagCount: movedTagIds.length + dedupedSourceTags.length,
      consentAdjusted,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("crm_contact", canonical.id);
  await tx.outbox.append({
    aggregateType: "crm_contact",
    aggregateId: canonical.id,
    streamSequence,
    eventType: "contact.merged",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: {
      sourceId: source.id,
      canonicalId: canonical.id,
      mergeId: merge.id,
      channelCount: channelIds.length,
      activityCount: activityIds.length,
      leadCount: leadIds.length,
      noteCount: noteIds.length,
      tagCount: movedTagIds.length + dedupedSourceTags.length,
    },
    availableAt: input.at,
  });
  await enqueueStaffContactSearchRefresh(tx, {
    contactId: canonical.id,
    at: input.at,
    trace: input.traceId,
  });
  await enqueueStaffContactSearchRefresh(tx, {
    contactId: source.id,
    at: input.at,
    trace: input.traceId,
  });
  return {
    status: "ok",
    mergeId: merge.id,
    canonical: updatedCanonical,
    source: updatedSource,
    moved: {
      channels: channelIds.length,
      activities: activityIds.length,
      leads: leadIds.length,
      notes: noteIds.length,
    },
    consentAdjusted,
    mapping,
  };
}

export type CrmMergeReverseOutcome =
  | { readonly status: "missing" }
  | { readonly status: "conflict"; readonly message: string }
  | {
      readonly status: "ok";
      readonly mergeId: string;
      readonly canonical: CrmContactRecord;
      readonly source: CrmContactRecord;
      readonly restored: {
        readonly channels: number;
        readonly activities: number;
        readonly leads: number;
        readonly notes: number;
      };
    };

export async function reverseCrmMerge(
  tx: UnitOfWorkContext,
  input: { mergeId: string; at: number; traceId: string; actorKey: string },
): Promise<CrmMergeReverseOutcome> {
  const merge = await tx.crm.getMerge(input.mergeId);
  if (!merge) return { status: "missing" };
  if (merge.reversedAt !== null) {
    return { status: "conflict", message: "That merge was already reversed." };
  }
  const lockOrder = [merge.canonicalContactId, merge.sourceContactId].sort();
  for (const id of lockOrder) {
    await tx.crm.getContactForUpdate(id);
  }
  const canonical = await tx.crm.getContact(merge.canonicalContactId);
  const source = await tx.crm.getContact(merge.sourceContactId);
  if (!canonical || !source) return { status: "missing" };
  if (
    canonical.state === "merged" ||
    source.state !== "merged" ||
    source.mergedIntoId !== canonical.id
  ) {
    return { status: "conflict", message: "Contacts changed since the merge." };
  }
  const mapping = merge.mapping;
  if (
    canonical.revision !== mapping.canonicalRevisionAfter ||
    source.revision !== mapping.sourceRevisionAfter
  ) {
    return { status: "conflict", message: "Contacts changed since the merge." };
  }
  const idsOf = (key: string): string[] => {
    const value = mapping[key];
    return Array.isArray(value)
      ? value.filter((entry): entry is string => typeof entry === "string")
      : [];
  };
  const canonicalBefore = mapping.canonicalBefore as
    | { display?: unknown; fields?: unknown }
    | undefined;
  const sourceBefore = mapping.sourceBefore as
    | { display?: unknown; fields?: unknown; state?: unknown; mergedIntoId?: unknown }
    | undefined;
  const tagStateAfter = mapping.tagStateAfter as
    | { canonical?: unknown; source?: unknown }
    | undefined;
  const currentCanonicalTagIds = (await tx.crm.listTagsForContact(canonical.id))
    .map((tag) => tag.id)
    .sort();
  const currentSourceTagIds = (await tx.crm.listTagsForContact(source.id))
    .map((tag) => tag.id)
    .sort();
  const expectedCanonicalTagIds = Array.isArray(tagStateAfter?.canonical)
    ? tagStateAfter.canonical.filter((entry): entry is string => typeof entry === "string").sort()
    : null;
  const expectedSourceTagIds = Array.isArray(tagStateAfter?.source)
    ? tagStateAfter.source.filter((entry): entry is string => typeof entry === "string").sort()
    : null;
  if (expectedCanonicalTagIds !== null && expectedSourceTagIds !== null) {
    if (
      JSON.stringify(currentCanonicalTagIds) !== JSON.stringify(expectedCanonicalTagIds) ||
      JSON.stringify(currentSourceTagIds) !== JSON.stringify(expectedSourceTagIds)
    ) {
      return { status: "conflict", message: "Contact tags changed since the merge." };
    }
  } else {
    const canonicalTagIds = new Set(currentCanonicalTagIds);
    if (!idsOf("tagIds").every((id) => canonicalTagIds.has(id)) || currentSourceTagIds.length > 0) {
      return { status: "conflict", message: "Contact tags changed since the merge." };
    }
  }
  const restoredChannels = await tx.crm.moveChannelsByIds(idsOf("channelIds"), source.id);
  const restoredActivities = await tx.crm.moveActivitiesByIds(idsOf("activityIds"), source.id);
  const restoredLeads = await tx.crm.moveLeadsByIds(idsOf("leadIds"), source.id);
  const restoredNotes = await tx.crm.moveNotesByIds(idsOf("noteIds"), source.id);
  const restoredTags = await tx.crm.moveTagsByIds(idsOf("tagIds"), source.id);
  const dedupedTags = Array.isArray(mapping.dedupedSourceTags) ? mapping.dedupedSourceTags : [];
  let recreatedTags = 0;
  for (const entry of dedupedTags) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const label = typeof record.label === "string" ? record.label : null;
    const normalized = typeof record.normalized === "string" ? record.normalized : null;
    if (!label || !normalized) continue;
    if (await tx.crm.getTagForContact(source.id, normalized)) continue;
    await tx.crm.createTag({ contactId: source.id, label, normalized, at: input.at });
    recreatedTags += 1;
  }
  const updatedCanonical = await tx.crm.updateContact({
    id: canonical.id,
    display:
      typeof canonicalBefore?.display === "string" ? canonicalBefore.display : canonical.display,
    fields:
      canonicalBefore?.fields !== null &&
      typeof canonicalBefore?.fields === "object" &&
      !Array.isArray(canonicalBefore?.fields)
        ? (canonicalBefore.fields as Record<string, unknown>)
        : canonical.fields,
    at: input.at,
  });
  const updatedSource = await tx.crm.updateContact({
    id: source.id,
    display: typeof sourceBefore?.display === "string" ? sourceBefore.display : source.display,
    fields:
      sourceBefore?.fields !== null &&
      typeof sourceBefore?.fields === "object" &&
      !Array.isArray(sourceBefore?.fields)
        ? (sourceBefore.fields as Record<string, unknown>)
        : source.fields,
    state:
      sourceBefore?.state === "candidate" || sourceBefore?.state === "active"
        ? sourceBefore.state
        : "active",
    mergedIntoId: null,
    at: input.at,
  });
  if (!updatedCanonical || !updatedSource) return { status: "missing" };
  await tx.crm.markMergeReversed(merge.id, input.at);
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "crm.contact_merge_reversed",
    targetKey: `crm_contact:${canonical.id}`,
    outcome: "success",
    change: {
      mergeId: merge.id,
      canonicalId: canonical.id,
      sourceId: source.id,
      channelCount: restoredChannels,
      activityCount: restoredActivities,
      leadCount: restoredLeads,
      noteCount: restoredNotes,
      tagCount: restoredTags + recreatedTags,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("crm_contact", canonical.id);
  await tx.outbox.append({
    aggregateType: "crm_contact",
    aggregateId: canonical.id,
    streamSequence,
    eventType: "contact.merge_reversed",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: {
      mergeId: merge.id,
      canonicalId: canonical.id,
      sourceId: source.id,
    },
    availableAt: input.at,
  });
  await enqueueStaffContactSearchRefresh(tx, {
    contactId: canonical.id,
    at: input.at,
    trace: input.traceId,
  });
  await enqueueStaffContactSearchRefresh(tx, {
    contactId: source.id,
    at: input.at,
    trace: input.traceId,
  });
  return {
    status: "ok",
    mergeId: merge.id,
    canonical: updatedCanonical,
    source: updatedSource,
    restored: {
      channels: restoredChannels,
      activities: restoredActivities,
      leads: restoredLeads,
      notes: restoredNotes,
    },
  };
}

export interface CrmAccess {
  readonly full: boolean;
  readonly hasAny: boolean;
  canAccessContact(contact: CrmContactRecord): boolean;
  canAccessLead(lead: CrmLeadRecord, contact?: CrmContactRecord | null): boolean;
}

export function resolveCrmAccess(snapshot: PolicySnapshot, userId: string): CrmAccess {
  const full = evaluatePolicy(snapshot, {
    userId,
    ability: "crm.manage",
    scopeKey: "installation",
  }).allowed;
  const grants = snapshot.grants.filter((grant) => grant.userId === userId);
  const hasAny =
    full ||
    grants.some((grant) =>
      snapshot.rules.some((rule) => rule.roleId === grant.roleId && rule.ability === "crm.manage"),
    );
  const canResource = (ownerUserId: string | null, assignedUserId: string | null): boolean =>
    full || canAccessOwnedResource(snapshot, userId, "crm.manage", ownerUserId, assignedUserId);
  return {
    full,
    hasAny,
    canAccessContact: (contact) => canResource(contact.ownerUserId, contact.ownerUserId),
    canAccessLead: (lead, contact) =>
      canResource(
        contact?.ownerUserId ?? lead.assignedUserId,
        lead.assignedUserId ?? contact?.ownerUserId ?? null,
      ),
  };
}

function compareNumber(actual: number, comparator: string, expected: number): boolean {
  if (comparator === "gte") return actual >= expected;
  if (comparator === "eq") return actual === expected;
  return false;
}

function compareText(actual: string, comparator: string, expected: string): boolean {
  const left = actual.toLowerCase();
  const right = expected.toLowerCase();
  if (comparator === "eq") return left === right;
  if (comparator === "contains") return left.includes(right);
  return false;
}

function scoreForLead(
  lead: CrmLeadRecord,
  activities: readonly CrmActivityRecord[],
  channels: readonly CrmChannelRecord[],
  rules: readonly CrmScoreRuleRecord[],
): number {
  let score = 0;
  for (const rule of rules) {
    if (!rule.enabled) continue;
    let matched = false;
    if (rule.metric === "activity_count" || rule.metric === "channel_count") {
      const expected = Number(rule.value);
      if (!Number.isFinite(expected) || !Number.isInteger(expected) || expected < 0) continue;
      const actual = rule.metric === "activity_count" ? activities.length : channels.length;
      matched = compareNumber(actual, rule.comparator, expected);
    } else if (rule.metric === "source") {
      matched = compareText(lead.source, rule.comparator, rule.value);
    } else if (rule.metric === "activity_kind") {
      matched = activities.some((activity) =>
        compareText(activity.kind, rule.comparator, rule.value),
      );
    }
    if (matched) score += rule.points;
  }
  return score;
}

async function rescoreLead(
  tx: UnitOfWorkContext,
  lead: CrmLeadRecord,
  rules: readonly CrmScoreRuleRecord[],
  at: number,
): Promise<void> {
  const activities = await tx.crm.listActivitiesForContact(lead.contactId);
  const channels = await tx.crm.listChannels(lead.contactId);
  const score = scoreForLead(lead, activities, channels, rules);
  if (score !== lead.score) {
    await tx.crm.updateLead({ id: lead.id, score, at });
  }
}

export async function recalculateLeadScoresForContact(
  tx: UnitOfWorkContext,
  contactId: string,
  at: number,
): Promise<number> {
  const leads = await tx.crm.listLeadsForContact(contactId);
  if (leads.length === 0) return 0;
  const rules = await tx.crm.listScoreRules();
  for (const lead of leads) await rescoreLead(tx, lead, rules, at);
  return leads.length;
}

export async function recalculateAllLeadScores(tx: UnitOfWorkContext, at: number): Promise<number> {
  const rules = await tx.crm.listScoreRules();
  const leads = await tx.crm.listLeads();
  for (const lead of leads) await rescoreLead(tx, lead, rules, at);
  return leads.length;
}

export interface CrmSegmentMember {
  readonly contact: CrmContactRecord;
  readonly channels: readonly CrmChannelRecord[];
  readonly leads: readonly CrmLeadRecord[];
}

export async function evaluateCrmSegment(
  tx: UnitOfWorkContext,
  rules: CrmSegmentRules,
  access: CrmAccess,
): Promise<CrmSegmentMember[]> {
  const stages = await tx.crm.listStages();
  const stageById = new Map<string, CrmStageRecord>(stages.map((stage) => [stage.id, stage]));
  const leadConditionPresent =
    rules.stageId !== undefined ||
    rules.pipeline !== undefined ||
    rules.minScore !== undefined ||
    rules.maxScore !== undefined ||
    rules.source !== undefined ||
    rules.assignedUserId !== undefined;
  const contacts = (await tx.crm.listContacts()).filter(
    (contact) => contact.state !== "merged" && access.canAccessContact(contact),
  );
  const members: CrmSegmentMember[] = [];
  for (const contact of contacts) {
    const channels = await tx.crm.listChannels(contact.id);
    if (
      rules.channelKind !== undefined &&
      !channels.some((channel) => channel.kind === rules.channelKind)
    ) {
      continue;
    }
    const activities = await tx.crm.listActivitiesForContact(contact.id);
    if (
      rules.activityKind !== undefined &&
      !activities.some(
        (activity) => activity.kind.toLowerCase() === rules.activityKind?.toLowerCase(),
      )
    ) {
      continue;
    }
    const leads = await tx.crm.listLeadsForContact(contact.id);
    const matchedLeads = leadConditionPresent
      ? leads.filter((lead) => {
          if (rules.stageId !== undefined && lead.stageId !== rules.stageId) return false;
          if (rules.pipeline !== undefined) {
            const stage = stageById.get(lead.stageId);
            if (!stage || stage.pipeline !== rules.pipeline) return false;
          }
          if (rules.minScore !== undefined && lead.score < rules.minScore) return false;
          if (rules.maxScore !== undefined && lead.score > rules.maxScore) return false;
          if (
            rules.source !== undefined &&
            lead.source.toLowerCase() !== rules.source.toLowerCase()
          ) {
            return false;
          }
          if (rules.assignedUserId !== undefined && lead.assignedUserId !== rules.assignedUserId) {
            return false;
          }
          return true;
        })
      : leads;
    if (leadConditionPresent && matchedLeads.length === 0) continue;
    const visibleLeads = matchedLeads.filter((lead) => access.canAccessLead(lead, contact));
    if (leadConditionPresent && visibleLeads.length === 0) continue;
    members.push({ contact, channels, leads: visibleLeads });
  }
  return members;
}
