import type {
  EngagementAction,
  EngagementAudience,
  EngagementCaps,
  EngagementContent,
  EngagementCreative,
  EngagementPlacement,
  EngagementTrigger,
} from "@sbp/contracts";
import {
  canCountEngagementDisplay,
  engagementWindowKey,
  evaluateEngagementAudience,
  evaluateEngagementCaps,
  normalizeEngagementCaps,
  parseEngagementWindow,
  parseStoredEngagementSchedule,
  rankEngagementCandidates,
  shortLinkStatus,
  validateEngagementTrigger,
} from "@sbp/core";
import type {
  EngagementCreativeRecord,
  EngagementPlacementRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { readPrivacySubject, resolvePrivacySubject } from "./privacy-subject";
import type { AppRuntime } from "./runtime";

export class EngagementError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 403 | 404 | 409 = 400) {
    super(message);
    this.name = "EngagementError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function engagementPlacementToContract(
  record: EngagementPlacementRecord,
): EngagementPlacement {
  return {
    id: record.id,
    name: record.name,
    kind: record.kind,
    slot: record.slot,
    priority: record.priority,
    groupKey: record.groupKey,
    state: record.state,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export function engagementCreativeToContract(record: EngagementCreativeRecord): EngagementCreative {
  const trigger = validateEngagementTrigger(record.trigger);
  if (!trigger.ok) {
    throw new Error(`Stored engagement trigger is invalid: ${trigger.message}`);
  }
  const schedule = record.schedule ? parseStoredEngagementSchedule(record.schedule) : null;
  if (record.schedule && (!schedule || !schedule.ok)) {
    throw new Error("Stored engagement schedule is invalid");
  }
  return {
    id: record.id,
    placementId: record.placementId,
    designRevisionId: record.designRevisionId,
    name: record.name,
    content: record.content as EngagementContent,
    trigger: trigger.trigger as EngagementTrigger,
    audience: record.audience as EngagementAudience,
    schedule:
      schedule && schedule.ok
        ? {
            start: String(record.schedule?.start ?? ""),
            end: String(record.schedule?.end ?? ""),
            zone: schedule.window.zone,
            startAt: schedule.window.startAt,
            endAt: schedule.window.endAt,
          }
        : null,
    caps: normalizeEngagementCaps(record.caps) as EngagementCaps,
    action: record.action as EngagementAction,
    state: record.state,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

export function normalizeStoredCaps(record: EngagementCreativeRecord) {
  return normalizeEngagementCaps(record.caps);
}

export interface EngagementVisitorContext {
  readonly pageKey: string;
  readonly path: string;
  readonly device: "mobile" | "tablet" | "desktop";
  readonly referrer?: string;
  readonly utm?: Readonly<Record<string, string>>;
  readonly consent: boolean;
}

export async function resolveEngagementVisitor(
  runtime: AppRuntime,
  headers: Headers,
  fallbackConsent?: boolean,
): Promise<{
  readonly subject: string;
  readonly consent: boolean;
  readonly sessionKey: string;
  readonly setCookie?: string;
}> {
  const existing = await readPrivacySubject(runtime, headers);
  const resolved = existing ?? (await resolvePrivacySubject(runtime, headers));
  const rawSession = headers.get("x-engagement-session")?.trim() ?? "";
  const sessionKey = /^[A-Za-z0-9_-]{8,128}$/.test(rawSession) ? rawSession : "";
  let setCookie: string | undefined;
  if (fallbackConsent === undefined && "setCookie" in resolved) setCookie = resolved.setCookie;
  return {
    subject: resolved.subject,
    consent: fallbackConsent ?? false,
    sessionKey: sessionKey.length > 0 ? sessionKey : resolved.subject,
    ...(setCookie ? { setCookie } : {}),
  };
}

export async function engagementConsentGranted(
  tx: UnitOfWorkContext,
  subject: string,
): Promise<boolean> {
  const decision = await tx.privacy.getDecision({
    subject,
    purpose: "analytics",
    channel: "web",
  });
  return decision.effective === "granted";
}

export function initialEngagementBinding(input: {
  readonly subject: string;
  readonly sessionKey: string;
  readonly consentGranted: boolean;
  readonly caps: ReturnType<typeof normalizeEngagementCaps>;
}): { readonly scopeKey: string; readonly persistentRulesSkipped: boolean } {
  if (input.caps.scope === "visitor") {
    if (input.consentGranted) {
      return { scopeKey: `visitor:${input.subject}`, persistentRulesSkipped: false };
    }
    return {
      scopeKey: `session:${input.sessionKey}`,
      persistentRulesSkipped: true,
    };
  }
  return { scopeKey: `session:${input.sessionKey}`, persistentRulesSkipped: false };
}

export async function resolveEngagementAction(
  tx: UnitOfWorkContext,
  action: EngagementAction,
  now: number,
): Promise<
  | { readonly ok: true; readonly url: string | null }
  | { readonly ok: false; readonly reason: string }
> {
  if (action.type === "dismiss") return { ok: true, url: null };
  if (action.type === "phone") {
    const digits = action.phone.replace(/[^+0-9]/g, "");
    if (digits.replace(/\D/g, "").length < 3) {
      return { ok: false, reason: "action_unavailable" };
    }
    return { ok: true, url: `tel:${digits}` };
  }
  if (action.type === "form") {
    const form = await tx.forms.getFormByKey(action.formKey);
    if (!form || !form.liveVersionId) return { ok: false, reason: "action_unavailable" };
    const version = await tx.forms.getFormVersion(form.liveVersionId);
    if (!version || version.publishedAt === null) {
      return { ok: false, reason: "action_unavailable" };
    }
    return { ok: true, url: `/forms/${form.key}` };
  }
  if (action.type === "link") {
    const link = await tx.links.getLinkBySlug(action.slug);
    if (!link) return { ok: false, reason: "action_unavailable" };
    if (shortLinkStatus(link, now) !== "active") return { ok: false, reason: "action_unavailable" };
    return { ok: true, url: `/r/${link.slug}` };
  }
  if (action.type === "booking") {
    if (action.locationId) {
      const location = await tx.business.getLocation(action.locationId);
      if (!location) return { ok: false, reason: "action_unavailable" };
    }
    if (action.serviceId) {
      const service = await tx.catalog.getService(action.serviceId);
      if (!service) return { ok: false, reason: "action_unavailable" };
    }
    const params = new URLSearchParams();
    if (action.locationId) params.set("locationId", action.locationId);
    if (action.serviceId) params.set("serviceId", action.serviceId);
    const query = params.toString();
    return { ok: true, url: query.length > 0 ? `/book?${query}` : "/book" };
  }
  if (action.type === "offer") {
    const offer = await tx.offers.getOffer(action.offerId);
    if (!offer || offer.archivedAt !== null || now < offer.starts || now >= offer.ends) {
      return { ok: false, reason: "action_unavailable" };
    }
    return { ok: true, url: `/offers?offer=${encodeURIComponent(offer.code)}` };
  }
  return { ok: false, reason: "action_unavailable" };
}

export async function evaluateEngagementCreativeForContext(
  tx: UnitOfWorkContext,
  input: {
    readonly creative: EngagementCreativeRecord;
    readonly placement: EngagementPlacementRecord;
    readonly context: EngagementVisitorContext;
    readonly subject: string;
    readonly consentGranted: boolean;
    readonly sessionKey: string;
    readonly now: number;
    readonly checkCaps: boolean;
  },
): Promise<{
  readonly eligible: boolean;
  readonly reasons: readonly string[];
  readonly actionUrl: string | null;
  readonly caps: ReturnType<typeof normalizeEngagementCaps>;
  readonly scopeKey: string;
  readonly persistentRulesSkipped: boolean;
  readonly windowKey: string;
  readonly startAt: number | null;
  readonly endAt: number | null;
}> {
  const reasons: string[] = [];
  const caps = normalizeEngagementCaps(input.creative.caps);
  const binding = initialEngagementBinding({
    subject: input.context.pageKey,
    sessionKey: input.sessionKey,
    consentGranted: input.consentGranted,
    caps,
  });
  const scopeKey = binding.scopeKey;
  const persistentRulesSkipped = binding.persistentRulesSkipped;
  if (!persistentRulesSkipped) {
    // initialEngagementBinding uses placeholder subject; override with real subject outside.
  }
  if (input.creative.state !== "active") reasons.push(`state_${input.creative.state}`);
  if (input.placement.state !== "active") reasons.push(`placement_${input.placement.state}`);
  const schedule = parseStoredEngagementSchedule(input.creative.schedule);
  let windowKey = "session";
  let zone = "UTC";
  let startAt: number | null = null;
  let endAt: number | null = null;
  if (!schedule.ok) {
    reasons.push("not_scheduled");
  } else {
    zone = schedule.window.zone;
    startAt = schedule.window.startAt;
    endAt = schedule.window.endAt;
    windowKey = engagementWindowKey(caps, zone, input.now);
    if (input.now < startAt) reasons.push("window_not_started");
    if (input.now >= endAt) reasons.push("window_ended");
  }
  const audienceResult = evaluateEngagementAudience(input.creative.audience as EngagementAudience, {
    pageKey: input.context.pageKey,
    path: input.context.path,
    device: input.context.device,
    ...(input.context.referrer ? { referrer: input.context.referrer } : {}),
    ...(input.context.utm ? { utm: input.context.utm } : {}),
    consent: input.context.consent,
  });
  if (!audienceResult.ok) reasons.push(audienceResult.reason);
  const action = await resolveEngagementAction(
    tx,
    input.creative.action as EngagementAction,
    input.now,
  );
  let actionUrl: string | null = null;
  if (!action.ok) reasons.push(action.reason);
  else actionUrl = action.url;
  if (input.checkCaps && schedule.ok && !persistentRulesSkipped) {
    const current = await tx.engagement.getExposure({
      creativeId: input.creative.id,
      scopeKey,
      windowKey,
    });
    const scopeExposures = await tx.engagement.listExposuresForCreativeScope(
      input.creative.id,
      scopeKey,
    );
    const capsResult = evaluateEngagementCaps({
      caps,
      currentExposure: current ? { shown: current.shown, dismissedAt: current.dismissedAt } : null,
      scopeExposures: scopeExposures.map((entry) => ({ lastShownAt: entry.lastShownAt })),
      now: input.now,
    });
    if (!capsResult.ok) reasons.push(capsResult.reason);
  }
  return {
    eligible: reasons.length === 0,
    reasons,
    actionUrl,
    caps,
    scopeKey,
    persistentRulesSkipped,
    windowKey,
    startAt,
    endAt,
  };
}
