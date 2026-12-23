import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type { AssessmentResultRecord, DatabaseDialect, InstrumentRecord } from "./types";

export interface InteractiveSession {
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
function toBoolean(value: unknown, field: string): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value === "true" || value === "t" || value === "1";
  throw new Error(`Expected boolean database value for ${field}`);
}
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}
function boolValue(dialect: DatabaseDialect, value: boolean): SQL | number {
  return dialect === "postgres" ? sql`${value}` : value ? 1 : 0;
}

const INSTRUMENT_COLUMNS = sql`id, key, version, name, kind, form_version_id, rules, outputs, scale, created_at, updated_at, revision`;
const RESULT_COLUMNS = sql`id, instrument_id, submission_id, band, band_label, band_summary, score, score_formatted, reasons, assumptions, next_step, indicative, route_to_human, currency, rounding, precision, created_at`;

function mapInstrument(row: Record<string, unknown>): InstrumentRecord {
  return {
    id: String(row.id),
    key: String(row.key),
    version: toNumber(row.version, "version"),
    name: String(row.name),
    kind: String(row.kind) as InstrumentRecord["kind"],
    formVersionId: String(row.form_version_id),
    rules: toJson<Record<string, unknown>>(row.rules),
    outputs: toJson<Record<string, unknown>>(row.outputs),
    scale: nullableNumber(row.scale, "scale"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapResult(row: Record<string, unknown>): AssessmentResultRecord {
  return {
    id: String(row.id),
    instrumentId: String(row.instrument_id),
    submissionId: nullableString(row.submission_id),
    band: String(row.band),
    bandLabel: String(row.band_label),
    bandSummary: String(row.band_summary),
    score: nullableString(row.score),
    scoreFormatted: nullableString(row.score_formatted),
    reasons: toJson<Record<string, unknown>[]>(row.reasons),
    assumptions: toJson<string[]>(row.assumptions),
    nextStep: String(row.next_step),
    indicative: toBoolean(row.indicative, "indicative"),
    routeToHuman: toBoolean(row.route_to_human, "route_to_human"),
    currency: nullableString(row.currency),
    rounding: nullableString(row.rounding),
    precision: nullableNumber(row.precision, "precision"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createInteractiveOperations(dialect: DatabaseDialect, session: InteractiveSession) {
  const getInstrument = async (id: string): Promise<InstrumentRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${INSTRUMENT_COLUMNS} FROM instrument WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapInstrument(rows[0]) : null;
  };
  const getResult = async (id: string): Promise<AssessmentResultRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${RESULT_COLUMNS} FROM assessment_result WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapResult(rows[0]) : null;
  };
  return {
    async createInstrument(input: {
      id?: string;
      key: string;
      version: number;
      name: string;
      kind: "screening" | "calculator" | "quiz" | "survey" | "eligibility";
      formVersionId: string;
      rules: Record<string, unknown>;
      outputs: Record<string, unknown>;
      scale: number | null;
      at: number;
    }): Promise<InstrumentRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO instrument (
          id, key, version, name, kind, form_version_id, rules, outputs, scale,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.key}, ${input.version}, ${input.name}, ${input.kind},
          ${input.formVersionId}, ${jsonValue(dialect, input.rules)},
          ${jsonValue(dialect, input.outputs)}, ${input.scale}, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getInstrument(id);
      if (!created) throw new Error("Instrument create failed");
      return created;
    },

    getInstrument,

    async getInstrumentByKeyVersion(
      key: string,
      version: number,
    ): Promise<InstrumentRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${INSTRUMENT_COLUMNS} FROM instrument
        WHERE key = ${key} AND version = ${version}
        LIMIT 1
      `);
      return rows[0] ? mapInstrument(rows[0]) : null;
    },

    async getLatestInstrumentByKey(key: string): Promise<InstrumentRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${INSTRUMENT_COLUMNS} FROM instrument
        WHERE key = ${key}
        ORDER BY version DESC
        LIMIT 1
      `);
      return rows[0] ? mapInstrument(rows[0]) : null;
    },

    async listInstruments(): Promise<readonly InstrumentRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${INSTRUMENT_COLUMNS} FROM instrument
        ORDER BY key ASC, version DESC
      `);
      return rows.map(mapInstrument);
    },

    async listInstrumentsByFormVersion(
      formVersionId: string,
    ): Promise<readonly InstrumentRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${INSTRUMENT_COLUMNS} FROM instrument
        WHERE form_version_id = ${formVersionId}
        ORDER BY version DESC, key ASC
      `);
      return rows.map(mapInstrument);
    },

    async createAssessmentResult(input: {
      id?: string;
      instrumentId: string;
      submissionId: string | null;
      band: string;
      bandLabel: string;
      bandSummary: string;
      score: string | null;
      scoreFormatted: string | null;
      reasons: readonly Record<string, unknown>[];
      assumptions: readonly string[];
      nextStep: string;
      indicative: boolean;
      routeToHuman: boolean;
      currency: string | null;
      rounding: string | null;
      precision: number | null;
      at: number;
    }): Promise<AssessmentResultRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO assessment_result (
          id, instrument_id, submission_id, band, band_label, band_summary, score,
          score_formatted, reasons, assumptions, next_step, indicative, route_to_human,
          currency, rounding, precision, created_at
        ) VALUES (
          ${id}, ${input.instrumentId}, ${input.submissionId}, ${input.band},
          ${input.bandLabel}, ${input.bandSummary}, ${input.score}, ${input.scoreFormatted},
          ${jsonValue(dialect, input.reasons)}, ${jsonValue(dialect, input.assumptions)},
          ${input.nextStep}, ${boolValue(dialect, input.indicative)},
          ${boolValue(dialect, input.routeToHuman)}, ${input.currency}, ${input.rounding},
          ${input.precision}, ${input.at}
        )
      `);
      const created = await getResult(id);
      if (!created) throw new Error("Assessment result create failed");
      return created;
    },

    getAssessmentResult: getResult,

    async listAssessmentResultsForSubmission(
      submissionId: string,
    ): Promise<readonly AssessmentResultRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${RESULT_COLUMNS} FROM assessment_result
        WHERE submission_id = ${submissionId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapResult);
    },

    async listAssessmentResultsForInstrument(
      instrumentId: string,
    ): Promise<readonly AssessmentResultRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${RESULT_COLUMNS} FROM assessment_result
        WHERE instrument_id = ${instrumentId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapResult);
    },
  };
}
