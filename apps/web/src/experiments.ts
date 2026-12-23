import type {
  Experiment,
  ExperimentConversionResponse,
  ExperimentExposeResponse,
  ExperimentPreviewRequest,
  ExperimentPreviewResponse,
  ExperimentReportResponse,
  ExperimentResolveResponse,
  ExperimentStartRequest,
  ExperimentVariant,
  ExperimentWeight,
} from "@sbp/contracts";
import {
  conversionWithinWindow,
  experimentRateBps,
  experimentWindowActive,
  selectExperimentVariant,
  validateExperimentWeights,
} from "@sbp/core";
import type {
  ExperimentAssignmentRecord,
  ExperimentRecord,
  UnitOfWorkContext,
} from "@sbp/database";

export class ExperimentError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 403 | 404 | 409 = 400) {
    super(message);
    this.name = "ExperimentError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function experimentToContract(record: ExperimentRecord): Experiment {
  return {
    id: record.id,
    name: record.name,
    target: record.target,
    kind: record.kind,
    exclusionGroup: record.exclusionGroup,
    variants: record.variants as unknown as ExperimentVariant[],
    controlKey: record.controlKey,
    weights: record.weights as ExperimentWeight[] | null,
    goal: record.goal,
    state: record.state,
    startAt: record.startAt,
    endAt: record.endAt,
    conversionWindowMs: record.conversionWindowMs,
    outcome: record.outcome,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

function variantByKey(record: ExperimentRecord, key: string): ExperimentVariant | null {
  const variants = record.variants as unknown as ExperimentVariant[];
  return variants.find((variant) => variant.key === key) ?? null;
}

function controlVariant(record: ExperimentRecord): ExperimentVariant {
  const variants = record.variants as unknown as ExperimentVariant[];
  return (
    variants.find((variant) => variant.key === record.controlKey) ??
    variants[0] ?? { key: "control", label: "Control", content: { title: "Default" } }
  );
}

function fallbackVariant(record: ExperimentRecord): ExperimentVariant {
  if (
    record.state === "ended" &&
    record.outcome?.decision === "release_variant" &&
    typeof record.outcome.variantKey === "string"
  ) {
    const released = variantByKey(record, record.outcome.variantKey);
    if (released) return released;
  }
  return controlVariant(record);
}

export async function validateExperimentPublishedContent(
  tx: UnitOfWorkContext,
  record: ExperimentRecord,
  now: number,
): Promise<void> {
  const variants = record.variants as unknown as ExperimentVariant[];
  for (const variant of variants) {
    if (variant.designRevisionId) {
      const revision = await tx.studio.getRevision(variant.designRevisionId);
      if (!revision || revision.status !== "released") {
        throw new ExperimentError(
          "EXPERIMENT_CONTENT_UNPUBLISHED",
          `Variant ${variant.key} references unpublished design revision ${variant.designRevisionId}.`,
          409,
        );
      }
    }
    if (record.kind === "headline") {
      if (!variant.creativeId) {
        throw new ExperimentError(
          "EXPERIMENT_CONTENT_UNPUBLISHED",
          `Headline variant ${variant.key} requires a published creativeId.`,
          409,
        );
      }
      const creative = await tx.engagement.getCreative(variant.creativeId);
      if (!creative || (creative.state !== "active" && creative.state !== "scheduled")) {
        throw new ExperimentError(
          "EXPERIMENT_CONTENT_UNPUBLISHED",
          `Variant ${variant.key} references unpublished creative ${variant.creativeId}.`,
          409,
        );
      }
    } else if (record.kind === "form") {
      if (!variant.formId) {
        throw new ExperimentError(
          "EXPERIMENT_CONTENT_UNPUBLISHED",
          `Form variant ${variant.key} requires a formId.`,
          409,
        );
      }
      const form = await tx.forms.getForm(variant.formId);
      if (!form || form.liveVersionId === null) {
        throw new ExperimentError(
          "EXPERIMENT_CONTENT_UNPUBLISHED",
          `Variant ${variant.key} references unpublished form ${variant.formId}.`,
          409,
        );
      }
    } else if (record.kind === "offer") {
      if (!variant.offerId) {
        throw new ExperimentError(
          "EXPERIMENT_CONTENT_UNPUBLISHED",
          `Offer variant ${variant.key} requires an offerId.`,
          409,
        );
      }
      const offer = await tx.offers.getOffer(variant.offerId);
      if (!offer || offer.archivedAt !== null || now >= offer.ends) {
        throw new ExperimentError(
          "EXPERIMENT_CONTENT_UNPUBLISHED",
          `Variant ${variant.key} references unpublished or expired offer ${variant.offerId}.`,
          409,
        );
      }
    }
  }
}

export async function startExperiment(
  tx: UnitOfWorkContext,
  input: {
    readonly experimentId: string;
    readonly request: ExperimentStartRequest;
    readonly actorKey: string;
    readonly traceId: string;
    readonly now: number;
  },
): Promise<ExperimentRecord> {
  const existing = await tx.experiments.getExperimentForUpdate(input.experimentId);
  if (!existing)
    throw new ExperimentError("EXPERIMENT_NOT_FOUND", "That experiment does not exist.", 404);
  if (existing.state !== "draft") {
    throw new ExperimentError(
      "EXPERIMENT_STATE_CONFLICT",
      "Weights and schedule are frozen once an experiment has started.",
      409,
    );
  }
  const variants = existing.variants as unknown as ExperimentVariant[];
  const validated = validateExperimentWeights(variants, input.request.weights);
  if (!validated.ok) {
    throw new ExperimentError("EXPERIMENT_INVALID_WEIGHTS", validated.message, 400);
  }
  const { start, end } = input.request.window;
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) || end <= start) {
    throw new ExperimentError(
      "EXPERIMENT_INVALID_WINDOW",
      "Experiment window end must be later than start.",
      400,
    );
  }
  if (end <= input.now) {
    throw new ExperimentError(
      "EXPERIMENT_INVALID_WINDOW",
      "Experiment window has already ended.",
      400,
    );
  }
  const conversionWindowMs = input.request.conversionWindowMs ?? 604_800_000;
  if (
    !Number.isInteger(conversionWindowMs) ||
    conversionWindowMs < 1000 ||
    conversionWindowMs > 7_776_000_000
  ) {
    throw new ExperimentError(
      "EXPERIMENT_INVALID_WINDOW",
      "conversionWindowMs must be between 1000 and 7776000000.",
      400,
    );
  }
  await validateExperimentPublishedContent(tx, existing, input.now);
  const started = await tx.experiments.startExperiment({
    id: existing.id,
    weights: validated.weights,
    goal: input.request.goal,
    startAt: start,
    endAt: end,
    conversionWindowMs,
    at: input.now,
  });
  if (!started) throw new Error("Experiment start failed");
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "experiment.started",
    targetKey: `experiment:${started.id}`,
    outcome: "success",
    change: {
      experimentId: started.id,
      goal: started.goal,
      exclusionGroup: started.exclusionGroup,
      startAt: started.startAt,
      endAt: started.endAt,
      conversionWindowMs: started.conversionWindowMs,
      variantCount: variants.length,
    },
    trace: input.traceId,
    at: input.now,
  });
  return started;
}

