import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  OrderAssignmentRecord,
  OrderFollowUpRecord,
  OrderFollowUpState,
  OrderHistoryKind,
  OrderHistoryRecord,
  OrderMilestoneRecord,
  OrderProgressFactRecord,
  OrderState,
  ServiceOrderRecord,
} from "./types";

export interface OrderSession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}
function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value)))
    return Number(value);
  throw new Error(`Expected numeric database value for ${field}`);
}
function nullableNumber(value: unknown, field: string): number | null {
  return value === null || value === undefined ? null : toNumber(value, field);
}
function nullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}
function toBoolean(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return value === "true" || value === "t" || value === "1";
}
function boolValue(dialect: DatabaseDialect, value: boolean): SQL | number {
  return dialect === "postgres" ? sql`${value}` : value ? 1 : 0;
}
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}

const ORDER_COLUMNS = sql`id, source_key, contact_id, assigned_user_id, agreement, state, checklist_id, version, created_at, updated_at`;
const MILESTONE_COLUMNS = sql`id, order_id, position, title, due_at, customer_visible, required, completed_at, created_at, updated_at`;
const FACT_COLUMNS = sql`id, order_id, seq, summary, public, created_at`;
const HISTORY_COLUMNS = sql`id, order_id, seq, kind, from_state, to_state, reason, actor_user_id, change, at`;
const ASSIGNMENT_COLUMNS = sql`id, order_id, from_user_id, to_user_id, reason, actor_user_id, at`;
const FOLLOW_UP_COLUMNS = sql`id, order_id, source_key, title, assignee_user_id, due_at, priority, state, task_id, reason, created_by_user_id, created_at, updated_at, revision`;

