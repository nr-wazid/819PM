import { randomBytes } from "node:crypto";
import { localCalendarNow, normalizeCrmChannelValue } from "@sbp/core";
import type {
  BookingHoldRecord,
  QueueInvitationRecord,
  QueueTicketRecord,
  QueueWaitEntryRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import {
  BookingError,
  bookingWindowForService,
  buildBookingTerms,
  confirmBookingHold,
  planBookingResources,
} from "./booking";
import { processCrmIntake } from "./crm";

export class QueueError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 403 | 404 | 409) {
    super(message);
    this.name = "QueueError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function ticketView(ticket: QueueTicketRecord) {
  return {
    id: ticket.id,
    locationId: ticket.locationId,
    day: ticket.day,
    number: ticket.number,
    bookingId: ticket.bookingId,
    contactId: ticket.contactId,
    urgency: ticket.urgency,
    state: ticket.state,
    arrivedAt: ticket.arrivedAt,
    calledAt: ticket.calledAt,
    completedAt: ticket.completedAt,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    revision: ticket.revision,
  };
}
export function waitEntryView(entry: QueueWaitEntryRecord) {
  return {
    id: entry.id,
    locationId: entry.locationId,
    serviceId: entry.serviceId,
    contactId: entry.contactId,
    window: { start: entry.window.start, end: entry.window.end },
    joinedAt: entry.joinedAt,
    state: entry.state,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    revision: entry.revision,
  };
}
export function invitationView(invitation: QueueInvitationRecord, hold: BookingHoldRecord) {
  return {
    id: invitation.id,
    entryId: invitation.entryId,
    locationId: invitation.locationId,
    serviceId: invitation.serviceId,
    holdId: invitation.holdId,
    ownerKey: hold.ownerKey,
    untilAt: invitation.untilAt,
    state: invitation.state,
    createdAt: invitation.createdAt,
    updatedAt: invitation.updatedAt,
    revision: invitation.revision,
  };
}

export async function loadInvitationView(tx: UnitOfWorkContext, invitation: QueueInvitationRecord) {
  const hold = await tx.booking.getHold(invitation.holdId);
  if (!hold) throw new QueueError("QUEUE_INVITATION_NOT_FOUND", "Invitation hold is missing.", 404);
  return invitationView(invitation, hold);
}

export async function loadQueueSnapshot(tx: UnitOfWorkContext, locationId: string, day: string) {
  const state = await tx.queue.getQueueState(locationId);
  const tickets = await tx.queue.listTickets(locationId, day);
  const waitlist = await tx.queue.listWaitEntries({ locationId });
  const invitations = [];
  for (const invitation of await tx.queue.listInvitations({ locationId })) {
    invitations.push(await loadInvitationView(tx, invitation));
  }
  return {
    locationId,
    day,
    version: state.version,
    tickets: tickets.map(ticketView),
    waitlist: waitlist.map(waitEntryView),
    invitations,
  };
}

function validateContact(contact: { display?: string; email?: string; phone?: string }): void {
  if (!contact.display && !contact.email && !contact.phone) {
    throw new QueueError("INVALID_REQUEST", "Provide display, email or phone.", 400);
  }
  if (
    (contact.email !== undefined && normalizeCrmChannelValue("email", contact.email) === null) ||
    (contact.phone !== undefined && normalizeCrmChannelValue("phone", contact.phone) === null)
  ) {
    throw new QueueError("INVALID_REQUEST", "Contact email or phone is invalid.", 400);
  }
}

