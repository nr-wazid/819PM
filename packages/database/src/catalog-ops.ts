import { newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  CatalogCategoryRecord,
  CatalogExtraRecord,
  CatalogKind,
  CatalogOfferingHistoryRecord,
  CatalogOfferingRecord,
  CatalogPackageLineRecord,
  CatalogPricing,
  CatalogServiceRecord,
  DatabaseDialect,
} from "./types";

export interface CatalogSession {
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
function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}
function toBool(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value === "true" || value === "1";
  return Boolean(value);
}

const CATEGORY_COLUMNS = sql`id, name, parent_id, position, created_at, updated_at, revision`;
const SERVICE_COLUMNS = sql`id, category_id, title, kind, pricing, duration_min, before_min, after_min, bookable, active, created_at, updated_at, revision`;
const OFFERING_COLUMNS = sql`service_id, location_id, amount, currency, visible, version, updated_at`;
const HISTORY_COLUMNS = sql`service_id, location_id, version, amount, currency, visible, recorded_at`;
const LINE_COLUMNS = sql`package_service_id, item_service_id, units, created_at`;
const EXTRA_COLUMNS = sql`id, service_id, name, price, minutes, max_quantity, created_at`;

function mapCategory(row: Record<string, unknown>): CatalogCategoryRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    parentId: nullableString(row.parent_id),
    position: toNumber(row.position, "position"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapService(row: Record<string, unknown>): CatalogServiceRecord {
  return {
    id: String(row.id),
    categoryId: String(row.category_id),
    title: String(row.title),
    kind: String(row.kind) as CatalogKind,
    pricing: String(row.pricing) as CatalogPricing,
    durationMin: nullableNumber(row.duration_min, "duration_min"),
    beforeMin: toNumber(row.before_min, "before_min"),
    afterMin: toNumber(row.after_min, "after_min"),
    bookable: toBool(row.bookable),
    active: toBool(row.active),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapOffering(row: Record<string, unknown>): CatalogOfferingRecord {
  return {
    serviceId: String(row.service_id),
    locationId: String(row.location_id),
    amount: nullableNumber(row.amount, "amount"),
    currency: String(row.currency),
    visible: toBool(row.visible),
    version: toNumber(row.version, "version"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}
function mapHistory(row: Record<string, unknown>): CatalogOfferingHistoryRecord {
  return {
    serviceId: String(row.service_id),
    locationId: String(row.location_id),
    version: toNumber(row.version, "version"),
    amount: nullableNumber(row.amount, "amount"),
    currency: String(row.currency),
    visible: toBool(row.visible),
    recordedAt: toNumber(row.recorded_at, "recorded_at"),
  };
}
function mapLine(row: Record<string, unknown>): CatalogPackageLineRecord {
  return {
    packageServiceId: String(row.package_service_id),
    itemServiceId: String(row.item_service_id),
    units: toNumber(row.units, "units"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}
function mapExtra(row: Record<string, unknown>): CatalogExtraRecord {
  return {
    id: String(row.id),
    serviceId: String(row.service_id),
    name: String(row.name),
    price: toNumber(row.price, "price"),
    minutes: toNumber(row.minutes, "minutes"),
    limit: toNumber(row.max_quantity, "max_quantity"),
    createdAt: toNumber(row.created_at, "created_at"),
  };
}

export function createCatalogOperations(dialect: DatabaseDialect, session: CatalogSession) {
  const getCategory = async (id: string): Promise<CatalogCategoryRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${CATEGORY_COLUMNS} FROM catalog_category WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapCategory(rows[0]) : null;
  };
  const getService = async (id: string): Promise<CatalogServiceRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SERVICE_COLUMNS} FROM catalog_service WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapService(rows[0]) : null;
  };
  const getOffering = async (
    serviceId: string,
    locationId: string,
  ): Promise<CatalogOfferingRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${OFFERING_COLUMNS} FROM catalog_offering
      WHERE service_id = ${serviceId} AND location_id = ${locationId} LIMIT 1
    `);
    return rows[0] ? mapOffering(rows[0]) : null;
  };

  return {
    listCategories(): Promise<readonly CatalogCategoryRecord[]> {
      return session
        .all<Record<string, unknown>>(sql`
          SELECT ${CATEGORY_COLUMNS} FROM catalog_category
          ORDER BY position ASC, name ASC, id ASC
        `)
        .then((rows) => rows.map(mapCategory));
    },
    getCategory,
    async createCategory(input: {
      name: string;
      parentId: string | null;
      position: number;
      at: number;
    }): Promise<CatalogCategoryRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO catalog_category (id, name, parent_id, position, created_at, updated_at, revision)
        VALUES (${id}, ${input.name}, ${input.parentId}, ${input.position}, ${input.at}, ${input.at}, 1)
      `);
      const created = await getCategory(id);
      if (!created) throw new Error("Catalog category create failed");
      return created;
    },
    async updateCategory(
      id: string,
      input: {
        name?: string;
        parentId?: string | null;
        position?: number;
        at: number;
      },
    ): Promise<CatalogCategoryRecord | null> {
      const existing = await getCategory(id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE catalog_category
        SET name = ${input.name ?? existing.name},
            parent_id = ${input.parentId === undefined ? existing.parentId : input.parentId},
            position = ${input.position ?? existing.position},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${id}
      `);
      return getCategory(id);
    },
    listServices(): Promise<readonly CatalogServiceRecord[]> {
      return session
        .all<Record<string, unknown>>(sql`
          SELECT ${SERVICE_COLUMNS} FROM catalog_service
          ORDER BY title ASC, id ASC
        `)
        .then((rows) => rows.map(mapService));
    },
    getService,
    async createService(input: {
      categoryId: string;
      title: string;
      kind: CatalogKind;
      pricing: CatalogPricing;
      durationMin: number | null;
      beforeMin: number;
      afterMin: number;
      bookable: boolean;
      active: boolean;
      at: number;
    }): Promise<CatalogServiceRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO catalog_service (
          id, category_id, title, kind, pricing, duration_min, before_min, after_min,
          bookable, active, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.categoryId}, ${input.title}, ${input.kind}, ${input.pricing},
          ${input.durationMin}, ${input.beforeMin}, ${input.afterMin},
          ${boolValue(dialect, input.bookable)}, ${boolValue(dialect, input.active)},
          ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getService(id);
      if (!created) throw new Error("Catalog service create failed");
      return created;
    },
    async updateService(
      id: string,
      input: {
        categoryId?: string;
        title?: string;
        kind?: CatalogKind;
        pricing?: CatalogPricing;
        durationMin?: number | null;
        beforeMin?: number;
        afterMin?: number;
        bookable?: boolean;
        active?: boolean;
        at: number;
      },
    ): Promise<CatalogServiceRecord | null> {
      const existing = await getService(id);
      if (!existing) return null;
      await session.run(sql`
        UPDATE catalog_service
        SET category_id = ${input.categoryId ?? existing.categoryId},
            title = ${input.title ?? existing.title},
            kind = ${input.kind ?? existing.kind},
            pricing = ${input.pricing ?? existing.pricing},
            duration_min = ${input.durationMin === undefined ? existing.durationMin : input.durationMin},
            before_min = ${input.beforeMin ?? existing.beforeMin},
            after_min = ${input.afterMin ?? existing.afterMin},
            bookable = ${boolValue(dialect, input.bookable ?? existing.bookable)},
            active = ${boolValue(dialect, input.active ?? existing.active)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${id}
      `);
      return getService(id);
    },
    getOffering,
    async listOfferings(serviceId: string): Promise<readonly CatalogOfferingRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${OFFERING_COLUMNS} FROM catalog_offering
        WHERE service_id = ${serviceId}
        ORDER BY location_id ASC
      `);
      return rows.map(mapOffering);
    },
    async saveOffering(input: {
      serviceId: string;
      locationId: string;
      amount: number | null;
      currency: string;
      visible: boolean;
      at: number;
    }): Promise<CatalogOfferingRecord> {
      const existing = await getOffering(input.serviceId, input.locationId);
      const version = (existing?.version ?? 0) + 1;
      if (existing) {
        await session.run(sql`
          UPDATE catalog_offering
          SET amount = ${input.amount}, currency = ${input.currency},
              visible = ${boolValue(dialect, input.visible)}, version = ${version},
              updated_at = ${input.at}
          WHERE service_id = ${input.serviceId} AND location_id = ${input.locationId}
        `);
      } else {
        await session.run(sql`
          INSERT INTO catalog_offering (
            service_id, location_id, amount, currency, visible, version, updated_at
          ) VALUES (
            ${input.serviceId}, ${input.locationId}, ${input.amount}, ${input.currency},
            ${boolValue(dialect, input.visible)}, ${version}, ${input.at}
          )
        `);
      }
      await session.run(sql`
        INSERT INTO catalog_offering_history (
          service_id, location_id, version, amount, currency, visible, recorded_at
        ) VALUES (
          ${input.serviceId}, ${input.locationId}, ${version}, ${input.amount},
          ${input.currency}, ${boolValue(dialect, input.visible)}, ${input.at}
        )
      `);
      const saved = await getOffering(input.serviceId, input.locationId);
      if (!saved) throw new Error("Catalog offering save failed");
      return saved;
    },
    async listOfferingHistory(
      serviceId: string,
      locationId: string,
    ): Promise<readonly CatalogOfferingHistoryRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${HISTORY_COLUMNS} FROM catalog_offering_history
        WHERE service_id = ${serviceId} AND location_id = ${locationId}
        ORDER BY version ASC
      `);
      return rows.map(mapHistory);
    },
    async getOfferingSnapshot(
      serviceId: string,
      locationId: string,
      version: number,
    ): Promise<CatalogOfferingHistoryRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${HISTORY_COLUMNS} FROM catalog_offering_history
        WHERE service_id = ${serviceId} AND location_id = ${locationId}
          AND version = ${version}
        LIMIT 1
      `);
      return rows[0] ? mapHistory(rows[0]) : null;
    },
    async listPackageLines(
      packageServiceId?: string,
    ): Promise<readonly CatalogPackageLineRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LINE_COLUMNS} FROM catalog_package_line
        ${packageServiceId === undefined ? sql`` : sql`WHERE package_service_id = ${packageServiceId}`}
        ORDER BY package_service_id ASC, item_service_id ASC
      `);
      return rows.map(mapLine);
    },
    async createPackageLine(input: {
      packageServiceId: string;
      itemServiceId: string;
      units: number;
      at: number;
    }): Promise<{ status: "ok"; line: CatalogPackageLineRecord } | { status: "exists" }> {
      const existing = await session.all<Record<string, unknown>>(sql`
        SELECT 1 FROM catalog_package_line
        WHERE package_service_id = ${input.packageServiceId}
          AND item_service_id = ${input.itemServiceId} LIMIT 1
      `);
      if (existing[0]) return { status: "exists" };
      await session.run(sql`
        INSERT INTO catalog_package_line (package_service_id, item_service_id, units, created_at)
        VALUES (${input.packageServiceId}, ${input.itemServiceId}, ${input.units}, ${input.at})
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${LINE_COLUMNS} FROM catalog_package_line
        WHERE package_service_id = ${input.packageServiceId}
          AND item_service_id = ${input.itemServiceId} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Catalog package line create failed");
      return { status: "ok", line: mapLine(rows[0]) };
    },
    async listExtras(serviceId: string): Promise<readonly CatalogExtraRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXTRA_COLUMNS} FROM catalog_extra
        WHERE service_id = ${serviceId}
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapExtra);
    },
    async createExtra(input: {
      serviceId: string;
      name: string;
      price: number;
      minutes: number;
      limit: number;
      at: number;
    }): Promise<CatalogExtraRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO catalog_extra (id, service_id, name, price, minutes, max_quantity, created_at)
        VALUES (
          ${id}, ${input.serviceId}, ${input.name}, ${input.price}, ${input.minutes},
          ${input.limit}, ${input.at}
        )
      `);
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${EXTRA_COLUMNS} FROM catalog_extra WHERE id = ${id} LIMIT 1
      `);
      if (!rows[0]) throw new Error("Catalog extra create failed");
      return mapExtra(rows[0]);
    },
  };
}
