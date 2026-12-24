import { documentSearchSubject, newId, serviceSearchSubject } from "@sbp/core";
import type { SearchAudience, UnitOfWorkContext } from "@sbp/database";

async function enqueueSearchUpdate(
  tx: UnitOfWorkContext,
  input: {
    readonly audience: SearchAudience;
    readonly subject: string;
    readonly at: number;
    readonly trace: string;
  },
): Promise<void> {
  const locales = await tx.localization.listLocales();
  for (const locale of locales) {
    await tx.jobs.enqueue({
      kind: "search.update",
      dedupeKey: `search.update:${input.audience}:${input.subject}:${locale.tag}:${newId()}`,
      dueAt: input.at,
      payload: {
        audience: input.audience,
        subject: input.subject,
        locale: locale.tag,
      },
      trace: input.trace,
      now: input.at,
    });
  }
}

export async function enqueuePublicServiceSearchRefresh(
  tx: UnitOfWorkContext,
  input: { readonly serviceId: string; readonly at: number; readonly trace: string },
): Promise<void> {
  await enqueueSearchUpdate(tx, {
    audience: "public",
    subject: serviceSearchSubject(input.serviceId),
    at: input.at,
    trace: input.trace,
  });
}

export async function enqueueStaffContactSearchRefresh(
  tx: UnitOfWorkContext,
  input: { readonly contactId: string; readonly at: number; readonly trace: string },
): Promise<void> {
  await enqueueSearchUpdate(tx, {
    audience: "staff",
    subject: `contact:${input.contactId}`,
    at: input.at,
    trace: input.trace,
  });
}

export async function enqueueDocumentSearchRefresh(
  tx: UnitOfWorkContext,
  input: { readonly itemIds: readonly string[]; readonly at: number; readonly trace: string },
): Promise<void> {
  for (const itemId of [...new Set(input.itemIds)].sort()) {
    const subject = documentSearchSubject(itemId);
    for (const audience of ["staff", "portal"] as const) {
      await enqueueSearchUpdate(tx, {
        audience,
        subject,
        at: input.at,
        trace: input.trace,
      });
    }
  }
}