export async function checkInTicket(
  tx: UnitOfWorkContext,
  input: {
    locationId: string;
    bookingId?: string;
    contactId?: string;
    contact?: { display?: string; email?: string; phone?: string };
    urgency?: number;
    at: number;
    traceId: string;
    actorKey: string;
  },
) {
  const location = await tx.business.getLocation(input.locationId);
  if (!location) throw new QueueError("LOCATION_NOT_FOUND", "That location does not exist.", 404);
  if (input.bookingId && (input.contactId || input.contact)) {
    throw new QueueError(
      "INVALID_REQUEST",
      "Provide either bookingId or walk-in contact details, not both.",
      400,
    );
  }
  if (
    input.urgency !== undefined &&
    (!Number.isSafeInteger(input.urgency) || input.urgency < 0 || input.urgency > 10)
  ) {
    throw new QueueError("INVALID_REQUEST", "urgency must be between 0 and 10.", 400);
  }
  const state = await tx.queue.lockQueue(location.id, input.at);
  let booking = null;
  let contactId = input.contactId ?? null;
  if (input.bookingId) {
    const existing = await tx.queue.getTicketByBooking(input.bookingId);
    if (existing) {
      return { ticket: existing, version: state.version, created: false };
    }
    booking = await tx.booking.getBooking(input.bookingId);
    if (!booking || booking.locationId !== location.id) {
      throw new QueueError(
        "BOOKING_NOT_FOUND",
        "That booking does not exist at this location.",
        404,
      );
    }
    if (booking.status !== "confirmed") {
      throw new QueueError(
        "QUEUE_STATE_CONFLICT",
        "Only confirmed bookings can be checked in.",
        409,
      );
    }
    contactId = booking.contactId;
  }
  const day = localCalendarNow(input.at, location.zone).date;
  const number = await tx.queue.nextTicketNumber(location.id, day);
  const ticketId = crypto.randomUUID();
  if (!booking && input.contact) {
    validateContact(input.contact);
    const channels = [];
    if (input.contact.email) channels.push({ kind: "email" as const, value: input.contact.email });
    if (input.contact.phone) channels.push({ kind: "phone" as const, value: input.contact.phone });
    const outcome = await processCrmIntake(tx, {
      request: {
        display: input.contact.display ?? "Walk-in guest",
        ...(channels.length > 0 ? { channels } : {}),
        source: "queue",
        activity: {
          sourceKey: `checkin:${ticketId}`,
          kind: "queue_checkin",
          at: input.at,
          summary: { ticketId, locationId: location.id, day, number },
        },
      },
      at: input.at,
      traceId: input.traceId,
      actorKey: input.actorKey,
    });
    if (!outcome.ok) {
      throw new QueueError("INVALID_REQUEST", "Walk-in contact could not be recorded.", 400);
    }
    contactId = outcome.contact.id;
  } else if (!booking && input.contactId) {
    if (!(await tx.crm.getContact(input.contactId))) {
      throw new QueueError("INVALID_REQUEST", "contactId does not reference a contact.", 400);
    }
  }
  const ticket = await tx.queue.createTicket({
    id: ticketId,
    locationId: location.id,
    day,
    number,
    bookingId: booking?.id ?? null,
    contactId: contactId ?? null,
    urgency: input.urgency ?? 0,
    state: "waiting",
    arrivedAt: input.at,
    at: input.at,
  });
  const version = (await tx.queue.bumpQueueVersion(location.id, input.at)).version;
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "queue.ticket_created",
    targetKey: `queue_ticket:${ticket.id}`,
    outcome: "success",
    change: {
      ticketId: ticket.id,
      locationId: location.id,
      day,
      number,
      bookingId: ticket.bookingId,
      contactId: ticket.contactId,
      urgency: ticket.urgency,
      state: ticket.state,
      version,
    },
    trace: input.traceId,
    at: input.at,
  });
  return { ticket, version, created: true };
}

