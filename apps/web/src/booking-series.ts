import { randomBytes, randomUUID } from "node:crypto";
import {
  type BookingRecurrenceRule,
  expandBookingRecurrence,
  normalizeCrmChannelValue,
} from "@sbp/core";
import type {
  BookingRecord,
  CatalogOfferingRecord,
  CatalogServiceRecord,
  LocationRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import {
  BookingError,
  bookingRequestHash,
  bookingWindowForService,
  buildBookingTerms,
  loadBookingView,
  planBookingResources,
} from "./booking";
import { processCrmIntake } from "./crm";

export interface RecurringOccurrencePreview {
  readonly key: string;
  readonly localDate: string;
  readonly localTime: string;
  readonly offsetMinutes: number;
  readonly offsetLabel: string;
  readonly ambiguous: boolean;
  readonly start: number;
  readonly end: number;
  readonly occupiedFrom: number;
  readonly occupiedTo: number;
  readonly status: "available" | "conflict";
  readonly reason: string | null;
}

export interface RecurringPreview {
  readonly serviceId: string;
  readonly locationId: string;
  readonly zone: string;
  readonly seats: number;
  readonly rule: BookingRecurrenceRule;
  readonly previewDigest: string;
  readonly occurrences: readonly RecurringOccurrencePreview[];
  readonly skipped: readonly {
    readonly localDate: string;
    readonly localTime: string;
    readonly reason: "nonexistent_local_time";
  }[];
  readonly availableCount: number;
  readonly conflictCount: number;
}

async function loadBookingContext(
  tx: UnitOfWorkContext,
  input: { readonly serviceId: string; readonly locationId: string },
): Promise<{
  readonly location: LocationRecord;
  readonly service: CatalogServiceRecord;
  readonly offering: CatalogOfferingRecord;
}> {
  const location = await tx.business.getLocation(input.locationId);
  if (!location || !location.active) {
    throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "That location is not active.", 409);
  }
  const service = await tx.catalog.getService(input.serviceId);
  if (!service || !service.active) {
    throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "That service is not active.", 409);
  }
  if (!service.bookable || service.durationMin === null || service.durationMin <= 0) {
    throw new BookingError("BOOKING_SLOT_UNAVAILABLE", "That service is not bookable.", 409);
  }
  const offering = await tx.catalog.getOffering(service.id, location.id);
  if (!offering || !offering.visible) {
    throw new BookingError(
      "BOOKING_SLOT_UNAVAILABLE",
      "That service is not offered publicly at this location.",
      409,
    );
  }
  return { location, service, offering };
}

async function computeRecurringPreview(
  tx: UnitOfWorkContext,
  input: {
    readonly location: LocationRecord;
    readonly service: CatalogServiceRecord;
    readonly rule: BookingRecurrenceRule;
    readonly seats: number;
    readonly now: number;
  },
): Promise<RecurringPreview> {
  const expanded = expandBookingRecurrence(input.rule, input.location.zone);
  if (!expanded.ok) {
    throw new BookingError("BOOKING_SERIES_INVALID_RULE", expanded.message, 400);
  }
  const occurrences: RecurringOccurrencePreview[] = [];
  for (const occurrence of expanded.expansion.occurrences) {
    const window = bookingWindowForService(input.service, occurrence.instant);
    let status: "available" | "conflict" = "available";
    let reason: string | null = null;
    if (window.start < input.now) {
      status = "conflict";
      reason = "That occurrence is in the past.";
    } else {
      try {
        await planBookingResources({
          tx,
          locationId: input.location.id,
          serviceId: input.service.id,
          occupiedFrom: window.occupiedFrom,
          occupiedTo: window.occupiedTo,
          now: input.now,
          lock: false,
          seats: input.seats,
        });
      } catch (error) {
        if (!(error instanceof BookingError)) throw error;
        status = "conflict";
        reason = error.message;
      }
    }
    occurrences.push({
      key: occurrence.key,
      localDate: occurrence.localDate,
      localTime: occurrence.localTime,
      offsetMinutes: occurrence.offsetMinutes,
      offsetLabel: occurrence.offsetLabel,
      ambiguous: occurrence.ambiguous,
      start: window.start,
      end: window.end,
      occupiedFrom: window.occupiedFrom,
      occupiedTo: window.occupiedTo,
      status,
      reason,
    });
  }
  const skipped = expanded.expansion.skipped.map((entry) => ({ ...entry }));
  const base = {
    serviceId: input.service.id,
    locationId: input.location.id,
    zone: input.location.zone,
    seats: input.seats,
    rule: input.rule,
    occurrences,
    skipped,
  };
  const previewDigest = bookingRequestHash({
    ...base,
    untilDate: expanded.expansion.untilDate,
  });
  return {
    ...base,
    previewDigest,
    availableCount: occurrences.filter((entry) => entry.status === "available").length,
    conflictCount: occurrences.filter((entry) => entry.status === "conflict").length,
  };
}

