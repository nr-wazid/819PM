import {
  type AssessmentResult,
  type Form,
  type FormAction,
  type FormField,
  type FormSubmissionRequest,
  type FormVersion,
  formActionSchema,
  formSubmissionReceiptSchema,
  formVersionSchema,
} from "@sbp/contracts";
import type { InteractiveEvaluationResult } from "@sbp/core";
import {
  type FormConditions,
  type FormDefinition,
  type FormFieldDefinition,
  newId,
  normalizeCrmChannelValue,
  sha256HexBytes,
  validateFormAnswers,
  validateFormDefinition,
} from "@sbp/core";
import type {
  FormRecord,
  FormSubmissionRecord,
  FormVersionRecord,
  InstrumentRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { processCrmIntake } from "./crm";
import {
  evaluateInstrumentRecord,
  findActiveInstrument,
  instrumentToContract,
  recordAssessmentResult,
} from "./interactive";

export class FormSubmissionError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 404 | 409 | 429;
  constructor(code: string, message: string, httpStatus: 400 | 404 | 409 | 429) {
    super(message);
    this.name = "FormSubmissionError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function formToContract(form: FormRecord): Form {
  return {
    id: form.id,
    key: form.key,
    liveVersionId: form.liveVersionId,
    createdAt: form.createdAt,
    updatedAt: form.updatedAt,
    revision: form.revision,
  };
}

export function formVersionToContract(version: FormVersionRecord): FormVersion {
  return formVersionSchema.parse({
    id: version.id,
    formId: version.formId,
    number: version.number,
    fields: version.fields,
    steps: version.steps,
    conditions: version.conditions,
    actions: version.actions,
    createdAt: version.createdAt,
    publishedAt: version.publishedAt,
  });
}

export function validateFormPayload(input: {
  fields: readonly Record<string, unknown>[];
  steps: readonly Record<string, unknown>[];
  conditions?: Record<string, unknown>;
  actions?: readonly Record<string, unknown>[];
}): { definition: FormDefinition } | { errors: string[] } {
  const validated = validateFormDefinition({
    fields: input.fields as unknown as FormFieldDefinition[],
    steps: input.steps as unknown as FormDefinition["steps"],
    conditions: (input.conditions ?? {}) as unknown as FormConditions,
    actions: input.actions as unknown as FormDefinition["actions"],
  });
  if (!validated.ok) {
    return {
      errors: validated.issues.map((issue) => `${issue.path}: ${issue.message}`).slice(0, 10),
    };
  }
  return { definition: validated.definition };
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

export function formRequestHash(input: {
  formKey: string;
  versionId: string;
  answers: Record<string, unknown>;
  consents?: readonly { purpose: string; channel: string; granted: boolean }[];
}): string {
  return sha256HexBytes(
    Buffer.from(
      canonicalJson({
        formKey: input.formKey,
        versionId: input.versionId,
        answers: input.answers,
        consents: input.consents ?? [],
      }),
      "utf8",
    ),
  );
}

function safeUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return `${url.origin}${url.pathname}`;
  } catch {
    return undefined;
  }
}

function deriveChannels(fields: readonly FormField[], answers: Record<string, unknown>) {
  const displayField =
    fields.find((field) => field.type === "short_text" && /name/i.test(field.key)) ??
    fields.find((field) => field.type === "short_text");
  const rawDisplay = displayField ? answers[displayField.id] : undefined;
  const display =
    typeof rawDisplay === "string" && rawDisplay.trim().length > 0
      ? rawDisplay.trim().slice(0, 200)
      : "Form submission";
  const channels: Array<{ kind: "email" | "phone"; value: string }> = [];
  let subjectKey: string | null = null;
  for (const field of fields) {
    if (field.type !== "email" && field.type !== "phone") continue;
    const raw = answers[field.id];
    if (typeof raw !== "string") continue;
    const normalized = normalizeCrmChannelValue(field.type, raw);
    if (normalized === null) continue;
    channels.push({ kind: field.type, value: raw });
    if (subjectKey === null) subjectKey = `${field.type}:${normalized}`;
  }
  return { display, channels, subjectKey };
}

