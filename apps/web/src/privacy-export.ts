import { createHash } from "node:crypto";
import { PRIVACY_CHANNEL_DEFAULTS, privacyExportDocumentSchema } from "@sbp/contracts";
import { applyContactFieldMasks, newId } from "@sbp/core";
import type { UnitOfWorkContext } from "@sbp/database";
import { resolveActiveFieldMasks } from "@sbp/permissions";

export const PRIVACY_EXPORT_CONTRIBUTORS = [
  "business",
  "contacts",
  "preferences",
  "scope_records",
] as const;

export async function resolveExportScope(
  tx: UnitOfWorkContext,
  scopeKey: string,
): Promise<"ok" | "missing"> {
  const normalized = scopeKey.trim();
  if (normalized === "installation" || normalized === "business") return "ok";
  const business = await tx.business.getBusiness();
  if (!business) return "missing";
  const location = await tx.business.getLocation(normalized);
  return location ? "ok" : "missing";
}

export async function compileScopedExport(
  tx: UnitOfWorkContext,
  input: {
    readonly requestId: string;
    readonly subject: string;
    readonly scopeKey: string;
    readonly actorUserId: string | null;
    readonly at: number;
  },
): Promise<{
  readonly document: ReturnType<typeof privacyExportDocumentSchema.parse>;
  readonly contributors: ReadonlyArray<{ readonly key: string; readonly count: number }>;
  readonly maskedFields: readonly string[];
  readonly digest: string;
}> {
  const snapshot = await tx.policy.getSnapshot();
  const activeMasks = resolveActiveFieldMasks(snapshot, { userId: input.actorUserId });
  const contactMasks = activeMasks
    .filter((mask) => mask.resourceType === "contact")
    .map((mask) => ({ fieldKey: mask.fieldKey, mode: mask.mode }));
  const maskedFields = new Set<string>();

  const business = await tx.business.getBusiness();
  const allLocations = await tx.business.listLocations();
  const locations =
    input.scopeKey === "installation" || input.scopeKey === "business"
      ? allLocations
      : allLocations.filter((location) => location.id === input.scopeKey);

  const userOwnerId = input.subject.startsWith("user:") ? input.subject.slice(5) : null;
  const linkedMatches = await tx.crm.findChannelMatches("subject", input.subject);
  const contactMap = new Map<
    string,
    {
      contact: (typeof linkedMatches)[number]["contact"];
      channels: Awaited<ReturnType<typeof tx.crm.listChannels>>;
    }
  >();
  for (const match of linkedMatches) {
    if (contactMap.has(match.contact.id)) continue;
    const channels = await tx.crm.listChannels(match.contact.id);
    contactMap.set(match.contact.id, {
      contact: match.contact,
      channels,
    });
  }
  if (userOwnerId) {
    for (const contact of await tx.crm.listContacts()) {
      if (contact.ownerUserId !== userOwnerId || contactMap.has(contact.id)) continue;
      contactMap.set(contact.id, {
        contact,
        channels: await tx.crm.listChannels(contact.id),
      });
    }
  }

  const contacts: Record<string, unknown>[] = [];
  for (const entry of [...contactMap.values()].sort((left, right) =>
    left.contact.id.localeCompare(right.contact.id),
  )) {
    const masked = applyContactFieldMasks(entry.contact, entry.channels, contactMasks, {
      alwaysOmit: true,
    });
    for (const field of masked.maskedFields) maskedFields.add(field);
    const { contact: maskedContact, channels: maskedChannels } = masked;
    const tags = await tx.crm.listTagsForContact(maskedContact.id);
    contacts.push({
      id: maskedContact.id,
      display: maskedContact.display,
      ownerUserId: maskedContact.ownerUserId,
      state: maskedContact.state,
      fields: maskedContact.fields,
      tags: tags.map((tag) => ({
        id: tag.id,
        label: tag.label,
        normalized: tag.normalized,
        createdAt: tag.createdAt,
      })),
      channels: maskedChannels.map((channel) => ({
        id: channel.id,
        kind: channel.kind,
        normalized: channel.normalized,
        verifiedAt: channel.verifiedAt,
        createdAt: channel.createdAt,
      })),
      createdAt: maskedContact.createdAt,
      updatedAt: maskedContact.updatedAt,
      revision: maskedContact.revision,
    });
  }

  const policies = await tx.privacy.listPolicies();
  const consents = await tx.privacy.listConsentsForSubject(input.subject);
  const decisions: Record<string, unknown>[] = [];
  for (const policy of policies) {
    const channels = PRIVACY_CHANNEL_DEFAULTS[policy.purpose] ?? [];
    for (const channel of channels) {
      const decision = await tx.privacy.getDecision({
        subject: input.subject,
        purpose: policy.purpose,
        channel,
      });
      decisions.push({
        purpose: policy.purpose,
        channel,
        policyVersion: decision.policyVersion,
        effective: decision.effective,
        at: decision.at,
        decisionId: decision.decisionId,
      });
    }
  }

  const scopeRecords = (await tx.scopeRecords.list()).filter((record) => {
    if (!userOwnerId) return false;
    return record.ownerUserId === userOwnerId || record.assignedUserId === userOwnerId;
  });

  const businessData =
    input.scopeKey === "installation" || input.scopeKey === "business"
      ? business
        ? {
            name: business.name,
            locale: business.locale,
            currency: business.currency,
            createdAt: business.createdAt,
            updatedAt: business.updatedAt,
            revision: business.revision,
          }
        : null
      : null;

  const contributors = [
    { key: "business", count: (businessData ? 1 : 0) + locations.length },
    { key: "contacts", count: contacts.length },
    { key: "preferences", count: decisions.length + consents.length },
    { key: "scope_records", count: scopeRecords.length },
  ];
  const document = privacyExportDocumentSchema.parse({
    exportVersion: 1,
    requestId: input.requestId,
    subject: input.subject,
    scopeKey: input.scopeKey,
    compiledAt: input.at,
    policyRevision: snapshot.revision,
    contributors,
    data: {
      business: businessData,
      locations: locations.map((location) => ({
        id: location.id,
        name: location.name,
        address: location.address,
        zone: location.zone,
        active: location.active,
      })),
      contacts,
      preferences: {
        decisions,
        consents: consents.map((consent) => ({
          id: consent.id,
          channel: consent.channel,
          purpose: consent.purpose,
          version: consent.version,
          choice: consent.choice,
          source: consent.source,
          at: consent.at,
        })),
      },
      scopeRecords: scopeRecords.map((record) => ({
        id: record.id,
        businessKey: record.businessKey,
        locationKey: record.locationKey,
        title: record.title,
        detail: record.detail,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        revision: record.revision,
      })),
    },
    maskedFields: [...maskedFields].sort(),
  });
  const digest = createHash("sha256").update(JSON.stringify(document)).digest("hex");
  return { document, contributors, maskedFields: [...maskedFields].sort(), digest };
}

export function createExportToken(): { token: string; tokenHash: string; keyPrefix: string } {
  const token = `pexp_${newId().replaceAll("-", "")}${newId().replaceAll("-", "")}`;
  const tokenHash = createHash("sha256").update(token).digest("hex");
  return { token, tokenHash, keyPrefix: token.slice(0, 12) };
}

export function hashExportToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
