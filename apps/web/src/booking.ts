import {
  addCalendarDays,
  localCalendarNow,
  parseCalendarDate,
  planResourceAllocation,
  sha256HexBytes,
  zonedDateTimeToUtc,
} from "@sbp/core";
import type {
  BookingAllocationRecord,
  BookingConflictRecord,
  BookingHoldRecord,
  BookingRecord,
  BookingStatus,
  CatalogOfferingRecord,
  CatalogServiceRecord,
  LocationRecord,
  ResourceRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { enqueueBusinessAlert } from "./business-alerts";
import { processCrmIntake } from "./crm";
import { releaseMembershipUsageForBooking } from "./memberships";

export class BookingError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 403 | 404 | 409) {
    super(message);
    this.name = "BookingError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function canonicalBookingJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalBookingJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalBookingJson(entry)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

export function bookingRequestHash(value: unknown): string {
  return sha256HexBytes(Buffer.from(canonicalBookingJson(value), "utf8"));
}

export interface BookingWindow {
  readonly start: number;
  readonly end: number;
  readonly occupiedFrom: number;
  readonly occupiedTo: number;
}

export function bookingWindowForService(
  service: CatalogServiceRecord,
  start: number,
): BookingWindow {
  if (!Number.isSafeInteger(start) || start < 0) {
    throw new BookingError(
      "INVALID_REQUEST",
      "start must be a non-negative integer timestamp.",
      400,
    );
  }
  if (!service.bookable || service.durationMin === null || service.durationMin <= 0) {
    throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "That service is not bookable.", 409);
  }
  const end = start + service.durationMin * 60_000;
  return {
    start,
    end,
    occupiedFrom: start - service.beforeMin * 60_000,
    occupiedTo: end + service.afterMin * 60_000,
  };
}

export async function buildBookingTerms(input: {
  readonly service: CatalogServiceRecord;
  readonly offering: CatalogOfferingRecord;
  readonly location: LocationRecord;
  readonly window: BookingWindow;
  readonly expiresAt: number;
  readonly termsVersion?: number;
  readonly seats?: number;
}) {
  return {
    termsVersion: input.termsVersion ?? 1,
    serviceId: input.service.id,
    locationId: input.location.id,
    start: input.window.start,
    end: input.window.end,
    occupiedFrom: input.window.occupiedFrom,
    occupiedTo: input.window.occupiedTo,
    durationMinutes: input.service.durationMin ?? 1,
    beforeMinutes: input.service.beforeMin,
    afterMinutes: input.service.afterMin,
    zone: input.location.zone,
    expiresAt: input.expiresAt,
    seats: input.seats ?? 1,
    fee: {
      pricing: input.service.pricing,
      amount: input.service.pricing === "quote" ? null : input.offering.amount,
      currency: input.offering.currency,
    },
    policy: {
      cancellation: "Free cancellation releases the slot immediately.",
      reschedule:
        "Reschedule only when a replacement slot is available; failed moves keep the old slot.",
      lateFeeMinor: 0,
    },
  };
}

function capacityFitsForWindow(input: {
  readonly capacity: number;
  readonly conflicts: readonly BookingConflictRecord[];
  readonly requiredUnits: number;
  readonly from: number;
  readonly to: number;
}): boolean {
  if (input.requiredUnits <= 0) return true;
  if (input.requiredUnits > input.capacity) return false;
  const boundaries = new Set<number>([input.from, input.to]);
  for (const conflict of input.conflicts) {
    if (conflict.fromUtc >= input.to || conflict.toUtc <= input.from) continue;
    boundaries.add(Math.max(input.from, conflict.fromUtc));
    boundaries.add(Math.min(input.to, conflict.toUtc));
  }
  const sorted = [...boundaries].sort((left, right) => left - right);
  for (let index = 1; index < sorted.length; index += 1) {
    const start = sorted[index - 1];
    const end = sorted[index];
    if (start === undefined || end === undefined || end <= start) continue;
    let occupied = 0;
    for (const conflict of input.conflicts) {
      if (conflict.fromUtc < end && conflict.toUtc > start) occupied += conflict.units;
    }
    if (occupied + input.requiredUnits > input.capacity) return false;
  }
  return true;
}

