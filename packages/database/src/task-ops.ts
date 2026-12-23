import { canTransitionTaskState, newId, type TaskState } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  TaskAssignmentInput,
  TaskAssignmentOutcome,
  TaskChangeRecord,
  TaskCreateInput,
  TaskCreateOutcome,
  TaskRecord,
  TaskStateInput,
  TaskStateOutcome,
} from "./types";

export interface TaskSession {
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
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}
export function validateTaskInput(input: {
  title: string;
  assigneeUserId: string;
  target: string;
  dueAt: number | null;
  priority: number;
  sourceKey: string;
  at: number;
}): void {
  if (input.title.trim().length === 0 || input.title.length > 200) {
    throw new Error("Task title must be 1-200 characters");
  }
  if (input.assigneeUserId.trim().length === 0) throw new Error("Task assignee is required");
  if (input.target.trim().length === 0) throw new Error("Task target is required");
  if (input.dueAt !== null && (!Number.isSafeInteger(input.dueAt) || input.dueAt < 0)) {
    throw new Error("Task dueAt must be a non-negative integer");
  }
  if (!Number.isSafeInteger(input.priority) || input.priority < 1 || input.priority > 5) {
    throw new Error("Task priority must be between 1 and 5");
  }
  if (input.sourceKey.trim().length === 0) throw new Error("Task sourceKey is required");
  if (!Number.isSafeInteger(input.at) || input.at < 0) throw new Error("at must be a safe integer");
}
function validateTaskSchedule(input: {
  recurrenceFrequency: string | null;
  recurrenceInterval: number;
  recurrenceUntil: number | null;
  escalationMinutes: number | null;
}): void {
  if (
    input.recurrenceFrequency !== null &&
    input.recurrenceFrequency !== "daily" &&
    input.recurrenceFrequency !== "weekly" &&
    input.recurrenceFrequency !== "monthly"
  ) {
    throw new Error("Invalid task recurrence frequency");
  }
  if (
    !Number.isSafeInteger(input.recurrenceInterval) ||
    input.recurrenceInterval < 1 ||
    input.recurrenceInterval > 365
  ) {
    throw new Error("Task recurrence interval must be between 1 and 365");
  }
  if (
    input.recurrenceUntil !== null &&
    (!Number.isSafeInteger(input.recurrenceUntil) || input.recurrenceUntil < 0)
  ) {
    throw new Error("Task recurrenceUntil must be a non-negative integer");
  }
  if (
    input.escalationMinutes !== null &&
    (!Number.isSafeInteger(input.escalationMinutes) ||
      input.escalationMinutes < 0 ||
      input.escalationMinutes > 100000)
  ) {
    throw new Error("Task escalationMinutes is out of range");
  }
}

const TASK_COLUMNS = sql`id, title, assignee_user_id, target, due_at, priority, state, source_key, reminder_generation, recurrence_frequency, recurrence_interval, recurrence_until, escalation_minutes, parent_task_id, created_at, updated_at, revision`;
const CHANGE_COLUMNS = sql`id, task_id, seq, actor_user_id, kind, reason, change, created_at`;

