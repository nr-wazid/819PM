import type {
  FunnelFactResponse,
  FunnelJourney,
  FunnelReportResponse,
  FunnelStep,
  FunnelVersion,
} from "@sbp/contracts";
import {
  type FunnelStep as CoreFunnelStep,
  evaluateFunnelProgress,
  type FunnelDefinition,
  funnelRateBps,
  normalizeFunnelCorrelation,
  normalizeSitePath,
  validateFunnelDefinition,
} from "@sbp/core";
import type {
  FunnelJourneyRecord,
  FunnelStepFactRecord,
  FunnelVersionRecord,
  UnitOfWorkContext,
} from "@sbp/database";

export class FunnelError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 403 | 404 | 409 = 400) {
    super(message);
    this.name = "FunnelError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function funnelVersionToContract(record: FunnelVersionRecord): FunnelVersion {
  return {
    id: record.id,
    key: record.key,
    version: record.version,
    steps: record.steps as unknown as FunnelStep[],
    goal: record.goal,
    inactivityMin: record.inactivityMin,
    createdAt: record.createdAt,
  };
}
export function funnelJourneyToContract(record: FunnelJourneyRecord): FunnelJourney {
  return {
    id: record.id,
    versionId: record.versionId,
    correlation: record.correlation,
    state: record.state,
    lastAt: record.lastAt,
    completedAt: record.completedAt,
    abandonedAt: record.abandonedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}
export function funnelFactToContract(record: FunnelStepFactRecord) {
  return {
    id: record.id,
    stepKey: record.stepKey,
    sourceKey: record.sourceKey,
    kind: record.kind,
    entityId: record.entityId,
    occurredAt: record.occurredAt,
    createdAt: record.createdAt,
  };
}

export function parseStoredFunnelDefinition(record: FunnelVersionRecord): FunnelDefinition {
  const validated = validateFunnelDefinition({
    steps: record.steps as unknown as FunnelStep[],
    goal: record.goal,
    inactivityMin: record.inactivityMin,
  });
  if (!validated.ok) {
    throw new Error(`Stored funnel definition is invalid: ${validated.errors.join("; ")}`);
  }
  return validated.definition;
}

interface VerifiedFact {
  readonly entityId: string;
  readonly occurredAt: number;
}

async function verifyFunnelFact(
  tx: UnitOfWorkContext,
  input: {
    readonly step: CoreFunnelStep;
    readonly correlation: string;
    readonly submissionId?: string;
    readonly bookingId?: string;
    readonly path?: string;
  },
): Promise<
  | { readonly ok: true; readonly fact: VerifiedFact }
  | { readonly ok: false; readonly message: string }
> {
  const step = input.step;
  if (step.kind === "page") {
    if (!input.path) return { ok: false, message: "A page fact requires path." };
    const normalized = normalizeSitePath(input.path);
    if (normalized === null || normalized !== step.source) {
      return { ok: false, message: "That page path does not match this funnel step." };
    }
    return { ok: true, fact: { entityId: step.source, occurredAt: 0 } };
  }
  if (step.kind === "form_submission") {
    if (!input.submissionId) {
      return { ok: false, message: "A form_submission fact requires submissionId." };
    }
    const submission = await tx.forms.getFormSubmission(input.submissionId);
    if (!submission) return { ok: false, message: "That form submission does not exist." };
    if (submission.status !== "processed") {
      return { ok: false, message: "That form submission is not processed." };
    }
    const form = await tx.forms.getForm(submission.formId);
    if (!form || form.key !== step.source) {
      return { ok: false, message: "That form submission belongs to another form." };
    }
    const attributionCorrelation = submission.attribution.correlation;
    if (
      typeof attributionCorrelation !== "string" ||
      attributionCorrelation !== input.correlation
    ) {
      return { ok: false, message: "That form submission is not linked to this correlation." };
    }
    return { ok: true, fact: { entityId: submission.id, occurredAt: submission.createdAt } };
  }
  if (!input.bookingId) {
    return { ok: false, message: `A ${step.kind} fact requires bookingId.` };
  }
  const booking = await tx.booking.getBooking(input.bookingId);
  if (!booking) return { ok: false, message: "That booking does not exist." };
  if (step.source !== "*" && booking.serviceId !== step.source) {
    return { ok: false, message: "That booking belongs to another service." };
  }
  if (booking.status !== "confirmed" && booking.status !== "completed") {
    return { ok: false, message: "That booking is not confirmed." };
  }
  const policyCorrelation = booking.policy.correlation;
  if (typeof policyCorrelation !== "string" || policyCorrelation !== input.correlation) {
    return { ok: false, message: "That booking is not linked to this correlation." };
  }
  if (step.kind === "confirmation") {
    return { ok: true, fact: { entityId: booking.id, occurredAt: booking.createdAt } };
  }
  return { ok: true, fact: { entityId: booking.id, occurredAt: booking.createdAt } };
}

export type FunnelFactOutcome =
  | {
      readonly kind: "ok";
      readonly response: FunnelFactResponse;
      readonly httpStatus: 200 | 201;
    }
  | { readonly kind: "invalid"; readonly message: string };

export async function ingestFunnelFact(
  tx: UnitOfWorkContext,
  input: {
    readonly key: string;
    readonly correlationRaw: string;
    readonly stepKey: string;
    readonly sourceKeyRaw: string;
    readonly path?: string;
    readonly submissionId?: string;
    readonly bookingId?: string;
    readonly traceId: string;
    readonly now: number;
  },
): Promise<FunnelFactOutcome> {
  const correlation = normalizeFunnelCorrelation(input.correlationRaw);
  if (correlation === null) {
    throw new FunnelError(
      "FUNNEL_FACT_INVALID",
      "correlation must be 8-120 characters using letters, digits, dots, underscores, colons or hyphens.",
      400,
    );
  }
  const sourceKey = input.sourceKeyRaw.trim();
  if (sourceKey.length === 0 || sourceKey.length > 200) {
    throw new FunnelError("FUNNEL_FACT_INVALID", "sourceKey must be 1-200 characters.", 400);
  }
  const existingJourney = await tx.funnels.getJourneyByKeyCorrelation(input.key, correlation);
  let version: FunnelVersionRecord | null;
  if (existingJourney) {
    version = await tx.funnels.getVersion(existingJourney.versionId);
  } else {
    version = await tx.funnels.getLatestVersion(input.key);
  }
  if (!version) {
    throw new FunnelError("FUNNEL_NOT_FOUND", "That funnel does not exist.", 404);
  }
  const definition = parseStoredFunnelDefinition(version);
  const step = definition.steps.find((entry) => entry.key === input.stepKey);
  if (!step) {
    throw new FunnelError("FUNNEL_STEP_NOT_FOUND", "That funnel step does not exist.", 404);
  }
  const verified = await verifyFunnelFact(tx, {
    step,
    correlation,
    ...(input.submissionId ? { submissionId: input.submissionId } : {}),
    ...(input.bookingId ? { bookingId: input.bookingId } : {}),
    ...(input.path ? { path: input.path } : {}),
  });
  if (!verified.ok) return { kind: "invalid", message: verified.message };
  const occurredAt = step.kind === "page" ? input.now : verified.fact.occurredAt;
  let journey = await tx.funnels.getJourneyByVersionCorrelation(version.id, correlation);
  if (!journey) {
    await tx.funnels.createJourney({ versionId: version.id, correlation, at: input.now });
    journey = await tx.funnels.getJourneyByVersionCorrelation(version.id, correlation);
    if (!journey) throw new Error("Funnel journey create failed");
  }
  const lockedJourney = await tx.funnels.getJourneyForUpdate(journey.id);
  if (!lockedJourney) throw new Error("Funnel journey disappeared");
  const existingFact = await tx.funnels.getStepFactBySourceKey(lockedJourney.id, sourceKey);
  if (existingFact) {
    if (existingFact.stepKey !== step.key || existingFact.entityId !== verified.fact.entityId) {
      return {
        kind: "invalid",
        message: "That sourceKey was already recorded for another step or entity.",
      };
    }
    return {
      kind: "ok",
      httpStatus: 200,
      response: {
        journey: funnelJourneyToContract(lockedJourney),
        fact: funnelFactToContract(existingFact),
        state: lockedJourney.state,
        completed: lockedJourney.state === "completed",
        replayed: true,
      },
    };
  }
  const fact = await tx.funnels.createStepFact({
    journeyId: lockedJourney.id,
    stepKey: step.key,
    sourceKey,
    kind: step.kind,
    entityId: verified.fact.entityId,
    occurredAt,
    at: input.now,
  });
  const facts = await tx.funnels.listStepFacts(lockedJourney.id);
  const reached = new Set(facts.map((entry) => entry.stepKey));
  const progress = evaluateFunnelProgress(definition, reached);
  const nextState = progress.completed
    ? "completed"
    : lockedJourney.state === "abandoned"
      ? "active"
      : lockedJourney.state;
  const newLastAt = Math.max(lockedJourney.lastAt, input.now);
  const completedAt = nextState === "completed" ? (lockedJourney.completedAt ?? input.now) : null;
  const abandonedAt = null;
  const updated = await tx.funnels.updateJourney({
    id: lockedJourney.id,
    state: nextState,
    lastAt: newLastAt,
    completedAt,
    abandonedAt,
    at: input.now,
  });
  if (!updated) throw new Error("Funnel journey update failed");
  if (nextState === "active") {
    const dueAt = newLastAt + version.inactivityMin * 60_000;
    await tx.jobs.enqueue({
      kind: "funnel.abandonment",
      dedupeKey: `funnel.abandonment:${updated.id}:${newLastAt}`,
      dueAt,
      payload: { journeyId: updated.id, versionId: version.id },
      trace: input.traceId,
      now: input.now,
    });
  }
  await tx.audit.append({
    actorKey: "public:funnel",
    action: "funnel.fact_recorded",
    targetKey: `funnel_journey:${updated.id}`,
    outcome: "success",
    change: {
      key: version.key,
      versionId: version.id,
      journeyId: updated.id,
      factId: fact.id,
      stepKey: step.key,
      kind: step.kind,
      state: updated.state,
      completed: progress.completed,
    },
    trace: input.traceId,
    at: input.now,
  });
  return {
    kind: "ok",
    httpStatus: 201,
    response: {
      journey: funnelJourneyToContract(updated),
      fact: funnelFactToContract(fact),
      state: updated.state,
      completed: progress.completed,
      replayed: false,
    },
  };
}

export async function buildFunnelReport(
  tx: UnitOfWorkContext,
  input: {
    readonly key: string;
    readonly versionId?: string;
    readonly from: number;
    readonly to: number;
    readonly now: number;
  },
): Promise<FunnelReportResponse> {
  let version: FunnelVersionRecord | null;
  if (input.versionId) {
    version = await tx.funnels.getVersion(input.versionId);
    if (version && version.key !== input.key) version = null;
  } else {
    version = await tx.funnels.getLatestVersion(input.key);
  }
  if (!version)
    throw new FunnelError("FUNNEL_NOT_FOUND", "That funnel version does not exist.", 404);
  if (
    !Number.isInteger(input.from) ||
    input.from < 0 ||
    !Number.isInteger(input.to) ||
    input.to <= input.from
  ) {
    throw new FunnelError(
      "FUNNEL_FACT_INVALID",
      "from and to must define a positive integer window.",
      400,
    );
  }
  const definition = parseStoredFunnelDefinition(version);
  const allJourneys = await tx.funnels.listJourneys(version.id);
  const journeys = allJourneys.filter(
    (journey) => journey.createdAt >= input.from && journey.createdAt < input.to,
  );
  const denominator = journeys.length;
  const completed = journeys.filter((journey) => journey.state === "completed").length;
  const abandoned = journeys.filter((journey) => journey.state === "abandoned").length;
  const active = journeys.filter((journey) => journey.state === "active").length;
  const reachedCounts = new Map<string, number>();
  let totalFacts = 0;
  let pageFacts = 0;
  let verifiedEntityFacts = 0;
  for (const journey of journeys) {
    const facts = await tx.funnels.listStepFacts(journey.id);
    totalFacts += facts.length;
    const reached = new Set<string>();
    for (const fact of facts) {
      reached.add(fact.stepKey);
      if (fact.kind === "page") pageFacts += 1;
      else verifiedEntityFacts += 1;
    }
    for (const key of reached) reachedCounts.set(key, (reachedCounts.get(key) ?? 0) + 1);
  }
  let previousReached = denominator;
  const steps = definition.steps.map((step, index) => {
    const reached = reachedCounts.get(step.key) ?? 0;
    const dropOff = step.optional ? 0 : Math.max(0, previousReached - reached);
    if (!step.optional) previousReached = reached;
    return {
      stepKey: step.key,
      label: step.label,
      kind: step.kind,
      source: step.source,
      optional: step.optional,
      reached,
      dropOff,
      conversionBps: funnelRateBps(reached, denominator),
      index,
    };
  });
  return {
    key: version.key,
    versionId: version.id,
    version: version.version,
    window: { from: input.from, to: input.to },
    denominator,
    completed,
    abandoned,
    active,
    completionBps: funnelRateBps(completed, denominator),
    steps: steps.map(({ index: _index, ...step }) => step),
    privacy: {
      journeys: denominator,
      correlatedJourneys: journeys.length,
      pageFacts,
      verifiedEntityFacts,
      totalFacts,
    },
  };
}