export async function endExperiment(
  tx: UnitOfWorkContext,
  input: {
    readonly experimentId: string;
    readonly decision: "restore_control" | "release_variant";
    readonly variantKey?: string;
    readonly actorKey: string;
    readonly traceId: string;
    readonly now: number;
  },
): Promise<{ readonly experiment: ExperimentRecord; readonly replayed: boolean }> {
  const existing = await tx.experiments.getExperimentForUpdate(input.experimentId);
  if (!existing)
    throw new ExperimentError("EXPERIMENT_NOT_FOUND", "That experiment does not exist.", 404);
  if (existing.state === "draft") {
    throw new ExperimentError(
      "EXPERIMENT_STATE_CONFLICT",
      "Draft experiments cannot be ended.",
      409,
    );
  }
  if (existing.state === "ended") {
    const same =
      existing.outcome?.decision === input.decision &&
      (existing.outcome?.variantKey ?? undefined) ===
        (input.decision === "release_variant" ? input.variantKey : undefined);
    if (same) return { experiment: existing, replayed: true };
    throw new ExperimentError(
      "EXPERIMENT_STATE_CONFLICT",
      "Experiment already ended with another decision.",
      409,
    );
  }
  if (input.decision === "release_variant") {
    if (!input.variantKey || !variantByKey(existing, input.variantKey)) {
      throw new ExperimentError(
        "EXPERIMENT_INVALID_END",
        "release_variant requires an existing variantKey.",
        400,
      );
    }
  }
  await validateExperimentPublishedContent(tx, existing, input.now);
  const outcome =
    input.decision === "release_variant"
      ? { decision: input.decision, variantKey: input.variantKey }
      : { decision: input.decision };
  const ended = await tx.experiments.endExperiment({ id: existing.id, outcome, at: input.now });
  if (!ended) throw new Error("Experiment end failed");
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "experiment.ended",
    targetKey: `experiment:${ended.id}`,
    outcome: "success",
    change: {
      experimentId: ended.id,
      decision: input.decision,
      ...(input.decision === "release_variant" ? { variantKey: input.variantKey } : {}),
    },
    trace: input.traceId,
    at: input.now,
  });
  return { experiment: ended, replayed: false };
}