export function executeFormActions(input: {
  readonly tx: UnitOfWorkContext;
  readonly form: FormRecord;
  readonly version: FormVersion;
  readonly submissionId: string;
  readonly subjectKey: string;
  readonly cleanAnswers: Record<string, unknown>;
  readonly consents: readonly { purpose: string; channel: string; granted: boolean }[];
  readonly actorKey: string;
  readonly traceId: string;
  readonly at: number;
}): Promise<{
  identityStatus: string;
  contactId: string | null;
  reviewId: string | null;
  activityId: string | null;
  actions: FormAction[];
}> {
  const {
    tx,
    form,
    version,
    submissionId,
    subjectKey,
    cleanAnswers,
    consents,
    actorKey,
    traceId,
    at,
  } = input;
  return (async () => {
    const contactInfo = deriveChannels(version.fields, cleanAnswers);
    let identityStatus = "unresolved";
    let contactId: string | null = null;
    let reviewId: string | null = null;
    let activityId: string | null = null;
    const actions = version.actions.map((action) => formActionSchema.parse(action));
    for (const action of actions) {
      if (action.kind === "contact_intake") {
        const outcome = await processCrmIntake(tx, {
          request: {
            display: contactInfo.display,
            ...(contactInfo.channels.length > 0 ? { channels: contactInfo.channels } : {}),
            source: `form:${form.key}`,
            activity: {
              sourceKey: `form-submission:${submissionId}`,
              kind:
                typeof action.config?.activityKind === "string" &&
                action.config.activityKind.trim().length > 0
                  ? action.config.activityKind.trim().slice(0, 80)
                  : "form_submission",
              at,
              summary: {
                formKey: form.key,
                formId: form.id,
                versionId: version.id,
                submissionId,
              },
            },
          },
          at,
          traceId,
          actorKey,
        });
        if (!outcome.ok) {
          throw new FormSubmissionError(
            "FORM_INVALID_VALUES",
            "The submission identity could not be recorded.",
            400,
          );
        }
        identityStatus = outcome.resolution;
        contactId = outcome.contact.id;
        reviewId = outcome.reviewId;
        activityId = outcome.activity.id;
        await tx.forms.updateFormSubmission({
          id: submissionId,
          identityStatus,
          contactId,
          reviewId,
          activityId,
          at,
        });
        await tx.forms.createFormSubmissionAction({
          submissionId,
          actionKey: action.key,
          actionKind: action.kind,
          outcome: "completed",
          detail: {
            resolution: outcome.resolution,
            replayed: outcome.replayed,
            contactId: outcome.contact.id,
            reviewId: outcome.reviewId,
            activityId: outcome.activity.id,
            candidateCount: outcome.candidateCount,
          },
          at,
        });
        continue;
      }
      if (action.kind === "consent_record") {
        const policies = await tx.privacy.listPolicies();
        const decisionIds: string[] = [];
        for (const consent of consents) {
          const policy = policies
            .filter((entry) => entry.purpose === consent.purpose)
            .sort((left, right) => right.version - left.version)[0];
          if (!policy) {
            throw new FormSubmissionError(
              "FORM_INVALID_VALUES",
              `Unknown consent purpose ${consent.purpose}.`,
              400,
            );
          }
          const outcome = await tx.privacy.setPreference({
            subject: subjectKey,
            purpose: consent.purpose,
            channel: consent.channel,
            choice: consent.granted ? "granted" : "denied",
            policyVersion: policy.version,
            source: `form:${form.key}`,
            at,
          });
          if (outcome.status !== "ok") {
            throw new FormSubmissionError(
              "FORM_INVALID_VALUES",
              `Consent ${consent.purpose} could not be recorded.`,
              400,
            );
          }
          decisionIds.push(outcome.decisionId);
        }
        await tx.forms.createFormSubmissionAction({
          submissionId,
          actionKey: action.key,
          actionKind: action.kind,
          outcome: "completed",
          detail: { count: decisionIds.length, decisionIds },
          at,
        });
        continue;
      }
      if (action.kind === "notification") {
        const job = await tx.jobs.enqueue({
          kind: "notice.event",
          dedupeKey: `notice.event:form.submission:${submissionId}`,
          dueAt: at,
          payload: {
            sourceKey: `form.submission:${submissionId}`,
            kind: "form.submission",
            target: `/admin/forms?submission=${submissionId}`,
            severity: "info",
          },
          trace: traceId,
          now: at,
        });
        await tx.forms.createFormSubmissionAction({
          submissionId,
          actionKey: action.key,
          actionKind: action.kind,
          outcome: "queued",
          detail: { jobId: job.job.id, noticeKind: "form.submission" },
          at,
        });
      }
    }
    await tx.forms.updateFormSubmission({
      id: submissionId,
      status: "processed",
      identityStatus,
      contactId,
      reviewId,
      activityId,
      at,
    });
    return { identityStatus, contactId, reviewId, activityId, actions };
  })();
}