export async function callNextTicket(
  tx: UnitOfWorkContext,
  input: {
    locationId: string;
    queueVersion: number;
    at: number;
    traceId: string;
    actorKey: string;
  },
) {
  const location = await tx.business.getLocation(input.locationId);
  if (!location) throw new QueueError("LOCATION_NOT_FOUND", "That location does not exist.", 404);
  const state = await tx.queue.lockQueue(location.id, input.at);
  if (state.version !== input.queueVersion) {
    throw new QueueError(
      "QUEUE_VERSION_CONFLICT",
      "The queue changed; refresh before calling the next ticket.",
      409,
    );
  }
  const day = localCalendarNow(input.at, location.zone).date;
  const tickets = await tx.queue.listTickets(location.id, day);
  const waiting = tickets
    .filter((ticket) => ticket.state === "waiting")
    .sort(
      (left, right) =>
        right.urgency - left.urgency ||
        left.arrivedAt - right.arrivedAt ||
        left.id.localeCompare(right.id),
    );
  const next = waiting[0];
  if (!next) {
    return { ticketId: null, number: null, version: state.version };
  }
  const updated = await tx.queue.updateTicket({
    id: next.id,
    state: "called",
    calledAt: input.at,
    at: input.at,
  });
  if (!updated) throw new QueueError("QUEUE_TICKET_NOT_FOUND", "Ticket disappeared.", 404);
  const version = (await tx.queue.bumpQueueVersion(location.id, input.at)).version;
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "queue.called",
    targetKey: `queue_ticket:${updated.id}`,
    outcome: "success",
    change: {
      ticketId: updated.id,
      locationId: location.id,
      day,
      number: updated.number,
      urgency: updated.urgency,
      version,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("queue", location.id);
  await tx.outbox.append({
    aggregateType: "queue",
    aggregateId: location.id,
    streamSequence,
    eventType: "queue.called",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { ticketId: updated.id, locationId: location.id },
    availableAt: input.at,
  });
  return { ticketId: updated.id, number: updated.number, version };
}

export async function recallTicket(
  tx: UnitOfWorkContext,
  input: {
    ticketId: string;
    queueVersion: number;
    reason?: string;
    at: number;
    traceId: string;
    actorKey: string;
  },
) {
  const existing = await tx.queue.getTicket(input.ticketId);
  if (!existing) throw new QueueError("QUEUE_TICKET_NOT_FOUND", "That ticket does not exist.", 404);
  const state = await tx.queue.lockQueue(existing.locationId, input.at);
  if (state.version !== input.queueVersion) {
    throw new QueueError(
      "QUEUE_VERSION_CONFLICT",
      "The queue changed; refresh before recalling the ticket.",
      409,
    );
  }
  if (existing.state !== "called" && existing.state !== "skipped") {
    throw new QueueError(
      "QUEUE_STATE_CONFLICT",
      "Only called or skipped tickets can be recalled.",
      409,
    );
  }
  const nextState = existing.state === "skipped" ? "waiting" : "called";
  const updated = await tx.queue.updateTicket({
    id: existing.id,
    state: nextState,
    ...(nextState === "called" ? { calledAt: input.at } : { calledAt: null, completedAt: null }),
    at: input.at,
  });
  if (!updated) throw new QueueError("QUEUE_TICKET_NOT_FOUND", "Ticket disappeared.", 404);
  const version = (await tx.queue.bumpQueueVersion(existing.locationId, input.at)).version;
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "queue.recalled",
    targetKey: `queue_ticket:${updated.id}`,
    outcome: "success",
    change: {
      ticketId: updated.id,
      locationId: updated.locationId,
      number: updated.number,
      fromState: existing.state,
      toState: updated.state,
      override: true,
      hasReason: Boolean(input.reason && input.reason.length > 0),
      version,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("queue", existing.locationId);
  await tx.outbox.append({
    aggregateType: "queue",
    aggregateId: existing.locationId,
    streamSequence,
    eventType: "queue.recalled",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { ticketId: updated.id, locationId: existing.locationId },
    availableAt: input.at,
  });
  return { ticket: updated, version };
}

const ALLOWED_TICKET_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  waiting: ["called", "skipped", "left"],
  called: ["serving", "completed", "skipped", "left"],
  serving: ["completed", "skipped", "left"],
  completed: [],
  skipped: [],
  left: [],
};

export async function updateTicketState(
  tx: UnitOfWorkContext,
  input: {
    ticketId: string;
    state: "called" | "serving" | "completed" | "skipped" | "left";
    queueVersion: number;
    reason?: string;
    at: number;
    traceId: string;
    actorKey: string;
    locationId?: string;
  },
) {
  const existing = await tx.queue.getTicket(input.ticketId);
  if (!existing) throw new QueueError("QUEUE_TICKET_NOT_FOUND", "That ticket does not exist.", 404);
  if (input.locationId && existing.locationId !== input.locationId) {
    throw new QueueError("QUEUE_TICKET_NOT_FOUND", "That ticket belongs to another location.", 404);
  }
  const state = await tx.queue.lockQueue(existing.locationId, input.at);
  if (state.version !== input.queueVersion) {
    throw new QueueError(
      "QUEUE_VERSION_CONFLICT",
      "The queue changed; refresh before updating the ticket.",
      409,
    );
  }
  const allowed = ALLOWED_TICKET_TRANSITIONS[existing.state] ?? [];
  if (!allowed.includes(input.state)) {
    throw new QueueError(
      "QUEUE_STATE_CONFLICT",
      `Ticket cannot move from ${existing.state} to ${input.state}.`,
      409,
    );
  }
  const terminal =
    input.state === "completed" || input.state === "skipped" || input.state === "left";
  const updated = await tx.queue.updateTicket({
    id: existing.id,
    state: input.state,
    ...(input.state === "called" ? { calledAt: input.at } : {}),
    ...(terminal ? { completedAt: input.at } : {}),
    at: input.at,
  });
  if (!updated) throw new QueueError("QUEUE_TICKET_NOT_FOUND", "Ticket disappeared.", 404);
  const version = (await tx.queue.bumpQueueVersion(existing.locationId, input.at)).version;
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "queue.ticket_state_changed",
    targetKey: `queue_ticket:${updated.id}`,
    outcome: "success",
    change: {
      ticketId: updated.id,
      locationId: updated.locationId,
      fromState: existing.state,
      toState: updated.state,
      number: updated.number,
      override: true,
      hasReason: Boolean(input.reason && input.reason.length > 0),
      version,
    },
    trace: input.traceId,
    at: input.at,
  });
  return { ticket: updated, version };
}