function resolveResponse(input: {
  experiment: ExperimentRecord;
  variant: ExperimentVariant;
  assignmentId: string | null;
  assigned: boolean;
  measured: boolean;
  exposed: boolean;
  reason: string | null;
}): ExperimentResolveResponse {
  return {
    experimentId: input.experiment.id,
    target: input.experiment.target,
    variantKey: input.variant.key,
    variant: input.variant,
    assignmentId: input.assignmentId,
    assigned: input.assigned,
    measured: input.measured,
    exposed: input.exposed,
    reason: input.reason,
  };
}

export async function resolveExperiment(
  tx: UnitOfWorkContext,
  input: {
    readonly experimentId: string;
    readonly subjectKey: string;
    readonly consentGranted: boolean;
    readonly traceId: string;
    readonly now: number;
  },
): Promise<ExperimentResolveResponse> {
  const experiment = await tx.experiments.getExperiment(input.experimentId);
  if (!experiment)
    throw new ExperimentError("EXPERIMENT_NOT_FOUND", "That experiment does not exist.", 404);
  const fallback = (reason: string) =>
    resolveResponse({
      experiment,
      variant: fallbackVariant(experiment),
      assignmentId: null,
      assigned: false,
      measured: false,
      exposed: false,
      reason,
    });
  if (experiment.state === "draft") return fallback("experiment_draft");
  if (experiment.state === "ended") return fallback("experiment_ended");
  if (!experimentWindowActive(experiment, input.now)) return fallback("out_of_window");
  if (!input.consentGranted) return fallback("consent_denied");
  if (!experiment.weights || !experiment.goal) {
    return fallback("experiment_not_ready");
  }
  const existing = await tx.experiments.getAssignmentByExperimentSubject(
    experiment.id,
    input.subjectKey,
  );
  if (existing) {
    const variant = variantByKey(experiment, existing.variantKey) ?? controlVariant(experiment);
    return resolveResponse({
      experiment,
      variant,
      assignmentId: existing.id,
      assigned: true,
      measured: true,
      exposed: existing.exposedAt !== null,
      reason: null,
    });
  }
  const variants = experiment.variants as unknown as ExperimentVariant[];
  const chosen = selectExperimentVariant({
    experimentId: experiment.id,
    subjectKey: input.subjectKey,
    variants,
    weights: experiment.weights as ExperimentWeight[],
    controlKey: experiment.controlKey,
  });
  const created = await tx.experiments.createAssignmentIfAbsent({
    experimentId: experiment.id,
    exclusionGroup: experiment.exclusionGroup,
    subjectKey: input.subjectKey,
    variantKey: chosen.key,
    at: input.now,
  });
  if (created.assignment.experimentId !== experiment.id) {
    return fallback("exclusion_group_conflict");
  }
  if (created.created) {
    await tx.audit.append({
      actorKey: "public:experiment",
      action: "experiment.assigned",
      targetKey: `experiment_assignment:${created.assignment.id}`,
      outcome: "success",
      change: {
        experimentId: experiment.id,
        assignmentId: created.assignment.id,
        variantKey: created.assignment.variantKey,
        exclusionGroup: experiment.exclusionGroup,
      },
      trace: input.traceId,
      at: input.now,
    });
  }
  const variant =
    variantByKey(experiment, created.assignment.variantKey) ?? controlVariant(experiment);
  return resolveResponse({
    experiment,
    variant,
    assignmentId: created.assignment.id,
    assigned: true,
    measured: true,
    exposed: created.assignment.exposedAt !== null,
    reason: null,
  });
}

