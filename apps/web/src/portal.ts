import { normalizeCrmChannelValue, parseCalendarDate, sha256HexBytes } from "@sbp/core";
import type { BookingRecord, PortalLinkRecord, UnitOfWorkContext } from "@sbp/database";
import { evaluateResourceAccess, type PolicySnapshot } from "@sbp/permissions";
import {
  BookingError,
  bookingHistoryView,
  bookingWindowForService,
  loadBookingView,
  planBookingResources,
  slotToUtc,
} from "./booking";
import { buildCatalogAvailability } from "./catalog";

export class PortalError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 401 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 401 | 403 | 404 | 409) {
    super(message);
    this.name = "PortalError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function portalLinkView(link: PortalLinkRecord) {
  return {
    id: link.id,
    userId: link.userId,
    contactId: link.contactId,
    verifiedAt: link.verifiedAt,
    revokedAt: link.revokedAt,
    createdAt: link.createdAt,
    updatedAt: link.updatedAt,
    revision: link.revision,
  };
}

export async function requirePortalAbility(
  tx: UnitOfWorkContext,
  userId: string,
): Promise<PolicySnapshot> {
  const snapshot = await tx.policy.getSnapshot();
  const decision = evaluateResourceAccess(snapshot, {
    userId,
    ability: "portal.self",
    resource: {
      resourceType: "portal",
      resourceId: "self",
      businessKey: "",
      ownerUserId: userId,
    },
  });
  if (!decision.allowed) {
    throw new PortalError("FORBIDDEN", "You do not have access to the customer portal.", 403);
  }
  return snapshot;
}

export type PortalLinkResolution =
  | { readonly kind: "ok"; readonly links: readonly PortalLinkRecord[] }
  | { readonly kind: "required" }
  | { readonly kind: "revoked" }
  | { readonly kind: "reverification_required" };

export async function resolvePortalLinks(
  tx: UnitOfWorkContext,
  input: { readonly userId: string; readonly userEmail: string },
): Promise<PortalLinkResolution> {
  const links = await tx.portal.listLinksForUser(input.userId);
  const active = links.filter((link) => link.revokedAt === null && link.verifiedAt > 0);
  if (active.length === 0) {
    return links.some((link) => link.revokedAt !== null)
      ? { kind: "revoked" }
      : { kind: "required" };
  }
  const normalizedEmail = normalizeCrmChannelValue("email", input.userEmail);
  if (normalizedEmail === null) return { kind: "reverification_required" };
  const valid: PortalLinkRecord[] = [];
  for (const link of active) {
    const contact = await tx.crm.getContact(link.contactId);
    if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
    const channels = await tx.crm.listChannels(link.contactId);
    if (
      !channels.some(
        (channel) =>
          channel.kind === "email" &&
          channel.normalized === normalizedEmail &&
          channel.verifiedAt !== null,
      )
    ) {
      continue;
    }
    valid.push(link);
  }
  if (valid.length === 0) return { kind: "reverification_required" };
  return { kind: "ok", links: valid };
}

export async function requirePortalLinks(
  tx: UnitOfWorkContext,
  input: { readonly userId: string; readonly userEmail: string },
): Promise<readonly PortalLinkRecord[]> {
  const resolution = await resolvePortalLinks(tx, input);
  if (resolution.kind === "required") {
    throw new PortalError(
      "PORTAL_LINK_REQUIRED",
      "Link a verified contact before viewing appointments.",
      403,
    );
  }
  if (resolution.kind === "revoked") {
    throw new PortalError(
      "PORTAL_LINK_REVOKED",
      "This portal link was revoked. Sign in and verify your contact again.",
      401,
    );
  }
  if (resolution.kind === "reverification_required") {
    throw new PortalError(
      "PORTAL_REVERIFICATION_REQUIRED",
      "Your contact channels changed. Sign in and verify your contact again.",
      401,
    );
  }
  return resolution.links;
}

