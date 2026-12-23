import {
  taskAssignmentRequestSchema,
  taskAssignmentResponseSchema,
  taskCreateRequestSchema,
  taskDetailResponseSchema,
  taskListResponseSchema,
  taskResponseSchema,
  taskStateRequestSchema,
  taskStateResponseSchema,
} from "@sbp/contracts";
import { nextTaskOccurrence } from "@sbp/core";
import type { CrmContactRecord } from "@sbp/database";
import type { Hono } from "hono";
import { recalculateLeadScoresForContact } from "../../crm";
import {
  actorCanAccessTaskTarget,
  assigneeCanReceiveTask,
  canUseTasks,
  emitTaskAssignedEvent,
  scheduleTaskEscalation,
  scheduleTaskReminder,
  taskChangeView,
  taskView,
} from "../../tasks";
import { type ApiDependencies, errorBody, requestTraceId, sendError, TRACE_HEADER } from "../core";

export function registerTaskRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.post("/tasks", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = taskCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check the task title, assignee, target, due date, priority and source key.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (
      parsed.data.recurrence &&
      (parsed.data.dueAt === undefined ||
        parsed.data.dueAt === null ||
        (parsed.data.recurrence.until !== undefined &&
          parsed.data.recurrence.until !== null &&
          parsed.data.recurrence.until < parsed.data.dueAt))
    ) {
      return sendError(
        c,
        400,
        "INVALID_REQUEST",
        "Recurring tasks require a due date and an until date not before it.",
      );
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        if (!canUseTasks(snapshot, session.user.id)) return { kind: "forbidden" as const };
        const contact = await tx.crm.getContact(parsed.data.target);
        if (!contact || contact.state === "merged") return { kind: "target_missing" as const };
        if (!actorCanAccessTaskTarget(snapshot, session.user.id, contact)) {
          return { kind: "forbidden" as const };
        }
        if (!(await tx.scopeRecords.userExists(parsed.data.assigneeUserId))) {
          return { kind: "invalid_user" as const };
        }
        if (!assigneeCanReceiveTask(snapshot, parsed.data.assigneeUserId, contact)) {
          return { kind: "assignee_forbidden" as const };
        }
        const outcome = await tx.tasks.createTask({
          title: parsed.data.title,
          assigneeUserId: parsed.data.assigneeUserId,
          target: parsed.data.target,
          dueAt: parsed.data.dueAt ?? null,
          priority: parsed.data.priority ?? 3,
          sourceKey: parsed.data.sourceKey,
          actorUserId: session.user.id,
          reason: parsed.data.reason ?? "created",
          ...(parsed.data.recurrence
            ? {
                recurrenceFrequency: parsed.data.recurrence.frequency,
                recurrenceInterval: parsed.data.recurrence.interval ?? 1,
                recurrenceUntil: parsed.data.recurrence.until ?? null,
              }
            : {}),
          escalationMinutes: parsed.data.escalationMinutes ?? null,
          at,
        });
        if (!outcome.created) return { kind: "replayed" as const, task: outcome.task };
        await scheduleTaskReminder(tx, outcome.task, traceId, at);
        await scheduleTaskEscalation(tx, outcome.task, traceId, at);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "task.created",
          targetKey: `task:${outcome.task.id}`,
          outcome: "success",
          change: {
            taskId: outcome.task.id,
            assigneeUserId: outcome.task.assigneeUserId,
            target: outcome.task.target,
            dueAt: outcome.task.dueAt,
            priority: outcome.task.priority,
            state: outcome.task.state,
            reminderGeneration: outcome.task.reminderGeneration,
            recurrenceFrequency: outcome.task.recurrenceFrequency,
            recurrenceInterval: outcome.task.recurrenceInterval,
            recurrenceUntil: outcome.task.recurrenceUntil,
            escalationMinutes: outcome.task.escalationMinutes,
            parentTaskId: outcome.task.parentTaskId,
            revision: outcome.task.revision,
          },
          trace: traceId,
          at,
        });
        await emitTaskAssignedEvent(tx, outcome.task, traceId, at);
        return { kind: "created" as const, task: outcome.task };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to create tasks for that target.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "target_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "TASK_TARGET_NOT_FOUND",
          "That task target does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "invalid_user") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "assigneeUserId must reference an existing user.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "assignee_forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "TASK_ASSIGNEE_FORBIDDEN",
          "The assignee cannot access the task target.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        taskResponseSchema.parse({ task: taskView(result.task, at) }),
        result.kind === "created" ? 201 : 200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/tasks", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const assigneeParam = c.req.query("assignee");
    const stateParam = c.req.query("state");
    const overdueParam = c.req.query("overdue");
    const targetParam = c.req.query("target");
    if (
      (stateParam !== undefined &&
        stateParam !== "open" &&
        stateParam !== "in_progress" &&
        stateParam !== "done" &&
        stateParam !== "cancelled") ||
      (overdueParam !== undefined && overdueParam !== "true" && overdueParam !== "false")
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check the state and overdue filters.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        if (!canUseTasks(snapshot, session.user.id)) return { kind: "forbidden" as const };
        const allTasks = await tx.tasks.listTasks();
        const contactCache = new Map<string, CrmContactRecord | null>();
        type Visible = { task: (typeof allTasks)[number] };
        const visible: Visible[] = [];
        for (const task of allTasks) {
          if (!contactCache.has(task.target)) {
            contactCache.set(task.target, await tx.crm.getContact(task.target));
          }
          const contact = contactCache.get(task.target) ?? null;
          if (!contact || !actorCanAccessTaskTarget(snapshot, session.user.id, contact)) continue;
          if (assigneeParam === "me" && task.assigneeUserId !== session.user.id) continue;
          if (
            assigneeParam !== undefined &&
            assigneeParam !== "all" &&
            assigneeParam !== "me" &&
            task.assigneeUserId !== assigneeParam
          ) {
            continue;
          }
          if (stateParam !== undefined && task.state !== stateParam) continue;
          if (targetParam !== undefined && task.target !== targetParam) continue;
          const view = taskView(task, at);
          if (overdueParam === "true" && !view.overdue) continue;
          if (overdueParam === "false" && view.overdue) continue;
          visible.push({ task });
        }
        return {
          kind: "ok" as const,
          response: {
            tasks: visible.map((entry) => taskView(entry.task, at)),
            now: at,
          },
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to tasks.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      return c.json(taskListResponseSchema.parse(result.response), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/tasks/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        if (!canUseTasks(snapshot, session.user.id)) return { kind: "forbidden" as const };
        const task = await tx.tasks.getTask(c.req.param("id"));
        if (!task) return { kind: "missing" as const };
        const contact = await tx.crm.getContact(task.target);
        if (!contact || !actorCanAccessTaskTarget(snapshot, session.user.id, contact)) {
          return { kind: "missing" as const };
        }
        const changes = await tx.tasks.listChanges(task.id);
        return {
          kind: "ok" as const,
          response: {
            task: taskView(task, at),
            changes: changes.map(taskChangeView),
          },
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to tasks.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "TASK_NOT_FOUND",
          "That task does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      return c.json(taskDetailResponseSchema.parse(result.response), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/tasks/:id/assignment", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = taskAssignmentRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check the assignee userId, optional dueAt and reason.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        if (!canUseTasks(snapshot, session.user.id)) return { kind: "forbidden" as const };
        const task = await tx.tasks.getTask(c.req.param("id"));
        if (!task) return { kind: "missing" as const };
        const contact = await tx.crm.getContact(task.target);
        if (!contact) return { kind: "target_missing" as const };
        if (!actorCanAccessTaskTarget(snapshot, session.user.id, contact)) {
          return { kind: "forbidden" as const };
        }
        if (task.state === "done" || task.state === "cancelled") {
          return { kind: "state_conflict" as const };
        }
        if (!(await tx.scopeRecords.userExists(parsed.data.userId))) {
          return { kind: "invalid_user" as const };
        }
        if (!assigneeCanReceiveTask(snapshot, parsed.data.userId, contact)) {
          return { kind: "assignee_forbidden" as const };
        }
        const outcome = await tx.tasks.updateAssignment({
          id: task.id,
          assigneeUserId: parsed.data.userId,
          setDue: parsed.data.dueAt !== undefined,
          dueAt: parsed.data.dueAt ?? null,
          setEscalation: parsed.data.escalationMinutes !== undefined,
          escalationMinutes: parsed.data.escalationMinutes ?? null,
          reason:
            parsed.data.reason && parsed.data.reason.length > 0
              ? parsed.data.reason
              : "assignment_updated",
          actorUserId: session.user.id,
          at,
        });
        if (!outcome) return { kind: "missing" as const };
        await scheduleTaskReminder(tx, outcome.task, traceId, at);
        await scheduleTaskEscalation(tx, outcome.task, traceId, at);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "task.assigned",
          targetKey: `task:${outcome.task.id}`,
          outcome: "success",
          change: {
            taskId: outcome.task.id,
            previousAssigneeUserId: outcome.previousAssigneeUserId,
            assigneeUserId: outcome.task.assigneeUserId,
            previousDueAt: outcome.previousDueAt,
            dueAt: outcome.task.dueAt,
            escalationMinutes: outcome.task.escalationMinutes,
            reminderGeneration: outcome.task.reminderGeneration,
            revision: outcome.task.revision,
          },
          trace: traceId,
          at,
        });
        await emitTaskAssignedEvent(tx, outcome.task, traceId, at);
        return { kind: "ok" as const, task: outcome.task };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to reassign that task.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "TASK_NOT_FOUND",
          "That task does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "target_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "TASK_TARGET_NOT_FOUND",
          "That task target does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "invalid_user") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "userId must reference an existing user.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "assignee_forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "TASK_ASSIGNEE_FORBIDDEN",
          "The assignee cannot access the task target.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "state_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "TASK_STATE_CONFLICT",
          "Reopen the task before reassigning it.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        taskAssignmentResponseSchema.parse({
          version: result.task.revision,
          task: taskView(result.task, at),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/tasks/:id/state", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = taskStateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "state must be open, in_progress, done or cancelled.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        if (!canUseTasks(snapshot, session.user.id)) return { kind: "forbidden" as const };
        const existing = await tx.tasks.getTask(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        const contact = await tx.crm.getContact(existing.target);
        if (!contact) return { kind: "target_missing" as const };
        if (!actorCanAccessTaskTarget(snapshot, session.user.id, contact)) {
          return { kind: "forbidden" as const };
        }
        const outcome = await tx.tasks.updateState({
          id: existing.id,
          state: parsed.data.state,
          reason:
            parsed.data.reason && parsed.data.reason.length > 0
              ? parsed.data.reason
              : "state_changed",
          actorUserId: session.user.id,
          at,
        });
        if (outcome.status === "not_found") return { kind: "missing" as const };
        if (outcome.status === "invalid_transition") {
          return { kind: "state_conflict" as const, from: outcome.from, to: outcome.to };
        }
        if (!outcome.changed) return { kind: "ok" as const, task: outcome.task };
        let activityCreated = false;
        if (outcome.task.state === "done") {
          const activity = await tx.crm.createActivityIfAbsent({
            contactId: contact.id,
            sourceKey: `task.completed:${outcome.task.id}`,
            kind: "task.completed",
            at,
            summary: {
              taskId: outcome.task.id,
              assigneeUserId: outcome.task.assigneeUserId,
              priority: outcome.task.priority,
            },
            createdAt: at,
          });
          activityCreated = activity.created;
          if (activity.created) await recalculateLeadScoresForContact(tx, contact.id, at);
        }
        if (
          outcome.task.state === "open" &&
          (outcome.previousState === "done" || outcome.previousState === "cancelled")
        ) {
          await scheduleTaskReminder(tx, outcome.task, traceId, at);
          await scheduleTaskEscalation(tx, outcome.task, traceId, at);
        }
        let recurringTaskId: string | null = null;
        if (outcome.task.state === "done" && outcome.task.recurrenceFrequency !== null) {
          const baseDue = outcome.task.dueAt ?? at;
          const nextDue = nextTaskOccurrence(
            baseDue,
            outcome.task.recurrenceFrequency,
            outcome.task.recurrenceInterval,
          );
          if (outcome.task.recurrenceUntil === null || nextDue <= outcome.task.recurrenceUntil) {
            const next = await tx.tasks.createTask({
              title: outcome.task.title,
              assigneeUserId: outcome.task.assigneeUserId,
              target: outcome.task.target,
              dueAt: nextDue,
              priority: outcome.task.priority,
              sourceKey: `task-recurrence:${outcome.task.id}:${nextDue}`,
              actorUserId: session.user.id,
              reason: `recurrence of ${outcome.task.id}`,
              recurrenceFrequency: outcome.task.recurrenceFrequency,
              recurrenceInterval: outcome.task.recurrenceInterval,
              recurrenceUntil: outcome.task.recurrenceUntil,
              escalationMinutes: outcome.task.escalationMinutes,
              parentTaskId: outcome.task.id,
              at,
            });
            if (next.created) {
              recurringTaskId = next.task.id;
              await scheduleTaskReminder(tx, next.task, traceId, at);
              await scheduleTaskEscalation(tx, next.task, traceId, at);
              await tx.audit.append({
                actorKey: `user:${session.user.id}`,
                action: "task.recurrence_created",
                targetKey: `task:${next.task.id}`,
                outcome: "success",
                change: {
                  taskId: next.task.id,
                  parentTaskId: outcome.task.id,
                  dueAt: nextDue,
                  recurrenceFrequency: next.task.recurrenceFrequency,
                  recurrenceInterval: next.task.recurrenceInterval,
                  reminderGeneration: next.task.reminderGeneration,
                  revision: next.task.revision,
                },
                trace: traceId,
                at,
              });
              await emitTaskAssignedEvent(tx, next.task, traceId, at);
            }
          }
        }
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "task.state_changed",
          targetKey: `task:${outcome.task.id}`,
          outcome: "success",
          change: {
            taskId: outcome.task.id,
            fromState: outcome.previousState,
            toState: outcome.task.state,
            reminderGeneration: outcome.task.reminderGeneration,
            revision: outcome.task.revision,
            activityCreated,
            recurringTaskId,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, task: outcome.task };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to update that task.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "TASK_NOT_FOUND",
          "That task does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "target_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "TASK_TARGET_NOT_FOUND",
          "That task target does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "state_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "TASK_STATE_CONFLICT",
          `A task cannot move from ${result.from} to ${result.to}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        taskStateResponseSchema.parse({
          version: result.task.revision,
          task: taskView(result.task, at),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });
}
