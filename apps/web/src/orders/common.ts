import type {
  OrderHistoryKind,
  OrderHistoryRecord,
  OrderMilestoneRecord,
  OrderProgressFactRecord,
  ServiceOrderRecord,
  UnitOfWorkContext,
} from "@sbp/database";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY, type PolicySnapshot } from "@sbp/permissions";

export class OrderError extends Error {
  readonly code: string;
  readonly httpStatus: 400 | 401 | 403 | 404 | 409;
  constructor(code: string, message: string, httpStatus: 400 | 401 | 403 | 404 | 409) {
    super(message);
    this.name = "OrderError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export function requireOrdersAbility(snapshot: PolicySnapshot, userId: string): void {
  const decision = evaluatePolicy(snapshot, {
    userId,
    ability: "orders.advance",
    scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
  });
  if (!decision.allowed) {
    throw new OrderError("FORBIDDEN", "You do not have access to manage service orders.", 403);
  }
}

export function milestoneView(record: OrderMilestoneRecord) {
  return {
    id: record.id,
    orderId: record.orderId,
    position: record.position,
    title: record.title,
    dueAt: record.dueAt,
    customerVisible: record.customerVisible,
    required: record.required,
    completedAt: record.completedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}
export function progressFactView(record: OrderProgressFactRecord) {
  return {
    id: record.id,
    orderId: record.orderId,
    seq: record.seq,
    summary: record.summary,
    public: record.public,
    createdAt: record.createdAt,
  };
}
export function historyView(record: OrderHistoryRecord) {
  return {
    id: record.id,
    orderId: record.orderId,
    seq: record.seq,
    kind: record.kind,
    fromState: record.fromState,
    toState: record.toState,
    reason: record.reason,
    actorUserId: record.actorUserId,
    change: record.change,
    at: record.at,
  };
}
export function buildPortalOrderProjection(
  order: ServiceOrderRecord,
  milestones: readonly OrderMilestoneRecord[],
  facts: readonly OrderProgressFactRecord[],
) {
  return {
    id: order.id,
    state: order.state,
    version: order.version,
    milestones: milestones
      .filter((milestone) => milestone.customerVisible)
      .map((milestone) => ({
        id: milestone.id,
        position: milestone.position,
        title: milestone.title,
        dueAt: milestone.dueAt,
        completedAt: milestone.completedAt,
      })),
    progressFacts: facts
      .filter((fact) => fact.public)
      .map((fact) => ({
        id: fact.id,
        seq: fact.seq,
        summary: fact.summary,
        createdAt: fact.createdAt,
      })),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export async function buildOrderView(tx: UnitOfWorkContext, order: ServiceOrderRecord) {
  const contact = await tx.crm.getContact(order.contactId);
  const milestones = await tx.orders.listMilestones(order.id);
  const facts = await tx.orders.listProgressFacts(order.id);
  const history = await tx.orders.listHistory(order.id);
  return {
    id: order.id,
    sourceKey: order.sourceKey,
    contactId: order.contactId,
    contactDisplay: contact?.display ?? order.contactId,
    assignedUserId: order.assignedUserId,
    agreement: order.agreement,
    state: order.state,
    checklistId: order.checklistId,
    version: order.version,
    milestones: milestones.map(milestoneView),
    progressFacts: facts.map(progressFactView),
    history: history.map(historyView),
    portalPreview: buildPortalOrderProjection(order, milestones, facts),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export async function validateChecklistForOrder(
  tx: UnitOfWorkContext,
  contactId: string,
  checklistId: string,
): Promise<void> {
  const checklist = await tx.documents.getChecklist(checklistId);
  if (!checklist || checklist.contactId !== contactId) {
    throw new OrderError(
      "ORDER_CHECKLIST_INVALID",
      "The document checklist does not belong to this contact.",
      400,
    );
  }
}

export async function checklistComplete(
  tx: UnitOfWorkContext,
  checklistId: string | null,
): Promise<boolean> {
  if (checklistId === null) return true;
  const checklist = await tx.documents.getChecklist(checklistId);
  if (!checklist) return false;
  if (checklist.state === "completed") return true;
  const items = await tx.documents.listItems(checklist.id);
  return (
    items.length > 0 &&
    items.filter((item) => item.required).every((item) => item.state === "accepted")
  );
}

export async function appendHistory(
  tx: UnitOfWorkContext,
  input: {
    readonly orderId: string;
    readonly kind: OrderHistoryKind;
    readonly fromState: ServiceOrderRecord["state"] | null;
    readonly toState: ServiceOrderRecord["state"] | null;
    readonly reason: string;
    readonly actorUserId: string;
    readonly change: Record<string, unknown>;
    readonly at: number;
  },
): Promise<OrderHistoryRecord> {
  const history = await tx.orders.listHistory(input.orderId);
  const seq = (history[history.length - 1]?.seq ?? 0) + 1;
  return tx.orders.createHistory({
    orderId: input.orderId,
    seq,
    kind: input.kind,
    fromState: input.fromState,
    toState: input.toState,
    reason: input.reason,
    actorUserId: input.actorUserId,
    change: input.change,
    at: input.at,
  });
}