export async function planBookingResources(input: {
  readonly tx: UnitOfWorkContext;
  readonly locationId: string;
  readonly serviceId: string;
  readonly occupiedFrom: number;
  readonly occupiedTo: number;
  readonly now: number;
  readonly lock?: boolean;
  readonly excludeHoldId?: string | null;
  readonly excludeBookingId?: string | null;
  readonly seats?: number;
}): Promise<
  readonly {
    readonly kind: "staff" | "room" | "chair" | "equipment";
    readonly units: number;
    readonly resource: ResourceRecord;
  }[]
> {
  const { tx } = input;
  const seats = input.seats ?? 1;
  if (!Number.isInteger(seats) || seats < 1 || seats > 50) {
    throw new BookingError("INVALID_REQUEST", "seats must be an integer between 1 and 50.", 400);
  }
  if (input.lock) await tx.resources.lockLocationResources(input.locationId);
  const location = await tx.business.getLocation(input.locationId);
  if (!location || !location.active) {
    throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "That location is not active.", 409);
  }
  const service = await tx.catalog.getService(input.serviceId);
  if (!service || !service.active) {
    throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "That service is not active.", 409);
  }
  const offering = await tx.catalog.getOffering(service.id, location.id);
  if (!offering || !offering.visible) {
    throw new BookingError(
      "BOOKING_SLOT_UNAVAILABLE",
      "That service is not offered publicly at this location.",
      409,
    );
  }
  const requirements = await tx.resources.listRequirements(service.id, location.id);
  if (requirements.length === 0) {
    throw new BookingError(
      "BOOKING_SLOT_UNAVAILABLE",
      "The offering has no configured resource requirements.",
      409,
    );
  }
  const requiredUnitsByKind = new Map<string, number>();
  for (const requirement of requirements) {
    requiredUnitsByKind.set(
      requirement.kind,
      (requiredUnitsByKind.get(requirement.kind) ?? 0) + requirement.units * seats,
    );
  }
  const hours = await tx.business.getHoursConfig(location.id);
  const qualifications = await tx.resources.listQualifications();
  const resources = (await tx.resources.listResources()).filter(
    (resource) => resource.locationId === location.id && resource.enabled,
  );
  const resourceIds = resources.map((resource) => resource.id);
  const conflicts = await tx.booking.listConflictingAllocations({
    resourceIds,
    from: input.occupiedFrom,
    to: input.occupiedTo,
    now: input.now,
    excludeHoldId: input.excludeHoldId ?? null,
    excludeBookingId: input.excludeBookingId ?? null,
  });
  const conflictsByResource = new Map<string, BookingConflictRecord[]>();
  for (const conflict of conflicts) {
    const list = conflictsByResource.get(conflict.resourceId) ?? [];
    list.push(conflict);
    conflictsByResource.set(conflict.resourceId, list);
  }
  const candidates = [];
  for (const resource of resources) {
    const zone = resource.rosterZone ?? location.zone;
    const fromDate = localCalendarNow(input.occupiedFrom, zone).date;
    const toDate = localCalendarNow(input.occupiedTo, zone).date;
    let days = 0;
    let cursor = fromDate;
    while (cursor <= toDate) {
      days += 1;
      if (days > 62) {
        throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "Booking window is too large.", 409);
      }
      cursor = addCalendarDays(cursor, 1);
    }
    const rules = await tx.resources.listShiftRules(resource.id);
    const blocks = await tx.resources.listBlocks(resource.id);
    const schedule = await import("./resources").then(({ scheduleForResource }) =>
      scheduleForResource({
        resource,
        zone,
        rules,
        blocks,
        hours: hours ? { week: hours.week, exceptions: hours.exceptions } : null,
        from: fromDate,
        to: toDate,
      }),
    );
    const scheduleCovers = schedule.intervals.some(
      (interval) => interval.start <= input.occupiedFrom && interval.end >= input.occupiedTo,
    );
    const fitsCapacity = capacityFitsForWindow({
      capacity: resource.capacity,
      conflicts: conflictsByResource.get(resource.id) ?? [],
      requiredUnits: requiredUnitsByKind.get(resource.kind) ?? 0,
      from: input.occupiedFrom,
      to: input.occupiedTo,
    });
    const availableIntervals =
      scheduleCovers && fitsCapacity ? [{ start: input.occupiedFrom, end: input.occupiedTo }] : [];
    const qualified =
      resource.kind !== "staff" ||
      qualifications.some(
        (qualification) =>
          qualification.resourceId === resource.id &&
          qualification.serviceId === service.id &&
          qualification.locationId === location.id,
      );
    candidates.push({
      id: resource.id,
      name: resource.name,
      kind: resource.kind,
      capacity: resource.capacity,
      enabled: resource.enabled,
      locationId: resource.locationId,
      qualified,
      intervals: availableIntervals,
    });
  }
  const plan = planResourceAllocation({
    locationId: location.id,
    start: input.occupiedFrom,
    end: input.occupiedTo,
    requirements: requirements.map((requirement) => ({
      kind: requirement.kind,
      units: requirement.units * seats,
    })),
    candidates,
  });
  if (!plan.allocated || plan.allocations.length === 0) {
    throw new BookingError(
      "BOOKING_SLOT_UNAVAILABLE",
      `No available resources for: ${plan.missingKinds.join(", ") || "requested slot"}.`,
      409,
    );
  }
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  return plan.allocations.map((entry) => {
    const resource = byId.get(entry.resource.id);
    if (!resource) {
      throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "Selected resource disappeared.", 409);
    }
    return { kind: entry.kind, units: entry.units, resource };
  });
}

