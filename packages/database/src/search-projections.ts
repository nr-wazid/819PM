import {
  buildDocumentSearchProjection,
  buildServiceSearchProjection,
  buildStaffSearchProjection,
  contactSearchProjection,
  documentSearchSubject,
  SEARCH_STAFF_DESTINATIONS,
  serviceSearchSubject,
} from "@sbp/core";
import type { UnitOfWorkContext } from "./types";

export type DocumentSearchChannel = "staff" | "portal";

export interface SearchProjectionRow {
  readonly subject: string;
  readonly locale: string;
  readonly projection: Record<string, unknown>;
}

async function listLocaleTags(tx: UnitOfWorkContext): Promise<string[]> {
  const locales = await tx.localization.listLocales();
  return locales.map((locale) => locale.tag).sort((left, right) => left.localeCompare(right));
}

async function visibleServiceLocation(
  tx: UnitOfWorkContext,
  serviceId: string,
): Promise<{
  readonly service: NonNullable<Awaited<ReturnType<UnitOfWorkContext["catalog"]["getService"]>>>;
  readonly categoryName: string | null;
  readonly locationId: string;
  readonly locationName: string;
  readonly offering: NonNullable<Awaited<ReturnType<UnitOfWorkContext["catalog"]["getOffering"]>>>;
} | null> {
  const service = await tx.catalog.getService(serviceId);
  if (!service || !service.active) return null;
  const locations = (await tx.business.listLocations())
    .filter((location) => location.active)
    .sort((left, right) => left.id.localeCompare(right.id));
  for (const location of locations) {
    const offering = await tx.catalog.getOffering(service.id, location.id);
    if (!offering || !offering.visible) continue;
    const category = await tx.catalog.getCategory(service.categoryId);
    return {
      service,
      categoryName: category?.name ?? null,
      locationId: location.id,
      locationName: location.name,
      offering,
    };
  }
  return null;
}

export async function loadServiceSearchRow(
  tx: UnitOfWorkContext,
  input: { readonly serviceId: string; readonly locale: string },
): Promise<SearchProjectionRow | null> {
  const visible = await visibleServiceLocation(tx, input.serviceId);
  if (!visible) return null;
  const projection = buildServiceSearchProjection({
    serviceId: visible.service.id,
    title: visible.service.title,
    kind: visible.service.kind,
    pricing: visible.service.pricing,
    active: visible.service.active,
    bookable: visible.service.bookable,
    durationMin: visible.service.durationMin,
    categoryName: visible.categoryName,
    locationId: visible.locationId,
    locationName: visible.locationName,
    amount: visible.offering.amount,
    currency: visible.offering.currency,
    visible: visible.offering.visible,
    locale: input.locale,
  });
  return {
    subject: serviceSearchSubject(visible.service.id),
    locale: input.locale,
    projection,
  };
}

export async function listServiceSearchRows(
  tx: UnitOfWorkContext,
): Promise<readonly SearchProjectionRow[]> {
  const locales = await listLocaleTags(tx);
  const services = (await tx.catalog.listServices())
    .slice()
    .sort((left, right) => left.id.localeCompare(right.id));
  const rows: SearchProjectionRow[] = [];
  for (const service of services) {
    if (!service.active) continue;
    const visible = await visibleServiceLocation(tx, service.id);
    if (!visible) continue;
    for (const locale of locales) {
      const projection = buildServiceSearchProjection({
        serviceId: visible.service.id,
        title: visible.service.title,
        kind: visible.service.kind,
        pricing: visible.service.pricing,
        active: visible.service.active,
        bookable: visible.service.bookable,
        durationMin: visible.service.durationMin,
        categoryName: visible.categoryName,
        locationId: visible.locationId,
        locationName: visible.locationName,
        amount: visible.offering.amount,
        currency: visible.offering.currency,
        visible: visible.offering.visible,
        locale,
      });
      rows.push({
        subject: serviceSearchSubject(visible.service.id),
        locale,
        projection,
      });
    }
  }
  return rows.sort((left, right) =>
    `${left.locale}:${left.subject}`.localeCompare(`${right.locale}:${right.subject}`),
  );
}