export async function createWaitEntry(
  tx: UnitOfWorkContext,
  input: {
    locationId: string;
    serviceId: string;
    contact: { display?: string; email?: string; phone?: string };
    window: { start: number; end: number };
    at: number;
    traceId: string;
    actorKey: string;
  },
) {
  validateContact(input.contact);
  if (
    !Number.isSafeInteger(input.window.start) ||
    !Number.isSafeInteger(input.window.end) ||
    input.window.end <= input.window.start
  ) {
    throw new QueueError("INVALID_REQUEST", "Wait window must be a positive interval.", 400);
  }
  const location = await tx.business.getLocation(input.locationId);
  if (!location || !location.active) {
    throw new QueueError("LOCATION_NOT_FOUND", "That active location does not exist.", 404);
  }
  const service = await tx.catalog.getService(input.serviceId);
  if (!service || !service.active) {
    throw new QueueError("CATALOG_SERVICE_NOT_FOUND", "That active service does not exist.", 404);
  }
  await tx.queue.lockQueue(location.id, input.at);
  const entryId = crypto.randomUUID();
  const channels = [];
  if (input.contact.email) channels.push({ kind: "email" as const, value: input.contact.email });
  if (input.contact.phone) channels.push({ kind: "phone" as const, value: input.contact.phone });
  const outcome = await processCrmIntake(tx, {
    request: {
      display: input.contact.display ?? "Waitlist guest",
      ...(channels.length > 0 ? { channels } : {}),
      source: "waitlist",
      activity: {
        sourceKey: `waitlist:${entryId}`,
        kind: "waitlist_joined",
        at: input.at,
        summary: {
          entryId,
          locationId: location.id,
          serviceId: service.id,
          windowStart: input.window.start,
          windowEnd: input.window.end,
        },
      },
    },
    at: input.at,
    traceId: input.traceId,
    actorKey: input.actorKey,
  });
  if (!outcome.ok) {
    throw new QueueError("INVALID_REQUEST", "Waitlist contact could not be recorded.", 400);
  }
  const entry = await tx.queue.createWaitEntry({
    id: entryId,
    locationId: location.id,
    serviceId: service.id,
    contactId: outcome.contact.id,
    window: input.window,
    joinedAt: input.at,
    state: "waiting",
    at: input.at,
  });
  const version = (await tx.queue.bumpQueueVersion(location.id, input.at)).version;
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "queue.waitlist_joined",
    targetKey: `queue_wait_entry:${entry.id}`,
    outcome: "success",
    change: {
      entryId: entry.id,
      locationId: location.id,
      serviceId: service.id,
      contactId: entry.contactId,
      windowStart: entry.window.start,
      windowEnd: entry.window.end,
      version,
    },
    trace: input.traceId,
    at: input.at,
  });
  return { entry, version };
}

