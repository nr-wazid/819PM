import { isTaskOverdue } from "@sbp/core";
import type {
  CrmContactRecord,
  TaskChangeRecord,
  TaskRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import {
  canAccessOwnedResource,
  evaluatePolicy,
  OWNER_BOOTSTRAP_SCOPE_KEY,
  type PolicySnapshot,
} from "@sbp/permissions";
import { resolveCrmAccess } from "./crm";

export function taskView(task: TaskRecord, now: number) {
  return {
    id: task.id,
    title: task.title,
    assigneeUserId: task.assigneeUserId,
    target: task.target,
    dueAt: task.dueAt,
    priority: task.priority,
    state: task.state,
    sourceKey: task.sourceKey,
    reminderGeneration: task.reminderGeneration,
    recurrenceFrequency: task.recurrenceFrequency,
    recurrenceInterval: task.recurrenceInterval,
    recurrenceUntil: task.recurrenceUntil,
    escalationMinutes: task.escalationMinutes,
    parentTaskId: task.parentTaskId,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    revision: task.revision,
    overdue: isTaskOverdue(task, now),
  };
}

export function taskChangeView(change: TaskChangeRecord) {
  return {
    id: change.id,
    taskId: change.taskId,
    seq: change.seq,
    actorUserId: change.actorUserId,
    kind: change.kind,
    reason: change.reason,
    change: change.change,
    createdAt: change.createdAt,
  };
}

export function canUseTasks(snapshot: PolicySnapshot, userId: string): boolean {
  return evaluatePolicy(snapshot, {
    userId,
    ability: "tasks.assign",
    scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
  }).allowed;
}

export function actorCanAccessTaskTarget(
  snapshot: PolicySnapshot,
  userId: string,
  contact: CrmContactRecord,
): boolean {
  return resolveCrmAccess(snapshot, userId).canAccessContact(contact);
}

export function assigneeCanReceiveTask(
  snapshot: PolicySnapshot,
  userId: string,
  contact: CrmContactRecord,
): boolean {
  return (
    canUseTasks(snapshot, userId) &&
    canAccessOwnedResource(snapshot, userId, "crm.manage", contact.ownerUserId, contact.ownerUserId)
  );
}

export async function scheduleTaskReminder(
  tx: UnitOfWorkContext,
  task: TaskRecord,
  trace: string,
  at: number,
): Promise<void> {
  if (task.dueAt === null) return;
  if (task.state !== "open" && task.state !== "in_progress") return;
  await tx.jobs.enqueue({
    kind: "task.remind",
    dedupeKey: `task.remind:${task.id}:g${task.reminderGeneration}`,
    dueAt: task.dueAt,
    payload: { taskId: task.id, generation: task.reminderGeneration },
    trace,
    now: at,
  });
}

export async function scheduleTaskEscalation(
  tx: UnitOfWorkContext,
  task: TaskRecord,
  trace: string,
  at: number,
): Promise<void> {
  if (task.escalationMinutes === null || task.dueAt === null) return;
  if (task.state !== "open" && task.state !== "in_progress") return;
  await tx.jobs.enqueue({
    kind: "task.escalate",
    dedupeKey: `task.escalate:${task.id}:g${task.reminderGeneration}`,
    dueAt: task.dueAt + task.escalationMinutes * 60_000,
    payload: { taskId: task.id, generation: task.reminderGeneration },
    trace,
    now: at,
  });
}

export async function emitTaskAssignedEvent(
  tx: UnitOfWorkContext,
  task: TaskRecord,
  trace: string,
  at: number,
): Promise<void> {
  const streamSequence = await tx.outbox.nextStreamSequence("task", task.id);
  await tx.outbox.append({
    aggregateType: "task",
    aggregateId: task.id,
    streamSequence,
    eventType: "task.assigned",
    eventVersion: 1,
    occurredAt: at,
    trace,
    payload: { taskId: task.id, version: task.revision },
    availableAt: at,
  });
}
