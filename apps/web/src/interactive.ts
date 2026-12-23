import {
  type AssessmentResult,
  type Instrument,
  type InteractiveEvaluationResponse,
  type InteractiveUnit,
  interactiveEvaluationResponseSchema,
  interactiveOutputsSchema,
  interactiveRulesSchema,
} from "@sbp/contracts";
import {
  approvedAssessmentSummary,
  evaluateInteractiveInstrument,
  type InteractiveEvaluationResult,
  type InteractiveFormField,
  type InteractiveOutputsDefinition,
  type InteractiveRulesDefinition,
  type InteractiveValidationResult,
  newId,
  validateInteractiveInstrument,
} from "@sbp/core";
import type {
  AssessmentResultRecord,
  FormVersionRecord,
  InstrumentRecord,
  UnitOfWorkContext,
} from "@sbp/database";

export class InteractiveError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 404 | 409) {
    super(message);
    this.name = "InteractiveError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function instrumentToContract(record: InstrumentRecord): Instrument {
  return {
    id: record.id,
    key: record.key,
    version: record.version,
    name: record.name,
    kind: record.kind,
    formVersionId: record.formVersionId,
    rules: interactiveRulesSchema.parse(record.rules),
    outputs: interactiveOutputsSchema.parse(record.outputs),
    scale: record.scale,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

function formFieldsOf(version: FormVersionRecord): readonly InteractiveFormField[] {
  return version.fields as unknown as readonly InteractiveFormField[];
}

export function validateInstrumentRules(input: {
  readonly formVersion: FormVersionRecord;
  readonly rules: InteractiveRulesDefinition;
  readonly outputs: InteractiveOutputsDefinition;
}): InteractiveValidationResult {
  return validateInteractiveInstrument({
    formFields: formFieldsOf(input.formVersion),
    rules: input.rules,
    outputs: input.outputs,
  });
}

export type RecordEvaluation =
  | { readonly ok: true; readonly result: InteractiveEvaluationResult }
  | {
      readonly ok: false;
      readonly message: string;
      readonly errors: readonly { readonly fieldKey?: string; readonly message: string }[];
    };

export function evaluateInstrumentRecord(input: {
  readonly record: InstrumentRecord;
  readonly formVersion: FormVersionRecord;
  readonly answers: Readonly<Record<string, unknown>>;
}): RecordEvaluation {
  const rules = interactiveRulesSchema.parse(input.record.rules) as InteractiveRulesDefinition;
  const outputs = interactiveOutputsSchema.parse(
    input.record.outputs,
  ) as InteractiveOutputsDefinition;
  return evaluateInteractiveInstrument({
    formFields: formFieldsOf(input.formVersion),
    rules,
    outputs,
    answers: input.answers,
  });
}

export function evaluationToContract(
  record: InstrumentRecord,
  result: InteractiveEvaluationResult,
): InteractiveEvaluationResponse {
  return interactiveEvaluationResponseSchema.parse({
    instrumentKey: record.key,
    instrumentVersion: record.version,
    band: result.band,
    score: result.score,
    scoreFormatted: result.scoreFormatted,
    scoreUnit: result.scoreUnit as InteractiveUnit,
    scale: record.scale,
    reasons: result.reasons,
    assumptions: result.assumptions,
    nextStep: result.nextStep,
    indicative: result.indicative,
    routeToHuman: result.routeToHuman,
  });
}

export function assessmentResultToContract(
  record: AssessmentResultRecord,
  instrument: InstrumentRecord,
): AssessmentResult {
  return {
    id: record.id,
    instrumentId: record.instrumentId,
    instrumentKey: instrument.key,
    instrumentVersion: instrument.version,
    submissionId: record.submissionId,
    bandKey: record.band,
    bandLabel: record.bandLabel,
    bandSummary: record.bandSummary,
    score: record.score !== null ? Number(record.score) : null,
    scoreFormatted: record.scoreFormatted,
    reasons: record.reasons as unknown as AssessmentResult["reasons"],
    assumptions: [...record.assumptions],
    nextStep: record.nextStep,
    indicative: record.indicative,
    routeToHuman: record.routeToHuman,
    createdAt: record.createdAt,
  };
}

export async function recordAssessmentResult(
  tx: UnitOfWorkContext,
  input: {
    readonly instrument: InstrumentRecord;
    readonly result: InteractiveEvaluationResult;
    readonly submissionId: string;
    readonly contactId: string | null;
    readonly actorKey: string;
    readonly traceId: string;
    readonly at: number;
  },
): Promise<AssessmentResult> {
  const instrument = instrumentToContract(input.instrument);
  const resultId = newId();
  const reasons = input.result.reasons.map((reason) => ({ ...reason }));
  const record = await tx.interactive.createAssessmentResult({
    id: resultId,
    instrumentId: input.instrument.id,
    submissionId: input.submissionId,
    band: input.result.band.key,
    bandLabel: input.result.band.label,
    bandSummary: input.result.band.summary,
    score: input.result.scoreFormatted,
    scoreFormatted: input.result.scoreFormatted,
    reasons,
    assumptions: [...input.result.assumptions],
    nextStep: input.result.nextStep,
    indicative: input.result.indicative,
    routeToHuman: input.result.routeToHuman,
    at: input.at,
  });
  const summaryFields = instrument.outputs.m16SummaryFields ?? ["band", "score"];
  let crmActivityId: string | null = null;
  if (input.contactId !== null) {
    const summary = approvedAssessmentSummary({
      result: input.result,
      resultId,
      instrumentKey: instrument.key,
      instrumentVersion: instrument.version,
      summaryFields,
    });
    const activity = await tx.crm.createActivityIfAbsent({
      contactId: input.contactId,
      sourceKey: `assessment:${resultId}`,
      kind: "assessment_result",
      at: input.at,
      summary,
      createdAt: input.at,
    });
    crmActivityId = activity.activity.id;
  }
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "assessment.saved",
    targetKey: `assessment_result:${resultId}`,
    outcome: "success",
    change: {
      resultId,
      instrumentId: instrument.id,
      instrumentKey: instrument.key,
      instrumentVersion: instrument.version,
      submissionId: input.submissionId,
      band: input.result.band.key,
      score: input.result.score,
      indicative: input.result.indicative,
      routeToHuman: input.result.routeToHuman,
      reasonCount: reasons.length,
      contactId: input.contactId,
      crmActivityId,
      approvedSummaryFields: summaryFields,
    },
    trace: input.traceId,
    at: input.at,
  });
  const streamSequence = await tx.outbox.nextStreamSequence("assessment_result", resultId);
  await tx.outbox.append({
    aggregateType: "assessment_result",
    aggregateId: resultId,
    streamSequence,
    eventType: "assessment.saved",
    eventVersion: 1,
    occurredAt: input.at,
    trace: input.traceId,
    payload: { resultId, submissionId: input.submissionId },
    availableAt: input.at,
  });
  return assessmentResultToContract(record, input.instrument);
}

export async function findActiveInstrument(
  tx: UnitOfWorkContext,
  formVersionId: string,
): Promise<InstrumentRecord | null> {
  const instruments = await tx.interactive.listInstrumentsByFormVersion(formVersionId);
  return instruments[0] ?? null;
}
