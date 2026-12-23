import {
  type AssessmentResult,
  type Instrument,
  type InteractiveEvaluationResponse,
  type InteractiveRoundingMode,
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
    currency: result.currency,
    precision: result.precision,
    rounding: result.rounding,
    scoreDisplay: result.scoreDisplay,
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
    currency: record.currency,
    precision: record.precision,
    rounding: (record.rounding as InteractiveRoundingMode | null) ?? null,
    scoreDisplay:
      record.scoreFormatted === null
        ? null
        : record.currency !== null && record.score !== null
          ? `${record.currency} ${(Number(record.score) / 100).toFixed(2)}`
          : record.scoreFormatted,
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
    currency: input.result.currency,
    rounding: input.result.rounding,
    precision: input.result.precision,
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

function roundReportNumber(value: number, precision: number): number {
  return Number(value.toFixed(Math.min(Math.max(precision, 0), 6)));
}

export async function buildInstrumentReport(
  tx: UnitOfWorkContext,
  instrumentRecord: InstrumentRecord,
) {
  const instrument = instrumentToContract(instrumentRecord);
  const results = await tx.interactive.listAssessmentResultsForInstrument(instrument.id);
  const reasonDefinitions = instrument.rules.reasons ?? [];
  const precision = instrument.rules.precision;
  const items = reasonDefinitions.map((definition) => {
    const expression = definition.expression;
    const expressionUnit =
      expression.op === "input"
        ? instrument.rules.inputs.find((entry) => entry.key === expression.key)?.unit
        : undefined;
    const values: number[] = [];
    for (const result of results) {
      const reason = (result.reasons as unknown as AssessmentResult["reasons"]).find(
        (entry) => entry.key === definition.key,
      );
      if (reason && typeof reason.value === "number" && Number.isFinite(reason.value)) {
        values.push(reason.value);
      }
    }
    const validCount = values.length;
    const sum = validCount > 0 ? values.reduce((total, value) => total + value, 0) : null;
    return {
      key: definition.key,
      label: definition.label,
      validCount,
      sum,
      average:
        sum !== null && validCount > 0 ? roundReportNumber(sum / validCount, precision) : null,
      min: validCount > 0 ? Math.min(...values) : null,
      max: validCount > 0 ? Math.max(...values) : null,
      unit: expressionUnit ?? "score",
    };
  });
  const survey = instrument.outputs.survey;
  let satisfaction: {
    key: string;
    label: string;
    validCount: number;
    average: number | null;
    percentage: number | null;
    scaleMin: number;
    scaleMax: number;
  } | null = null;
  if (survey?.satisfaction) {
    const config = survey.satisfaction;
    const item = items.find((entry) => entry.key === config.key);
    satisfaction = {
      key: config.key,
      label: config.label ?? item?.label ?? config.key,
      validCount: item?.validCount ?? 0,
      average: item?.average ?? null,
      percentage:
        item?.average !== null && item?.average !== undefined
          ? roundReportNumber((item.average / config.scaleMax) * 100, 1)
          : null,
      scaleMin: config.scaleMin,
      scaleMax: config.scaleMax,
    };
  }
  let recommendation: {
    key: string;
    label: string;
    validCount: number;
    average: number | null;
    nps: number | null;
    promoters: number;
    passives: number;
    detractors: number;
    scaleMin: number;
    scaleMax: number;
  } | null = null;
  if (survey?.recommendation) {
    const config = survey.recommendation;
    const item = items.find((entry) => entry.key === config.key);
    const values: number[] = [];
    for (const result of results) {
      const reason = (result.reasons as unknown as AssessmentResult["reasons"]).find(
        (entry) => entry.key === config.key,
      );
      if (reason && typeof reason.value === "number" && Number.isFinite(reason.value)) {
        values.push(reason.value);
      }
    }
    const range = config.scaleMax - config.scaleMin;
    const promoterThreshold = config.scaleMin + range * 0.9;
    const passiveThreshold = config.scaleMin + range * 0.7;
    let promoters = 0;
    let passives = 0;
    let detractors = 0;
    for (const value of values) {
      if (value >= promoterThreshold) promoters += 1;
      else if (value >= passiveThreshold) passives += 1;
      else detractors += 1;
    }
    const validCount = values.length;
    recommendation = {
      key: config.key,
      label: config.label ?? item?.label ?? config.key,
      validCount,
      average: item?.average ?? null,
      nps: validCount > 0 ? Math.round(((promoters - detractors) / validCount) * 100) : null,
      promoters,
      passives,
      detractors,
      scaleMin: config.scaleMin,
      scaleMax: config.scaleMax,
    };
  }
  return {
    instrumentId: instrument.id,
    instrumentKey: instrument.key,
    instrumentVersion: instrument.version,
    kind: instrument.kind,
    responseCount: results.length,
    items,
    satisfaction,
    recommendation,
  };
}

export async function findActiveInstrument(
  tx: UnitOfWorkContext,
  formVersionId: string,
): Promise<InstrumentRecord | null> {
  const instruments = await tx.interactive.listInstrumentsByFormVersion(formVersionId);
  return instruments[0] ?? null;
}
