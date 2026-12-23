import type {
  EngagementAction,
  EngagementAudience,
  EngagementCandidatesResponse,
  EngagementCaps,
  EngagementContent,
  EngagementDismissResponse,
  EngagementDisplayResponse,
  EngagementPreviewResponse,
  EngagementTrigger,
} from "@sbp/contracts";
import {
  engagementWindowKey,
  normalizeEngagementCaps,
  parseStoredEngagementSchedule,
  rankEngagementCandidates,
  validateEngagementTrigger,
} from "@sbp/core";
import type {
  EngagementCreativeRecord,
  EngagementPlacementRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import {
  type EngagementVisitorContext,
  evaluateEngagementCreativeForContext,
  resolveEngagementAction,
} from "./engagement";

export interface EngagementCandidate {
  readonly creativeId: string;
  readonly placementId: string;
  readonly name: string;
  readonly kind: EngagementPlacementRecord["kind"];
  readonly slot: string;
  readonly priority: number;
  readonly groupKey: string;
  readonly content: EngagementContent;
  readonly trigger: EngagementTrigger;
  readonly action: EngagementAction;
  readonly actionUrl: string | null;
  readonly schedule: {
    readonly start: string;
    readonly end: string;
    readonly zone: string;
    readonly startAt: number;
    readonly endAt: number;
  };
  readonly caps: EngagementCaps;
  readonly persistentRulesSkipped: boolean;
}

export async function buildEngagementDecision(
  tx: UnitOfWorkContext,
  input: {
    readonly context: EngagementVisitorContext;
    readonly subject: string;
    readonly sessionKey: string;
    readonly consentGranted: boolean;
    readonly now: number;
  },
): Promise<EngagementCandidatesResponse> {
  const placements = await tx.engagement.listPlacements();
  const placementById = new Map(placements.map((placement) => [placement.id, placement]));
  const creatives = await tx.engagement.listCreatives();
  const skipped: Array<{ creativeId: string; placementId: string; reason: string }> = [];
  const eligible: EngagementCandidate[] = [];
  for (const creative of creatives) {
    const placement = placementById.get(creative.placementId);
    if (!placement) {
      skipped.push({
        creativeId: creative.id,
        placementId: creative.placementId,
        reason: "placement_missing",
      });
      continue;
    }
    const evaluation = await evaluateEngagementCreativeForContext(tx, {
      creative,
      placement,
      context: input.context,
      subject: input.subject,
      consentGranted: input.consentGranted,
      sessionKey: input.sessionKey,
      now: input.now,
      checkCaps: true,
    });
    if (!evaluation.eligible) {
      skipped.push({
        creativeId: creative.id,
        placementId: placement.id,
        reason: evaluation.reasons[0] ?? "not_eligible",
      });
      continue;
    }
    const schedule = parseStoredEngagementSchedule(creative.schedule);
    if (!schedule.ok) {
      skipped.push({
        creativeId: creative.id,
        placementId: placement.id,
        reason: "not_scheduled",
      });
      continue;
    }
    const trigger = validateEngagementTrigger(creative.trigger);
    if (!trigger.ok) {
      skipped.push({
        creativeId: creative.id,
        placementId: placement.id,
        reason: "invalid_trigger",
      });
      continue;
    }
    eligible.push({
      creativeId: creative.id,
      placementId: placement.id,
      name: creative.name,
      kind: placement.kind,
      slot: placement.slot,
      priority: placement.priority,
      groupKey: placement.groupKey,
      content: creative.content as EngagementContent,
      trigger: trigger.trigger as EngagementTrigger,
      action: creative.action as EngagementAction,
      actionUrl: evaluation.actionUrl,
      schedule: {
        start: String(creative.schedule?.start ?? ""),
        end: String(creative.schedule?.end ?? ""),
        zone: schedule.window.zone,
        startAt: schedule.window.startAt,
        endAt: schedule.window.endAt,
      },
      caps: evaluation.caps,
      persistentRulesSkipped: evaluation.persistentRulesSkipped,
    });
  }
  const ranked = rankEngagementCandidates(
    eligible.map((candidate) => ({
      ...candidate,
      id: candidate.creativeId,
      kind: candidate.kind,
    })),
  );
  const winnerIds = new Set(ranked.ranked.map((entry) => entry.id));
  for (const candidate of eligible) {
    if (!winnerIds.has(candidate.creativeId)) {
      skipped.push({
        creativeId: candidate.creativeId,
        placementId: candidate.placementId,
        reason: ranked.skipped.get(candidate.creativeId) ?? "lower_priority",
      });
    }
  }
  const winners = ranked.ranked.map((entry) => {
    const { id: _id, ...candidate } = entry;
    void _id;
    return candidate;
  });
  return {
    winner: winners[0] ?? null,
    winners,
    skipped,
  };
}

export async function buildEngagementPreview(
  tx: UnitOfWorkContext,
  input: {
    readonly creative: EngagementCreativeRecord;
    readonly placement: EngagementPlacementRecord;
    readonly context: EngagementVisitorContext;
    readonly subject: string;
    readonly sessionKey: string;
    readonly consentGranted: boolean;
    readonly now: number;
  },
): Promise<EngagementPreviewResponse> {
  const evaluation = await evaluateEngagementCreativeForContext(tx, {
    creative: input.creative,
    placement: input.placement,
    context: input.context,
    subject: input.subject,
    consentGranted: input.consentGranted,
    sessionKey: input.sessionKey,
    now: input.now,
    checkCaps: false,
  });
  const trigger = validateEngagementTrigger(input.creative.trigger);
  return {
    preview: {
      creativeId: input.creative.id,
      placementId: input.placement.id,
      name: input.creative.name,
      kind: input.placement.kind,
      content: input.creative.content as EngagementPreviewResponse["preview"]["content"],
      trigger: trigger.ok
        ? (trigger.trigger as EngagementPreviewResponse["preview"]["trigger"])
        : { type: "immediate" },
      action: input.creative.action as EngagementAction,
      actionUrl: evaluation.actionUrl,
      wouldShow: evaluation.eligible,
      reasons: [...evaluation.reasons],
    },
  };
}

export async function recordEngagementDisplay(
  tx: UnitOfWorkContext,
  input: {
    readonly creativeId: string;
    readonly context: EngagementVisitorContext;
    readonly subject: string;
    readonly sessionKey: string;
    readonly consentGranted: boolean;
    readonly visible: boolean;
    readonly idempotencyKey: string;
    readonly traceId: string;
    readonly at: number;
  },
): Promise<
  | { readonly kind: "missing" }
  | { readonly kind: "not_eligible"; readonly reason: string }
  | { readonly kind: "ok"; readonly response: EngagementDisplayResponse }
> {
  if (!input.visible) {
    return {
      kind: "ok",
      response: {
        counted: false,
        reason: "hidden_tab",
        creativeId: input.creativeId,
        exposureId: null,
        shown: null,
        replayed: false,
      },
    };
  }
  const creative = await tx.engagement.getCreativeForUpdate(input.creativeId);
  if (!creative) return { kind: "missing" };
  const placement = await tx.engagement.getPlacement(creative.placementId);
  if (!placement) return { kind: "missing" };
  const existingDisplay = await tx.engagement.getDisplay({
    creativeId: creative.id,
    idempotencyKey: input.idempotencyKey,
  });
  if (existingDisplay) {
    const exposure = await tx.engagement.getExposureById(existingDisplay.exposureId);
    return {
      kind: "ok",
      response: {
        counted: true,
        reason: null,
        creativeId: creative.id,
        exposureId: existingDisplay.exposureId,
        shown: exposure?.shown ?? null,
        replayed: true,
      },
    };
  }
  const context =
    input.context.consent === input.consentGranted
      ? input.context
      : { ...input.context, consent: input.consentGranted };
  const evaluation = await evaluateEngagementCreativeForContext(tx, {
    creative,
    placement,
    context,
    subject: input.subject,
    consentGranted: input.consentGranted,
    sessionKey: input.sessionKey,
    now: input.at,
    checkCaps: true,
  });
  if (!evaluation.eligible) {
    return { kind: "not_eligible", reason: evaluation.reasons[0] ?? "not_eligible" };
  }
  const schedule = parseStoredEngagementSchedule(creative.schedule);
  if (!schedule.ok) return { kind: "not_eligible", reason: "not_scheduled" };
  const windowKey = engagementWindowKey(evaluation.caps, schedule.window.zone, input.at);
  let exposure = await tx.engagement.getExposureForUpdate({
    creativeId: creative.id,
    scopeKey: evaluation.scopeKey,
    windowKey,
  });
  if (!exposure) {
    exposure = await tx.engagement.createExposure({
      creativeId: creative.id,
      scopeKey: evaluation.scopeKey,
      windowKey,
      at: input.at,
    });
  }
  const reserved = await tx.engagement.reserveExposureShown({ id: exposure.id, at: input.at });
  if (!reserved) return { kind: "not_eligible", reason: "exposure_unavailable" };
  await tx.engagement.createDisplay({
    creativeId: creative.id,
    idempotencyKey: input.idempotencyKey,
    exposureId: reserved.id,
    at: input.at,
  });
  await tx.audit.append({
    actorKey: "public:engagement",
    action: "engagement.creative_displayed",
    targetKey: `engagement_creative:${creative.id}`,
    outcome: "success",
    change: {
      creativeId: creative.id,
      placementId: placement.id,
      exposureId: reserved.id,
      placementKind: placement.kind,
      windowKey,
    },
    trace: input.traceId,
    at: input.at,
  });
  await tx.outbox.append({
    aggregateType: "engagement_creative",
    aggregateId: creative.id,
    streamSequence: await tx.outbox.nextStreamSequence("engagement_creative", creative.id),
    eventType: "placement.shown",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { creativeId: creative.id, exposureId: reserved.id },
    availableAt: input.at,
  });
  return {
    kind: "ok",
    response: {
      counted: true,
      reason: null,
      creativeId: creative.id,
      exposureId: reserved.id,
      shown: reserved.shown,
      replayed: false,
    },
  };
}

export async function recordEngagementDismissal(
  tx: UnitOfWorkContext,
  input: {
    readonly creativeId: string;
    readonly context: EngagementVisitorContext;
    readonly subject: string;
    readonly sessionKey: string;
    readonly consentGranted: boolean;
    readonly traceId: string;
    readonly at: number;
  },
): Promise<
  | { readonly kind: "missing" }
  | { readonly kind: "exposure_missing" }
  | { readonly kind: "not_scheduled" }
  | { readonly kind: "ok"; readonly response: EngagementDismissResponse }
> {
  const creative = await tx.engagement.getCreativeForUpdate(input.creativeId);
  if (!creative) return { kind: "missing" };
  const caps = normalizeEngagementCaps(creative.caps);
  const schedule = parseStoredEngagementSchedule(creative.schedule);
  if (!schedule.ok) return { kind: "not_scheduled" };
  const consentGranted = input.consentGranted;
  const persistentAllowed = caps.scope !== "visitor" || consentGranted;
  const scopeKey = persistentAllowed
    ? caps.scope === "visitor"
      ? `visitor:${input.subject}`
      : `session:${input.sessionKey}`
    : `session:${input.sessionKey}`;
  const windowKey = engagementWindowKey(caps, schedule.window.zone, input.at);
  const exposure = await tx.engagement.getExposureForUpdate({
    creativeId: creative.id,
    scopeKey,
    windowKey,
  });
  if (!exposure) return { kind: "exposure_missing" };
  if (exposure.dismissedAt !== null) {
    return {
      kind: "ok",
      response: {
        creativeId: creative.id,
        dismissedAt: exposure.dismissedAt,
        dismissMinutes: caps.dismissMinutes,
      },
    };
  }
  const dismissed = await tx.engagement.dismissExposure({ id: exposure.id, at: input.at });
  if (!dismissed) return { kind: "exposure_missing" };
  await tx.audit.append({
    actorKey: "public:engagement",
    action: "engagement.creative_dismissed",
    targetKey: `engagement_creative:${creative.id}`,
    outcome: "success",
    change: {
      creativeId: creative.id,
      exposureId: dismissed.id,
      dismissedAt: dismissed.dismissedAt,
    },
    trace: input.traceId,
    at: input.at,
  });
  return {
    kind: "ok",
    response: {
      creativeId: creative.id,
      dismissedAt: dismissed.dismissedAt ?? input.at,
      dismissMinutes: caps.dismissMinutes,
    },
  };
}

export async function validateEngagementActionAvailability(
  tx: UnitOfWorkContext,
  action: EngagementAction,
  now: number,
): Promise<
  | { readonly ok: true; readonly url: string | null }
  | { readonly ok: false; readonly reason: string }
> {
  return resolveEngagementAction(tx, action, now);
}

export function validateEngagementAudienceRecord(audience: EngagementAudience): boolean {
  if (audience.utm) {
    for (const [key, values] of Object.entries(audience.utm)) {
      if (!key.startsWith("utm_") || values.length === 0) return false;
    }
  }
  return true;
}