async function expireStaleInvitations(
  tx: UnitOfWorkContext,
  input: {
    locationId: string;
    serviceId?: string;
    at: number;
    traceId: string;
    actorKey: string;
  },
): Promise<number> {
  const offered = await tx.queue.listInvitations({
    locationId: input.locationId,
    state: "offered",
  });
  let expired = 0;
  for (const invitation of offered) {
    if (invitation.untilAt > input.at) continue;
    if (input.serviceId && invitation.serviceId !== input.serviceId) continue;
    await tx.booking.releaseAllocationsForHold(invitation.holdId, input.at);
    await tx.booking.updateHold({ id: invitation.holdId, state: "expired", at: input.at });
    await tx.queue.updateInvitation({ id: invitation.id, state: "expired", at: input.at });
    await tx.queue.updateWaitEntry({ id: invitation.entryId, state: "expired", at: input.at });
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "queue.invitation_expired",
      targetKey: `queue_invitation:${invitation.id}`,
      outcome: "success",
      change: {
        invitationId: invitation.id,
        entryId: invitation.entryId,
        holdId: invitation.holdId,
        locationId: invitation.locationId,
        serviceId: invitation.serviceId,
        untilAt: invitation.untilAt,
      },
      trace: input.traceId,
      at: input.at,
    });
    expired += 1;
  }
  return expired;
}

export async function offerWaitlistVacancy(
  tx: UnitOfWorkContext,
  input: {
    locationId: string;
    serviceId: string;
    start: number;
    end: number;
    at: number;
    traceId: string;
    actorKey: string;
    holdTtlMs: number;
  },
) {
  const location = await tx.business.getLocation(input.locationId);
  if (!location || !location.active) {
    throw new QueueError("LOCATION_NOT_FOUND", "That active location does not exist.", 404);
  }
  if (input.end <= input.start) {
    throw new QueueError("INVALID_REQUEST", "Vacancy window must be a positive interval.", 400);
  }
  if (input.start < input.at) {
    throw new QueueError("BOOKING_SLOT_UNAVAILABLE", "That slot is in the past.", 409);
  }
  await tx.queue.lockQueue(location.id, input.at);
  let version = (await tx.queue.getQueueState(location.id)).version;
  const expired = await expireStaleInvitations(tx, {
    locationId: location.id,
    serviceId: input.serviceId,
    at: input.at,
    traceId: input.traceId,
    actorKey: input.actorKey,
  });
  let changed = expired > 0;
  let offered: QueueInvitationRecord | null = null;
  const entries = (
    await tx.queue.listWaitEntries({
      locationId: location.id,
      serviceId: input.serviceId,
      state: "waiting",
    })
  ).filter((entry) => entry.window.start <= input.start && entry.window.end >= input.end);
  for (const entry of entries) {
    const service = await tx.catalog.getService(input.serviceId);
    const offering = await tx.catalog.getOffering(input.serviceId, location.id);
    if (!service || !offering || !offering.visible) {
      throw new QueueError("BOOKING_SLOT_UNAVAILABLE", "Offering is unavailable.", 409);
    }
    const window = bookingWindowForService(service, input.start);
    let planned: Awaited<ReturnType<typeof planBookingResources>>;
    try {
      planned = await planBookingResources({
        tx,
        locationId: location.id,
        serviceId: service.id,
        occupiedFrom: window.occupiedFrom,
        occupiedTo: window.occupiedTo,
        now: input.at,
        lock: true,
      });
    } catch (error) {
      if (error instanceof BookingError) break;
      throw error;
    }
    const contact = await tx.crm.getContact(entry.contactId);
    if (!contact) {
      await tx.queue.updateWaitEntry({ id: entry.id, state: "left", at: input.at });
      changed = true;
      continue;
    }
    const channels = await tx.crm.listChannels(contact.id);
    const email = channels.find((channel) => channel.kind === "email")?.normalized;
    const phone = channels.find((channel) => channel.kind === "phone")?.normalized;
    const expiresAt = input.at + input.holdTtlMs;
    const terms = await buildBookingTerms({
      service,
      offering,
      location,
      window,
      expiresAt,
    });
    const ownerKey = `bh_${randomBytes(24).toString("hex")}`;
    const hold = await tx.booking.createHold({
      serviceId: service.id,
      locationId: location.id,
      ownerKey,
      idempotencyKey: `queue-invitation:${entry.id}`,
      requestHash: `queue-invitation:${entry.id}`,
      contact: {
        display: contact.display,
        ...(email ? { email } : {}),
        ...(phone ? { phone } : {}),
      },
      startAt: window.start,
      endAt: window.end,
      occupiedFrom: window.occupiedFrom,
      occupiedTo: window.occupiedTo,
      zone: location.zone,
      expiresAt,
      state: "active",
      terms,
      at: input.at,
    });
    for (const allocation of planned) {
      await tx.booking.createAllocation({
        resourceId: allocation.resource.id,
        holdId: hold.id,
        bookingId: null,
        kind: allocation.kind,
        units: allocation.units,
        fromUtc: window.occupiedFrom,
        toUtc: window.occupiedTo,
        status: "active",
        at: input.at,
      });
    }
    await tx.queue.updateWaitEntry({ id: entry.id, state: "invited", at: input.at });
    const invitation = await tx.queue.createInvitation({
      entryId: entry.id,
      locationId: location.id,
      serviceId: service.id,
      holdId: hold.id,
      untilAt: expiresAt,
      state: "offered",
      at: input.at,
    });
    await tx.jobs.enqueue({
      kind: "notice.event",
      dedupeKey: `notice.event:queue.invitation:${invitation.id}`,
      dueAt: input.at,
      payload: {
        sourceKey: `queue.invitation:${invitation.id}`,
        kind: "queue.invitation",
        target: "/admin/queue",
        severity: "warning",
      },
      trace: input.traceId,
      now: input.at,
    });
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "queue.invitation_offered",
      targetKey: `queue_invitation:${invitation.id}`,
      outcome: "success",
      change: {
        invitationId: invitation.id,
        entryId: entry.id,
        holdId: hold.id,
        locationId: location.id,
        serviceId: service.id,
        untilAt: invitation.untilAt,
        start: window.start,
        end: window.end,
      },
      trace: input.traceId,
      at: input.at,
    });
    const streamSequence = await tx.outbox.nextStreamSequence("queue_invitation", invitation.id);
    await tx.outbox.append({
      aggregateType: "queue_invitation",
      aggregateId: invitation.id,
      streamSequence,
      eventType: "queue.invitation_offered",
      eventVersion: 1,
      occurredAt: input.at,
      trace: input.traceId,
      payload: {
        invitationId: invitation.id,
        entryId: entry.id,
        holdId: hold.id,
      },
      availableAt: input.at,
    });
    offered = invitation;
    changed = true;
    break;
  }
  if (changed) {
    version = (await tx.queue.bumpQueueVersion(location.id, input.at)).version;
  }
  return {
    invitation: offered ? await loadInvitationView(tx, offered) : null,
    expired,
    version,
  };
}

