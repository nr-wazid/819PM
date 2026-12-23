import { randomBytes, randomUUID } from "node:crypto";
import { normalizeCrmChannelValue, parseCalendarDate, sha256HexBytes } from "@sbp/core";
import type {
  BookingRecord,
  PortalLinkRecord,
  PortalProfileCorrectionRecord,
  UnitOfWorkContext,
} from "@sbp/database";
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
    seats: loaded.seats,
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

export function portalProfileCorrectionView(record: PortalProfileCorrectionRecord) {
  return {
    id: record.id,
    linkId: record.linkId,
    contactId: record.contactId,
    state: record.state,
    fields: Object.keys(record.changes).sort(),
    expiresAt: record.expiresAt,
    verifiedAt: record.verifiedAt,
    appliedAt: record.appliedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  return `${local.slice(0, 1)}***@${domain}`;
}

export async function portalProfileView(
  tx: UnitOfWorkContext,
  input: {
    readonly link: PortalLinkRecord;
    readonly userEmail: string;
    readonly at: number;
  },
) {
  const contact = await tx.crm.getContact(input.link.contactId);
  if (!contact) {
    throw new PortalError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  const channels = await tx.crm.listChannels(contact.id);
  const normalizedEmail = normalizeCrmChannelValue("email", input.userEmail);
  const email =
    channels.find(
      (channel) =>
        channel.kind === "email" &&
        channel.verifiedAt !== null &&
        normalizedEmail !== null &&
        channel.normalized === normalizedEmail,
    )?.normalized ??
    channels.find((channel) => channel.kind === "email" && channel.verifiedAt !== null)
      ?.normalized ??
    channels.find((channel) => channel.kind === "email")?.normalized ??
    null;
  const phone = channels.find((channel) => channel.kind === "phone")?.normalized ?? null;
  const pending = (await tx.portal.listPendingProfileCorrectionsForLink(input.link.id)).find(
    (correction) => correction.expiresAt > input.at,
  );
  return {
    linkId: input.link.id,
    contactId: contact.id,
    display: contact.display,
    email,
    phone,
    pendingCorrection: pending ? portalProfileCorrectionView(pending) : null,
  };
}

export async function requestPortalProfileCorrection(
  tx: UnitOfWorkContext,
  input: {
    readonly links: readonly PortalLinkRecord[];
    readonly userId: string;
    readonly userEmail: string;
    readonly request: {
      readonly display?: string;
      readonly email?: string;
      readonly phone?: string;
    };
    readonly at: number;
    readonly traceId: string;
    readonly actorKey: string;
  },
) {
  const link = input.links[0];
  if (!link) {
    throw new PortalError("PORTAL_LINK_REQUIRED", "Link a verified contact first.", 403);
  }
  const contact = await tx.crm.getContact(link.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new PortalError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  const channels = await tx.crm.listChannels(contact.id);
  const normalizedUserEmail = normalizeCrmChannelValue("email", input.userEmail);
  if (normalizedUserEmail === null) {
    throw new PortalError(
      "PORTAL_REVERIFICATION_REQUIRED",
      "Your contact channels changed. Sign in and verify your contact again.",
      401,
    );
  }
  const currentEmail = channels.find(
    (channel) => channel.kind === "email" && channel.normalized === normalizedUserEmail,
  );
  const currentPhone = channels.find((channel) => channel.kind === "phone");
  const changes: Record<string, string> = {};
  if (input.request.display !== undefined && input.request.display !== contact.display) {
    changes.display = input.request.display;
  }
  if (input.request.email !== undefined) {
    const normalized = normalizeCrmChannelValue("email", input.request.email);
    if (normalized === null) {
      throw new PortalError("INVALID_REQUEST", "Email address is invalid.", 400);
    }
    if (normalized !== currentEmail?.normalized) {
      if (normalized !== normalizedUserEmail) {
        const matches = await tx.crm.findChannelMatches("email", normalized);
        if (matches.some((match) => match.contact.id !== contact.id)) {
          throw new PortalError(
            "PORTAL_CHANNEL_CONFLICT",
            "That email is already associated with another contact. Contact staff to resolve duplicates.",
            409,
          );
        }
      }
      changes.email = normalized;
    }
  }
  if (input.request.phone !== undefined) {
    const normalized = normalizeCrmChannelValue("phone", input.request.phone);
    if (normalized === null) {
      throw new PortalError("INVALID_REQUEST", "Phone number is invalid.", 400);
    }
    if (normalized !== currentPhone?.normalized) {
      const matches = await tx.crm.findChannelMatches("phone", normalized);
      if (matches.some((match) => match.contact.id !== contact.id)) {
        throw new PortalError(
          "PORTAL_CHANNEL_CONFLICT",
          "That phone number is already associated with another contact. Contact staff to resolve duplicates.",
          409,
        );
      }
      changes.phone = normalized;
    }
  }
  if (Object.keys(changes).length === 0) {
    throw new PortalError("INVALID_REQUEST", "No profile changes were requested.", 400);
  }
  const destination = changes.email ?? currentEmail?.normalized ?? normalizedUserEmail;
  const cancelledPending = await tx.portal.cancelPendingProfileCorrections(link.id, input.at);
  const token = randomBytes(32).toString("base64url");
  const tokenHash = sha256HexBytes(Buffer.from(token, "utf8"));
  const correctionId = randomUUID();
  const expiresAt = input.at + 15 * 60_000;
  const correction = await tx.portal.createProfileCorrection({
    id: correctionId,
    linkId: link.id,
    contactId: contact.id,
    userId: input.userId,
    changes,
    tokenHash,
    expiresAt,
    at: input.at,
  });
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "portal.profile_correction_requested",
    targetKey: `portal_profile_correction:${correctionId}`,
    outcome: "success",
    change: {
      correctionId,
      linkId: link.id,
      contactId: contact.id,
      userId: input.userId,
      fields: Object.keys(changes).sort(),
      expiresAt,
      cancelledPending,
    },
    trace: input.traceId,
    at: input.at,
  });
  return {
    correction,
    token,
    destinationEmail: destination,
    sentTo: maskEmail(destination),
  };
}

export type ProfileCorrectionVerification =
  | {
      readonly kind: "applied";
      readonly correction: PortalProfileCorrectionRecord;
      readonly profile: Awaited<ReturnType<typeof portalProfileView>>;
      readonly authEmail: string | null;
    }
  | { readonly kind: "expired" };

export async function verifyPortalProfileCorrection(
  tx: UnitOfWorkContext,
  input: {
    readonly correctionId: string;
    readonly token: string;
    readonly userId: string;
    readonly userEmail: string;
    readonly links: readonly PortalLinkRecord[];
    readonly at: number;
    readonly traceId: string;
    readonly actorKey: string;
  },
): Promise<ProfileCorrectionVerification> {
  const correction = await tx.portal.getProfileCorrectionForUpdate(input.correctionId);
  if (!correction || correction.userId !== input.userId) {
    throw new PortalError(
      "PORTAL_PROFILE_CORRECTION_NOT_FOUND",
      "That profile correction does not exist.",
      404,
    );
  }
  if (correction.state === "applied" || correction.state === "cancelled") {
    throw new PortalError(
      "PORTAL_PROFILE_CORRECTION_USED",
      "That profile correction link was already used or superseded. Sign in and request a fresh change.",
      409,
    );
  }
  if (correction.state === "expired") {
    throw new PortalError(
      "PORTAL_PROFILE_CORRECTION_EXPIRED",
      "That profile correction link expired. Request a fresh change.",
      409,
    );
  }
  if (correction.expiresAt <= input.at) {
    await tx.portal.updateProfileCorrection({
      id: correction.id,
      state: "expired",
      at: input.at,
    });
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "portal.profile_correction_expired",
      targetKey: `portal_profile_correction:${correction.id}`,
      outcome: "failure",
      change: {
        correctionId: correction.id,
        linkId: correction.linkId,
        contactId: correction.contactId,
        expiresAt: correction.expiresAt,
      },
      trace: input.traceId,
      at: input.at,
    });
    return { kind: "expired" };
  }
  const link = input.links.find(
    (candidate) =>
      candidate.id === correction.linkId && candidate.contactId === correction.contactId,
  );
  if (!link) {
    throw new PortalError(
      "PORTAL_LINK_REVOKED",
      "This portal link was revoked. Sign in and verify your contact again.",
      401,
    );
  }
  const tokenHash = sha256HexBytes(Buffer.from(input.token, "utf8"));
  if (tokenHash !== correction.tokenHash) {
    throw new PortalError(
      "PORTAL_PROFILE_TOKEN_INVALID",
      "That profile verification token is not valid.",
      401,
    );
  }
  const contact = await tx.crm.getContact(correction.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new PortalError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  const changes = correction.changes;
  if (changes.email) {
    const matches = await tx.crm.findChannelMatches("email", changes.email);
    if (matches.some((match) => match.contact.id !== contact.id)) {
      throw new PortalError(
        "PORTAL_CHANNEL_CONFLICT",
        "That email is already associated with another contact. Contact staff to resolve duplicates.",
        409,
      );
    }
  }
  if (changes.phone) {
    const matches = await tx.crm.findChannelMatches("phone", changes.phone);
    if (matches.some((match) => match.contact.id !== contact.id)) {
      throw new PortalError(
        "PORTAL_CHANNEL_CONFLICT",
        "That phone number is already associated with another contact. Contact staff to resolve duplicates.",
        409,
      );
    }
  }
  let effectiveUserEmail = input.userEmail;
  if (changes.display) {
    const updated = await tx.crm.updateContact({
      id: contact.id,
      display: changes.display,
      at: input.at,
    });
    if (!updated) {
      throw new PortalError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
    }
  }
  if (changes.email) {
    const channels = await tx.crm.listChannels(contact.id);
    for (const channel of channels) {
      if (channel.kind === "email" && channel.normalized !== changes.email) {
        await tx.crm.removeChannel(channel.id);
      }
    }
    const existing = channels.find(
      (channel) => channel.kind === "email" && channel.normalized === changes.email,
    );
    if (existing) {
      await tx.crm.verifyChannel({
        contactId: contact.id,
        kind: "email",
        normalized: changes.email,
        at: input.at,
      });
    } else {
      await tx.crm.addChannel({
        contactId: contact.id,
        kind: "email",
        normalized: changes.email,
        verifiedAt: input.at,
        at: input.at,
      });
    }
    effectiveUserEmail = changes.email;
  }
  if (changes.phone) {
    const channels = await tx.crm.listChannels(contact.id);
    for (const channel of channels) {
      if (channel.kind === "phone" && channel.normalized !== changes.phone) {
        await tx.crm.removeChannel(channel.id);
      }
    }
    const existing = channels.find(
      (channel) => channel.kind === "phone" && channel.normalized === changes.phone,
    );
    if (existing) {
      await tx.crm.verifyChannel({
        contactId: contact.id,
        kind: "phone",
        normalized: changes.phone,
        at: input.at,
      });
    } else {
      await tx.crm.addChannel({
        contactId: contact.id,
        kind: "phone",
        normalized: changes.phone,
        verifiedAt: input.at,
        at: input.at,
      });
    }
  }
  const applied = await tx.portal.updateProfileCorrection({
    id: correction.id,
    state: "applied",
    verifiedAt: input.at,
    appliedAt: input.at,
    at: input.at,
  });
  if (!applied) {
    throw new PortalError(
      "PORTAL_PROFILE_CORRECTION_NOT_FOUND",
      "That profile correction does not exist.",
      404,
    );
  }
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "portal.profile_correction_applied",
    targetKey: `portal_profile_correction:${correction.id}`,
    outcome: "success",
    change: {
      correctionId: correction.id,
      linkId: correction.linkId,
      contactId: correction.contactId,
      userId: correction.userId,
      fields: Object.keys(changes).sort(),
      displayModified: Boolean(changes.display),
      primaryChannelModified: Boolean(changes.email),
      secondaryChannelModified: Boolean(changes.phone),
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence(
    "portal_profile_correction",
    correction.id,
  );
  await tx.outbox.append({
    aggregateType: "portal_profile_correction",
    aggregateId: correction.id,
    streamSequence,
    eventType: "portal.profile_corrected",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: {
      correctionId: correction.id,
      linkId: correction.linkId,
      contactId: correction.contactId,
    },
    availableAt: input.at,
  });
  const profile = await portalProfileView(tx, {
    link,
    userEmail: effectiveUserEmail,
    at: input.at,
  });
  return {
    kind: "applied",
    correction: applied,
    profile,
    authEmail: changes.email ?? null,
  };
}