export async function claimPortalLink(
  tx: UnitOfWorkContext,
  input: {
    readonly actionToken: string;
    readonly userId: string;
    readonly userEmail: string;
    readonly at: number;
  },
): Promise<{
  readonly link: PortalLinkRecord;
  readonly grantId: string;
  readonly revokedLinks: number;
}> {
  const tokenHash = sha256HexBytes(Buffer.from(input.actionToken, "utf8"));
  const grant = await tx.portal.getGrantByTokenHashForUpdate(tokenHash);
  if (!grant || !grant.actions.includes("portal.link")) {
    throw new PortalError("PORTAL_GRANT_INVALID", "That action link is not valid.", 401);
  }
  if (grant.revokedAt !== null) {
    throw new PortalError("PORTAL_GRANT_REVOKED", "That action link was revoked.", 401);
  }
  if (grant.usedAt !== null) {
    throw new PortalError(
      "PORTAL_GRANT_USED",
      "That action link was already used. Sign in and verify your contact again.",
      401,
    );
  }
  if (grant.expiresAt <= input.at) {
    throw new PortalError(
      "PORTAL_GRANT_EXPIRED",
      "That action link expired. Sign in and request a new link.",
      401,
    );
  }
  const prefix = "contact:";
  if (!grant.resourceKey.startsWith(prefix) || grant.subject !== grant.resourceKey) {
    throw new PortalError("PORTAL_GRANT_INVALID", "That action link is not valid.", 401);
  }
  const contactId = grant.resourceKey.slice(prefix.length);
  const contact = await tx.crm.getContact(contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new PortalError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  const normalizedEmail = normalizeCrmChannelValue("email", input.userEmail);
  if (normalizedEmail === null) {
    throw new PortalError(
      "PORTAL_EMAIL_MISMATCH",
      "The signed-in email does not match this contact.",
      403,
    );
  }
  const channels = await tx.crm.listChannels(contactId);
  const matchingChannel = channels.find(
    (channel) => channel.kind === "email" && channel.normalized === normalizedEmail,
  );
  if (!matchingChannel) {
    throw new PortalError(
      "PORTAL_EMAIL_MISMATCH",
      "The signed-in email does not match this contact.",
      403,
    );
  }
  await tx.portal.updateGrant({ id: grant.id, usedAt: input.at, at: input.at });
  await tx.crm.verifyChannel({
    contactId,
    kind: "email",
    normalized: normalizedEmail,
    at: input.at,
  });
  const revokedLinks = await tx.portal.revokeLinksForContact(contactId, input.userId, input.at);
  await tx.portal.revokeActiveGrantsForContact(contactId, input.at);
  const existing = await tx.portal.getLinkForPair(input.userId, contactId);
  const link = existing
    ? await tx.portal.updateLink({
        id: existing.id,
        verifiedAt: input.at,
        revokedAt: null,
        at: input.at,
      })
    : await tx.portal.createLink({
        userId: input.userId,
        contactId,
        verifiedAt: input.at,
        at: input.at,
      });
  if (!link) {
    throw new PortalError("PORTAL_LINK_NOT_FOUND", "Portal link could not be saved.", 404);
  }
  return { link, grantId: grant.id, revokedLinks };
}

export async function requireOwnedBooking(
  tx: UnitOfWorkContext,
  input: {
    readonly bookingId: string;
    readonly userId: string;
    readonly links: readonly PortalLinkRecord[];
    readonly snapshot: PolicySnapshot;
  },
): Promise<BookingRecord> {
  const booking = await tx.booking.getBooking(input.bookingId);
  if (!booking) {
    throw new PortalError("PORTAL_APPOINTMENT_NOT_FOUND", "That appointment does not exist.", 404);
  }
  const link = input.links.find((candidate) => candidate.contactId === booking.contactId);
  if (!link) {
    throw new PortalError("PORTAL_APPOINTMENT_NOT_FOUND", "That appointment does not exist.", 404);
  }
  const decision = evaluateResourceAccess(input.snapshot, {
    userId: input.userId,
    ability: "portal.self",
    resource: {
      resourceType: "booking",
      resourceId: booking.id,
      businessKey: "",
      locationKey: booking.locationId,
      ownerUserId: link.userId,
    },
  });
  if (!decision.allowed) {
    throw new PortalError("PORTAL_APPOINTMENT_NOT_FOUND", "That appointment does not exist.", 404);
  }
  return booking;
}

export async function portalAppointmentView(
  tx: UnitOfWorkContext,
  booking: BookingRecord,
  now: number,
) {
  const loaded = await loadBookingView(tx, booking);
  const service = await tx.catalog.getService(booking.serviceId);
  const location = await tx.business.getLocation(booking.locationId);
  const history = (await tx.booking.listHistory(booking.id)).map(bookingHistoryView);
  const active = loaded.status === "confirmed" && loaded.start >= now;
  const policyInfo = loaded.policy.policy as { cancellation?: string; reschedule?: string };
  return {
    id: loaded.id,
    serviceId: loaded.serviceId,
    serviceTitle: service?.title ?? loaded.serviceId,
    locationId: loaded.locationId,
    locationName: location?.name ?? loaded.locationId,
    zone: loaded.zone,
    start: loaded.start,
    end: loaded.end,
    occupiedFrom: loaded.occupiedFrom,
    occupiedTo: loaded.occupiedTo,
    status: loaded.status,
    policy: loaded.policy,
    allocations: loaded.allocations,
    upcoming: active,
    canMove: active,
    canCancel: active,
    cancellationConsequences: `${policyInfo.cancellation ?? "Cancellation follows the original booking policy."} ${policyInfo.reschedule ?? "Reschedule requires an available replacement slot."}`,
    history,
    revision: loaded.revision,
  };
}

function decodePortalCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      offset?: unknown;
    };
    if (
      !Number.isSafeInteger(decoded.offset) ||
      (decoded.offset as number) < 0 ||
      (decoded.offset as number) > 10_000
    ) {
      throw new Error("invalid offset");
    }
    return decoded.offset as number;
  } catch {
    throw new PortalError("INVALID_REQUEST", "cursor is invalid.", 400);
  }
}

function encodePortalCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), "utf8").toString("base64url");
}

export async function listPortalAppointments(
  tx: UnitOfWorkContext,
  input: {
    readonly links: readonly PortalLinkRecord[];
    readonly now: number;
    readonly cursor?: string;
    readonly limit?: number;
  },
) {
  const offset = decodePortalCursor(input.cursor);
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
  const bookings = await tx.booking.listBookings({
    contactIds: input.links.map((link) => link.contactId),
    limit: 500,
  });
  const sorted = [...bookings].sort((left, right) => {
    const leftUpcoming = left.status === "confirmed" && left.startAt >= input.now;
    const rightUpcoming = right.status === "confirmed" && right.startAt >= input.now;
    if (leftUpcoming !== rightUpcoming) return leftUpcoming ? -1 : 1;
    if (leftUpcoming) {
      if (left.startAt !== right.startAt) return left.startAt - right.startAt;
      return left.id.localeCompare(right.id);
    }
    if (left.startAt !== right.startAt) return right.startAt - left.startAt;
    return right.id.localeCompare(left.id);
  });
  const page = sorted.slice(offset, offset + limit);
  const items = [];
  for (const booking of page) {
    items.push(await portalAppointmentView(tx, booking, input.now));
  }
  const next = offset + limit < sorted.length ? encodePortalCursor(offset + limit) : null;
  return { items, next };
}

export async function portalMoveAvailability(
  tx: UnitOfWorkContext,
  input: {
    readonly booking: BookingRecord;
    readonly date: string;
    readonly stepMin: number;
    readonly now: number;
  },
) {
  if (!parseCalendarDate(input.date)) {
    throw new PortalError("INVALID_REQUEST", "date must be a valid YYYY-MM-DD date.", 400);
  }
  const outcome = await buildCatalogAvailability(tx, {
    locationId: input.booking.locationId,
    serviceId: input.booking.serviceId,
    date: input.date,
    stepMin: input.stepMin,
  });
  if (outcome.status !== "ok") {
    if (outcome.status === "invalid_date") {
      throw new PortalError("INVALID_REQUEST", outcome.message, 400);
    }
    throw new PortalError(
      outcome.status === "location_missing" || outcome.status === "service_missing"
        ? "PORTAL_APPOINTMENT_NOT_FOUND"
        : "BOOKING_SLOT_UNAVAILABLE",
      outcome.message,
      outcome.status === "location_missing" || outcome.status === "service_missing" ? 404 : 409,
    );
  }
  const availability = outcome.availability;
  const service = await tx.catalog.getService(input.booking.serviceId);
  if (!service) {
    throw new PortalError(
      "PORTAL_APPOINTMENT_NOT_FOUND",
      "That appointment service is missing.",
      404,
    );
  }
  const slots = [];
  for (const slot of availability.slots) {
    const occupiedStart = slotToUtc(input.date, slot.startMinute, availability.zone);
    const start = occupiedStart + service.beforeMin * 60_000;
    const window = bookingWindowForService(service, start);
    if (window.occupiedFrom < input.now || window.start === input.booking.startAt) continue;
    try {
      await planBookingResources({
        tx,
        locationId: input.booking.locationId,
        serviceId: input.booking.serviceId,
        occupiedFrom: window.occupiedFrom,
        occupiedTo: window.occupiedTo,
        now: input.now,
        lock: false,
        excludeBookingId: input.booking.id,
      });
      slots.push({
        start: window.start,
        end: window.end,
        occupiedFrom: window.occupiedFrom,
        occupiedTo: window.occupiedTo,
      });
    } catch (error) {
      if (!(error instanceof BookingError)) throw error;
    }
  }
  return {
    appointmentId: input.booking.id,
    date: input.date,
    zone: availability.zone,
    stepMin: availability.stepMin,
    totalDurationMin: availability.totalDurationMin,
    slots,
  };
}
