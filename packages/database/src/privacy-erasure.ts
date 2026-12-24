import type { PrivacyErasureAction, UnitOfWorkContext } from "./types";

export const PRIVACY_ERASURE_CLASSES = [
  "marketing_consent",
  "crm_contact",
  "scope_record",
  "search_index",
] as const;

export interface PrivacyErasureResult {
  readonly dataClass: string;
  readonly action: PrivacyErasureAction;
  readonly affected: number;
  readonly holdReason: string | null;
}

export type PrivacyLedgerEntry =
  | {
      readonly kind: "erasure";
      readonly at: number;
      readonly requestId: string;
      readonly subject: string;
      readonly trace: string;
      readonly actions: readonly {
        readonly dataClass: string;
        readonly action: "erased" | "anonymized" | "retained";
      }[];
    }
  | {
      readonly kind: "consent_withdrawn";
      readonly at: number;
      readonly subject: string;
      readonly purpose: string;
      readonly channel: string;
      readonly policyVersion: number;
      readonly decisionId: string;
      readonly trace: string;
    };

async function linkedSubjectContacts(tx: UnitOfWorkContext, subject: string) {
  const matches = await tx.crm.findChannelMatches("subject", subject);
  const ids = new Set<string>(matches.map((match) => match.contact.id));
  if (ids.size === 0) return [];
  const all = await tx.crm.listContacts();
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const contact of all) {
      if (!ids.has(contact.id)) continue;
      if (contact.mergedIntoId !== null && !ids.has(contact.mergedIntoId)) {
        ids.add(contact.mergedIntoId);
        expanded = true;
      }
    }
    for (const contact of all) {
      if (contact.mergedIntoId !== null && ids.has(contact.mergedIntoId) && !ids.has(contact.id)) {
        ids.add(contact.id);
        expanded = true;
      }
    }
  }
  return [...ids].map((id) => ({ id }));
}

async function applyClass(
  tx: UnitOfWorkContext,
  input: {
    subject: string;
    dataClass: string;
    at: number;
    contacts: () => Promise<Array<{ id: string }>>;
  },
): Promise<{ action: PrivacyErasureAction; affected: number }> {
  if (input.dataClass === "marketing_consent") {
    const counts = await tx.privacy.eraseConsentForSubject(input.subject);
    return { action: "erased", affected: counts.preferences + counts.consents };
  }
  if (input.dataClass === "crm_contact") {
    const contacts = await input.contacts();
    for (const contact of contacts) {
      await tx.crm.updateContact({
        id: contact.id,
        display: "Erased contact",
        fields: {},
        at: input.at,
      });
      const channels = await tx.crm.listChannels(contact.id);
      for (const channel of channels) {
        if (channel.kind !== "subject") {
          await tx.crm.removeChannel(channel.id);
        }
      }
      await tx.crm.deleteTagsForContact(contact.id);
    }
    const contactIds = new Set(contacts.map((contact) => contact.id));
    for (const merge of await tx.crm.listMerges()) {
      if (!contactIds.has(merge.canonicalContactId) && !contactIds.has(merge.sourceContactId)) {
        continue;
      }
      const mapping = { ...merge.mapping };
      const redactBefore = (value: unknown): unknown => {
        if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
        const record = value as Record<string, unknown>;
        return {
          ...record,
          ...(Object.hasOwn(record, "display") ? { display: "[erased]" } : {}),
          ...(Object.hasOwn(record, "fields") ? { fields: {} } : {}),
        };
      };
      if (Object.hasOwn(mapping, "sourceBefore")) {
        mapping.sourceBefore = redactBefore(mapping.sourceBefore);
      }
      if (Object.hasOwn(mapping, "canonicalBefore")) {
        mapping.canonicalBefore = redactBefore(mapping.canonicalBefore);
      }
      if (Array.isArray(mapping.dedupedSourceTags)) mapping.dedupedSourceTags = [];
      if (Array.isArray(mapping.subjects)) mapping.subjects = [];
      if (Object.hasOwn(mapping, "targetSubject")) mapping.targetSubject = null;
      await tx.crm.updateMergeMapping({ id: merge.id, mapping });
    }
    return { action: "anonymized", affected: contacts.length };
  }
  if (input.dataClass === "scope_record") {
    const ownerUserId = input.subject.startsWith("user:") ? input.subject.slice(5) : null;
    const affected = ownerUserId ? await tx.scopeRecords.deleteOwnedBy(ownerUserId) : 0;
    return { action: "erased", affected };
  }
  if (input.dataClass === "search_index") {
    const contacts = await input.contacts();
    let affected = 0;
    for (const contact of contacts) {
      affected += await tx.search.deleteRowsForSubject({
        audience: "staff",
        subject: `contact:${contact.id}`,
      });
    }
    return { action: "erased", affected };
  }
  return { action: "erased", affected: 0 };
}