export async function loadDocumentSearchRow(
  tx: UnitOfWorkContext,
  input: {
    readonly itemId: string;
    readonly locale: string;
    readonly channel: DocumentSearchChannel;
  },
): Promise<SearchProjectionRow | null> {
  const item = await tx.documents.getItem(input.itemId);
  if (!item) return null;
  const checklist = await tx.documents.getChecklist(item.checklistId);
  if (!checklist) return null;
  const contact = await tx.crm.getContact(checklist.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) return null;
  const versions = await tx.documents.listVersions(item.id);
  const projection = buildDocumentSearchProjection({
    itemId: item.id,
    checklistId: checklist.id,
    contactId: contact.id,
    label: item.label,
    required: item.required,
    itemState: item.state,
    checklistState: checklist.state,
    versions: versions
      .slice()
      .sort((left, right) => left.number - right.number)
      .map((version) => ({
        number: version.number,
        filename: version.filename,
        state: version.state,
      })),
    locale: input.locale,
    channel: input.channel,
  });
  return {
    subject: documentSearchSubject(item.id),
    locale: input.locale,
    projection,
  };
}

export async function listDocumentSearchRows(
  tx: UnitOfWorkContext,
  channel: DocumentSearchChannel,
): Promise<readonly SearchProjectionRow[]> {
  const locales = await listLocaleTags(tx);
  const checklists = (await tx.documents.listChecklists())
    .slice()
    .sort((left, right) => left.id.localeCompare(right.id));
  const rows: SearchProjectionRow[] = [];
  for (const checklist of checklists) {
    const contact = await tx.crm.getContact(checklist.contactId);
    if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
    const items = (await tx.documents.listItems(checklist.id))
      .slice()
      .sort((left, right) => left.id.localeCompare(right.id));
    for (const item of items) {
      const versions = (await tx.documents.listVersions(item.id))
        .slice()
        .sort((left, right) => left.number - right.number);
      for (const locale of locales) {
        const projection = buildDocumentSearchProjection({
          itemId: item.id,
          checklistId: checklist.id,
          contactId: contact.id,
          label: item.label,
          required: item.required,
          itemState: item.state,
          checklistState: checklist.state,
          versions: versions.map((version) => ({
            number: version.number,
            filename: version.filename,
            state: version.state,
          })),
          locale,
          channel,
        });
        rows.push({
          subject: documentSearchSubject(item.id),
          locale,
          projection,
        });
      }
    }
  }
  return rows.sort((left, right) =>
    `${left.locale}:${left.subject}`.localeCompare(`${right.locale}:${right.subject}`),
  );
}

export async function loadContactSearchRow(
  tx: UnitOfWorkContext,
  input: { readonly contactId: string; readonly locale: string },
): Promise<SearchProjectionRow | null> {
  const contact = await tx.crm.getContact(input.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) return null;
  const channels = await tx.crm.listChannels(contact.id);
  const projection = contactSearchProjection({
    contact,
    channels,
    locale: input.locale,
  });
  return {
    subject: `contact:${contact.id}`,
    locale: input.locale,
    projection,
  };
}

export async function listContactSearchRows(
  tx: UnitOfWorkContext,
): Promise<readonly SearchProjectionRow[]> {
  const locales = await listLocaleTags(tx);
  const contacts = (await tx.crm.listContacts())
    .slice()
    .sort((left, right) => left.id.localeCompare(right.id));
  const rows: SearchProjectionRow[] = [];
  for (const contact of contacts) {
    if (contact.state === "merged" || contact.mergedIntoId !== null) continue;
    const channels = await tx.crm.listChannels(contact.id);
    for (const locale of locales) {
      rows.push({
        subject: `contact:${contact.id}`,
        locale,
        projection: contactSearchProjection({ contact, channels, locale }),
      });
    }
  }
  return rows.sort((left, right) =>
    `${left.locale}:${left.subject}`.localeCompare(`${right.locale}:${right.subject}`),
  );
}

export async function listStaffDestinationRows(
  tx: UnitOfWorkContext,
): Promise<readonly SearchProjectionRow[]> {
  const locales = await listLocaleTags(tx);
  const rows: SearchProjectionRow[] = [];
  for (const locale of locales) {
    for (const destination of SEARCH_STAFF_DESTINATIONS) {
      const projection = buildStaffSearchProjection(destination, locale);
      rows.push({
        subject: projection.subject,
        locale,
        projection: { ...projection },
      });
    }
  }
  return rows.sort((left, right) =>
    `${left.locale}:${left.subject}`.localeCompare(`${right.locale}:${right.subject}`),
  );
}

export async function loadStaffDestinationSearchRow(
  tx: UnitOfWorkContext,
  input: { readonly subject: string; readonly locale: string },
): Promise<SearchProjectionRow | null> {
  const locales = await tx.localization.listLocales();
  if (!locales.some((locale) => locale.tag === input.locale)) return null;
  const destination = SEARCH_STAFF_DESTINATIONS.find((entry) => entry.id === input.subject);
  if (!destination) return null;
  const projection = buildStaffSearchProjection(destination, input.locale);
  return {
    subject: projection.subject,
    locale: input.locale,
    projection: { ...projection },
  };
}
