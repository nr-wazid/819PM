import { randomBytes, randomUUID } from "node:crypto";
import { sendPlatformMail, updateAuthUserEmail } from "@sbp/auth";
import {
  bookingCancelRequestSchema,
  bookingMoveRequestSchema,
  portalAppointmentListResponseSchema,
  portalAppointmentResponseSchema,
  portalInviteCreateRequestSchema,
  portalInviteCreateResponseSchema,
  portalInviteRevokeResponseSchema,
  portalLinkClaimRequestSchema,
  portalLinkClaimResponseSchema,
  portalLinkRevokeResponseSchema,
  portalMoveAvailabilityResponseSchema,
  portalProfileCorrectionRequestResponseSchema,
  portalProfileCorrectionRequestSchema,
  portalProfileCorrectionVerifyRequestSchema,
  portalProfileCorrectionVerifyResponseSchema,
  portalProfileResponseSchema,
} from "@sbp/contracts";
import { parseCalendarDate, sha256HexBytes } from "@sbp/core";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY } from "@sbp/permissions";
import type { Hono } from "hono";
import { BookingError, cancelBooking, moveBooking } from "../../booking";
import {
  claimPortalLink,
  listPortalAppointments,
  PortalError,
  portalAppointmentView,
  portalLinkView,
  portalMoveAvailability,
  portalProfileCorrectionView,
  portalProfileView,
  requestPortalProfileCorrection,
  requireOwnedBooking,
  requirePortalAbility,
  requirePortalLinks,
  verifyPortalProfileCorrection,
} from "../../portal";
import { offerWaitlistVacancy, QueueError } from "../../queue";
import {
  type ApiDependencies,
  errorBody,
  requestTraceId,
  sendError,
  sendKnownError,
  TRACE_HEADER,
} from "../core";

