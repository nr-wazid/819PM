import {
  type CatalogAvailabilityRequest,
  type CatalogAvailabilityResponse,
  type CatalogCategory,
  type CatalogOffering,
  type CatalogPackageLine,
  type CatalogPublicCategory,
  type CatalogPublicExtra,
  type CatalogPublicItem,
  type CatalogPublicResponse,
  type CatalogService,
  catalogAvailabilityResponseSchema,
  catalogPublicResponseSchema,
  catalogServiceDetailResponseSchema,
} from "@sbp/contracts";
import { buildCatalogAvailabilitySlots, effectiveHoursForDate, parseCalendarDate } from "@sbp/core";
import type {
  CatalogPackageLineRecord,
  CatalogServiceRecord,
  UnitOfWorkContext,
} from "@sbp/database";

export function catalogCategoryToContract(record: {
  id: string;
  name: string;
  parentId: string | null;
  position: number;
  createdAt: number;
  updatedAt: number;
  revision: number;
}): CatalogCategory {
  return {
    id: record.id,
    name: record.name,
    parentId: record.parentId,
    position: record.position,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export function catalogServiceToContract(record: CatalogServiceRecord): CatalogService {
  return {
    id: record.id,
    categoryId: record.categoryId,
    title: record.title,
    kind: record.kind,
    pricing: record.pricing,
    durationMin: record.durationMin,
    beforeMin: record.beforeMin,
    afterMin: record.afterMin,
    bookable: record.bookable,
    active: record.active,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export function catalogOfferingToContract(record: {
  serviceId: string;
  locationId: string;
  amount: number | null;
  currency: string;
  visible: boolean;
  version: number;
  updatedAt: number;
}): CatalogOffering {
  return {
    serviceId: record.serviceId,
    locationId: record.locationId,
    amount: record.amount,
    currency: record.currency,
    visible: record.visible,
    version: record.version,
    updatedAt: record.updatedAt,
  };
}

export function catalogPackageLineToContract(record: CatalogPackageLineRecord): CatalogPackageLine {
  return {
    packageServiceId: record.packageServiceId,
    itemServiceId: record.itemServiceId,
    units: record.units,
  };
}

export function validateServiceSchedule(input: {
  bookable: boolean;
  durationMin: number | null;
}): string | null {
  if (input.bookable) {
    if (
      input.durationMin === null ||
      !Number.isInteger(input.durationMin) ||
      input.durationMin <= 0
    ) {
      return "Reservable services require a positive durationMin.";
    }
  } else if (
    input.durationMin !== null &&
    (!Number.isInteger(input.durationMin) || input.durationMin <= 0)
  ) {
    return "durationMin must be positive when provided.";
  }
  return null;
}

export function validateOfferingPrice(
  pricing: CatalogService["pricing"],
  amount: number | null | undefined,
): { ok: true; amount: number | null } | { ok: false; message: string } {
  if (pricing === "quote") {
    if (amount !== null && amount !== undefined) {
      return { ok: false, message: "Quote-priced offerings must omit amount; never infer zero." };
    }
    return { ok: true, amount: null };
  }
  if (pricing === "free") {
    if (amount !== 0) {
      return {
        ok: false,
        message: "Free offerings require explicit amount 0; missing price is not free.",
      };
    }
    return { ok: true, amount: 0 };
  }
  if (amount === null || amount === undefined) {
    return { ok: false, message: `${pricing} pricing requires an explicit amount.` };
  }
  if (!Number.isInteger(amount) || amount < 0) {
    return { ok: false, message: "amount must be a non-negative integer in minor units." };
  }
  return { ok: true, amount };
}

export function detectPackageCycle(
  lines: readonly CatalogPackageLineRecord[],
  proposed: { packageServiceId: string; itemServiceId: string },
): string[] | null {
  if (proposed.packageServiceId === proposed.itemServiceId) {
    return [proposed.packageServiceId, proposed.itemServiceId];
  }
  const adjacency = new Map<string, string[]>();
  for (const line of lines) {
    const list = adjacency.get(line.packageServiceId) ?? [];
    list.push(line.itemServiceId);
    adjacency.set(line.packageServiceId, list);
  }
  const target = proposed.packageServiceId;
  const path: string[] = [];
  const visited = new Set<string>();
  const dfs = (node: string): boolean => {
    if (node === target) {
      path.push(node);
      return true;
    }
    if (visited.has(node)) return false;
    visited.add(node);
    path.push(node);
    for (const next of adjacency.get(node) ?? []) {
      if (dfs(next)) return true;
    }
    path.pop();
    return false;
  };
  if (!dfs(proposed.itemServiceId)) return null;
  return [proposed.packageServiceId, ...path];
}

export function formatPriceDisplay(
  pricing: CatalogService["pricing"],
  amount: number | null,
  currency: string | null,
): string {
  if (pricing === "quote") return "Quote";
  if (pricing === "free") return "Free";
  if (amount === null || currency === null) return "Unavailable";
  const formatted = `${currency} ${(amount / 100).toFixed(2)}`;
  return pricing === "starting" ? `From ${formatted}` : formatted;
}

export async function buildPublicCatalog(
  tx: UnitOfWorkContext,
  input: { locationId: string; locale: string; generatedAt: number },
): Promise<CatalogPublicResponse | null> {
  const location = await tx.business.getLocation(input.locationId);
  if (!location || !location.active) return null;
  const categories = await tx.catalog.listCategories();
  const services = await tx.catalog.listServices();
  const offeringsByService = new Map<string, CatalogOffering>();
  for (const service of services) {
    const offering = await tx.catalog.getOffering(service.id, input.locationId);
    if (offering) offeringsByService.set(service.id, catalogOfferingToContract(offering));
  }
  const itemsByCategory = new Map<string, CatalogPublicItem[]>();
  const extrasByService = new Map<string, CatalogPublicExtra[]>();
  for (const service of services) {
    const extras = await tx.catalog.listExtras(service.id);
    extrasByService.set(
      service.id,
      extras
        .filter((extra) => extra.serviceId === service.id)
        .map((extra) => ({
          id: extra.id,
          name: extra.name,
          price: extra.price,
          minutes: extra.minutes,
          limit: extra.limit,
        })),
    );
  }
  const missingLocations: string[] = [];
  const makeItem = (
    service: CatalogServiceRecord,
    offering: CatalogOffering,
  ): CatalogPublicItem => ({
    serviceId: service.id,
    title: service.title,
    kind: service.kind,
    pricing: service.pricing,
    bookable: service.bookable,
    durationMin: service.durationMin,
    price: {
      pricing: service.pricing,
      amount: offering.amount,
      currency: offering.currency,
      offeringVersion: offering.version,
      display: formatPriceDisplay(service.pricing, offering.amount, offering.currency),
    },
    extras: extrasByService.get(service.id) ?? [],
    bookingAction: null,
  });
  for (const service of services) {
    if (!service.active) continue;
    const offering = offeringsByService.get(service.id);
    if (!offering || !offering.visible) {
      if (service.bookable) missingLocations.push(service.id);
      continue;
    }
    const item = makeItem(service, offering);
    const list = itemsByCategory.get(service.categoryId) ?? [];
    list.push(item);
    itemsByCategory.set(service.categoryId, list);
  }
  const publicCategories: CatalogPublicCategory[] = categories.map((category) => ({
    id: category.id,
    name: category.name,
    position: category.position,
    items: (itemsByCategory.get(category.id) ?? []).sort((a, b) => a.title.localeCompare(b.title)),
  }));
  return catalogPublicResponseSchema.parse({
    locationId: location.id,
    locationName: location.name,
    locale: input.locale,
    generatedAt: input.generatedAt,
    categories: publicCategories,
    uncategorized: [],
    missingLocations,
  });
}

export async function buildAdminServiceDetail(
  tx: UnitOfWorkContext,
  service: CatalogServiceRecord,
) {
  const offerings = await tx.catalog.listOfferings(service.id);
  const packageLines = await tx.catalog.listPackageLines(service.id);
  const extras = await tx.catalog.listExtras(service.id);
  return catalogServiceDetailResponseSchema.parse({
    service: catalogServiceToContract(service),
    offerings: offerings.map(catalogOfferingToContract),
    packageLines: packageLines
      .filter((line) => line.packageServiceId === service.id)
      .map(catalogPackageLineToContract),
    extras: extras.map((extra) => ({
      id: extra.id,
      serviceId: extra.serviceId,
      name: extra.name,
      price: extra.price,
      minutes: extra.minutes,
      limit: extra.limit,
    })),
  });
}

export type CatalogAvailabilityOutcome =
  | { readonly status: "ok"; readonly availability: CatalogAvailabilityResponse }
  | {
      readonly status:
        | "invalid_date"
        | "location_missing"
        | "service_missing"
        | "not_bookable"
        | "offering_missing"
        | "extra_invalid";
      readonly message: string;
    };

export async function buildCatalogAvailability(
  tx: UnitOfWorkContext,
  input: CatalogAvailabilityRequest,
): Promise<CatalogAvailabilityOutcome> {
  if (!parseCalendarDate(input.date)) {
    return { status: "invalid_date", message: "date must be a valid YYYY-MM-DD date." };
  }
  const location = await tx.business.getLocation(input.locationId);
  if (!location || !location.active) {
    return {
      status: "location_missing",
      message: "That active location does not exist.",
    };
  }
  const service = await tx.catalog.getService(input.serviceId);
  if (!service || !service.active) {
    return { status: "service_missing", message: "That active catalog service does not exist." };
  }
  if (!service.bookable || service.durationMin === null || service.durationMin <= 0) {
    return { status: "not_bookable", message: "That service is not bookable." };
  }
  const offering = await tx.catalog.getOffering(service.id, location.id);
  if (!offering || !offering.visible) {
    return {
      status: "offering_missing",
      message: "That service is not offered publicly at this location.",
    };
  }
  const extras = (await tx.catalog.listExtras(service.id)).filter(
    (extra) => extra.serviceId === service.id,
  );
  const extrasById = new Map(extras.map((extra) => [extra.id, extra]));
  const seen = new Set<string>();
  const selectedExtras = [];
  let extraMinutes = 0;
  let extraPrice = 0;
  for (const selection of input.extras ?? []) {
    if (seen.has(selection.extraId)) {
      return {
        status: "extra_invalid",
        message: `Extra ${selection.extraId} was selected more than once; use quantity instead.`,
      };
    }
    seen.add(selection.extraId);
    const extra = extrasById.get(selection.extraId);
    if (!extra) {
      return {
        status: "extra_invalid",
        message: `Extra ${selection.extraId} does not belong to this service.`,
      };
    }
    if (selection.quantity > extra.limit) {
      return {
        status: "extra_invalid",
        message: `Extra ${extra.name} allows at most ${extra.limit}.`,
      };
    }
    const totalMinutes = extra.minutes * selection.quantity;
    const totalPrice = extra.price * selection.quantity;
    extraMinutes += totalMinutes;
    extraPrice += totalPrice;
    selectedExtras.push({
      id: extra.id,
      name: extra.name,
      minutes: extra.minutes,
      unitPrice: extra.price,
      quantity: selection.quantity,
      totalMinutes,
      totalPrice,
    });
  }
  const hours = await tx.business.getHoursConfig(location.id);
  const hoursConfigured = hours
    ? hours.version > 0 ||
      hours.week.some((day) => day.intervals.length > 0) ||
      hours.exceptions.length > 0
    : false;
  const effective = hours
    ? effectiveHoursForDate({ date: input.date, week: hours.week, exceptions: hours.exceptions })
    : { date: input.date, weekday: 0, intervals: [], exceptionApplied: false, closure: false };
  const zone = hours?.zone ?? location.zone;
  const beforeMin = service.beforeMin;
  const afterMin = service.afterMin;
  const totalDurationMin = beforeMin + service.durationMin + afterMin + extraMinutes;
  const stepMin = input.stepMin ?? 30;
  const slots = buildCatalogAvailabilitySlots({
    intervals: effective.intervals,
    durationMin: totalDurationMin,
    stepMin,
  });
  const totalAmount = offering.amount === null ? null : offering.amount + extraPrice;
  const totalDisplay =
    service.pricing === "quote"
      ? "Quote"
      : totalAmount === null
        ? "Unavailable"
        : service.pricing === "free" && totalAmount === 0
          ? "Free"
          : `${service.pricing === "starting" ? "From " : ""}${offering.currency} ${(totalAmount / 100).toFixed(2)}`;
  return {
    status: "ok",
    availability: catalogAvailabilityResponseSchema.parse({
      locationId: location.id,
      serviceId: service.id,
      title: service.title,
      date: input.date,
      zone,
      hoursConfigured,
      exceptionApplied: effective.exceptionApplied,
      closure: effective.closure,
      stepMin,
      durationMin: service.durationMin,
      beforeMin,
      afterMin,
      extraMinutes,
      totalDurationMin,
      basePrice: {
        pricing: service.pricing,
        amount: offering.amount,
        currency: offering.currency,
        offeringVersion: offering.version,
        display: formatPriceDisplay(service.pricing, offering.amount, offering.currency),
      },
      extras: selectedExtras,
      totalAmount,
      totalDisplay,
      slots,
    }),
  };
}
