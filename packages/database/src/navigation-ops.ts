import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  MenuPublishOutcome,
  MenuRecord,
  MenuRevisionCreateOutcome,
  MenuRevisionRecord,
  MenuTargetEntityRecord,
} from "./types";

export interface NavigationSession {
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
function mapMenu(row: Record<string, unknown>): MenuRecord {
  return {
    id: String(row.id),
    key: String(row.key),
    locale: String(row.locale),
    headRevisionId: nullableString(row.head_revision_id),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapRevision(row: Record<string, unknown>): MenuRevisionRecord {
  const unresolved = toJson<unknown>(row.unresolved);
  return {
    id: String(row.id),
    menuId: String(row.menu_id),
    baseRevisionId: nullableString(row.base_revision_id),
    layout: String(row.layout) as MenuRevisionRecord["layout"],
    tree: toJson<Record<string, unknown>>(row.tree),
    unresolved: Array.isArray(unresolved) ? (unresolved as MenuRevisionRecord["unresolved"]) : [],
    status: String(row.status) as MenuRevisionRecord["status"],
    publishedAt: nullableNumber(row.published_at, "published_at"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapTarget(row: Record<string, unknown>): MenuTargetEntityRecord {
  return {
    id: String(row.id),
    revisionId: String(row.revision_id),
    nodeId: String(row.node_id),
    subject: String(row.subject),
    kind: String(row.kind) as MenuTargetEntityRecord["kind"],
    destination: nullableString(row.destination),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

const MENU_COLUMNS = sql`id, key, locale, head_revision_id, created_at, updated_at, revision`;
const REVISION_COLUMNS = sql`id, menu_id, base_revision_id, layout, tree, unresolved, status, published_at, created_at, updated_at, revision`;
const TARGET_COLUMNS = sql`id, revision_id, node_id, subject, kind, destination, created_at`;

export function createNavigationOperations(dialect: DatabaseDialect, session: NavigationSession) {
  const getMenu = async (id: string): Promise<MenuRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${MENU_COLUMNS} FROM menu WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapMenu(rows[0]) : null;
  };
  const getRevision = async (id: string): Promise<MenuRevisionRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${REVISION_COLUMNS} FROM menu_revision WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapRevision(rows[0]) : null;
  };

  return {
    async getOrCreateMenu(input: {
      key: string;
      locale: string;
      at: number;
    }): Promise<{ menu: MenuRecord; created: boolean }> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT ${MENU_COLUMNS} FROM menu
        WHERE key = ${input.key} AND locale = ${input.locale} LIMIT 1
      `);
      if (existing[0]) return { menu: mapMenu(existing[0]), created: false };
      const id = newId();
      await session.run(sql`
        INSERT INTO menu (id, key, locale, head_revision_id, created_at, updated_at, revision)
        VALUES (${id}, ${input.key}, ${input.locale}, NULL, ${input.at}, ${input.at}, 1)
      `);
      const created = await getMenu(id);
      if (!created) throw new Error("Menu insert failed");
      return { menu: created, created: true };
    },
    getMenu,
    async listMenus(): Promise<readonly MenuRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${MENU_COLUMNS} FROM menu ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapMenu);
    },
    getRevision,
    async listRevisions(menuId: string): Promise<readonly MenuRevisionRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${REVISION_COLUMNS} FROM menu_revision
        WHERE menu_id = ${menuId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapRevision);
    },
    async listTargets(revisionId: string): Promise<readonly MenuTargetEntityRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${TARGET_COLUMNS} FROM menu_target
        WHERE revision_id = ${revisionId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapTarget);
    },
    async createRevision(input: {
      menuId: string;
      baseRevisionId: string | null;
      layout: "bar" | "dropdown" | "mega" | "drawer";
      tree: Record<string, unknown>;
      unresolved: readonly MenuRevisionRecord["unresolved"][number][];
      targets: readonly {
        readonly nodeId: string;
        readonly subject: string;
        readonly kind: "subject" | "collection" | "external";
        readonly destination: string | null;
      }[];
      at: number;
    }): Promise<MenuRevisionCreateOutcome> {
      const menu = await getMenu(input.menuId);
      if (!menu) return { status: "menu_missing" };
      if (menu.headRevisionId !== input.baseRevisionId) {
        return { status: "conflict", currentHeadRevisionId: menu.headRevisionId };
      }
      const revisionId = newId();
      await session.run(sql`
        INSERT INTO menu_revision (
          id, menu_id, base_revision_id, layout, tree, unresolved, status, published_at,
          created_at, updated_at, revision
        ) VALUES (
          ${revisionId}, ${input.menuId}, ${input.baseRevisionId}, ${input.layout},
          ${jsonValue(dialect, input.tree)}, ${jsonValue(dialect, input.unresolved)},
          'draft', NULL, ${input.at}, ${input.at}, 1
        )
      `);
      for (const target of input.targets) {
        await session.run(sql`
          INSERT INTO menu_target (
            id, revision_id, node_id, subject, kind, destination, created_at
          ) VALUES (
            ${newId()}, ${revisionId}, ${target.nodeId}, ${target.subject}, ${target.kind},
            ${target.destination}, ${input.at}
          )
        `);
      }
      await session.run(sql`
        UPDATE menu
        SET head_revision_id = ${revisionId}, updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.menuId}
      `);
      const revision = await getRevision(revisionId);
      if (!revision) throw new Error("Menu revision insert failed");
      return { status: "ok", revision };
    },
    async publishRevision(input: {
      menuId: string;
      revisionId: string;
      at: number;
    }): Promise<MenuPublishOutcome> {
      const menu = await getMenu(input.menuId);
      if (!menu) return { status: "menu_missing" };
      const revision = await getRevision(input.revisionId);
      if (!revision || revision.menuId !== input.menuId) {
        return { status: "revision_missing" };
      }
      if (revision.status === "published") return { status: "ok", revision };
      if (menu.headRevisionId !== input.revisionId) {
        return { status: "not_head", headRevisionId: menu.headRevisionId };
      }
      if (revision.unresolved.length > 0) {
        return { status: "unresolved", unresolved: revision.unresolved };
      }
      await session.run(sql`
        UPDATE menu_revision
        SET status = 'superseded', updated_at = ${input.at}, revision = revision + 1
        WHERE menu_id = ${input.menuId} AND status = 'published' AND id <> ${input.revisionId}
      `);
      await session.run(sql`
        UPDATE menu_revision
        SET status = 'published', published_at = ${input.at}, updated_at = ${input.at},
            revision = revision + 1
        WHERE id = ${input.revisionId}
      `);
      const published = await getRevision(input.revisionId);
      if (!published) throw new Error("Menu publish lost its row");
      return { status: "ok", revision: published };
    },
  };
}