export type BookingHoldConfirmation =
  | {
      readonly kind: "confirmed" | "replayed";
      readonly bookingId: string;
      readonly status: BookingStatus;
      readonly version: number;
    }
  | { readonly kind: "expired" }
  | { readonly kind: "rejected"; readonly message: string };

export function normalizeBookingOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 300) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username.length > 0 || url.password.length > 0) return null;
    if (url.search.length > 0 || url.hash.length > 0) return null;
    if (url.pathname !== "/" && url.pathname !== "") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export async function requireBookingEmbed(
  tx: UnitOfWorkContext,
  input: {
    readonly embedKey: string;
    readonly origin: string | undefined;
    readonly locationId: string;
    readonly serviceId: string;
    readonly lock?: boolean;
  },
): Promise<void> {
  const tokenHash = sha256HexBytes(Buffer.from(input.embedKey, "utf8"));
  const embed = input.lock
    ? await tx.booking.getEmbedByTokenHashForUpdate(tokenHash)
    : await tx.booking.getEmbedByTokenHash(tokenHash);
  if (!embed) {
    throw new BookingError("BOOKING_EMBED_INVALID", "That booking embed key is not valid.", 403);
  }
  if (embed.revokedAt !== null) {
    throw new BookingError("BOOKING_EMBED_REVOKED", "That booking embed origin was revoked.", 403);
  }
  const origin = normalizeBookingOrigin(input.origin);
  if (origin === null || origin !== embed.allowedOrigin) {
    throw new BookingError(
      "BOOKING_EMBED_ORIGIN_REJECTED",
      "That origin is not allowed for this booking embed.",
      403,
    );
  }
  if (embed.locationId !== null && embed.locationId !== input.locationId) {
    throw new BookingError(
      "BOOKING_EMBED_SCOPE_VIOLATION",
      "That booking embed is scoped to another location.",
      403,
    );
  }
  if (embed.serviceId !== null && embed.serviceId !== input.serviceId) {
    throw new BookingError(
      "BOOKING_EMBED_SCOPE_VIOLATION",
      "That booking embed is scoped to another service.",
      403,
    );
  }
}