export function registerPortalRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/portal/links/invites", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return sendError(c, 400, "INVALID_REQUEST", "Request body must be valid JSON.");
    }
    const parsed = portalInviteCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return sendError(c, 400, "INVALID_REQUEST", "Check contactId and expiresInMinutes.");
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        if (
          !evaluatePolicy(snapshot, {
            userId: session.user.id,
            ability: "crm.manage",
            scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
          }).allowed
        ) {
          return { kind: "forbidden" as const };
        }
        const contact = await tx.crm.getContact(parsed.data.contactId);
        if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
          return { kind: "missing" as const };
        }
        const channels = await tx.crm.listChannels(contact.id);
        if (!channels.some((channel) => channel.kind === "email")) {
          return { kind: "no_email" as const };
        }
        const expiresInMinutes = parsed.data.expiresInMinutes ?? 60;
        const expiresAt = at + expiresInMinutes * 60_000;
        const actionToken = randomBytes(32).toString("base64url");
        const tokenHash = sha256HexBytes(Buffer.from(actionToken, "utf8"));
        const grantId = randomUUID();
        await tx.portal.createGrant({
          id: grantId,
          subject: `contact:${contact.id}`,
          resourceKey: `contact:${contact.id}`,
          actions: ["portal.link"],
          tokenHash,
          expiresAt,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "portal.invite_created",
          targetKey: `portal_access_grant:${grantId}`,
          outcome: "success",
          change: {
            grantId,
            contactId: contact.id,
            expiresAt,
            actionCount: 1,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          response: {
            grantId,
            contactId: contact.id,
            actionToken,
            expiresAt,
          },
        };
      });
      if (result.kind === "forbidden")
        return sendError(c, 403, "FORBIDDEN", "You do not have access to invite portal customers.");
      if (result.kind === "missing")
        return sendError(c, 404, "CRM_CONTACT_NOT_FOUND", "That contact does not exist.");
      if (result.kind === "no_email")
        return sendError(
          c,
          400,
          "INVALID_REQUEST",
          "Contact needs an email channel before a portal invite can be created.",
        );
      return c.json(portalInviteCreateResponseSchema.parse(result.response), 201);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/portal/links/invites/:grantId/revoke", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        if (
          !evaluatePolicy(snapshot, {
            userId: session.user.id,
            ability: "crm.manage",
            scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
          }).allowed
        ) {
          return { kind: "forbidden" as const };
        }
        const grant = await tx.portal.getGrant(c.req.param("grantId"));
        if (!grant) return { kind: "missing" as const };
        if (grant.usedAt !== null) return { kind: "used" as const };
        if (grant.revokedAt !== null) {
          return { kind: "ok" as const, revokedAt: grant.revokedAt };
        }
        const updated = await tx.portal.updateGrant({
          id: grant.id,
          revokedAt: at,
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "portal.grant_revoked",
          targetKey: `portal_access_grant:${grant.id}`,
          outcome: "success",
          change: {
            grantId: grant.id,
            subject: grant.subject,
            resourceKey: grant.resourceKey,
            revokedAt: at,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, revokedAt: updated.revokedAt ?? at };
      });
      if (result.kind === "forbidden")
        return sendError(c, 403, "FORBIDDEN", "You do not have access to revoke portal invites.");
      if (result.kind === "missing")
        return sendError(c, 404, "PORTAL_INVITE_NOT_FOUND", "That portal invite does not exist.");
      if (result.kind === "used")
        return sendError(c, 409, "PORTAL_GRANT_USED", "That portal invite was already used.");
      return c.json(
        portalInviteRevokeResponseSchema.parse({
          grantId: c.req.param("grantId"),
          revokedAt: result.revokedAt,
        }),
        200,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/portal/links/claim", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return sendError(c, 400, "INVALID_REQUEST", "Request body must be valid JSON.");
    }
    const parsed = portalLinkClaimRequestSchema.safeParse(payload);
    if (!parsed.success) return sendError(c, 400, "INVALID_REQUEST", "Provide actionToken.");
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      let result: unknown;
      try {
        result = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const claimed = await claimPortalLink(tx, {
            actionToken: parsed.data.actionToken,
            userId: session.user.id,
            userEmail: session.user.email,
            at,
          });
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "portal.linked",
            targetKey: `portal_link:${claimed.link.id}`,
            outcome: "success",
            change: {
              linkId: claimed.link.id,
              grantId: claimed.grantId,
              contactId: claimed.link.contactId,
              userId: claimed.link.userId,
              revokedPreviousLinks: claimed.revokedLinks,
            },
            trace: traceId,
            at,
          });
          const streamSequence = await tx.outbox.nextStreamSequence("portal_link", claimed.link.id);
          await tx.outbox.append({
            aggregateType: "portal_link",
            aggregateId: claimed.link.id,
            streamSequence,
            eventType: "portal.linked",
            eventVersion: 1,
            occurredAt: at,
            trace: traceId,
            payload: { linkId: claimed.link.id },
            availableAt: at,
          });
          return {
            link: portalLinkView(claimed.link),
            grantId: claimed.grantId,
          };
        });
      } catch (error) {
        if (error instanceof PortalError || error instanceof BookingError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
      return c.json(portalLinkClaimResponseSchema.parse(result), 201);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/portal/links/:linkId/revoke", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        if (
          !evaluatePolicy(snapshot, {
            userId: session.user.id,
            ability: "crm.manage",
            scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
          }).allowed
        ) {
          return { kind: "forbidden" as const };
        }
        const link = await tx.portal.getLink(c.req.param("linkId"));
        if (!link) return { kind: "missing" as const };
        if (link.revokedAt !== null) {
          return { kind: "ok" as const, link: portalLinkView(link) };
        }
        const updated = await tx.portal.updateLink({
          id: link.id,
          revokedAt: at,
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "portal.link_revoked",
          targetKey: `portal_link:${link.id}`,
          outcome: "success",
          change: {
            linkId: link.id,
            userId: link.userId,
            contactId: link.contactId,
            revokedAt: at,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, link: portalLinkView(updated) };
      });
      if (result.kind === "forbidden")
        return sendError(c, 403, "FORBIDDEN", "You do not have access to revoke portal links.");
      if (result.kind === "missing")
        return sendError(c, 404, "PORTAL_LINK_NOT_FOUND", "That portal link does not exist.");
      return c.json(portalLinkRevokeResponseSchema.parse({ link: result.link }), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/profile", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      let result: unknown;
      try {
        result = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          const link = links[0];
          if (!link) {
            throw new PortalError("PORTAL_LINK_REQUIRED", "Link a verified contact first.", 403);
          }
          return {
            profile: await portalProfileView(tx, {
              link,
              userEmail: session.user.email,
              at,
            }),
          };
        });
      } catch (error) {
        if (error instanceof PortalError || error instanceof BookingError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
      return c.json(portalProfileResponseSchema.parse(result), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/portal/profile/corrections", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return sendError(c, 400, "INVALID_REQUEST", "Request body must be valid JSON.");
    }
    const parsed = portalProfileCorrectionRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return sendError(
        c,
        400,
        "INVALID_REQUEST",
        "Check display, email and phone profile corrections.",
      );
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      let requested: Awaited<ReturnType<typeof requestPortalProfileCorrection>>;
      try {
        requested = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return requestPortalProfileCorrection(tx, {
            links,
            userId: session.user.id,
            userEmail: session.user.email,
            request: parsed.data,
            at,
            traceId,
            actorKey: `user:${session.user.id}`,
          });
        });
      } catch (error) {
        if (error instanceof PortalError || error instanceof BookingError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
      const verificationUrl = `${runtime.config.appUrl}/portal?correction=${encodeURIComponent(
        requested.correction.id,
      )}&token=${encodeURIComponent(requested.token)}`;
      try {
        await sendPlatformMail(
          {
            host: runtime.config.smtpHost,
            port: runtime.config.smtpPort,
            from: runtime.config.smtpFrom,
          },
          {
            to: requested.destinationEmail,
            subject: "Verify your profile change",
            text: `Verify your profile change: ${verificationUrl}\nThis single-use link expires at ${new Date(requested.correction.expiresAt).toISOString()}.`,
          },
        );
      } catch {
        await runtime.database.transaction(async (tx) => {
          await tx.portal.updateProfileCorrection({
            id: requested.correction.id,
            state: "cancelled",
            at: runtime.clock.nowMs(),
          });
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "portal.profile_correction_mail_failed",
            targetKey: `portal_profile_correction:${requested.correction.id}`,
            outcome: "failure",
            change: {
              correctionId: requested.correction.id,
              linkId: requested.correction.linkId,
              contactId: requested.correction.contactId,
              fields: Object.keys(requested.correction.changes).sort(),
            },
            trace: traceId,
            at: runtime.clock.nowMs(),
          });
        });
        return sendError(
          c,
          502,
          "PORTAL_MAIL_FAILED",
          "Verification email could not be sent. Try again.",
        );
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        portalProfileCorrectionRequestResponseSchema.parse({
          correction: portalProfileCorrectionView(requested.correction),
          sentTo: requested.sentTo,
        }),
        201,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/portal/profile/corrections/:id/verify", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return sendError(c, 400, "INVALID_REQUEST", "Request body must be valid JSON.");
    }
    const parsed = portalProfileCorrectionVerifyRequestSchema.safeParse(payload);
    if (!parsed.success) return sendError(c, 400, "INVALID_REQUEST", "Provide token.");
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      let result: Awaited<ReturnType<typeof verifyPortalProfileCorrection>>;
      try {
        result = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return verifyPortalProfileCorrection(tx, {
            correctionId: c.req.param("id"),
            token: parsed.data.token,
            userId: session.user.id,
            userEmail: session.user.email,
            links,
            at,
            traceId,
            actorKey: `user:${session.user.id}`,
          });
        });
      } catch (error) {
        if (error instanceof PortalError || error instanceof BookingError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
      if (result.kind === "expired") {
        c.header(TRACE_HEADER, traceId);
        return c.json(
          errorBody(
            "PORTAL_PROFILE_CORRECTION_EXPIRED",
            "That profile correction link expired. Request a fresh change.",
            false,
          ).body,
          409,
        );
      }
      if (result.authEmail !== null) {
        try {
          await updateAuthUserEmail(runtime.auth, session.user.id, result.authEmail);
        } catch {
          return sendError(
            c,
            500,
            "INTERNAL_ERROR",
            "Profile correction could not update sign-in email.",
          );
        }
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        portalProfileCorrectionVerifyResponseSchema.parse({
          correction: portalProfileCorrectionView(result.correction),
          profile: result.profile,
        }),
        200,
      );
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/appointments", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const cursor = c.req.query("cursor");
      let result: unknown;
      try {
        result = await runtime.database.transaction(async (tx) => {
          await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          return listPortalAppointments(tx, {
            links,
            now: at,
            ...(cursor ? { cursor } : {}),
          });
        });
      } catch (error) {
        if (error instanceof PortalError || error instanceof BookingError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
      return c.json(portalAppointmentListResponseSchema.parse(result), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/appointments/:id", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      let result: unknown;
      try {
        result = await runtime.database.transaction(async (tx) => {
          const snapshot = await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          const booking = await requireOwnedBooking(tx, {
            bookingId: c.req.param("id"),
            userId: session.user.id,
            links,
            snapshot,
          });
          return { appointment: await portalAppointmentView(tx, booking, at) };
        });
      } catch (error) {
        if (error instanceof PortalError || error instanceof BookingError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
      return c.json(portalAppointmentResponseSchema.parse(result), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.get("/portal/appointments/:id/moves", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    const date = c.req.query("date");
    if (!date || !parseCalendarDate(date)) {
      return sendError(c, 400, "INVALID_REQUEST", "date must be YYYY-MM-DD.");
    }
    const stepRaw = c.req.query("stepMin");
    const stepMin = stepRaw === undefined ? 30 : Number(stepRaw);
    if (!Number.isSafeInteger(stepMin) || stepMin < 5 || stepMin > 120) {
      return sendError(c, 400, "INVALID_REQUEST", "stepMin must be between 5 and 120.");
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      let result: unknown;
      try {
        result = await runtime.database.transaction(async (tx) => {
          const snapshot = await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          const booking = await requireOwnedBooking(tx, {
            bookingId: c.req.param("id"),
            userId: session.user.id,
            links,
            snapshot,
          });
          return portalMoveAvailability(tx, {
            booking,
            date,
            stepMin,
            now: at,
          });
        });
      } catch (error) {
        if (error instanceof PortalError || error instanceof BookingError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
      return c.json(portalMoveAvailabilityResponseSchema.parse(result), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/portal/appointments/:id/move", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return sendError(c, 400, "INVALID_REQUEST", "Request body must be valid JSON.");
    }
    const parsed = bookingMoveRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return sendError(c, 400, "INVALID_REQUEST", "Provide a valid new start and optional reason.");
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      let result: unknown;
      try {
        result = await runtime.database.transaction(async (tx) => {
          const snapshot = await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          const existing = await requireOwnedBooking(tx, {
            bookingId: c.req.param("id"),
            userId: session.user.id,
            links,
            snapshot,
          });
          const updated = await moveBooking(tx, {
            bookingId: existing.id,
            start: parsed.data.start,
            ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
            at,
            traceId,
            actorKey: `user:${session.user.id}`,
          });
          return { appointment: await portalAppointmentView(tx, updated, at) };
        });
      } catch (error) {
        if (error instanceof PortalError || error instanceof BookingError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
      return c.json(portalAppointmentResponseSchema.parse(result), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });

  app.post("/portal/appointments/:id/cancel", async (c) => {
    if (!deps?.getRuntime)
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    c.header("Cache-Control", "private, no-store");
    let payload: unknown = {};
    try {
      const raw = await c.req.text();
      payload = raw.trim().length > 0 ? JSON.parse(raw) : {};
    } catch {
      return sendError(c, 400, "INVALID_REQUEST", "Request body must be valid JSON.");
    }
    const parsed = bookingCancelRequestSchema.safeParse(payload);
    if (!parsed.success) return sendError(c, 400, "INVALID_REQUEST", "Check cancellation reason.");
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) return sendError(c, 401, "UNAUTHENTICATED", "Sign in to continue.");
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      let result: unknown;
      try {
        result = await runtime.database.transaction(async (tx) => {
          const snapshot = await requirePortalAbility(tx, session.user.id);
          const links = await requirePortalLinks(tx, {
            userId: session.user.id,
            userEmail: session.user.email,
          });
          const existing = await requireOwnedBooking(tx, {
            bookingId: c.req.param("id"),
            userId: session.user.id,
            links,
            snapshot,
          });
          if (existing.status === "confirmed") {
            await tx.queue.lockQueue(existing.locationId, at);
          }
          const cancelled = await cancelBooking(tx, {
            bookingId: existing.id,
            ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
            at,
            traceId,
            actorKey: `user:${session.user.id}`,
          });
          if (cancelled.changed) {
            const updated = cancelled.booking;
            const waiting = await tx.queue.listWaitEntries({
              locationId: updated.locationId,
              serviceId: updated.serviceId,
              state: "waiting",
            });
            if (waiting.length > 0) {
              try {
                await offerWaitlistVacancy(tx, {
                  locationId: updated.locationId,
                  serviceId: updated.serviceId,
                  start: updated.startAt,
                  end: updated.endAt,
                  at,
                  traceId,
                  actorKey: `user:${session.user.id}`,
                  holdTtlMs: runtime.config.bookingHoldTtlMs,
                });
              } catch (error) {
                if (!(error instanceof QueueError)) throw error;
              }
            }
          }
          return {
            appointment: await portalAppointmentView(tx, cancelled.booking, at),
          };
        });
      } catch (error) {
        if (error instanceof PortalError || error instanceof BookingError) {
          return sendKnownError(c, traceId, error);
        }
        throw error;
      }
      return c.json(portalAppointmentResponseSchema.parse(result), 200);
    } catch {
      return sendError(c, 500, "INTERNAL_ERROR", "The request could not be completed.");
    }
  });
}