function mapOrder(row: Record<string, unknown>): ServiceOrderRecord {
  return {
    id: String(row.id),
    sourceKey: String(row.source_key),
    contactId: String(row.contact_id),
    assignedUserId: String(row.assigned_user_id),
    agreement: toJson<Record<string, unknown>>(row.agreement),
    state: String(row.state) as OrderState,
    checklistId: nullableString(row.checklist_id),
    version: toNumber(row.version, "version"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapMilestone(row: Record<string, unknown>): OrderMilestoneRecord {
  return {
    id: String(row.id),
    orderId: String(row.order_id),
    position: toNumber(row.position, "position"),
    title: String(row.title),
    dueAt: nullableNumber(row.due_at, "due_at"),
    customerVisible: toBoolean(row.customer_visible),
    required: toBoolean(row.required),
    completedAt: nullableNumber(row.completed_at, "completed_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapFact(row: Record<string, unknown>): OrderProgressFactRecord {
  return {
    id: String(row.id),
    orderId: String(row.order_id),
    seq: toNumber(row.seq, "seq"),
    summary: String(row.summary),
    public: toBoolean(row.public),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapAssignment(row: Record<string, unknown>): OrderAssignmentRecord {
  return {
    id: String(row.id),
    orderId: String(row.order_id),
    fromUserId: String(row.from_user_id),
    toUserId: String(row.to_user_id),
    reason: String(row.reason),
    actorUserId: String(row.actor_user_id),
    at: toNumber(row.at, "at"),
  };
}
function mapFollowUp(row: Record<string, unknown>): OrderFollowUpRecord {
  return {
    id: String(row.id),
    orderId: String(row.order_id),
    sourceKey: String(row.source_key),
    title: String(row.title),
    assigneeUserId: String(row.assignee_user_id),
    dueAt: nullableNumber(row.due_at, "due_at"),
    priority: toNumber(row.priority, "priority"),
    state: String(row.state) as OrderFollowUpState,
    taskId: nullableString(row.task_id),
    reason: nullableString(row.reason),
    createdByUserId: String(row.created_by_user_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapHistory(row: Record<string, unknown>): OrderHistoryRecord {
  return {
    id: String(row.id),
    orderId: String(row.order_id),
    seq: toNumber(row.seq, "seq"),
    kind: String(row.kind) as OrderHistoryKind,
    fromState: nullableString(row.from_state) as OrderState | null,
    toState: nullableString(row.to_state) as OrderState | null,
    reason: String(row.reason),
    actorUserId: String(row.actor_user_id),
    change: toJson<Record<string, unknown>>(row.change),
    at: toNumber(row.at, "at"),
  };
}

export function createOrderOperations(dialect: DatabaseDialect, session: OrderSession) {
  const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
  const getOrder = async (id: string): Promise<ServiceOrderRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ORDER_COLUMNS} FROM service_order WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapOrder(rows[0]) : null;
  };
  const getMilestone = async (id: string): Promise<OrderMilestoneRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${MILESTONE_COLUMNS} FROM service_order_milestone WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapMilestone(rows[0]) : null;
  };
  return {
    async listOrders(
      filter: { contactId?: string; assignedUserId?: string; state?: OrderState } = {},
    ): Promise<readonly ServiceOrderRecord[]> {
      const conditions: SQL[] = [];
      if (filter.contactId) conditions.push(sql`contact_id = ${filter.contactId}`);
      if (filter.assignedUserId) conditions.push(sql`assigned_user_id = ${filter.assignedUserId}`);
      if (filter.state) conditions.push(sql`state = ${filter.state}`);
      const where = conditions.length > 0 ? sql` WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ORDER_COLUMNS} FROM service_order${where}
        ORDER BY created_at DESC, id DESC
      `);
      return rows.map(mapOrder);
    },
    getOrder,
    async getOrderForUpdate(id: string): Promise<ServiceOrderRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ORDER_COLUMNS} FROM service_order WHERE id = ${id} LIMIT 1${lockClause}
      `);
      return rows[0] ? mapOrder(rows[0]) : null;
    },
    async getOrderBySourceKey(sourceKey: string): Promise<ServiceOrderRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ORDER_COLUMNS} FROM service_order WHERE source_key = ${sourceKey} LIMIT 1
      `);
      return rows[0] ? mapOrder(rows[0]) : null;
    },
    async createOrder(input: {
      id?: string;
      sourceKey: string;
      contactId: string;
      assignedUserId: string;
      agreement: Record<string, unknown>;
      checklistId?: string | null;
      at: number;
    }): Promise<ServiceOrderRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO service_order
          (id, source_key, contact_id, assigned_user_id, agreement, state, checklist_id,
           version, created_at, updated_at)
        VALUES
          (${id}, ${input.sourceKey}, ${input.contactId}, ${input.assignedUserId},
           ${jsonValue(dialect, input.agreement)}, 'planned', ${input.checklistId ?? null},
           1, ${input.at}, ${input.at})
      `);
      const created = await getOrder(id);
      if (!created) throw new Error("Order create failed");
      return created;
    },
    async updateOrderState(input: {
      id: string;
      state?: OrderState;
      at: number;
    }): Promise<ServiceOrderRecord | null> {
      const existing = await getOrder(input.id);
      if (!existing) return null;
      const state = input.state ?? existing.state;
      await session.run(sql`
        UPDATE service_order
        SET state = ${state}, updated_at = ${input.at}, version = version + 1
        WHERE id = ${input.id}
      `);
      return getOrder(input.id);
    },
    async updateOrderAssignment(input: {
      id: string;
      assignedUserId: string;
      at: number;
    }): Promise<ServiceOrderRecord | null> {
      const existing = await getOrder(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE service_order
        SET assigned_user_id = ${input.assignedUserId}, updated_at = ${input.at}, version = version + 1
        WHERE id = ${input.id}
      `);
      return getOrder(input.id);
    },
    async createAssignment(input: {
      id?: string;
      orderId: string;
      fromUserId: string;
      toUserId: string;
      reason: string;
      actorUserId: string;
      at: number;
    }): Promise<OrderAssignmentRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO order_assignment
          (id, order_id, from_user_id, to_user_id, reason, actor_user_id, at)
        VALUES
          (${id}, ${input.orderId}, ${input.fromUserId}, ${input.toUserId}, ${input.reason}, ${input.actorUserId}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${ASSIGNMENT_COLUMNS} FROM order_assignment WHERE id = ${id} LIMIT 1`,
      );
      if (!rows[0]) throw new Error("Order assignment create failed");
      return mapAssignment(rows[0]);
    },
    async listAssignments(orderId: string): Promise<readonly OrderAssignmentRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ASSIGNMENT_COLUMNS} FROM order_assignment
        WHERE order_id = ${orderId}
        ORDER BY at ASC, id ASC
      `);
      return rows.map(mapAssignment);
    },
    async createFollowUp(input: {
      id?: string;
      orderId: string;
      sourceKey: string;
      title: string;
      assigneeUserId: string;
      dueAt: number | null;
      priority: number;
      taskId: string | null;
      reason: string | null;
      createdByUserId: string;
      at: number;
    }): Promise<OrderFollowUpRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO order_follow_up
          (id, order_id, source_key, title, assignee_user_id, due_at, priority, state,
           task_id, reason, created_by_user_id, created_at, updated_at, revision)
        VALUES
          (${id}, ${input.orderId}, ${input.sourceKey}, ${input.title}, ${input.assigneeUserId},
           ${input.dueAt}, ${input.priority}, 'open', ${input.taskId}, ${input.reason},
           ${input.createdByUserId}, ${input.at}, ${input.at}, 1)
      `);
      const created = await session.all<Record<string, unknown>>(
        sql`SELECT ${FOLLOW_UP_COLUMNS} FROM order_follow_up WHERE id = ${id} LIMIT 1`,
      );
      if (!created[0]) throw new Error("Order follow-up create failed");
      return mapFollowUp(created[0]);
    },
    async getFollowUp(id: string): Promise<OrderFollowUpRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${FOLLOW_UP_COLUMNS} FROM order_follow_up WHERE id = ${id} LIMIT 1`,
      );
      return rows[0] ? mapFollowUp(rows[0]) : null;
    },
    async getFollowUpBySourceKey(sourceKey: string): Promise<OrderFollowUpRecord | null> {
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${FOLLOW_UP_COLUMNS} FROM order_follow_up WHERE source_key = ${sourceKey} LIMIT 1`,
      );
      return rows[0] ? mapFollowUp(rows[0]) : null;
    },
    async listFollowUps(orderId: string): Promise<readonly OrderFollowUpRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FOLLOW_UP_COLUMNS} FROM order_follow_up
        WHERE order_id = ${orderId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapFollowUp);
    },
    async updateFollowUpState(input: {
      id: string;
      state: OrderFollowUpState;
      at: number;
    }): Promise<OrderFollowUpRecord | null> {
      await session.run(sql`
        UPDATE order_follow_up
        SET state = ${input.state}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id}
      `);
      const rows = await session.all<Record<string, unknown>>(
        sql`SELECT ${FOLLOW_UP_COLUMNS} FROM order_follow_up WHERE id = ${input.id} LIMIT 1`,
      );
      return rows[0] ? mapFollowUp(rows[0]) : null;
    },
    async touchOrder(input: { id: string; at: number }): Promise<ServiceOrderRecord | null> {
      const existing = await getOrder(input.id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE service_order
        SET updated_at = ${input.at}, version = version + 1
        WHERE id = ${input.id}
      `);
      return getOrder(input.id);
    },
    async createMilestone(input: {
      id?: string;
      orderId: string;
      position: number;
      title: string;
      dueAt: number | null;
      customerVisible: boolean;
      required: boolean;
      at: number;
    }): Promise<OrderMilestoneRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO service_order_milestone
          (id, order_id, position, title, due_at, customer_visible, required,
           completed_at, created_at, updated_at)
        VALUES
          (${id}, ${input.orderId}, ${input.position}, ${input.title}, ${input.dueAt},
           ${boolValue(dialect, input.customerVisible)}, ${boolValue(dialect, input.required)},
           NULL, ${input.at}, ${input.at})
      `);
      const created = await getMilestone(id);
      if (!created) throw new Error("Order milestone create failed");
      return created;
    },
    async listMilestones(orderId: string): Promise<readonly OrderMilestoneRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${MILESTONE_COLUMNS} FROM service_order_milestone
        WHERE order_id = ${orderId}
        ORDER BY position ASC, id ASC
      `);
      return rows.map(mapMilestone);
    },
    getMilestone,
    async completeMilestone(input: {
      id: string;
      completedAt: number;
      at: number;
    }): Promise<OrderMilestoneRecord | null> {
      const existing = await getMilestone(input.id);
      if (!existing) return null;
      if (existing.completedAt !== null) return existing;
      await session.run(sql`
        UPDATE service_order_milestone
        SET completed_at = ${input.completedAt}, updated_at = ${input.at}
        WHERE id = ${input.id}
      `);
      return getMilestone(input.id);
    },
    async listProgressFacts(orderId: string): Promise<readonly OrderProgressFactRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FACT_COLUMNS} FROM order_progress_fact
        WHERE order_id = ${orderId}
        ORDER BY seq ASC, id ASC
      `);
      return rows.map(mapFact);
    },
    async createProgressFact(input: {
      id?: string;
      orderId: string;
      seq: number;
      summary: string;
      public: boolean;
      at: number;
    }): Promise<OrderProgressFactRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO order_progress_fact
          (id, order_id, seq, summary, public, created_at)
        VALUES (${id}, ${input.orderId}, ${input.seq}, ${input.summary},
          ${boolValue(dialect, input.public)}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${FACT_COLUMNS} FROM order_progress_fact WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Order progress fact create failed");
      return mapFact(rows[0]);
    },
    async listHistory(orderId: string): Promise<readonly OrderHistoryRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${HISTORY_COLUMNS} FROM order_history
        WHERE order_id = ${orderId}
        ORDER BY seq ASC, id ASC
      `);
      return rows.map(mapHistory);
    },
    async createHistory(input: {
      id?: string;
      orderId: string;
      seq: number;
      kind: OrderHistoryKind;
      fromState: OrderState | null;
      toState: OrderState | null;
      reason: string;
      actorUserId: string;
      change: Record<string, unknown>;
      at: number;
    }): Promise<OrderHistoryRecord> {
      const id = input.id ?? newId();
      await session.run(sql`
        INSERT INTO order_history
          (id, order_id, seq, kind, from_state, to_state, reason, actor_user_id,
           change, at)
        VALUES
          (${id}, ${input.orderId}, ${input.seq}, ${input.kind}, ${input.fromState},
           ${input.toState}, ${input.reason}, ${input.actorUserId},
           ${jsonValue(dialect, input.change)}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${HISTORY_COLUMNS} FROM order_history WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Order history create failed");
      return mapHistory(rows[0]);
    },
  };
}