export async function exposeExperimentAssignment(
  tx: UnitOfWorkContext,
  input: {
    readonly experimentId: string;
    readonly subjectKey: string;
    readonly consentGranted: boolean;
    readonly traceId: string;
    readonly now: number;
  },
): Promise<ExperimentExposeResponse> {
  const experiment = await tx.experiments.getExperiment(input.experimentId);
  if (!experiment)
    throw new ExperimentError("EXPERIMENT_NOT_FOUND", "That experiment does not exist.", 404);
  const notCounted = (reason: string): ExperimentExposeResponse => ({
    counted: false,
    reason,
    experimentId: experiment.id,
    assignmentId: null,
    variant: null,
    exposedAt: null,
    replayed: false,
  });
  if (!input.consentGranted) return notCounted("consent_denied");
  if (!experimentWindowActive(experiment, input.now)) return notCounted("experiment_not_running");
  const existing = await tx.experiments.getAssignmentByExperimentSubject(
    experiment.id,
    input.subjectKey,
  );
  if (!existing) {
    throw new ExperimentError(
      "EXPERIMENT_NOT_ASSIGNED",
      "Resolve the experiment before exposing.",
      409,
    );
  }
  const assignment = await tx.experiments.getAssignmentForUpdate(existing.id);
  if (!assignment) {
    throw new ExperimentError(
      "EXPERIMENT_NOT_ASSIGNED",
      "Resolve the experiment before exposing.",
      409,
    );
  }
  if (assignment.exposedAt !== null) {
    return {
      counted: true,
      reason: null,
      experimentId: experiment.id,
      assignmentId: assignment.id,
      variant: assignment.variantKey,
      exposedAt: assignment.exposedAt,
      replayed: true,
    };
  }
  const exposed = await tx.experiments.setAssignmentExposed({
    id: assignment.id,
    exposedAt: input.now,
    at: input.now,
  });
  if (!exposed || exposed.exposedAt === null) throw new Error("Experiment exposure update failed");
  await tx.audit.append({
    actorKey: "public:experiment",
    action: "experiment.exposed",
    targetKey: `experiment_assignment:${exposed.id}`,
    outcome: "success",
    change: {
      experimentId: experiment.id,
      assignmentId: exposed.id,
      variantKey: exposed.variantKey,
      exposedAt: exposed.exposedAt,
    },
    trace: input.traceId,
    at: input.now,
  });
  await tx.outbox.append({
    aggregateType: "experiment_assignment",
    aggregateId: exposed.id,
    streamSequence: await tx.outbox.nextStreamSequence("experiment_assignment", exposed.id),
    eventType: "experiment.exposed",
    eventVersion: 1,
    occurredAt: input.now,
    trace: input.traceId,
    payload: { assignmentId: exposed.id, variant: exposed.variantKey },
    availableAt: input.now,
  });
  return {
    counted: true,
    reason: null,
    experimentId: experiment.id,
    assignmentId: exposed.id,
    variant: exposed.variantKey,
    exposedAt: exposed.exposedAt,
    replayed: false,
  };
}

export async function convertExperimentAssignment(
  tx: UnitOfWorkContext,
  input: {
    readonly experimentId: string;
    readonly subjectKey: string;
    readonly consentGranted: boolean;
    readonly factKey: string;
    readonly traceId: string;
    readonly now: number;
  },
): Promise<ExperimentConversionResponse> {
  const experiment = await tx.experiments.getExperiment(input.experimentId);
  if (!experiment)
    throw new ExperimentError("EXPERIMENT_NOT_FOUND", "That experiment does not exist.", 404);
  const notCounted = (reason: string): ExperimentConversionResponse => ({
    counted: false,
    reason,
    experimentId: experiment.id,
    assignmentId: null,
    conversionId: null,
    goal: null,
    factKey: null,
    occurredAt: null,
    replayed: false,
  });
  if (!input.consentGranted) return notCounted("consent_denied");
  const existing = await tx.experiments.getAssignmentByExperimentSubject(
    experiment.id,
    input.subjectKey,
  );
  if (!existing) {
    throw new ExperimentError(
      "EXPERIMENT_NOT_ASSIGNED",
      "Resolve the experiment before converting.",
      409,
    );
  }
  const assignment = await tx.experiments.getAssignmentForUpdate(existing.id);
  if (!assignment) {
    throw new ExperimentError(
      "EXPERIMENT_NOT_ASSIGNED",
      "Resolve the experiment before converting.",
      409,
    );
  }
  const windowCheck = conversionWithinWindow({
    exposedAt: assignment.exposedAt,
    conversionWindowMs: experiment.conversionWindowMs,
    now: input.now,
  });
  if (!windowCheck.ok) {
    if (windowCheck.reason === "not_exposed") {
      throw new ExperimentError(
        "EXPERIMENT_NOT_EXPOSED",
        "The variant has not been exposed yet.",
        409,
      );
    }
    throw new ExperimentError(
      "EXPERIMENT_CONVERSION_WINDOW_EXPIRED",
      "The conversion window after exposure has elapsed.",
      409,
    );
  }
  if (!experiment.goal) {
    throw new ExperimentError(
      "EXPERIMENT_STATE_CONFLICT",
      "Experiment has no predefined goal.",
      409,
    );
  }
  const existingConversion = await tx.experiments.getConversionByAssignmentGoal(
    assignment.id,
    experiment.goal,
  );
  if (existingConversion) {
    return {
      counted: true,
      reason: null,
      experimentId: experiment.id,
      assignmentId: assignment.id,
      conversionId: existingConversion.id,
      goal: existingConversion.goal,
      factKey: existingConversion.factKey,
      occurredAt: existingConversion.occurredAt,
      replayed: true,
    };
  }
  const conversion = await tx.experiments.createConversion({
    assignmentId: assignment.id,
    experimentId: experiment.id,
    goal: experiment.goal,
    factKey: input.factKey,
    occurredAt: input.now,
    at: input.now,
  });
  await tx.audit.append({
    actorKey: "public:experiment",
    action: "experiment.converted",
    targetKey: `experiment_conversion:${conversion.id}`,
    outcome: "success",
    change: {
      experimentId: experiment.id,
      assignmentId: assignment.id,
      conversionId: conversion.id,
      goal: conversion.goal,
      variantKey: assignment.variantKey,
    },
    trace: input.traceId,
    at: input.now,
  });
  return {
    counted: true,
    reason: null,
    experimentId: experiment.id,
    assignmentId: assignment.id,
    conversionId: conversion.id,
    goal: conversion.goal,
    factKey: conversion.factKey,
    occurredAt: conversion.occurredAt,
    replayed: false,
  };
}