export async function acceptQueueInvitation(
  tx: UnitOfWorkContext,
  input: {
    invitationId: string;
    contactProof: string;
    termsVersion: number;
    at: number;
    traceId: string;
    actorKey: string;
  },
): Promise<
  | {
      readonly kind: "accepted" | "replayed";
      readonly invitation: Awaited<ReturnType<typeof loadInvitationView>>;
      readonly bookingId: string;
      readonly status: "confirmed" | "cancelled" | "completed" | "no_show";
      readonly version: number;
    }
  | { readonly kind: "expired" }
  | { readonly kind: "rejected"; readonly code: string; readonly message: string }
> {
  const invitation = await tx.queue.getInvitation(input.invitationId);
  if (!invitation) {
    throw new QueueError("QUEUE_INVITATION_NOT_FOUND", "That invitation does not exist.", 404);
  }
  await tx.queue.lockQueue(invitation.locationId, input.at);
  const hold = await tx.booking.getHold(invitation.holdId);
  if (!hold || hold.ownerKey !== input.contactProof) {
    throw new QueueError("QUEUE_INVITATION_CONFLICT", "The invitation proof is invalid.", 409);
  }
  const termsVersion = Number((hold.terms as Record<string, unknown>).termsVersion ?? 1);
  if (input.termsVersion !== termsVersion) {
    throw new QueueError(
      "BOOKING_TERMS_MISMATCH",
      "The booking terms changed; review the current invitation terms.",
      409,
    );
  }
  if (invitation.state === "accepted") {
    const existing = await tx.booking.getBookingByHold(invitation.holdId);
    if (!existing) throw new QueueError("BOOKING_NOT_FOUND", "Confirmed booking is missing.", 404);
    return {
      kind: "replayed",
      invitation: await loadInvitationView(tx, invitation),
      bookingId: existing.id,
      status: existing.status,
      version: existing.revision,
    };
  }
  if (invitation.state === "expired") {
    throw new QueueError("QUEUE_INVITATION_EXPIRED", "That invitation has expired.", 409);
  }
  if (invitation.state === "declined") {
    throw new QueueError("QUEUE_INVITATION_CONFLICT", "That invitation is no longer offered.", 409);
  }
  if (invitation.untilAt <= input.at || hold.expiresAt <= input.at) {
    await tx.booking.releaseAllocationsForHold(invitation.holdId, input.at);
    await tx.booking.updateHold({ id: invitation.holdId, state: "expired", at: input.at });
    await tx.queue.updateInvitation({ id: invitation.id, state: "expired", at: input.at });
    await tx.queue.updateWaitEntry({ id: invitation.entryId, state: "expired", at: input.at });
    await tx.queue.bumpQueueVersion(invitation.locationId, input.at);
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "queue.invitation_expired",
      targetKey: `queue_invitation:${invitation.id}`,
      outcome: "failure",
      change: {
        invitationId: invitation.id,
        entryId: invitation.entryId,
        holdId: invitation.holdId,
        locationId: invitation.locationId,
        serviceId: invitation.serviceId,
        untilAt: invitation.untilAt,
        state: "expired",
      },
      trace: input.traceId,
      at: input.at,
    });
    return { kind: "expired" };
  }
  const waitEntry = await tx.queue.getWaitEntry(invitation.entryId);
  if (!waitEntry) {
    throw new QueueError("QUEUE_INVITATION_NOT_FOUND", "Invitation wait entry is missing.", 404);
  }
  let confirmation: Awaited<ReturnType<typeof confirmBookingHold>>;
  try {
    confirmation = await confirmBookingHold(tx, {
      holdId: invitation.holdId,
      contactProof: input.contactProof,
      termsVersion: input.termsVersion,
      at: input.at,
      traceId: input.traceId,
      actorKey: input.actorKey,
      source: "waitlist",
      knownContactId: waitEntry.contactId,
    });
  } catch (error) {
    if (error instanceof BookingError) {
      throw new QueueError(error.code, error.message, error.httpStatus);
    }
    throw error;
  }
  if (confirmation.kind === "expired") {
    await tx.queue.updateInvitation({ id: invitation.id, state: "expired", at: input.at });
    await tx.queue.updateWaitEntry({ id: invitation.entryId, state: "expired", at: input.at });
    await tx.queue.bumpQueueVersion(invitation.locationId, input.at);
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "queue.invitation_expired",
      targetKey: `queue_invitation:${invitation.id}`,
      outcome: "failure",
      change: {
        invitationId: invitation.id,
        entryId: invitation.entryId,
        holdId: invitation.holdId,
        locationId: invitation.locationId,
        state: "expired",
      },
      trace: input.traceId,
      at: input.at,
    });
    return { kind: "expired" };
  }
  if (confirmation.kind === "rejected") {
    await tx.queue.updateInvitation({ id: invitation.id, state: "expired", at: input.at });
    await tx.queue.updateWaitEntry({ id: invitation.entryId, state: "expired", at: input.at });
    const version = (await tx.queue.bumpQueueVersion(invitation.locationId, input.at)).version;
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "queue.invitation_rejected",
      targetKey: `queue_invitation:${invitation.id}`,
      outcome: "failure",
      change: {
        invitationId: invitation.id,
        entryId: invitation.entryId,
        holdId: invitation.holdId,
        locationId: invitation.locationId,
        reasonCode: "BOOKING_SLOT_UNAVAILABLE",
        state: "expired",
        version,
      },
      trace: input.traceId,
      at: input.at,
    });
    return { kind: "rejected", code: "BOOKING_SLOT_UNAVAILABLE", message: confirmation.message };
  }
  const accepted = await tx.queue.updateInvitation({
    id: invitation.id,
    state: "accepted",
    at: input.at,
  });
  if (!accepted) {
    throw new QueueError("QUEUE_INVITATION_NOT_FOUND", "Invitation disappeared.", 404);
  }
  await tx.queue.updateWaitEntry({ id: invitation.entryId, state: "accepted", at: input.at });
  const version = (await tx.queue.bumpQueueVersion(invitation.locationId, input.at)).version;
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "queue.invitation_accepted",
    targetKey: `queue_invitation:${invitation.id}`,
    outcome: "success",
    change: {
      invitationId: invitation.id,
      entryId: invitation.entryId,
      holdId: invitation.holdId,
      bookingId: confirmation.bookingId,
      locationId: invitation.locationId,
      serviceId: invitation.serviceId,
      version,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("queue_invitation", invitation.id);
  await tx.outbox.append({
    aggregateType: "queue_invitation",
    aggregateId: invitation.id,
    streamSequence,
    eventType: "queue.invitation_accepted",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: {
      invitationId: invitation.id,
      entryId: invitation.entryId,
      bookingId: confirmation.bookingId,
    },
    availableAt: input.at,
  });
  return {
    kind: confirmation.kind === "replayed" ? "replayed" : "accepted",
    invitation: await loadInvitationView(tx, accepted),
    bookingId: confirmation.bookingId,
    status: confirmation.status,
    version: confirmation.version,
  };
}