export async function confirmBookingHold(
  tx: UnitOfWorkContext,
  input: {
    readonly holdId: string;
    readonly contactProof: string;
    readonly termsVersion: number;
    readonly at: number;
    readonly traceId: string;
    readonly actorKey: string;
    readonly source?: "booking" | "waitlist";
    readonly knownContactId?: string;
    readonly correlation?: string;
  },
): Promise<BookingHoldConfirmation> {
  const hold = await tx.booking.getHoldForUpdate(input.holdId);
  if (!hold) {
    throw new BookingError("BOOKING_HOLD_NOT_FOUND", "That booking hold does not exist.", 404);
  }
  if (hold.ownerKey !== input.contactProof) {
    throw new BookingError("BOOKING_PROOF_INVALID", "The booking contact proof is invalid.", 403);
  }
  const termsVersion = Number((hold.terms as Record<string, unknown>).termsVersion ?? 1);
  if (input.termsVersion !== termsVersion) {
    throw new BookingError(
      "BOOKING_TERMS_MISMATCH",
      "The booking terms changed; review the current hold terms.",
      409,
    );
  }
  if (hold.state === "converted") {
    const existing = await tx.booking.getBookingByHold(hold.id);
    if (!existing) {
      throw new BookingError("BOOKING_NOT_FOUND", "Confirmed booking is missing.", 404);
    }
    return {
      kind: "replayed",
      bookingId: existing.id,
      status: existing.status,
      version: existing.revision,
    };
  }
  if (hold.state === "expired") {
    throw new BookingError("BOOKING_HOLD_EXPIRED", "That booking hold has expired.", 409);
  }
  if (hold.state === "released") {
    throw new BookingError("BOOKING_HOLD_RELEASED", "That booking hold was released.", 409);
  }
  if (hold.expiresAt <= input.at) {
    await tx.booking.releaseAllocationsForHold(hold.id, input.at);
    await tx.booking.updateHold({ id: hold.id, state: "expired", at: input.at });
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "booking.hold_expired",
      targetKey: `booking_hold:${hold.id}`,
      outcome: "failure",
      change: { holdId: hold.id, expiresAt: hold.expiresAt, state: "expired" },
      trace: input.traceId,
      at: input.at,
    });
    return { kind: "expired" };
  }
  let planned: Awaited<ReturnType<typeof planBookingResources>>;
  try {
    planned = await planBookingResources({
      tx,
      locationId: hold.locationId,
      serviceId: hold.serviceId,
      occupiedFrom: hold.occupiedFrom,
      occupiedTo: hold.occupiedTo,
      now: input.at,
      lock: true,
      excludeHoldId: hold.id,
      seats: Number((hold.terms as Record<string, unknown>).seats ?? 1),
    });
  } catch (error) {
    if (!(error instanceof BookingError)) throw error;
    await tx.booking.releaseAllocationsForHold(hold.id, input.at);
    await tx.booking.updateHold({ id: hold.id, state: "released", at: input.at });
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "booking.confirm_rejected",
      targetKey: `booking_hold:${hold.id}`,
      outcome: "failure",
      change: {
        holdId: hold.id,
        serviceId: hold.serviceId,
        locationId: hold.locationId,
        reasonCode: error.code,
        state: "released",
      },
      trace: input.traceId,
      at: input.at,
    });
    return { kind: "rejected", message: error.message };
  }
  const contactInput = hold.contact as Record<string, unknown>;
  const channels: Array<{ kind: "email" | "phone"; value: string }> = [];
  if (typeof contactInput.email === "string") {
    channels.push({ kind: "email", value: contactInput.email });
  }
  if (typeof contactInput.phone === "string") {
    channels.push({ kind: "phone", value: contactInput.phone });
  }
  const display =
    typeof contactInput.display === "string" && contactInput.display.trim().length > 0
      ? contactInput.display.trim()
      : "Booking guest";
  const outcome = await processCrmIntake(tx, {
    request: {
      display,
      ...(channels.length > 0 ? { channels } : {}),
      source: input.source ?? "booking",
      activity: {
        sourceKey: `booking:${hold.id}`,
        kind: "booking_confirmed",
        at: input.at,
        summary: {
          holdId: hold.id,
          serviceId: hold.serviceId,
          locationId: hold.locationId,
          start: hold.startAt,
          end: hold.endAt,
        },
      },
    },
    at: input.at,
    traceId: input.traceId,
    actorKey: input.actorKey,
    ...(input.knownContactId ? { knownContactId: input.knownContactId } : {}),
  });
  if (!outcome.ok) {
    throw new BookingError(
      "BOOKING_SLOT_UNAVAILABLE",
      "Booking contact could not be resolved.",
      409,
    );
  }
  const policy =
    input.correlation && input.correlation.trim().length > 0
      ? { ...(hold.terms as Record<string, unknown>), correlation: input.correlation.trim() }
      : hold.terms;
  const booking = await tx.booking.createBooking({
    holdId: hold.id,
    contactId: outcome.contact.id,
    serviceId: hold.serviceId,
    locationId: hold.locationId,
    startAt: hold.startAt,
    endAt: hold.endAt,
    occupiedFrom: hold.occupiedFrom,
    occupiedTo: hold.occupiedTo,
    zone: hold.zone,
    status: "confirmed",
    seriesId: null,
    policy,
    identityStatus: outcome.resolution,
    reviewId: outcome.reviewId,
    activityId: outcome.activity.id,
    at: input.at,
  });
  await tx.booking.releaseAllocationsForHold(hold.id, input.at);
  for (const allocation of planned) {
    await tx.booking.createAllocation({
      resourceId: allocation.resource.id,
      holdId: hold.id,
      bookingId: booking.id,
      kind: allocation.kind,
      units: allocation.units,
      fromUtc: hold.occupiedFrom,
      toUtc: hold.occupiedTo,
      status: "converted",
      at: input.at,
    });
  }
  await tx.booking.updateHold({ id: hold.id, state: "converted", at: input.at });
  await tx.booking.appendHistory({
    bookingId: booking.id,
    action: "confirmed",
    actorKey: input.actorKey,
    detail: {
      holdId: hold.id,
      start: booking.startAt,
      end: booking.endAt,
      resourceIds: planned.map((allocation) => allocation.resource.id),
    },
    at: input.at,
  });
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "booking.confirmed",
    targetKey: `booking:${booking.id}`,
    outcome: "success",
    change: {
      bookingId: booking.id,
      holdId: hold.id,
      contactId: booking.contactId,
      serviceId: booking.serviceId,
      locationId: booking.locationId,
      start: booking.startAt,
      end: booking.endAt,
      status: booking.status,
      version: booking.revision,
      allocationCount: planned.length,
      identityStatus: booking.identityStatus,
      reviewId: booking.reviewId,
      activityId: booking.activityId,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("booking", booking.id);
  await tx.outbox.append({
    aggregateType: "booking",
    aggregateId: booking.id,
    streamSequence,
    eventType: "booking.confirmed",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { bookingId: booking.id, version: booking.revision },
    availableAt: input.at,
  });
  await enqueueBusinessAlert(tx, {
    kind: "business.appointment_changed",
    sourceKey: `business.appointment_changed:booking:${booking.id}:confirmed:${booking.revision}`,
    target: `/admin/bookings?booking=${booking.id}`,
    severity: "info",
    traceId: input.traceId,
    at: input.at,
  });
  return {
    kind: "confirmed",
    bookingId: booking.id,
    status: booking.status,
    version: booking.revision,
  };
}