export function buildExperimentPreview(
  experiment: ExperimentRecord,
  request: ExperimentPreviewRequest,
): ExperimentPreviewResponse {
  const weights = new Map((experiment.weights ?? []).map((entry) => [entry.key, entry.weightBps]));
  const variants = experiment.variants as unknown as ExperimentVariant[];
  return {
    experimentId: experiment.id,
    name: experiment.name,
    target: experiment.target,
    kind: experiment.kind,
    exclusionGroup: experiment.exclusionGroup,
    controlKey: experiment.controlKey,
    state: experiment.state,
    device: request.device,
    weightsFrozen: experiment.weights !== null,
    variants: variants.map((variant) => ({
      ...variant,
      weightBps: weights.get(variant.key) ?? null,
    })),
  };
}

export async function buildExperimentReport(
  tx: UnitOfWorkContext,
  experiment: ExperimentRecord,
): Promise<ExperimentReportResponse> {
  const assignments = await tx.experiments.listAssignments(experiment.id);
  const conversions = await tx.experiments.listConversions(experiment.id);
  const convertedAssignments = new Set(conversions.map((entry) => entry.assignmentId));
  const weights = new Map((experiment.weights ?? []).map((entry) => [entry.key, entry.weightBps]));
  const variants = experiment.variants as unknown as ExperimentVariant[];
  const perVariant = variants.map((variant) => {
    const variantAssignments = assignments.filter((entry) => entry.variantKey === variant.key);
    const assigned = variantAssignments.length;
    const exposed = variantAssignments.filter((entry) => entry.exposedAt !== null).length;
    const converted = variantAssignments.filter((entry) =>
      convertedAssignments.has(entry.id),
    ).length;
    return {
      key: variant.key,
      label: variant.label,
      weightBps: weights.get(variant.key) ?? 0,
      assigned,
      exposed,
      converted,
      exposureRateBps: experimentRateBps(exposed, assigned),
      conversionRateBps: experimentRateBps(converted, exposed),
      insufficientData: exposed < 30,
    };
  });
  const exposedTotal = assignments.filter((entry) => entry.exposedAt !== null).length;
  const convertedTotal = assignments.filter((entry) => convertedAssignments.has(entry.id)).length;
  return {
    experimentId: experiment.id,
    name: experiment.name,
    state: experiment.state,
    goal: experiment.goal,
    exclusionGroup: experiment.exclusionGroup,
    minSample: 30,
    weightsFrozen: experiment.weights !== null,
    window: {
      start: experiment.startAt,
      end: experiment.endAt,
      conversionWindowMs: experiment.conversionWindowMs,
    },
    totals: {
      assigned: assignments.length,
      exposed: exposedTotal,
      converted: convertedTotal,
    },
    variants: perVariant,
  };
}
