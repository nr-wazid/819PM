import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  FormActionOutcome,
  FormCreateOutcome,
  FormPublishOutcome,
  FormRecord,
  FormSubmissionActionRecord,
  FormSubmissionRecord,
  FormSubmissionStatus,
  FormVersionCreateOutcome,
  FormVersionRecord,
} from "./types";

export interface FormSession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}
function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value))) {
    return Number(value);
  }
  throw new Error(`Expected numeric database value for ${field}`);
}
function nullableNumber(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : toNumber(value, field);
}
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}
function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.toLowerCase().includes("unique");
}

const FORM_COLUMNS = sql`id, key, live_version_id, created_at, updated_at, revision`;
const VERSION_COLUMNS = sql`id, form_id, number, fields, steps, conditions, actions, created_at, published_at`;
const SUBMISSION_COLUMNS = sql`id, form_id, version_id, idempotency_key, request_hash, subject_key, answers, attribution, identity_status, contact_id, review_id, activity_id, status, rate_key, created_at, updated_at, revision`;
const ACTION_COLUMNS = sql`id, submission_id, action_key, action_kind, outcome, detail, created_at, updated_at, revision`;

function mapForm(row: Record<string, unknown>): FormRecord {
  return {
    id: String(row.id),
    key: String(row.key),
    liveVersionId: nullableString(row.live_version_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapVersion(row: Record<string, unknown>): FormVersionRecord {
  return {
    id: String(row.id),
    formId: String(row.form_id),
    number: toNumber(row.number, "number"),
    fields: toJson<Record<string, unknown>[]>(row.fields),
    steps: toJson<Record<string, unknown>[]>(row.steps),
    conditions: toJson<Record<string, unknown>>(row.conditions),
    actions: toJson<Record<string, unknown>[]>(row.actions),
    createdAt: toNumber(row.created_at, "created_at"),
    publishedAt: nullableNumber(row.published_at, "published_at"),
  };
}
function mapSubmission(row: Record<string, unknown>): FormSubmissionRecord {
  return {
    id: String(row.id),
    formId: String(row.form_id),
    versionId: String(row.version_id),
    idempotencyKey: String(row.idempotency_key),
    requestHash: String(row.request_hash),
    subjectKey: String(row.subject_key),
    answers: toJson<Record<string, unknown>>(row.answers),
    attribution: toJson<Record<string, unknown>>(row.attribution),
    identityStatus: String(row.identity_status),
    contactId: nullableString(row.contact_id),
    reviewId: nullableString(row.review_id),
    activityId: nullableString(row.activity_id),
    status: String(row.status) as FormSubmissionStatus,
    rateKey: String(row.rate_key),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapAction(row: Record<string, unknown>): FormSubmissionActionRecord {
  return {
    id: String(row.id),
    submissionId: String(row.submission_id),
    actionKey: String(row.action_key),
    actionKind: String(row.action_kind),
    outcome: String(row.outcome) as FormActionOutcome,
    detail: toJson<Record<string, unknown>>(row.detail),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

export function createFormOperations(dialect: DatabaseDialect, session: FormSession) {
  const getForm = async (id: string): Promise<FormRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${FORM_COLUMNS} FROM form WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapForm(rows[0]) : null;
  };
  const getFormByKey = async (key: string): Promise<FormRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${FORM_COLUMNS} FROM form WHERE key = ${key} LIMIT 1
    `);
    return rows[0] ? mapForm(rows[0]) : null;
  };
  const getVersion = async (id: string): Promise<FormVersionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${VERSION_COLUMNS} FROM form_version WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapVersion(rows[0]) : null;
  };
  const listVersions = async (formId: string): Promise<readonly FormVersionRecord[]> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${VERSION_COLUMNS} FROM form_version
      WHERE form_id = ${formId}
      ORDER BY number ASC
    `);
    return rows.map(mapVersion);
  };
  const getSubmission = async (id: string): Promise<FormSubmissionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SUBMISSION_COLUMNS} FROM form_submission WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapSubmission(rows[0]) : null;
  };
  const listActions = async (
    submissionId: string,
  ): Promise<readonly FormSubmissionActionRecord[]> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ACTION_COLUMNS} FROM form_submission_action
      WHERE submission_id = ${submissionId}
      ORDER BY created_at ASC, id ASC
    `);
    return rows.map(mapAction);
  };

  return {
    async createForm(input: {
      id?: string;
      key: string;
      fields: readonly Record<string, unknown>[];
      steps: readonly Record<string, unknown>[];
      conditions: Record<string, unknown>;
      actions: readonly Record<string, unknown>[];
      at: number;
    }): Promise<FormCreateOutcome> {
      const existing = await getFormByKey(input.key);
      if (existing) return { status: "key_conflict" };
      const formId = input.id ?? newId();
      const versionId = newId();
      try {
        await session.run(sql`
          INSERT INTO form (id, key, live_version_id, created_at, updated_at, revision)
          VALUES (${formId}, ${input.key}, NULL, ${input.at}, ${input.at}, 1)
        `);
        await session.run(sql`
          INSERT INTO form_version (
            id, form_id, number, fields, steps, conditions, actions, created_at, published_at
          ) VALUES (
            ${versionId}, ${formId}, 1, ${jsonValue(dialect, input.fields)},
            ${jsonValue(dialect, input.steps)}, ${jsonValue(dialect, input.conditions)},
            ${jsonValue(dialect, input.actions)}, ${input.at}, NULL
          )
        `);
      } catch (error) {
        if (isUniqueViolation(error)) return { status: "key_conflict" };
        throw error;
      }
      const form = await getForm(formId);
      const version = await getVersion(versionId);
      if (!form || !version) throw new Error("Form create lost its rows");
      return { status: "ok", form, version };
    },

    getForm,
    getFormByKey,

    async listForms(): Promise<readonly FormRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FORM_COLUMNS} FROM form ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapForm);
    },

    async createFormVersion(input: {
      formId: string;
      fields: readonly Record<string, unknown>[];
      steps: readonly Record<string, unknown>[];
      conditions: Record<string, unknown>;
      actions: readonly Record<string, unknown>[];
      at: number;
    }): Promise<FormVersionCreateOutcome> {
      const form = await getForm(input.formId);
      if (!form) return { status: "not_found" };
      const numberRows = await session.all<Record<string, unknown>>(sql`
        SELECT COALESCE(MAX(number), 0) + 1 AS next_number
        FROM form_version WHERE form_id = ${form.id}
      `);
      const number = toNumber(numberRows[0]?.next_number ?? 1, "next_number");
      const id = newId();
      await session.run(sql`
        INSERT INTO form_version (
          id, form_id, number, fields, steps, conditions, actions, created_at, published_at
        ) VALUES (
          ${id}, ${form.id}, ${number}, ${jsonValue(dialect, input.fields)},
          ${jsonValue(dialect, input.steps)}, ${jsonValue(dialect, input.conditions)},
          ${jsonValue(dialect, input.actions)}, ${input.at}, NULL
        )
      `);
      await session.run(sql`
        UPDATE form SET updated_at = ${input.at}, revision = revision + 1 WHERE id = ${form.id}
      `);
      const updatedForm = await getForm(form.id);
      const version = await getVersion(id);
      if (!updatedForm || !version) throw new Error("Form version create lost its rows");
      return { status: "ok", version, form: updatedForm };
    },

    getFormVersion: getVersion,
    listFormVersions: listVersions,

    async getLiveFormVersion(formId: string): Promise<FormVersionRecord | null> {
      const form = await getForm(formId);
      if (!form?.liveVersionId) return null;
      return getVersion(form.liveVersionId);
    },

    async publishFormVersion(input: {
      formId: string;
      versionId: string;
      at: number;
    }): Promise<FormPublishOutcome> {
      const form = await getForm(input.formId);
      if (!form) return { status: "form_not_found" };
      const version = await getVersion(input.versionId);
      if (!version) return { status: "version_not_found" };
      if (version.formId !== form.id) return { status: "version_mismatch" };
      const changed = form.liveVersionId !== version.id;
      if (version.publishedAt === null) {
        await session.run(sql`
          UPDATE form_version SET published_at = ${input.at} WHERE id = ${version.id}
        `);
      }
      if (changed) {
        await session.run(sql`
          UPDATE form
          SET live_version_id = ${version.id}, updated_at = ${input.at}, revision = revision + 1
          WHERE id = ${form.id}
        `);
      }
      const updatedForm = await getForm(form.id);
      const updatedVersion = await getVersion(version.id);
      if (!updatedForm || !updatedVersion) throw new Error("Form publish lost its rows");
      return { status: "ok", form: updatedForm, version: updatedVersion, changed };
    },

    async createFormSubmission(input: {
      id?: string;
      formId: string;
      versionId: string;
      idempotencyKey: string;
      requestHash: string;
      subjectKey: string;
      answers: Record<string, unknown>;
      attribution: Record<string, unknown>;
      identityStatus: string;
      contactId: string | null;
      reviewId: string | null;
      activityId: string | null;
      status: FormSubmissionStatus;
      rateKey: string;
      at: number;
    }): Promise<FormSubmissionRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO form_submission (
          id, form_id, version_id, idempotency_key, request_hash, subject_key, answers,
          attribution, identity_status, contact_id, review_id, activity_id, status, rate_key,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.formId}, ${input.versionId}, ${input.idempotencyKey}, ${input.requestHash},
          ${input.subjectKey}, ${jsonValue(dialect, input.answers)},
          ${jsonValue(dialect, input.attribution)}, ${input.identityStatus}, ${input.contactId},
          ${input.reviewId}, ${input.activityId}, ${input.status}, ${input.rateKey},
          ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getSubmission(id);
      if (!created) throw new Error("Form submission create failed");
      return created;
    },

    getFormSubmission: getSubmission,

    async getFormSubmissionByIdempotency(
      versionId: string,
      idempotencyKey: string,
    ): Promise<FormSubmissionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SUBMISSION_COLUMNS} FROM form_submission
        WHERE version_id = ${versionId} AND idempotency_key = ${idempotencyKey}
        LIMIT 1
      `);
      return rows[0] ? mapSubmission(rows[0]) : null;
    },

    async listFormSubmissions(input: {
      formId: string;
      status?: FormSubmissionStatus;
      limit?: number;
    }): Promise<readonly FormSubmissionRecord[]> {
      const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
      const rows = input.status
        ? await session.all<Record<string, unknown>>(sql`
            SELECT ${SUBMISSION_COLUMNS} FROM form_submission
            WHERE form_id = ${input.formId} AND status = ${input.status}
            ORDER BY created_at DESC, id DESC
            LIMIT ${limit}
          `)
        : await session.all<Record<string, unknown>>(sql`
            SELECT ${SUBMISSION_COLUMNS} FROM form_submission
            WHERE form_id = ${input.formId}
            ORDER BY created_at DESC, id DESC
            LIMIT ${limit}
          `);
      return rows.map(mapSubmission);
    },

    async countFormSubmissionsSince(input: {
      formId: string;
      rateKey: string;
      since: number;
    }): Promise<number> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT COUNT(*) AS count FROM form_submission
        WHERE form_id = ${input.formId} AND rate_key = ${input.rateKey}
          AND created_at >= ${input.since}
      `);
      return toNumber(rows[0]?.count ?? 0, "count");
    },

    async updateFormSubmission(input: {
      id: string;
      status?: FormSubmissionStatus;
      identityStatus?: string;
      contactId?: string | null;
      reviewId?: string | null;
      activityId?: string | null;
      at: number;
    }): Promise<FormSubmissionRecord | null> {
      const existing = await getSubmission(input.id);
      if (!existing) return null;
      const status = input.status ?? existing.status;
      const identityStatus = input.identityStatus ?? existing.identityStatus;
      const contactId = Object.hasOwn(input, "contactId")
        ? (input.contactId ?? null)
        : existing.contactId;
      const reviewId = Object.hasOwn(input, "reviewId")
        ? (input.reviewId ?? null)
        : existing.reviewId;
      const activityId = Object.hasOwn(input, "activityId")
        ? (input.activityId ?? null)
        : existing.activityId;
      await session.run(sql`
        UPDATE form_submission
        SET status = ${status}, identity_status = ${identityStatus},
            contact_id = ${contactId}, review_id = ${reviewId}, activity_id = ${activityId},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getSubmission(input.id);
    },

    async createFormSubmissionAction(input: {
      submissionId: string;
      actionKey: string;
      actionKind: string;
      outcome: FormActionOutcome;
      detail: Record<string, unknown>;
      at: number;
    }): Promise<FormSubmissionActionRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO form_submission_action (
          id, submission_id, action_key, action_kind, outcome, detail,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.submissionId}, ${input.actionKey}, ${input.actionKind},
          ${input.outcome}, ${jsonValue(dialect, input.detail)}, ${input.at}, ${input.at}, 1
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ACTION_COLUMNS} FROM form_submission_action WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Form submission action create failed");
      return mapAction(rows[0]);
    },

    listFormSubmissionActions: listActions,

    async getFormSubmissionAction(
      submissionId: string,
      actionKey: string,
    ): Promise<FormSubmissionActionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ACTION_COLUMNS} FROM form_submission_action
        WHERE submission_id = ${submissionId} AND action_key = ${actionKey}
        LIMIT 1
      `);
      return rows[0] ? mapAction(rows[0]) : null;
    },

    async updateFormSubmissionAction(input: {
      submissionId: string;
      actionKey: string;
      outcome: FormActionOutcome;
      detail: Record<string, unknown>;
      at: number;
    }): Promise<FormSubmissionActionRecord | null> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT ${ACTION_COLUMNS} FROM form_submission_action
        WHERE submission_id = ${input.submissionId} AND action_key = ${input.actionKey}
        LIMIT 1
      `);
      if (!existing[0]) return null;
      await session.run(sql`
        UPDATE form_submission_action
        SET outcome = ${input.outcome}, detail = ${jsonValue(dialect, input.detail)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE submission_id = ${input.submissionId} AND action_key = ${input.actionKey}
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ACTION_COLUMNS} FROM form_submission_action
        WHERE submission_id = ${input.submissionId} AND action_key = ${input.actionKey}
        LIMIT 1
      `);
      return rows[0] ? mapAction(rows[0]) : null;
    },
  };
}