export async function applySubjectErasure(
  tx: UnitOfWorkContext,
  input: {
    readonly subject: string;
    readonly at: number;
    readonly trace: string;
    readonly requestId: string;
    readonly classes?: readonly string[];
    readonly ignoreHolds?: boolean;
  },
): Promise<{ readonly results: readonly PrivacyErasureResult[]; readonly partial: boolean }> {
  const classes = input.classes ?? PRIVACY_ERASURE_CLASSES;
  const holds = input.ignoreHolds ? [] : await tx.privacy.listActiveHolds(input.subject);
  let contactsPromise: Promise<Array<{ id: string }>> | null = null;
  const contacts = () => {
    contactsPromise ??= linkedSubjectContacts(tx, input.subject);
    return contactsPromise;
  };
  const results: PrivacyErasureResult[] = [];
  for (const dataClass of classes) {
    const hold = holds.find(
      (candidate) => candidate.dataClass === dataClass || candidate.dataClass === "all",
    );
    if (hold) {
      results.push({
        dataClass,
        action: "retained",
        affected: 0,
        holdReason: hold.reason,
      });
      continue;
    }
    const applied = await applyClass(tx, {
      subject: input.subject,
      dataClass,
      at: input.at,
      contacts,
    });
    results.push({
      dataClass,
      action: applied.action,
      affected: applied.affected,
      holdReason: null,
    });
  }
  await tx.privacy.insertErasureEvents({
    requestId: input.requestId,
    subject: input.subject,
    at: input.at,
    trace: input.trace,
    results,
  });
  return { results, partial: results.some((result) => result.action === "retained") };
}

export async function replayPrivacyLedger(
  tx: UnitOfWorkContext,
  input: {
    readonly entries: readonly PrivacyLedgerEntry[];
    readonly restoreId: string;
    readonly at: number;
    readonly trace: string;
  },
): Promise<{
  readonly entries: number;
  readonly applied: number;
  readonly results: readonly PrivacyErasureResult[];
}> {
  let applied = 0;
  const results: PrivacyErasureResult[] = [];
  const requestId = `replay:${input.restoreId}`;
  for (const entry of input.entries) {
    if (entry.kind === "consent_withdrawn") {
      const affected = await tx.privacy.erasePreferenceFor({
        subject: entry.subject,
        purpose: entry.purpose,
        channel: entry.channel,
      });
      const result: PrivacyErasureResult = {
        dataClass: "marketing_consent",
        action: "replayed",
        affected,
        holdReason: null,
      };
      results.push(result);
      await tx.privacy.insertErasureEvents({
        requestId,
        subject: entry.subject,
        at: input.at,
        trace: input.trace,
        results: [result],
      });
      applied += 1;
      continue;
    }
    let contactsPromise: Promise<Array<{ id: string }>> | null = null;
    const contacts = () => {
      contactsPromise ??= linkedSubjectContacts(tx, entry.subject);
      return contactsPromise;
    };
    const entryResults: PrivacyErasureResult[] = [];
    for (const action of entry.actions) {
      if (action.action === "retained") continue;
      const sideEffect = await applyClass(tx, {
        subject: entry.subject,
        dataClass: action.dataClass,
        at: input.at,
        contacts,
      });
      entryResults.push({
        dataClass: action.dataClass,
        action: "replayed",
        affected: sideEffect.affected,
        holdReason: null,
      });
    }
    if (entryResults.length > 0) {
      results.push(...entryResults);
      await tx.privacy.insertErasureEvents({
        requestId,
        subject: entry.subject,
        at: input.at,
        trace: input.trace,
        results: entryResults,
      });
    }
    applied += 1;
  }
  return { entries: input.entries.length, applied, results };
}