function mapTask(row: Record<string, unknown>): TaskRecord {
  return {
    id: String(row.id),
    title: String(row.title),
    assigneeUserId: String(row.assignee_user_id),
    target: String(row.target),
    dueAt: nullableNumber(row.due_at, "due_at"),
    priority: toNumber(row.priority, "priority"),
    state: String(row.state) as TaskState,
    sourceKey: String(row.source_key),
    reminderGeneration: toNumber(row.reminder_generation, "reminder_generation"),
    recurrenceFrequency:
      row.recurrence_frequency === null || row.recurrence_frequency === undefined
        ? null
        : (String(row.recurrence_frequency) as TaskRecord["recurrenceFrequency"]),
    recurrenceInterval: toNumber(row.recurrence_interval ?? 1, "recurrence_interval"),
    recurrenceUntil: nullableNumber(row.recurrence_until, "recurrence_until"),
    escalationMinutes: nullableNumber(row.escalation_minutes, "escalation_minutes"),
    parentTaskId:
      row.parent_task_id === null || row.parent_task_id === undefined
        ? null
        : String(row.parent_task_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapChange(row: Record<string, unknown>): TaskChangeRecord {
  return {
    id: String(row.id),
    taskId: String(row.task_id),
    seq: toNumber(row.seq, "seq"),
    actorUserId: String(row.actor_user_id),
    kind: String(row.kind),
    reason: String(row.reason),
    change: toJson<Record<string, unknown>>(row.change),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createTaskOperations(dialect: DatabaseDialect, session: TaskSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;

  const get = async (id: string): Promise<TaskRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${TASK_COLUMNS} FROM task WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapTask(rows[0]) : null;
  };
  const getBySourceKey = async (sourceKey: string): Promise<TaskRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${TASK_COLUMNS} FROM task WHERE source_key = ${sourceKey} LIMIT 1
    `);
    return rows[0] ? mapTask(rows[0]) : null;
  };
  const getLocked = async (id: string): Promise<TaskRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${TASK_COLUMNS} FROM task WHERE id = ${id}${lockClause}
    `);
    return rows[0] ? mapTask(rows[0]) : null;
  };
  const _latestChange = async (taskId: string): Promise<TaskChangeRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${CHANGE_COLUMNS} FROM task_change
      WHERE task_id = ${taskId}
      ORDER BY seq DESC
      LIMIT 1
    `);
    return rows[0] ? mapChange(rows[0]) : null;
  };
  const insertChange = async (input: {
    taskId: string;
    actorUserId: string;
    kind: string;
    reason: string;
    change: Record<string, unknown>;
    at: number;
  }): Promise<TaskChangeRecord> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM task_change WHERE task_id = ${input.taskId}
    `);
    const seq = toNumber(rows[0]?.next_seq ?? 1, "next_seq");
    const id = newId();
    await session.run(sql`
      INSERT INTO task_change (id, task_id, seq, actor_user_id, kind, reason, change, created_at)
      VALUES (${id}, ${input.taskId}, ${seq}, ${input.actorUserId}, ${input.kind}, ${input.reason}, ${jsonValue(dialect, input.change)}, ${input.at})
    `);
    return {
      id,
      taskId: input.taskId,
      seq,
      actorUserId: input.actorUserId,
      kind: input.kind,
      reason: input.reason,
      change: input.change,
      createdAt: input.at,
    };
  };

  return {
    async createTask(input: TaskCreateInput): Promise<TaskCreateOutcome> {
      validateTaskInput(input);
      const recurrenceFrequency = input.recurrenceFrequency ?? null;
      const recurrenceInterval = input.recurrenceInterval ?? 1;
      const recurrenceUntil = input.recurrenceUntil ?? null;
      const escalationMinutes = input.escalationMinutes ?? null;
      const parentTaskId = input.parentTaskId ?? null;
      validateTaskSchedule({
        recurrenceFrequency,
        recurrenceInterval,
        recurrenceUntil,
        escalationMinutes,
      });
      const existing = await getBySourceKey(input.sourceKey);
      if (existing) {
        return { status: "ok", task: existing, change: null, created: false };
      }
      const id = input.id ?? newId();
      const inserted = await session.all<Record<string, unknown>>(sql`
        INSERT INTO task (
          id, title, assignee_user_id, target, due_at, priority, state, source_key,
          reminder_generation, recurrence_frequency, recurrence_interval, recurrence_until,
          escalation_minutes, parent_task_id, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.title.trim()}, ${input.assigneeUserId}, ${input.target}, ${input.dueAt},
          ${input.priority}, 'open', ${input.sourceKey}, 1, ${recurrenceFrequency},
          ${recurrenceInterval}, ${recurrenceUntil}, ${escalationMinutes}, ${parentTaskId},
          ${input.at}, ${input.at}, 1
        ) ON CONFLICT (source_key) DO NOTHING
        RETURNING ${TASK_COLUMNS}
      `);
      if (inserted.length === 0) {
        const raced = await getBySourceKey(input.sourceKey);
        if (!raced) throw new Error("Task source key conflict could not be resolved");
        return { status: "ok", task: raced, change: null, created: false };
      }
      const task = mapTask(inserted[0] as Record<string, unknown>);
      const change = await insertChange({
        taskId: task.id,
        actorUserId: input.actorUserId,
        kind: "created",
        reason: input.reason,
        change: {
          assigneeUserId: task.assigneeUserId,
          target: task.target,
          dueAt: task.dueAt,
          priority: task.priority,
          state: task.state,
          recurrenceFrequency: task.recurrenceFrequency,
          recurrenceInterval: task.recurrenceInterval,
          recurrenceUntil: task.recurrenceUntil,
          escalationMinutes: task.escalationMinutes,
          parentTaskId: task.parentTaskId,
        },
        at: input.at,
      });
      return { status: "ok", task, change, created: true };
    },

    getTask: get,
    getTaskBySourceKey: getBySourceKey,

    async listTasks(): Promise<readonly TaskRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TASK_COLUMNS} FROM task
        ORDER BY CASE WHEN state IN ('open', 'in_progress') THEN 0 ELSE 1 END ASC,
          due_at ASC NULLS LAST, created_at ASC, id ASC
      `);
      return rows.map(mapTask);
    },

    async updateAssignment(input: TaskAssignmentInput): Promise<TaskAssignmentOutcome | null> {
      if (input.assigneeUserId.trim().length === 0) throw new Error("Task assignee is required");
      if (!Number.isSafeInteger(input.at) || input.at < 0) {
        throw new Error("at must be a safe integer");
      }
      if (
        input.setDue &&
        input.dueAt !== null &&
        (!Number.isSafeInteger(input.dueAt) || input.dueAt < 0)
      ) {
        throw new Error("Task dueAt must be a non-negative integer");
      }
      if (
        input.setEscalation &&
        input.escalationMinutes !== null &&
        (!Number.isSafeInteger(input.escalationMinutes) ||
          input.escalationMinutes < 0 ||
          input.escalationMinutes > 100000)
      ) {
        throw new Error("Task escalationMinutes is out of range");
      }
      const existing = await getLocked(input.id);
      if (!existing) return null;
      const nextDueAt = input.setDue ? input.dueAt : existing.dueAt;
      const nextEscalation = input.setEscalation
        ? input.escalationMinutes
        : existing.escalationMinutes;
      const nextGeneration = existing.reminderGeneration + 1;
      const updatedRows = await session.all<Record<string, unknown>>(sql`
        UPDATE task
        SET assignee_user_id = ${input.assigneeUserId},
            due_at = ${nextDueAt},
            escalation_minutes = ${nextEscalation},
            reminder_generation = ${nextGeneration},
            updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
        RETURNING ${TASK_COLUMNS}
      `);
      const task = mapTask(updatedRows[0] as Record<string, unknown>);
      const kind =
        existing.assigneeUserId !== task.assigneeUserId
          ? "reassigned"
          : existing.dueAt !== task.dueAt
            ? "due_changed"
            : "assignment_updated";
      const change = await insertChange({
        taskId: task.id,
        actorUserId: input.actorUserId,
        kind,
        reason: input.reason,
        change: {
          previousAssigneeUserId: existing.assigneeUserId,
          assigneeUserId: task.assigneeUserId,
          previousDueAt: existing.dueAt,
          dueAt: task.dueAt,
          previousEscalationMinutes: existing.escalationMinutes,
          escalationMinutes: task.escalationMinutes,
          reminderGeneration: task.reminderGeneration,
        },
        at: input.at,
      });
      return {
        task,
        change,
        previousAssigneeUserId: existing.assigneeUserId,
        previousDueAt: existing.dueAt,
      };
    },

    async updateState(input: TaskStateInput): Promise<TaskStateOutcome> {
      if (!Number.isSafeInteger(input.at) || input.at < 0) {
        throw new Error("at must be a safe integer");
      }
      const existing = await getLocked(input.id);
      if (!existing) return { status: "not_found" };
      if (!canTransitionTaskState(existing.state, input.state)) {
        return { status: "invalid_transition", from: existing.state, to: input.state };
      }
      if (existing.state === input.state) {
        return {
          status: "ok",
          task: existing,
          change: null,
          previousState: existing.state,
          changed: false,
        };
      }
      const previousState = existing.state;
      const invalidates =
        previousState === "done" ||
        previousState === "cancelled" ||
        input.state === "done" ||
        input.state === "cancelled";
      const nextGeneration = invalidates
        ? existing.reminderGeneration + 1
        : existing.reminderGeneration;
      const updatedRows = await session.all<Record<string, unknown>>(sql`
        UPDATE task
        SET state = ${input.state},
            reminder_generation = ${nextGeneration},
            updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.id}
        RETURNING ${TASK_COLUMNS}
      `);
      const task = mapTask(updatedRows[0] as Record<string, unknown>);
      const kind =
        input.state === "done"
          ? "completed"
          : input.state === "cancelled"
            ? "cancelled"
            : input.state === "open" && (previousState === "done" || previousState === "cancelled")
              ? "reopened"
              : input.state === "in_progress"
                ? "started"
                : "reopened";
      const change = await insertChange({
        taskId: task.id,
        actorUserId: input.actorUserId,
        kind,
        reason: input.reason,
        change: {
          fromState: previousState,
          toState: task.state,
          reminderGeneration: task.reminderGeneration,
        },
        at: input.at,
      });
      return {
        status: "ok",
        task,
        change,
        previousState,
        changed: true,
      };
    },

    async listChanges(taskId: string): Promise<readonly TaskChangeRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${CHANGE_COLUMNS} FROM task_change
        WHERE task_id = ${taskId}
        ORDER BY seq ASC
      `);
      return rows.map(mapChange);
    },
  };
}