export async function cancelBooking(
  tx: UnitOfWorkContext,
  input: {
    readonly bookingId: string;
    readonly reason?: string;
    readonly at: number;
    readonly traceId: string;
    readonly actorKey: string;
  },
): Promise<{ readonly booking: BookingRecord; readonly changed: boolean }> {
  const booking = await tx.booking.getBookingForUpdate(input.bookingId);
  if (!booking) {
    throw new BookingError("BOOKING_NOT_FOUND", "That booking does not exist.", 404);
  }
  if (booking.status === "cancelled") {
    return { booking, changed: false };
  }
  if (booking.status !== "confirmed") {
    throw new BookingError(
      "BOOKING_STATE_CONFLICT",
      "Only confirmed bookings can be cancelled.",
      409,
    );
  }
  await tx.resources.lockLocationResources(booking.locationId);
  await tx.booking.releaseAllocationsForBooking(booking.id, input.at);
  const updated = await tx.booking.updateBooking({
    id: booking.id,
    status: "cancelled",
    cancelledAt: input.at,
    at: input.at,
  });
  if (!updated) {
    throw new BookingError("BOOKING_NOT_FOUND", "That booking does not exist.", 404);
  }
  await tx.booking.appendHistory({
    bookingId: booking.id,
    action: "cancelled",
    actorKey: input.actorKey,
    detail: {
      previousStatus: booking.status,
      newStatus: "cancelled",
      ...(input.reason ? { reason: input.reason } : {}),
    },
    at: input.at,
  });
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "booking.cancelled",
    targetKey: `booking:${booking.id}`,
    outcome: "success",
    change: {
      bookingId: booking.id,
      previousStatus: booking.status,
      status: updated.status,
      revision: updated.revision,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("booking", booking.id);
  await tx.outbox.append({
    aggregateType: "booking",
    aggregateId: booking.id,
    streamSequence,
    eventType: "booking.cancelled",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { bookingId: booking.id, version: updated.revision },
    availableAt: input.at,
  });
  await enqueueBusinessAlert(tx, {
    kind: "business.appointment_changed",
    sourceKey: `business.appointment_changed:booking:${updated.id}:cancelled:${updated.revision}`,
    target: `/admin/bookings?booking=${updated.id}`,
    severity: "warning",
    traceId: input.traceId,
    at: input.at,
  });
  await releaseMembershipUsageForBooking(tx, updated.id, input.at, input.traceId, input.actorKey);
  return { booking: updated, changed: true };
}

export async function moveBooking(
  tx: UnitOfWorkContext,
  input: {
    readonly bookingId: string;
    readonly start: number;
    readonly reason?: string;
    readonly at: number;
    readonly traceId: string;
    readonly actorKey: string;
  },
): Promise<BookingRecord> {
  const booking = await tx.booking.getBookingForUpdate(input.bookingId);
  if (!booking) {
    throw new BookingError("BOOKING_NOT_FOUND", "That booking does not exist.", 404);
  }
  if (booking.status !== "confirmed") {
    throw new BookingError("BOOKING_STATE_CONFLICT", "Only confirmed bookings can be moved.", 409);
  }
  const service = await tx.catalog.getService(booking.serviceId);
  if (!service) {
    throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "Service no longer exists.", 409);
  }
  if (!service.bookable || service.durationMin === null || service.durationMin <= 0) {
    throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "That service is not bookable.", 409);
  }
  const oldPolicy = booking.policy as Record<string, unknown>;
  const seats = Number(oldPolicy.seats ?? 1);
  const durationMinutes = Number(oldPolicy.durationMinutes ?? service.durationMin);
  const beforeMinutes = Number(oldPolicy.beforeMinutes ?? service.beforeMin);
  const afterMinutes = Number(oldPolicy.afterMinutes ?? service.afterMin);
  if (
    !Number.isSafeInteger(durationMinutes) ||
    durationMinutes <= 0 ||
    !Number.isSafeInteger(beforeMinutes) ||
    beforeMinutes < 0 ||
    !Number.isSafeInteger(afterMinutes) ||
    afterMinutes < 0
  ) {
    throw new BookingError(
      "BOOKING_SLOT_UNAVAILABLE",
      "The booking terms snapshot has invalid timing.",
      409,
    );
  }
  if (!Number.isSafeInteger(input.start) || input.start < 0) {
    throw new BookingError(
      "INVALID_REQUEST",
      "start must be a non-negative integer timestamp.",
      400,
    );
  }
  const end = input.start + durationMinutes * 60_000;
  const window: BookingWindow = {
    start: input.start,
    end,
    occupiedFrom: input.start - beforeMinutes * 60_000,
    occupiedTo: end + afterMinutes * 60_000,
  };
  if (window.start < input.at) {
    throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "The new slot is in the past.", 409);
  }
  const planned = await planBookingResources({
    tx,
    locationId: booking.locationId,
    serviceId: booking.serviceId,
    occupiedFrom: window.occupiedFrom,
    occupiedTo: window.occupiedTo,
    now: input.at,
    lock: true,
    excludeBookingId: booking.id,
    seats,
  });
  const newTerms = {
    ...oldPolicy,
    termsVersion: Number(oldPolicy.termsVersion ?? 1),
    serviceId: String(oldPolicy.serviceId ?? booking.serviceId),
    locationId: String(oldPolicy.locationId ?? booking.locationId),
    start: window.start,
    end: window.end,
    occupiedFrom: window.occupiedFrom,
    occupiedTo: window.occupiedTo,
    durationMinutes,
    beforeMinutes,
    afterMinutes,
    zone: String(oldPolicy.zone ?? booking.zone),
    expiresAt: Number(oldPolicy.expiresAt ?? booking.updatedAt),
    seats,
    fee: oldPolicy.fee ?? { pricing: "quote", amount: null, currency: "USD" },
    policy: oldPolicy.policy ?? {
      cancellation: "Free cancellation",
      reschedule: "Availability recheck",
      lateFeeMinor: 0,
    },
  };
  await tx.booking.releaseAllocationsForBooking(booking.id, input.at);
  for (const allocation of planned) {
    await tx.booking.createAllocation({
      resourceId: allocation.resource.id,
      holdId: booking.holdId,
      bookingId: booking.id,
      kind: allocation.kind,
      units: allocation.units,
      fromUtc: window.occupiedFrom,
      toUtc: window.occupiedTo,
      status: "converted",
      at: input.at,
    });
  }
  const updated = await tx.booking.updateBooking({
    id: booking.id,
    startAt: window.start,
    endAt: window.end,
    occupiedFrom: window.occupiedFrom,
    occupiedTo: window.occupiedTo,
    policy: newTerms,
    at: input.at,
  });
  const updatedHold = await tx.booking.updateHold({
    id: booking.holdId,
    startAt: window.start,
    endAt: window.end,
    occupiedFrom: window.occupiedFrom,
    occupiedTo: window.occupiedTo,
    terms: newTerms,
    at: input.at,
  });
  if (!updated || !updatedHold) {
    throw new BookingError("BOOKING_NOT_FOUND", "Booking update failed.", 404);
  }
  await tx.booking.appendHistory({
    bookingId: booking.id,
    action: "moved",
    actorKey: input.actorKey,
    detail: {
      from: {
        start: booking.startAt,
        end: booking.endAt,
        occupiedFrom: booking.occupiedFrom,
        occupiedTo: booking.occupiedTo,
      },
      to: {
        start: window.start,
        end: window.end,
        occupiedFrom: window.occupiedFrom,
        occupiedTo: window.occupiedTo,
      },
      ...(input.reason ? { reason: input.reason } : {}),
    },
    at: input.at,
  });
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "booking.moved",
    targetKey: `booking:${booking.id}`,
    outcome: "success",
    change: {
      bookingId: booking.id,
      previousStart: booking.startAt,
      newStart: window.start,
      previousEnd: booking.endAt,
      newEnd: window.end,
      revision: updated.revision,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("booking", booking.id);
  await tx.outbox.append({
    aggregateType: "booking",
    aggregateId: booking.id,
    streamSequence,
    eventType: "booking.moved",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { bookingId: booking.id, version: updated.revision },
    availableAt: input.at,
  });
  await enqueueBusinessAlert(tx, {
    kind: "business.appointment_changed",
    sourceKey: `business.appointment_changed:booking:${updated.id}:moved:${updated.revision}`,
    target: `/admin/bookings?booking=${updated.id}`,
    severity: "info",
    traceId: input.traceId,
    at: input.at,
  });
  return updated;
}

