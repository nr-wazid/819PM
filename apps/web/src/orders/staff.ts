import { randomUUID } from "node:crypto";
import type { OrderState } from "@sbp/contracts";
import type {
  QuoteRecord,
  QuoteRevisionRecord,
  ServiceOrderRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import type { PolicySnapshot } from "@sbp/permissions";
import { awardOrderCompletion } from "../loyalty";
import { emitTaskAssignedEvent, scheduleTaskReminder } from "../tasks";
import {
  appendHistory,
  buildOrderView,
  checklistComplete,
  followUpView,
  OrderError,
  requireOrdersAbility,
  validateChecklistForOrder,
} from "./common";

export async function createDirectOrder(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  input: {
    readonly sourceKey: string;
    readonly contactId: string;
    readonly assignedUserId: string;
    readonly agreement?: Record<string, unknown>;
    readonly checklistId?: string | null;
    readonly milestones?: readonly {
      readonly title: string;
      readonly dueAt?: number | null;
      readonly customerVisible?: boolean;
      readonly required?: boolean;
    }[];
  },
  at: number,
  traceId: string,
) {
  requireOrdersAbility(snapshot, actorUserId);
  const existing = await tx.orders.getOrderBySourceKey(input.sourceKey);
  if (existing) {
    if (
      existing.contactId !== input.contactId ||
      existing.assignedUserId !== input.assignedUserId
    ) {
      throw new OrderError(
        "ORDER_SOURCE_CONFLICT",
        "sourceKey already belongs to another order.",
        409,
      );
    }
    return { order: await buildOrderView(tx, existing), created: false };
  }
  const contact = await tx.crm.getContact(input.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new OrderError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  if (!(await tx.scopeRecords.userExists(input.assignedUserId))) {
    throw new OrderError("INVALID_REQUEST", "assignedUserId must reference an existing user.", 400);
  }
  if (input.checklistId) {
    await validateChecklistForOrder(tx, contact.id, input.checklistId);
  }
  const agreement = input.agreement ?? { type: "direct" };
  const order = await tx.orders.createOrder({
    sourceKey: input.sourceKey,
    contactId: contact.id,
    assignedUserId: input.assignedUserId,
    agreement,
    checklistId: input.checklistId ?? null,
    at,
  });
  const milestones = input.milestones ?? [
    { title: "Delivery", required: true, customerVisible: true },
  ];
  for (const [position, milestone] of milestones.entries()) {
    await tx.orders.createMilestone({
      orderId: order.id,
      position,
      title: milestone.title,
      dueAt: milestone.dueAt ?? null,
      customerVisible: milestone.customerVisible ?? true,
      required: milestone.required ?? true,
      at,
    });
  }
  await appendHistory(tx, {
    orderId: order.id,
    kind: "created",
    fromState: null,
    toState: "planned",
    reason: "created",
    actorUserId,
    change: { milestoneCount: milestones.length, checklistId: order.checklistId },
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "order.created",
    targetKey: `order:${order.id}`,
    outcome: "success",
    change: {
      orderId: order.id,
      contactId: contact.id,
      assignedUserId: order.assignedUserId,
      state: order.state,
      version: order.version,
      milestoneCount: milestones.length,
      checklistId: order.checklistId,
    },
    trace: traceId,
    at,
  });
  return { order: await buildOrderView(tx, order), created: true };
}

export async function createOrderFromQuoteAcceptance(
  tx: UnitOfWorkContext,
  quote: QuoteRecord,
  revision: QuoteRevisionRecord,
  actingUserId: string,
  decisionEvidenceId: string | null,
  at: number,
  traceId: string,
): Promise<ServiceOrderRecord> {
  const sourceKey = `quote:${quote.id}:${revision.id}`;
  const existing = await tx.orders.getOrderBySourceKey(sourceKey);
  if (existing) return existing;
  const contact = await tx.crm.getContact(quote.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new OrderError("CRM_CONTACT_NOT_FOUND", "That contact does not exist.", 404);
  }
  const assignedUserId =
    quote.createdByUserId ??
    contact.ownerUserId ??
    ((await tx.scopeRecords.userExists(actingUserId)) ? actingUserId : null);
  if (!assignedUserId) {
    throw new OrderError("INVALID_REQUEST", "An order assignee is required.", 400);
  }
  const agreement = {
    type: "quote" as const,
    quoteId: quote.id,
    revisionId: revision.id,
    revisionNumber: revision.number,
    revisionDigest: revision.contentDigest,
    currency: revision.currency,
    totalMinor: revision.totalMinor,
    terms: revision.terms,
    lines: revision.lines.map((line) => ({ ...line })),
    templateSnapshot: revision.templateSnapshot,
    approvalRequirement: revision.approvalRequirement,
    acceptedAt: at,
    decisionEvidenceId,
  };
  const order = await tx.orders.createOrder({
    sourceKey,
    contactId: contact.id,
    assignedUserId,
    agreement,
    checklistId: null,
    at,
  });
  const milestones = [{ title: "Kickoff", required: true, customerVisible: true }];
  for (const [position, milestone] of milestones.entries()) {
    await tx.orders.createMilestone({
      orderId: order.id,
      position,
      title: milestone.title,
      dueAt: null,
      customerVisible: milestone.customerVisible,
      required: milestone.required,
      at,
    });
  }
  await appendHistory(tx, {
    orderId: order.id,
    kind: "created",
    fromState: null,
    toState: "planned",
    reason: "quote_accepted",
    actorUserId: actingUserId,
    change: {
      quoteId: quote.id,
      revisionId: revision.id,
      revisionDigest: revision.contentDigest,
      templateVersion: revision.templateSnapshot?.version ?? null,
      approvalRequirement: revision.approvalRequirement,
      milestoneCount: milestones.length,
    },
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actingUserId}`,
    action: "order.created",
    targetKey: `order:${order.id}`,
    outcome: "success",
    change: {
      orderId: order.id,
      contactId: contact.id,
      assignedUserId,
      state: order.state,
      version: order.version,
      quoteId: quote.id,
      revisionId: revision.id,
      totalMinor: revision.totalMinor,
      currency: revision.currency,
      templateVersion: revision.templateSnapshot?.version ?? null,
      approvalRequirement: revision.approvalRequirement,
      decisionEvidenceBound: decisionEvidenceId !== null,
      acceptedAt: at,
      milestoneCount: milestones.length,
    },
    trace: traceId,
    at,
  });
  return order;
}

const ALLOWED_TRANSITIONS: Readonly<Record<OrderState, readonly OrderState[]>> = {
  planned: ["active", "waiting", "cancelled"],
  active: ["waiting", "completed", "cancelled"],
  waiting: ["active", "completed", "cancelled"],
  completed: ["active"],
  cancelled: ["planned"],
};

export async function transitionOrder(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  orderId: string,
  target: OrderState,
  reason: string | undefined,
  at: number,
  traceId: string,
) {
  requireOrdersAbility(snapshot, actorUserId);
  const order = await tx.orders.getOrderForUpdate(orderId);
  if (!order) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  if (target === order.state) {
    return { orderId: order.id, state: order.state, version: order.version };
  }
  if (!ALLOWED_TRANSITIONS[order.state].includes(target)) {
    throw new OrderError(
      "ORDER_TRANSITION_INVALID",
      `Cannot move an order from ${order.state} to ${target}.`,
      409,
    );
  }
  const reopening =
    (order.state === "completed" && target === "active") ||
    (order.state === "cancelled" && target === "planned");
  const trimmedReason = reason?.trim() ?? "";
  if (reopening && trimmedReason.length === 0) {
    throw new OrderError("ORDER_REASON_REQUIRED", "Reopening an order requires a reason.", 400);
  }
  if (target === "completed") {
    const milestones = await tx.orders.listMilestones(order.id);
    const incomplete = milestones.find(
      (milestone) => milestone.required && milestone.completedAt === null,
    );
    if (incomplete) {
      throw new OrderError(
        "ORDER_MILESTONE_INCOMPLETE",
        `Required milestone "${incomplete.title}" is not complete.`,
        409,
      );
    }
    if (!(await checklistComplete(tx, order.checklistId))) {
      throw new OrderError(
        "ORDER_DOCUMENTS_INCOMPLETE",
        "Required documents are not complete.",
        409,
      );
    }
  }
  const updated = await tx.orders.updateOrderState({ id: order.id, state: target, at });
  if (!updated) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  await appendHistory(tx, {
    orderId: order.id,
    kind: reopening ? "reopened" : "transitioned",
    fromState: order.state,
    toState: target,
    reason: trimmedReason,
    actorUserId,
    change: { version: updated.version, reopening },
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "order.transitioned",
    targetKey: `order:${order.id}`,
    outcome: "success",
    change: {
      orderId: order.id,
      fromState: order.state,
      toState: target,
      version: updated.version,
      reopened: reopening,
      reasonProvided: trimmedReason.length > 0,
    },
    trace: traceId,
    at,
  });
  if (target === "completed") {
    const streamSequence = await tx.outbox.nextStreamSequence("order", order.id);
    await tx.outbox.append({
      aggregateType: "order",
      aggregateId: order.id,
      streamSequence,
      eventType: "order.completed",
      eventVersion: 1,
      occurredAt: at,
      trace: traceId,
      payload: { orderId: order.id, version: updated.version },
      availableAt: at,
    });
    await awardOrderCompletion(tx, updated, at, traceId);
  }
  return { orderId: updated.id, state: updated.state, version: updated.version };
}

export async function completeOrderMilestone(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  orderId: string,
  milestoneId: string,
  at: number,
  traceId: string,
) {
  requireOrdersAbility(snapshot, actorUserId);
  const order = await tx.orders.getOrderForUpdate(orderId);
  if (!order) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  const milestone = await tx.orders.getMilestone(milestoneId);
  if (!milestone || milestone.orderId !== order.id) {
    throw new OrderError("ORDER_MILESTONE_NOT_FOUND", "That order milestone does not exist.", 404);
  }
  if (order.state === "completed" || order.state === "cancelled") {
    throw new OrderError(
      "ORDER_TRANSITION_INVALID",
      "Reopen the order before changing milestones.",
      409,
    );
  }
  if (milestone.completedAt !== null) {
    return buildOrderView(tx, order);
  }
  await tx.orders.completeMilestone({ id: milestone.id, completedAt: at, at });
  const updated = await tx.orders.touchOrder({ id: order.id, at });
  if (!updated) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  await appendHistory(tx, {
    orderId: order.id,
    kind: "milestone_completed",
    fromState: order.state,
    toState: order.state,
    reason: "milestone_completed",
    actorUserId,
    change: { milestoneId: milestone.id, position: milestone.position, version: updated.version },
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "order.milestone_completed",
    targetKey: `order:${order.id}`,
    outcome: "success",
    change: {
      orderId: order.id,
      milestoneId: milestone.id,
      position: milestone.position,
      version: updated.version,
    },
    trace: traceId,
    at,
  });
  return buildOrderView(tx, updated);
}

export async function addOrderProgress(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  orderId: string,
  input: { readonly summary: string; readonly public: boolean },
  at: number,
  traceId: string,
) {
  requireOrdersAbility(snapshot, actorUserId);
  const order = await tx.orders.getOrderForUpdate(orderId);
  if (!order) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  const facts = await tx.orders.listProgressFacts(order.id);
  const seq = (facts[facts.length - 1]?.seq ?? 0) + 1;
  const fact = await tx.orders.createProgressFact({
    orderId: order.id,
    seq,
    summary: input.summary,
    public: input.public,
    at,
  });
  const updated = await tx.orders.touchOrder({ id: order.id, at });
  if (!updated) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  await appendHistory(tx, {
    orderId: order.id,
    kind: "progress_added",
    fromState: order.state,
    toState: order.state,
    reason: "progress_added",
    actorUserId,
    change: { factId: fact.id, seq, public: input.public, version: updated.version },
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "order.progress_recorded",
    targetKey: `order:${order.id}`,
    outcome: "success",
    change: {
      orderId: order.id,
      factId: fact.id,
      seq,
      public: input.public,
      version: updated.version,
    },
    trace: traceId,
    at,
  });
  return fact;
}

export async function listOrders(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  filter: { contactId?: string; state?: OrderState } = {},
) {
  requireOrdersAbility(snapshot, actorUserId);
  const records = await tx.orders.listOrders(filter);
  const views = [];
  for (const record of records) views.push(await buildOrderView(tx, record));
  return views;
}

export async function getOrder(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  orderId: string,
) {
  requireOrdersAbility(snapshot, actorUserId);
  const order = await tx.orders.getOrder(orderId);
  if (!order) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  return buildOrderView(tx, order);
}

export async function assignOrder(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  orderId: string,
  input: { readonly assigneeUserId: string; readonly reason?: string },
  at: number,
  traceId: string,
) {
  requireOrdersAbility(snapshot, actorUserId);
  const order = await tx.orders.getOrderForUpdate(orderId);
  if (!order) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  if (!(await tx.scopeRecords.userExists(input.assigneeUserId))) {
    throw new OrderError("INVALID_REQUEST", "assigneeUserId must reference an existing user.", 400);
  }
  if (order.assignedUserId === input.assigneeUserId) {
    return { order: await buildOrderView(tx, order), replayed: true };
  }
  const reason = input.reason?.trim() ?? "";
  const updated = await tx.orders.updateOrderAssignment({
    id: order.id,
    assignedUserId: input.assigneeUserId,
    at,
  });
  if (!updated) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  await tx.orders.createAssignment({
    orderId: order.id,
    fromUserId: order.assignedUserId,
    toUserId: input.assigneeUserId,
    reason,
    actorUserId,
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "order.assigned",
    targetKey: `order:${order.id}`,
    outcome: "success",
    change: {
      orderId: order.id,
      fromUserId: order.assignedUserId,
      toUserId: input.assigneeUserId,
      version: updated.version,
      reasonProvided: reason.length > 0,
    },
    trace: traceId,
    at,
  });
  return { order: await buildOrderView(tx, updated), replayed: false };
}

export async function createOrderFollowUp(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  orderId: string,
  input: {
    readonly sourceKey: string;
    readonly title: string;
    readonly assigneeUserId: string;
    readonly dueAt?: number | null;
    readonly priority?: number;
    readonly reason?: string;
  },
  at: number,
  traceId: string,
) {
  requireOrdersAbility(snapshot, actorUserId);
  const order = await tx.orders.getOrderForUpdate(orderId);
  if (!order) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  if (order.state === "cancelled") {
    throw new OrderError(
      "ORDER_FOLLOW_UP_STATE_INVALID",
      "Cancelled orders cannot receive new follow-ups.",
      409,
    );
  }
  const existing = await tx.orders.getFollowUpBySourceKey(input.sourceKey);
  if (existing) {
    if (
      existing.orderId !== order.id ||
      existing.title !== input.title ||
      existing.assigneeUserId !== input.assigneeUserId ||
      existing.dueAt !== (input.dueAt ?? null) ||
      existing.priority !== (input.priority ?? 3)
    ) {
      throw new OrderError(
        "ORDER_FOLLOW_UP_SOURCE_CONFLICT",
        "sourceKey already belongs to a different order follow-up.",
        409,
      );
    }
    return {
      followUp: followUpView(existing),
      order: await buildOrderView(tx, order),
      replayed: true,
    };
  }
  if (!(await tx.scopeRecords.userExists(input.assigneeUserId))) {
    throw new OrderError("INVALID_REQUEST", "assigneeUserId must reference an existing user.", 400);
  }
  const followUpId = randomUUID();
  const dueAt = input.dueAt ?? null;
  const priority = input.priority ?? 3;
  const taskOutcome = await tx.tasks.createTask({
    title: input.title,
    assigneeUserId: input.assigneeUserId,
    target: order.contactId,
    dueAt,
    priority,
    sourceKey: `order_follow_up:${followUpId}`,
    actorUserId,
    reason: input.reason ?? "order_follow_up",
    at,
  });
  if (!taskOutcome.created) {
    throw new OrderError(
      "ORDER_FOLLOW_UP_SOURCE_CONFLICT",
      "A task for this follow-up already exists.",
      409,
    );
  }
  const task = taskOutcome.task;
  await scheduleTaskReminder(tx, task, traceId, at);
  const followUp = await tx.orders.createFollowUp({
    id: followUpId,
    orderId: order.id,
    sourceKey: input.sourceKey,
    title: input.title,
    assigneeUserId: input.assigneeUserId,
    dueAt,
    priority,
    taskId: task.id,
    reason: input.reason ?? null,
    createdByUserId: actorUserId,
    at,
  });
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "task.created",
    targetKey: `task:${task.id}`,
    outcome: "success",
    change: {
      taskId: task.id,
      assigneeUserId: task.assigneeUserId,
      target: task.target,
      dueAt: task.dueAt,
      priority: task.priority,
      state: task.state,
      sourceKey: task.sourceKey,
      orderFollowUpId: followUp.id,
    },
    trace: traceId,
    at,
  });
  await emitTaskAssignedEvent(tx, task, traceId, at);
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "order.follow_up_created",
    targetKey: `order:${order.id}`,
    outcome: "success",
    change: {
      orderId: order.id,
      followUpId: followUp.id,
      sourceKey: followUp.sourceKey,
      title: followUp.title,
      assigneeUserId: followUp.assigneeUserId,
      dueAt: followUp.dueAt,
      priority: followUp.priority,
      taskId: task.id,
    },
    trace: traceId,
    at,
  });
  return {
    followUp: followUpView(followUp),
    order: await buildOrderView(tx, order),
    replayed: false,
  };
}

export async function completeOrderFollowUp(
  tx: UnitOfWorkContext,
  snapshot: PolicySnapshot,
  actorUserId: string,
  orderId: string,
  followUpId: string,
  reason: string | undefined,
  at: number,
  traceId: string,
) {
  requireOrdersAbility(snapshot, actorUserId);
  const order = await tx.orders.getOrderForUpdate(orderId);
  if (!order) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  const existing = await tx.orders.getFollowUp(followUpId);
  if (!existing || existing.orderId !== order.id) {
    throw new OrderError("ORDER_FOLLOW_UP_NOT_FOUND", "That order follow-up does not exist.", 404);
  }
  if (existing.state === "done") {
    return {
      followUp: followUpView(existing),
      order: await buildOrderView(tx, order),
      replayed: true,
    };
  }
  if (existing.state === "cancelled") {
    throw new OrderError(
      "ORDER_FOLLOW_UP_STATE_INVALID",
      "Cancelled follow-ups cannot be completed.",
      409,
    );
  }
  const updated = await tx.orders.updateFollowUpState({
    id: existing.id,
    state: "done",
    at,
  });
  if (!updated) {
    throw new OrderError("ORDER_FOLLOW_UP_NOT_FOUND", "That order follow-up does not exist.", 404);
  }
  if (existing.taskId) {
    const taskOutcome = await tx.tasks.updateState({
      id: existing.taskId,
      state: "done",
      reason: reason?.trim() || "order_follow_up_completed",
      actorUserId,
      at,
    });
    if (taskOutcome.status === "ok" && taskOutcome.changed) {
      await tx.audit.append({
        actorKey: `user:${actorUserId}`,
        action: "task.state_changed",
        targetKey: `task:${taskOutcome.task.id}`,
        outcome: "success",
        change: {
          taskId: taskOutcome.task.id,
          fromState: taskOutcome.previousState,
          toState: taskOutcome.task.state,
          version: taskOutcome.task.revision,
          orderFollowUpId: existing.id,
        },
        trace: traceId,
        at,
      });
    }
  }
  await tx.audit.append({
    actorKey: `user:${actorUserId}`,
    action: "order.follow_up_completed",
    targetKey: `order:${order.id}`,
    outcome: "success",
    change: {
      orderId: order.id,
      followUpId: existing.id,
      taskId: existing.taskId,
      reasonProvided: (reason?.trim().length ?? 0) > 0,
    },
    trace: traceId,
    at,
  });
  return {
    followUp: followUpView(updated),
    order: await buildOrderView(tx, order),
    replayed: false,
  };
}