export async function submitForm(
  tx: UnitOfWorkContext,
  input: {
    readonly formKey: string;
    readonly request: FormSubmissionRequest;
    readonly idempotencyKey: string;
    readonly requestHash: string;
    readonly rateKey: string;
    readonly actorKey: string;
    readonly traceId: string;
    readonly at: number;
  },
): Promise<{
  readonly submissionId: string;
  readonly status: "received" | "duplicate";
  readonly versionId: string;
  readonly httpStatus: 200 | 201;
  readonly assessment?: AssessmentResult;
}> {
  const { formKey, request, idempotencyKey, requestHash, rateKey, actorKey, traceId, at } = input;
  const form = await tx.forms.getFormByKey(formKey);
  if (!form) throw new FormSubmissionError("FORM_NOT_FOUND", "That form does not exist.", 404);
  const versionRecord = await tx.forms.getFormVersion(request.versionId);
  if (!versionRecord || versionRecord.formId !== form.id) {
    throw new FormSubmissionError(
      "FORM_VERSION_NOT_FOUND",
      "That form version does not exist.",
      404,
    );
  }
  const existing = await tx.forms.getFormSubmissionByIdempotency(versionRecord.id, idempotencyKey);
  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new FormSubmissionError(
        "FORM_IDEMPOTENCY_CONFLICT",
        "That idempotency key was already used with different answers.",
        409,
      );
    }
    return {
      submissionId: existing.id,
      status: "duplicate",
      versionId: existing.versionId,
      httpStatus: 200,
    };
  }
  if (form.liveVersionId !== versionRecord.id) {
    throw new FormSubmissionError(
      "FORM_VERSION_CONFLICT",
      "The form changed; reload it before submitting.",
      409,
    );
  }
  const version = formVersionToContract(versionRecord);
  const validation = validateFormAnswers({
    fields: version.fields,
    conditions: version.conditions,
    answers: request.answers,
  });
  if (!validation.ok) {
    const fieldKey = new Map(version.fields.map((field) => [field.id, field.key]));
    throw new FormSubmissionError(
      "FORM_INVALID_VALUES",
      `Check the form answers: ${validation.errors
        .map((error) => `${fieldKey.get(error.fieldId) ?? error.fieldId}: ${error.message}`)
        .join("; ")
        .slice(0, 400)}`,
      400,
    );
  }
  const consents = request.consents ?? [];
  const policies = await tx.privacy.listPolicies();
  const policiesByPurpose = new Map(policies.map((policy) => [policy.purpose, policy]));
  for (const consent of consents) {
    if (!policiesByPurpose.has(consent.purpose)) {
      throw new FormSubmissionError(
        "FORM_INVALID_VALUES",
        `Unknown consent purpose ${consent.purpose}.`,
        400,
      );
    }
  }
  const recent = await tx.forms.countFormSubmissionsSince({
    formId: form.id,
    rateKey,
    since: at - 60_000,
  });
  if (recent >= 30) {
    throw new FormSubmissionError(
      "FORM_RATE_LIMITED",
      "Too many submissions; wait before trying again.",
      429,
    );
  }
  const activeInstrument = await findActiveInstrument(tx, version.id);
  let pendingAssessment: {
    readonly instrument: InstrumentRecord;
    readonly result: InteractiveEvaluationResult;
  } | null = null;
  if (activeInstrument) {
    const instrumentContract = instrumentToContract(activeInstrument);
    if (instrumentContract.outputs.saveOnSubmission !== false) {
      const evaluation = evaluateInstrumentRecord({
        record: activeInstrument,
        formVersion: versionRecord,
        answers: validation.cleanAnswers,
      });
      if (!evaluation.ok) {
        throw new FormSubmissionError(
          "ASSESSMENT_INVALID_VALUES",
          `Check assessment inputs: ${evaluation.message}`,
          400,
        );
      }
      pendingAssessment = { instrument: activeInstrument, result: evaluation.result };
    }
  }
  const submissionId = newId();
  const contactInfo = deriveChannels(version.fields, validation.cleanAnswers);
  const subjectKey = contactInfo.subjectKey ?? `visitor:${submissionId}`;
  const source = request.source ?? {};
  const attribution = {
    ...(safeUrl(source.pageUrl) ? { pageUrl: safeUrl(source.pageUrl) } : {}),
    ...(safeUrl(source.referrer) ? { referrer: safeUrl(source.referrer) } : {}),
    ...(source.locale ? { locale: source.locale } : {}),
    ...(typeof source.correlation === "string" && source.correlation.trim().length > 0
      ? { correlation: source.correlation.trim() }
      : {}),
    versionNumber: version.number,
  };
  await tx.forms.createFormSubmission({
    id: submissionId,
    formId: form.id,
    versionId: version.id,
    idempotencyKey,
    requestHash,
    subjectKey,
    answers: validation.cleanAnswers,
    attribution,
    identityStatus: "pending",
    contactId: null,
    reviewId: null,
    activityId: null,
    status: "received",
    rateKey,
    at,
  });
  const executed = await executeFormActions({
    tx,
    form,
    version,
    submissionId,
    subjectKey,
    cleanAnswers: validation.cleanAnswers,
    consents,
    actorKey,
    traceId,
    at,
  });
  let assessment: AssessmentResult | undefined;
  if (pendingAssessment) {
    assessment = await recordAssessmentResult(tx, {
      instrument: pendingAssessment.instrument,
      result: pendingAssessment.result,
      submissionId,
      contactId: executed.contactId,
      actorKey,
      traceId,
      at,
    });
  }
  await tx.audit.append({
    actorKey,
    action: "form.submission_received",
    targetKey: `form_submission:${submissionId}`,
    outcome: "success",
    change: {
      submissionId,
      formId: form.id,
      formKey: form.key,
      versionId: version.id,
      versionNumber: version.number,
      actionCount: executed.actions.length,
      identityStatus: executed.identityStatus,
      contactId: executed.contactId,
      reviewId: executed.reviewId,
      activityId: executed.activityId,
      consentCount: consents.length,
      hiddenFieldCount: validation.hiddenFieldIds.length,
      assessmentResultId: assessment?.id ?? null,
    },
    trace: traceId,
    at,
  });
  await tx.outbox.append({
    aggregateType: "form_submission",
    aggregateId: submissionId,
    streamSequence: 1,
    eventType: "form.submitted",
    eventVersion: 1,
    occurredAt: at,
    trace: traceId,
    payload: { submissionId, versionId: version.id },
    availableAt: at,
  });
  return {
    submissionId,
    status: "received",
    versionId: version.id,
    httpStatus: 201,
    ...(assessment ? { assessment } : {}),
  };
}

export function formSubmissionReceipt(result: {
  submissionId: string | null;
  status: "received" | "duplicate" | "ignored";
  versionId: string | null;
}) {
  return formSubmissionReceiptSchema.parse(result);
}

export function formSubmissionToContract(submission: FormSubmissionRecord) {
  return {
    id: submission.id,
    formId: submission.formId,
    versionId: submission.versionId,
    subjectKey: submission.subjectKey,
    answers: submission.answers,
    attribution: submission.attribution,
    identityStatus: submission.identityStatus,
    contactId: submission.contactId,
    reviewId: submission.reviewId,
    activityId: submission.activityId,
    status: submission.status,
    createdAt: submission.createdAt,
    updatedAt: submission.updatedAt,
    revision: submission.revision,
  };
}
