import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  ExperimentAssignmentRecord,
  ExperimentConversionRecord,
  ExperimentGoal,
  ExperimentKind,
  ExperimentRecord,
  ExperimentState,
  ExperimentWeightRecord,
} from "./types";

export interface ExperimentSession {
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
function nullableJson<T>(value: unknown): T | null {
  return value === null || value === undefined ? null : toJson<T>(value);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}

const EXPERIMENT_COLUMNS = sql`id, name, target, kind, exclusion_group, variants, control_key, weights, goal, state, start_at, end_at, conversion_window_ms, outcome, created_at, updated_at, revision`;
const ASSIGNMENT_COLUMNS = sql`id, experiment_id, exclusion_group, subject_key, variant_key, exposed_at, created_at, updated_at, revision`;
const CONVERSION_COLUMNS = sql`id, assignment_id, experiment_id, goal, fact_key, occurred_at, created_at`;

function mapExperiment(row: Record<string, unknown>): ExperimentRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    target: String(row.target),
    kind: String(row.kind) as ExperimentKind,
    exclusionGroup: String(row.exclusion_group),
    variants: toJson<Record<string, unknown>[]>(row.variants),
    controlKey: String(row.control_key),
    weights: nullableJson<ExperimentWeightRecord[]>(row.weights),
    goal: nullableString(row.goal) as ExperimentGoal | null,
    state: String(row.state) as ExperimentState,
    startAt: nullableNumber(row.start_at, "start_at"),
    endAt: nullableNumber(row.end_at, "end_at"),
    conversionWindowMs: nullableNumber(row.conversion_window_ms, "conversion_window_ms"),
    outcome: nullableJson<Record<string, unknown>>(row.outcome),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapAssignment(row: Record<string, unknown>): ExperimentAssignmentRecord {
  return {
    id: String(row.id),
    experimentId: String(row.experiment_id),
    exclusionGroup: String(row.exclusion_group),
    subjectKey: String(row.subject_key),
    variantKey: String(row.variant_key),
    exposedAt: nullableNumber(row.exposed_at, "exposed_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapConversion(row: Record<string, unknown>): ExperimentConversionRecord {
  return {
    id: String(row.id),
    assignmentId: String(row.assignment_id),
    experimentId: String(row.experiment_id),
    goal: String(row.goal) as ExperimentGoal,
    factKey: String(row.fact_key),
    occurredAt: toNumber(row.occurred_at, "occurred_at"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createExperimentOperations(dialect: DatabaseDialect, session: ExperimentSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getExperiment = async (id: string): Promise<ExperimentRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${EXPERIMENT_COLUMNS} FROM experiment WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapExperiment(rows[0]) : null;
  };
  const getAssignment = async (id: string): Promise<ExperimentAssignmentRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ASSIGNMENT_COLUMNS} FROM experiment_assignment WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapAssignment(rows[0]) : null;
  };
  const getAssignmentByGroupSubject = async (
    exclusionGroup: string,
    subjectKey: string,
  ): Promise<ExperimentAssignmentRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ASSIGNMENT_COLUMNS} FROM experiment_assignment
      WHERE exclusion_group = ${exclusionGroup} AND subject_key = ${subjectKey}
      LIMIT 1
    `);
    return rows[0] ? mapAssignment(rows[0]) : null;
  };
  const getConversionByAssignmentFact = async (
    assignmentId: string,
    factKey: string,
  ): Promise<ExperimentConversionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${CONVERSION_COLUMNS} FROM experiment_conversion
      WHERE assignment_id = ${assignmentId} AND fact_key = ${factKey}
      LIMIT 1
    `);
    return rows[0] ? mapConversion(rows[0]) : null;
  };
  return {
    async createExperiment(input: {
      name: string;
      target: string;
      kind: ExperimentKind;
      exclusionGroup: string;
      variants: readonly Record<string, unknown>[];
      controlKey: string;
      at: number;
    }): Promise<ExperimentRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO experiment (
          id, name, target, kind, exclusion_group, variants, control_key,
          weights, goal, state, start_at, end_at, conversion_window_ms, outcome,
          created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.name}, ${input.target}, ${input.kind}, ${input.exclusionGroup},
          ${jsonValue(dialect, input.variants)}, ${input.controlKey}, NULL, NULL, 'draft',
          NULL, NULL, NULL, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getExperiment(id);
      if (!created) throw new Error("Experiment create failed");
      return created;
    },
    getExperiment,
    async getExperimentForUpdate(id: string): Promise<ExperimentRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXPERIMENT_COLUMNS} FROM experiment WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapExperiment(rows[0]) : null;
    },
    async listExperiments(): Promise<readonly ExperimentRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXPERIMENT_COLUMNS} FROM experiment
        ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapExperiment);
    },
    async startExperiment(input: {
      id: string;
      weights: readonly ExperimentWeightRecord[];
      goal: ExperimentGoal;
      startAt: number;
      endAt: number;
      conversionWindowMs: number;
      at: number;
    }): Promise<ExperimentRecord | null> {
      await session.run(sql`
        UPDATE experiment
        SET weights = ${jsonValue(dialect, input.weights)}, goal = ${input.goal},
            state = 'running', start_at = ${input.startAt}, end_at = ${input.endAt},
            conversion_window_ms = ${input.conversionWindowMs}, outcome = NULL,
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getExperiment(input.id);
    },
    async endExperiment(input: {
      id: string;
      outcome: Record<string, unknown>;
      at: number;
    }): Promise<ExperimentRecord | null> {
      await session.run(sql`
        UPDATE experiment
        SET state = 'ended', outcome = ${jsonValue(dialect, input.outcome)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      return getExperiment(input.id);
    },
    getAssignment,
    async getAssignmentForUpdate(id: string): Promise<ExperimentAssignmentRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ASSIGNMENT_COLUMNS} FROM experiment_assignment WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapAssignment(rows[0]) : null;
    },
    async getAssignmentByExperimentSubject(
      experimentId: string,
      subjectKey: string,
    ): Promise<ExperimentAssignmentRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ASSIGNMENT_COLUMNS} FROM experiment_assignment
        WHERE experiment_id = ${experimentId} AND subject_key = ${subjectKey}
        LIMIT 1
      `);
      return rows[0] ? mapAssignment(rows[0]) : null;
    },
    getAssignmentByGroupSubject,
    async listAssignments(experimentId: string): Promise<readonly ExperimentAssignmentRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ASSIGNMENT_COLUMNS} FROM experiment_assignment
        WHERE experiment_id = ${experimentId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapAssignment);
    },
    async createAssignmentIfAbsent(input: {
      experimentId: string;
      exclusionGroup: string;
      subjectKey: string;
      variantKey: string;
      at: number;
    }): Promise<{ readonly assignment: ExperimentAssignmentRecord; readonly created: boolean }> {
      const id = newId();
      const inserted =
        dialect === "postgres"
          ? await session.all<Record<string, unknown>>(sql`
              INSERT INTO experiment_assignment (
                id, experiment_id, exclusion_group, subject_key, variant_key, exposed_at,
                created_at, updated_at, revision
              ) VALUES (
                ${id}, ${input.experimentId}, ${input.exclusionGroup}, ${input.subjectKey},
                ${input.variantKey}, NULL, ${input.at}, ${input.at}, 1
              ) ON CONFLICT DO NOTHING RETURNING id
            `)
          : await session.all<Record<string, unknown>>(sql`
              INSERT OR IGNORE INTO experiment_assignment (
                id, experiment_id, exclusion_group, subject_key, variant_key, exposed_at,
                created_at, updated_at, revision
              ) VALUES (
                ${id}, ${input.experimentId}, ${input.exclusionGroup}, ${input.subjectKey},
                ${input.variantKey}, NULL, ${input.at}, ${input.at}, 1
              ) RETURNING id
            `);
      if (inserted.length === 1) {
        const created = await getAssignment(id);
        if (!created) throw new Error("Experiment assignment create failed");
        return { assignment: created, created: true };
      }
      const existing = await getAssignmentByGroupSubject(input.exclusionGroup, input.subjectKey);
      if (!existing) throw new Error("Experiment assignment conflict could not be resolved");
      return { assignment: existing, created: false };
    },
    async setAssignmentExposed(input: {
      id: string;
      exposedAt: number;
      at: number;
    }): Promise<ExperimentAssignmentRecord | null> {
      await session.run(sql`
        UPDATE experiment_assignment
        SET exposed_at = ${input.exposedAt}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id} AND exposed_at IS NULL
      `);
      return getAssignment(input.id);
    },
    getConversionByAssignmentFact,
    async getConversionByAssignmentGoal(
      assignmentId: string,
      goal: ExperimentGoal,
    ): Promise<ExperimentConversionRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CONVERSION_COLUMNS} FROM experiment_conversion
        WHERE assignment_id = ${assignmentId} AND goal = ${goal}
        LIMIT 1
      `);
      return rows[0] ? mapConversion(rows[0]) : null;
    },
    async createConversion(input: {
      assignmentId: string;
      experimentId: string;
      goal: ExperimentGoal;
      factKey: string;
      occurredAt: number;
      at: number;
    }): Promise<ExperimentConversionRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO experiment_conversion (
          id, assignment_id, experiment_id, goal, fact_key, occurred_at, created_at
        ) VALUES (
          ${id}, ${input.assignmentId}, ${input.experimentId}, ${input.goal},
          ${input.factKey}, ${input.occurredAt}, ${input.at}
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CONVERSION_COLUMNS} FROM experiment_conversion WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Experiment conversion create failed");
      return mapConversion(rows[0]);
    },
    async listConversions(experimentId: string): Promise<readonly ExperimentConversionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CONVERSION_COLUMNS} FROM experiment_conversion
        WHERE experiment_id = ${experimentId}
        ORDER BY occurred_at ASC, id ASC
      `);
      return rows.map(mapConversion);
    },
  };
}
