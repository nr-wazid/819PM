import { createHmac } from "node:crypto";
import type { ShortLinkView } from "@sbp/contracts";
import {
  buildShortLinkDestination,
  buildShortLinkPath,
  buildShortLinkPublicUrl,
  normalizeShortLinkSlug,
  shortLinkStatus,
} from "@sbp/core";
import type { ShortLinkQrRecord, ShortLinkRecord, UnitOfWorkContext } from "@sbp/database";
import QRCode from "qrcode";
import { readPrivacySubject } from "./privacy-subject";
import type { AppRuntime } from "./runtime";

export const SHORT_LINK_PRINT_WARNING =
  "Existing printed QR codes for this link stay valid. Changing the destination only changes where future scans lead.";

export function shortLinkQrPayload(
  appUrl: string,
  slug: string,
  domain: string | null = null,
): string {
  return buildShortLinkPublicUrl(appUrl, slug, domain);
}

export async function renderShortLinkQr(payload: string, width = 256): Promise<string> {
  return QRCode.toString(payload, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
    width,
  });
}

export async function renderShortLinkQrPng(payload: string, width = 256): Promise<Buffer> {
  return QRCode.toBuffer(payload, {
    type: "png",
    errorCorrectionLevel: "M",
    margin: 2,
    width,
  });
}

export function buildShortLinkView(input: {
  readonly link: ShortLinkRecord;
  readonly qr: ShortLinkQrRecord;
  readonly touchCount: number;
  readonly appUrl: string;
  readonly at: number;
}): ShortLinkView {
  const { link, qr, touchCount, appUrl, at } = input;
  const url = shortLinkQrPayload(appUrl, link.slug, link.domain);
  return {
    link: {
      id: link.id,
      slug: link.slug,
      domain: link.domain,
      target: link.target,
      utm: link.utm,
      expiresAt: link.expiresAt,
      enabled: link.enabled,
      createdAt: link.createdAt,
      updatedAt: link.updatedAt,
      revision: link.revision,
    },
    qr: {
      id: qr.id,
      linkId: qr.linkId,
      format: qr.format,
      version: qr.version,
      createdAt: qr.createdAt,
      updatedAt: qr.updatedAt,
    },
    url,
    path: buildShortLinkPath(link.slug),
    destination: link.target,
    finalUrl: buildShortLinkDestination(link.target, link.utm),
    status: shortLinkStatus(link, at),
    plainText: url,
    printWarning: SHORT_LINK_PRINT_WARNING,
    touchCount,
  };
}

export async function shortLinkViewFor(
  tx: UnitOfWorkContext,
  appUrl: string,
  link: ShortLinkRecord,
  at: number,
): Promise<ShortLinkView> {
  const qr = await tx.links.getOrCreateQr({ linkId: link.id, format: "svg", at });
  const touchCount = await tx.links.countTouches(link.id);
  return buildShortLinkView({ link, qr, touchCount, appUrl, at });
}

export type PublicShortLinkResult =
  | {
      readonly kind: "redirect";
      readonly link: ShortLinkRecord;
      readonly destination: string;
      readonly touched: boolean;
      readonly referralInvite: { readonly inviteId: string; readonly until: number } | null;
    }
  | { readonly kind: "expired"; readonly link: ShortLinkRecord }
  | { readonly kind: "disabled"; readonly link: ShortLinkRecord }
  | { readonly kind: "missing" };

function dayKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

async function recordAllowedTouch(
  runtime: AppRuntime,
  input: {
    readonly link: ShortLinkRecord;
    readonly at: number;
    readonly headers: Headers;
    readonly traceId: string;
  },
): Promise<boolean> {
  try {
    const subject = await readPrivacySubject(runtime, input.headers);
    if (!subject) return false;
    return await runtime.database.transaction(async (tx) => {
      const decision = await tx.privacy.getDecision({
        subject: subject.subject,
        purpose: "analytics",
        channel: "web",
      });
      if (decision.effective !== "granted") return false;
      const visitKey = `vh_${createHmac("sha256", runtime.config.betterAuthSecret)
        .update(subject.subject)
        .digest("hex")
        .slice(0, 32)}`;
      const sourceKey = `${input.link.id}:${visitKey}:${dayKey(input.at)}`;
      const result = await tx.links.createTouchIfAbsent({
        linkId: input.link.id,
        visitKey,
        occurredAt: input.at,
        sourceKey,
        createdAt: input.at,
      });
      if (!result.created) return false;
      const streamSequence = await tx.outbox.nextStreamSequence("short_link", input.link.id);
      await tx.outbox.append({
        aggregateType: "short_link",
        aggregateId: input.link.id,
        streamSequence,
        eventType: "link.followed",
        eventVersion: 1,
        occurredAt: input.at,
        trace: input.traceId,
        payload: { linkId: input.link.id, touchId: result.touch.id },
        availableAt: input.at,
      });
      await tx.audit.append({
        actorKey: "public:link",
        action: "link.followed",
        targetKey: `short_link:${input.link.id}`,
        outcome: "success",
        change: { linkId: input.link.id, touchId: result.touch.id },
        trace: input.traceId,
        at: input.at,
      });
      return true;
    });
  } catch {
    // Analytics or privacy failures must never block reaching the destination.
    return false;
  }
}

export async function resolvePublicShortLink(
  runtime: AppRuntime,
  rawSlug: string,
  headers: Headers,
  traceId: string,
): Promise<PublicShortLinkResult> {
  const slug = normalizeShortLinkSlug(rawSlug);
  if (slug === null) return { kind: "missing" };
  const at = runtime.clock.nowMs();
  const found = await runtime.database.transaction(async (tx) => {
    const link = await tx.links.getLinkBySlug(slug);
    if (!link) return { kind: "missing" as const };
    const status = shortLinkStatus(link, at);
    if (status === "expired") return { kind: "expired" as const, link };
    if (status === "disabled") return { kind: "disabled" as const, link };
    const referralInviteRecord = await tx.referrals.getInviteByLinkId(link.id);
    const referralInvite =
      referralInviteRecord && referralInviteRecord.until > at
        ? { inviteId: referralInviteRecord.id, until: referralInviteRecord.until }
        : null;
    return {
      kind: "active" as const,
      link,
      destination: buildShortLinkDestination(link.target, link.utm),
      referralInvite,
    };
  });
  if (found.kind !== "active") return found;
  const touched = await recordAllowedTouch(runtime, {
    link: found.link,
    at,
    headers,
    traceId,
  });
  return {
    kind: "redirect",
    link: found.link,
    destination: found.destination,
    touched,
    referralInvite: found.referralInvite,
  };
}