export async function previewRecurringBooking(
  tx: UnitOfWorkContext,
  input: {
    readonly serviceId: string;
    readonly locationId: string;
    readonly seats: number;
    readonly rule: BookingRecurrenceRule;
    readonly now: number;
  },
): Promise<RecurringPreview> {
  const context = await loadBookingContext(tx, input);
  return computeRecurringPreview(tx, {
    location: context.location,
    service: context.service,
    rule: input.rule,
    seats: input.seats,
    now: input.now,
  });
}

export async function commitRecurringBooking(
  tx: UnitOfWorkContext,
  input: {
    readonly serviceId: string;
    readonly locationId: string;
    readonly seats: number;
    readonly rule: BookingRecurrenceRule;
    readonly previewDigest: string;
    readonly selectedKeys: readonly string[];
    readonly contact: {
      readonly display?: string;
      readonly email?: string;
      readonly phone?: string;
    };
    readonly actorKey: string;
    readonly traceId: string;
    readonly at: number;
  },
) {
  const contact = input.contact;
  if (!contact.display && !contact.email && !contact.phone) {
    throw new BookingError("INVALID_REQUEST", "Provide display, email or phone.", 400);
  }
  if (
    (contact.email !== undefined && normalizeCrmChannelValue("email", contact.email) === null) ||
    (contact.phone !== undefined && normalizeCrmChannelValue("phone", contact.phone) === null)
  ) {
    throw new BookingError("INVALID_REQUEST", "Contact email or phone is invalid.", 400);
  }
  const context = await loadBookingContext(tx, input);
  await tx.resources.lockLocationResources(context.location.id);
  const preview = await computeRecurringPreview(tx, {
    location: context.location,
    service: context.service,
    rule: input.rule,
    seats: input.seats,
    now: input.at,
  });
  if (preview.previewDigest !== input.previewDigest) {
    throw new BookingError(
      "BOOKING_SERIES_STALE",
      "Recurring preview changed; preview the occurrences again before committing.",
      409,
    );
  }
  const occurrenceKeys = preview.occurrences.map((occurrence) => occurrence.key);
  const uniqueSelected = [...new Set(input.selectedKeys)].sort();
  const sortedKeys = [...occurrenceKeys].sort();
  if (
    uniqueSelected.length !== input.selectedKeys.length ||
    uniqueSelected.length !== sortedKeys.length ||
    uniqueSelected.some((key, index) => key !== sortedKeys[index])
  ) {
    throw new BookingError(
      "BOOKING_SERIES_INCOMPLETE_SET",
      "Partial acceptance requires a new reviewed set; confirm every reviewed occurrence or none.",
      409,
    );
  }
  if (preview.conflictCount > 0) {
    const conflictDetails = preview.occurrences
      .filter((occurrence) => occurrence.status === "conflict")
      .map(
        (occurrence) =>
          `${occurrence.localDate} ${occurrence.localTime}: ${occurrence.reason ?? "conflict"}`,
      )
      .join("; ");
    throw new BookingError(
      "BOOKING_SERIES_CONFLICT",
      `Some occurrences conflict; preview a new reviewed finite set: ${conflictDetails.slice(0, 400)}`,
      409,
    );
  }
  const expanded = expandBookingRecurrence(input.rule, context.location.zone);
  if (!expanded.ok) {
    throw new BookingError("BOOKING_SERIES_INVALID_RULE", expanded.message, 400);
  }
  const seriesId = randomUUID();
  const series = await tx.booking.createSeries({
    id: seriesId,
    rule: input.rule as unknown as Record<string, unknown>,
    zone: context.location.zone,
    until: expanded.expansion.untilDate,
    at: input.at,
  });
  const channels: Array<{ kind: "email" | "phone"; value: string }> = [];
  if (contact.email) channels.push({ kind: "email", value: contact.email });
  if (contact.phone) channels.push({ kind: "phone", value: contact.phone });
  const display =
    typeof contact.display === "string" && contact.display.trim().length > 0
      ? contact.display.trim()
      : "Recurring booking guest";
  const contactOutcome = await processCrmIntake(tx, {
    request: {
      display,
      ...(channels.length > 0 ? { channels } : {}),
      source: "booking_series",
      activity: {
        sourceKey: `booking-series:${seriesId}`,
        kind: "booking_series_confirmed",
        at: input.at,
        summary: {
          seriesId,
          serviceId: context.service.id,
          locationId: context.location.id,
          occurrenceCount: preview.occurrences.length,
        },
      },
    },
    at: input.at,
    traceId: input.traceId,
    actorKey: input.actorKey,
  });
  if (!contactOutcome.ok) {
    throw new BookingError(
      "BOOKING_SLOT_UNAVAILABLE",
      "Booking contact could not be resolved.",
      409,
    );
  }
  const contactSnapshot = {
    display,
    ...(contact.email ? { email: contact.email } : {}),
    ...(contact.phone ? { phone: contact.phone } : {}),
  };
  const created: BookingRecord[] = [];
  for (const occurrence of preview.occurrences) {
    let planned: Awaited<ReturnType<typeof planBookingResources>>;
    try {
      planned = await planBookingResources({
        tx,
        locationId: context.location.id,
        serviceId: context.service.id,
        occupiedFrom: occurrence.occupiedFrom,
        occupiedTo: occurrence.occupiedTo,
        now: input.at,
        lock: false,
        seats: input.seats,
      });
    } catch (error) {
      if (error instanceof BookingError) {
        throw new BookingError(
          "BOOKING_SERIES_CONFLICT",
          `Occurrence ${occurrence.localDate} ${occurrence.localTime} could not be allocated: ${error.message}`,
          409,
        );
      }
      throw error;
    }
    const window = bookingWindowForService(context.service, occurrence.start);
    if (window.start < input.at) {
      throw new BookingError(
        "BOOKING_SERIES_CONFLICT",
        "An occurrence moved into the past during commit; preview again.",
        409,
      );
    }
    const terms = await buildBookingTerms({
      service: context.service,
      offering: context.offering,
      location: context.location,
      window,
      expiresAt: input.at,
      seats: input.seats,
    });
    const ownerKey = `bh_${randomBytes(24).toString("hex")}`;
    const hold = await tx.booking.createHold({
      serviceId: context.service.id,
      locationId: context.location.id,
      ownerKey,
      idempotencyKey: `series:${seriesId}:${occurrence.key}`,
      requestHash: `series:${seriesId}`,
      contact: contactSnapshot,
      startAt: window.start,
      endAt: window.end,
      occupiedFrom: window.occupiedFrom,
      occupiedTo: window.occupiedTo,
      zone: context.location.zone,
      expiresAt: input.at,
      state: "converted",
      terms,
      at: input.at,
    });
    const booking = await tx.booking.createBooking({
      holdId: hold.id,
      contactId: contactOutcome.contact.id,
      serviceId: context.service.id,
      locationId: context.location.id,
      startAt: window.start,
      endAt: window.end,
      occupiedFrom: window.occupiedFrom,
      occupiedTo: window.occupiedTo,
      zone: context.location.zone,
      status: "confirmed",
      seriesId: series.id,
      policy: terms,
      identityStatus: contactOutcome.resolution,
      reviewId: contactOutcome.reviewId,
      activityId: contactOutcome.activity.id,
      at: input.at,
    });
    for (const allocation of planned) {
      await tx.booking.createAllocation({
        resourceId: allocation.resource.id,
        holdId: hold.id,
        bookingId: booking.id,
        kind: allocation.kind,
        units: allocation.units,
        fromUtc: window.occupiedFrom,
        toUtc: window.occupiedTo,
        status: "converted",
        at: input.at,
      });
    }
    await tx.booking.appendHistory({
      bookingId: booking.id,
      action: "confirmed",
      actorKey: input.actorKey,
      detail: {
        seriesId: series.id,
        occurrenceKey: occurrence.key,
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
        seriesId: series.id,
        occurrenceKey: occurrence.key,
        contactId: booking.contactId,
        serviceId: booking.serviceId,
        locationId: booking.locationId,
        start: booking.startAt,
        end: booking.endAt,
        seats: input.seats,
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
    created.push(booking);
  }
  const bookingIds = created.map((booking) => booking.id);
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "booking.series_committed",
    targetKey: `booking_series:${series.id}`,
    outcome: "success",
    change: {
      seriesId: series.id,
      serviceId: context.service.id,
      locationId: context.location.id,
      seats: input.seats,
      bookingCount: created.length,
      occurrenceKeys: preview.occurrences.map((occurrence) => occurrence.key),
      skippedCount: preview.skipped.length,
      zone: context.location.zone,
      until: series.until,
    },
    trace: input.traceId,
    at: input.at,
  });
  const seriesStream = await tx.outbox.nextStreamSequence("booking_series", series.id);
  await tx.outbox.append({
    aggregateType: "booking_series",
    aggregateId: series.id,
    streamSequence: seriesStream,
    eventType: "booking.series_committed",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { seriesId: series.id, bookingIds },
    availableAt: input.at,
  });
  const bookings = [];
  for (const booking of created) {
    bookings.push(await loadBookingView(tx, booking));
  }
  return { series, bookingIds, bookings };
}