export function bookingAllocationView(
  allocation: BookingAllocationRecord,
  resources: ReadonlyMap<string, ResourceRecord>,
) {
  const resource = resources.get(allocation.resourceId);
  return {
    resourceId: allocation.resourceId,
    resourceName: resource?.name ?? allocation.resourceId,
    resourceKind: (resource?.kind ?? "staff") as "staff" | "room" | "chair" | "equipment",
    units: allocation.units,
    fromUtc: allocation.fromUtc,
    toUtc: allocation.toUtc,
    status: allocation.status,
  };
}

export async function loadHoldView(tx: UnitOfWorkContext, hold: BookingHoldRecord) {
  const allocations = await tx.booking.listAllocationsForHold(hold.id);
  const resources = new Map(
    (await tx.resources.listResources()).map((resource) => [resource.id, resource]),
  );
  const terms = hold.terms as Record<string, unknown>;
  const seats = Number(terms.seats ?? 1);
  return {
    id: hold.id,
    serviceId: hold.serviceId,
    locationId: hold.locationId,
    start: hold.startAt,
    end: hold.endAt,
    occupiedFrom: hold.occupiedFrom,
    occupiedTo: hold.occupiedTo,
    zone: hold.zone,
    expiresAt: hold.expiresAt,
    seats,
    state: hold.state,
    terms: {
      termsVersion: Number(terms.termsVersion ?? 1),
      serviceId: String(terms.serviceId ?? hold.serviceId),
      locationId: String(terms.locationId ?? hold.locationId),
      start: Number(terms.start ?? hold.startAt),
      end: Number(terms.end ?? hold.endAt),
      occupiedFrom: Number(terms.occupiedFrom ?? hold.occupiedFrom),
      occupiedTo: Number(terms.occupiedTo ?? hold.occupiedTo),
      durationMinutes: Number(terms.durationMinutes ?? 1),
      beforeMinutes: Number(terms.beforeMinutes ?? 0),
      afterMinutes: Number(terms.afterMinutes ?? 0),
      zone: String(terms.zone ?? hold.zone),
      expiresAt: Number(terms.expiresAt ?? hold.expiresAt),
      seats,
      fee: terms.fee ?? { pricing: "quote", amount: null, currency: "USD" },
      policy: terms.policy ?? {
        cancellation: "Free cancellation",
        reschedule: "Availability recheck",
        lateFeeMinor: 0,
      },
    },
    allocations: allocations.map((allocation) => bookingAllocationView(allocation, resources)),
    createdAt: hold.createdAt,
    updatedAt: hold.updatedAt,
    revision: hold.revision,
  };
}