export async function declineQueueInvitation(
  tx: UnitOfWorkContext,
  input: {
    invitationId: string;
    contactProof: string;
    at: number;
    traceId: string;
    actorKey: string;
  },
): Promise<
  | {
      readonly kind: "declined";
      readonly invitation: Awaited<ReturnType<typeof loadInvitationView>>;
    }
  | { readonly kind: "expired" }
> {
  const invitation = await tx.queue.getInvitation(input.invitationId);
  if (!invitation) {
    throw new QueueError("QUEUE_INVITATION_NOT_FOUND", "That invitation does not exist.", 404);
  }
  await tx.queue.lockQueue(invitation.locationId, input.at);
  const hold = await tx.booking.getHold(invitation.holdId);
  if (!hold || hold.ownerKey !== input.contactProof) {
    throw new QueueError("QUEUE_INVITATION_CONFLICT", "The invitation proof is invalid.", 409);
  }
  if (invitation.state === "accepted") {
    throw new QueueError("QUEUE_INVITATION_CONFLICT", "That invitation is already accepted.", 409);
  }
  if (invitation.state === "declined") {
    return {
      kind: "declined",
      invitation: await loadInvitationView(tx, invitation),
    };
  }
  if (invitation.state === "expired") {
    throw new QueueError("QUEUE_INVITATION_EXPIRED", "That invitation has expired.", 409);
  }
  if (invitation.untilAt <= input.at || hold.expiresAt <= input.at) {
    await tx.booking.releaseAllocationsForHold(invitation.holdId, input.at);
    await tx.booking.updateHold({ id: invitation.holdId, state: "expired", at: input.at });
    await tx.queue.updateInvitation({ id: invitation.id, state: "expired", at: input.at });
    await tx.queue.updateWaitEntry({ id: invitation.entryId, state: "expired", at: input.at });
    await tx.queue.bumpQueueVersion(invitation.locationId, input.at);
    await tx.audit.append({
      actorKey: input.actorKey,
      action: "queue.invitation_expired",
      targetKey: `queue_invitation:${invitation.id}`,
      outcome: "failure",
      change: {
        invitationId: invitation.id,
        entryId: invitation.entryId,
        holdId: invitation.holdId,
        locationId: invitation.locationId,
        state: "expired",
      },
      trace: input.traceId,
      at: input.at,
    });
    return { kind: "expired" };
  }
  await tx.booking.releaseAllocationsForHold(invitation.holdId, input.at);
  await tx.booking.updateHold({ id: invitation.holdId, state: "released", at: input.at });
  const declined = await tx.queue.updateInvitation({
    id: invitation.id,
    state: "declined",
    at: input.at,
  });
  if (!declined) {
    throw new QueueError("QUEUE_INVITATION_NOT_FOUND", "Invitation disappeared.", 404);
  }
  await tx.queue.updateWaitEntry({ id: invitation.entryId, state: "declined", at: input.at });
  const version = (await tx.queue.bumpQueueVersion(invitation.locationId, input.at)).version;
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "queue.invitation_declined",
    targetKey: `queue_invitation:${invitation.id}`,
    outcome: "success",
    change: {
      invitationId: invitation.id,
      entryId: invitation.entryId,
      holdId: invitation.holdId,
      locationId: invitation.locationId,
      state: "declined",
      version,
    },
    trace: input.traceId,
    at: input.at,
  });
  return { kind: "declined", invitation: await loadInvitationView(tx, declined) };
}