export async function loadBookingView(tx: UnitOfWorkContext, booking: BookingRecord) {
  const allocations = await tx.booking.listAllocationsForBooking(booking.id);
  const resources = new Map(
    (await tx.resources.listResources()).map((resource) => [resource.id, resource]),
  );
  const policy = booking.policy as Record<string, unknown>;
  const seats = Number(policy.seats ?? 1);
  return {
    id: booking.id,
    holdId: booking.holdId,
    contactId: booking.contactId,
    serviceId: booking.serviceId,
    locationId: booking.locationId,
    start: booking.startAt,
    end: booking.endAt,
    occupiedFrom: booking.occupiedFrom,
    occupiedTo: booking.occupiedTo,
    zone: booking.zone,
    seats,
    seriesId: booking.seriesId,
    status: booking.status,
    policy: {
      termsVersion: Number(policy.termsVersion ?? 1),
      serviceId: String(policy.serviceId ?? booking.serviceId),
      locationId: String(policy.locationId ?? booking.locationId),
      start: Number(policy.start ?? booking.startAt),
      end: Number(policy.end ?? booking.endAt),
      occupiedFrom: Number(policy.occupiedFrom ?? booking.occupiedFrom),
      occupiedTo: Number(policy.occupiedTo ?? booking.occupiedTo),
      durationMinutes: Number(policy.durationMinutes ?? 1),
      beforeMinutes: Number(policy.beforeMinutes ?? 0),
      afterMinutes: Number(policy.afterMinutes ?? 0),
      zone: String(policy.zone ?? booking.zone),
      expiresAt: Number(policy.expiresAt ?? booking.createdAt),
      seats,
      fee: policy.fee ?? { pricing: "quote", amount: null, currency: "USD" },
      policy: policy.policy ?? {
        cancellation: "Free cancellation",
        reschedule: "Availability recheck",
        lateFeeMinor: 0,
      },
    },
    identityStatus: booking.identityStatus,
    reviewId: booking.reviewId,
    activityId: booking.activityId,
    allocations: allocations.map((allocation) => bookingAllocationView(allocation, resources)),
    createdAt: booking.createdAt,
    updatedAt: booking.updatedAt,
    cancelledAt: booking.cancelledAt,
    completedAt: booking.completedAt,
    revision: booking.revision,
  };
}

export function bookingHistoryView(record: {
  id: string;
  bookingId: string;
  seq: number;
  action: string;
  actorKey: string;
  detail: Record<string, unknown>;
  createdAt: number;
}) {
  return {
    id: record.id,
    bookingId: record.bookingId,
    seq: record.seq,
    action: record.action,
    actorKey: record.actorKey,
    detail: record.detail,
    createdAt: record.createdAt,
  };
}

export function slotToUtc(date: string, minutes: number, zone: string): number {
  const parts = parseCalendarDate(date);
  if (!parts) throw new BookingError("INVALID_REQUEST", "Invalid calendar date.", 400);
  const dayOffset = Math.floor(minutes / 1440);
  const minuteOfDay = ((minutes % 1440) + 1440) % 1440;
  const target = addCalendarDays(date, dayOffset);
  const targetParts = parseCalendarDate(target);
  if (!targetParts) throw new BookingError("INVALID_REQUEST", "Invalid calendar date.", 400);
  return zonedDateTimeToUtc(
    targetParts.year,
    targetParts.month,
    targetParts.day,
    Math.floor(minuteOfDay / 60),
    minuteOfDay % 60,
    zone,
  );
}

export function normalizeBookingStatus(status: BookingStatus): BookingStatus {
  return status;
}
