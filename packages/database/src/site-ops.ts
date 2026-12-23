import { collectSiteActionReferences, newId } from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  SiteActivateOutcome,
  SiteCreateReleaseOutcome,
  SiteDependencyRecord,
  SiteErrorRecord,
  SiteLiveRecord,
  SitePageRecord,
  SitePolicyRecord,
  SitePublishedActionRecord,
  SiteReleaseRecord,
  SiteRouteRecord,
  SiteScheduleAction,
  SiteScheduleRecord,
  SiteScheduleScope,
  SiteScheduleState,
} from "./types";

export interface SiteSession {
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
function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}
function mapPage(row: Record<string, unknown>): SitePageRecord {
  return {
    key: String(row.key),
    access: String(row.access) as "public" | "protected" | "password",
    layoutKey: String(row.layout_key),
    passwordHash: nullableString(row.password_hash),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
function mapRelease(row: Record<string, unknown>): SiteReleaseRecord {
  const failureDetail = row.failure_detail;
  return {
    id: String(row.id),
    baseReleaseId: nullableString(row.base_release_id),
    digest: String(row.digest),
    state: String(row.state) as SiteReleaseRecord["state"],
    generation: nullableNumber(row.generation, "generation"),
    effectiveAt: nullableNumber(row.effective_at, "effective_at"),
    failureCode: nullableString(row.failure_code),
    failureDetail:
      failureDetail === null || failureDetail === undefined
        ? null
        : toJson<Record<string, unknown>>(failureDetail),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    activatedAt: nullableNumber(row.activated_at, "activated_at"),
  };
}
function mapPolicy(row: Record<string, unknown>): SitePolicyRecord {
  const raw = row.maintenance;
  const maintenance = typeof raw === "string" ? raw === "true" || raw === "1" : Boolean(raw);
  return {
    revision: toNumber(row.revision, "revision"),
    maintenance,
    message: String(row.message ?? ""),
    retryAt: nullableNumber(row.retry_at, "retry_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    updatedByUserId: nullableString(row.updated_by_user_id),
  };
}

function mapLive(row: Record<string, unknown>): SiteLiveRecord {
  return {
    releaseId: nullableString(row.release_id),
    generation: toNumber(row.generation, "generation"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
  };
}

function mapSchedule(row: Record<string, unknown>): SiteScheduleRecord {
  const rawDetail = row.failure_detail;
  const failureDetail =
    rawDetail === null || rawDetail === undefined
      ? null
      : toJson<Record<string, unknown>>(rawDetail);
  return {
    id: String(row.id),
    action: String(row.action) as SiteScheduleAction,
    scope: String(row.scope) as SiteScheduleScope,
    pageKey: nullableString(row.page_key),
    locale: nullableString(row.locale),
    releaseId: nullableString(row.release_id),
    baseGeneration: toNumber(row.base_generation, "base_generation"),
    baseReleaseId: nullableString(row.base_release_id),
    scheduledAt: toNumber(row.scheduled_at, "scheduled_at"),
    state: String(row.state) as SiteScheduleState,
    failureCode: nullableString(row.failure_code),
    failureDetail,
    appliedGeneration: nullableNumber(row.applied_generation, "applied_generation"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
const SCHEDULE_COLUMNS = sql`id, action, scope, page_key, locale, release_id, base_generation, base_release_id, scheduled_at, state, failure_code, failure_detail, applied_generation, created_at, updated_at, revision`;

const PAGE_COLUMNS = sql`key, access, layout_key, password_hash, created_at, updated_at, revision`;
const ERROR_COLUMNS = sql`status, title, message, layout_key, created_at, updated_at, revision`;
function mapError(row: Record<string, unknown>): SiteErrorRecord {
  return {
    status: Number(row.status) as SiteErrorRecord["status"],
    title: String(row.title),
    message: String(row.message),
    layoutKey: String(row.layout_key),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}
const LIVE_COLUMNS = sql`release_id, generation, updated_at`;
const RELEASE_COLUMNS = sql`id, base_release_id, digest, state, generation, effective_at, failure_code, failure_detail, created_at, updated_at, activated_at`;
const ROUTE_COLUMNS = sql`id, release_id, locale, path, kind, target_key, created_at`;
const DEPENDENCY_COLUMNS = sql`id, release_id, source_key, consumer, created_at`;

export function createSiteOperations(dialect: DatabaseDialect, session: SiteSession) {
  const getPage = async (key: string): Promise<SitePageRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${PAGE_COLUMNS} FROM site_page WHERE key = ${key} LIMIT 1
    `);
    return rows[0] ? mapPage(rows[0]) : null;
  };
  const POLICY_COLUMNS = sql`revision, maintenance, message, retry_at, updated_at, updated_by_user_id`;
  const getPolicy = async (lock: boolean): Promise<SitePolicyRecord> => {
    const lockClause = dialect === "postgres" && lock ? sql` FOR UPDATE` : sql``;
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${POLICY_COLUMNS} FROM site_policy ORDER BY revision DESC LIMIT 1${lockClause}
    `);
    const row = rows[0];
    if (!row) throw new Error("Site policy row is missing");
    return mapPolicy(row);
  };
  const getScheduleRow = async (id: string): Promise<SiteScheduleRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${SCHEDULE_COLUMNS} FROM site_schedule WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapSchedule(rows[0]) : null;
  };
  const getErrorRow = async (status: number): Promise<SiteErrorRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${ERROR_COLUMNS} FROM site_error WHERE status = ${status} LIMIT 1
    `);
    return rows[0] ? mapError(rows[0]) : null;
  };
  const getRelease = async (id: string): Promise<SiteReleaseRecord | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${RELEASE_COLUMNS} FROM site_release WHERE id = ${id} LIMIT 1
    `);
    return rows[0] ? mapRelease(rows[0]) : null;
  };
  const readReleaseManifest = async (id: string): Promise<Record<string, unknown> | null> => {
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT manifest FROM site_release WHERE id = ${id} LIMIT 1
    `);
    if (!rows[0]) return null;
    return toJson<Record<string, unknown>>(rows[0].manifest);
  };
  const readLive = async (lock: boolean): Promise<SiteLiveRecord> => {
    const lockClause = dialect === "postgres" && lock ? sql` FOR UPDATE` : sql``;
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT ${LIVE_COLUMNS} FROM site_live WHERE singleton = ${boolValue(dialect, true)} LIMIT 1${lockClause}
    `);
    const row = rows[0];
    if (!row) throw new Error("Site live row is missing");
    return mapLive(row);
  };

  return {
    async listPages(): Promise<readonly SitePageRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${PAGE_COLUMNS} FROM site_page ORDER BY key ASC
      `);
      return rows.map(mapPage);
    },
    getPage,
    async upsertPage(input: {
      key: string;
      access?: "public" | "protected" | "password";
      layoutKey?: string;
      passwordHash?: string | null;
      at: number;
    }): Promise<SitePageRecord> {
      const existing = await getPage(input.key);
      if (existing) {
        const nextPasswordHash =
          input.passwordHash !== undefined ? input.passwordHash : existing.passwordHash;
        await session.run(sql`
          UPDATE site_page
          SET access = ${input.access ?? existing.access},
              layout_key = ${input.layoutKey ?? existing.layoutKey},
              password_hash = ${nextPasswordHash},
              updated_at = ${input.at}, revision = revision + 1
          WHERE key = ${input.key}
        `);
      } else {
        await session.run(sql`
          INSERT INTO site_page (
            key, access, layout_key, password_hash, created_at, updated_at, revision
          ) VALUES (
            ${input.key}, ${input.access ?? "public"}, ${input.layoutKey ?? "default"},
            ${input.passwordHash ?? null}, ${input.at}, ${input.at}, 1
          )
        `);
      }
      const saved = await getPage(input.key);
      if (!saved) throw new Error("Site page upsert failed");
      return saved;
    },
    async listErrors(): Promise<readonly SiteErrorRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ERROR_COLUMNS} FROM site_error ORDER BY status ASC
      `);
      return rows.map(mapError);
    },
    async getError(status: number): Promise<SiteErrorRecord | null> {
      return getErrorRow(status);
    },
    async upsertError(input: {
      status: 401 | 403 | 404 | 500;
      title: string;
      message: string;
      layoutKey: string;
      at: number;
    }): Promise<SiteErrorRecord> {
      const existing = await getErrorRow(input.status);
      if (existing) {
        await session.run(sql`
          UPDATE site_error
          SET title = ${input.title}, message = ${input.message}, layout_key = ${input.layoutKey},
              updated_at = ${input.at}, revision = revision + 1
          WHERE status = ${input.status}
        `);
      } else {
        await session.run(sql`
          INSERT INTO site_error (
            status, title, message, layout_key, created_at, updated_at, revision
          ) VALUES (
            ${input.status}, ${input.title}, ${input.message}, ${input.layoutKey},
            ${input.at}, ${input.at}, 1
          )
        `);
      }
      const saved = await getErrorRow(input.status);
      if (!saved) throw new Error("Site error upsert failed");
      return saved;
    },
    async getLive(): Promise<SiteLiveRecord> {
      return readLive(false);
    },
    getRelease,
    async getReleaseManifest(id: string): Promise<Record<string, unknown> | null> {
      return readReleaseManifest(id);
    },
    async listReleases(): Promise<readonly SiteReleaseRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${RELEASE_COLUMNS} FROM site_release
        ORDER BY created_at ASC, id ASC
      `);
      return rows.map(mapRelease);
    },
    async listRoutes(releaseId: string): Promise<readonly SiteRouteRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${ROUTE_COLUMNS} FROM site_route
        WHERE release_id = ${releaseId}
        ORDER BY locale ASC, path ASC
      `);
      return rows.map((row) => ({
        id: String(row.id),
        releaseId: String(row.release_id),
        locale: String(row.locale),
        path: String(row.path),
        kind: String(row.kind) as "page" | "redirect",
        targetKey: String(row.target_key),
        createdAt: toNumber(row.created_at, "created_at"),
      }));
    },
    async listDependencies(releaseId: string): Promise<readonly SiteDependencyRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${DEPENDENCY_COLUMNS} FROM site_dependency
        WHERE release_id = ${releaseId}
        ORDER BY source_key ASC, consumer ASC
      `);
      return rows.map((row) => ({
        id: String(row.id),
        releaseId: String(row.release_id),
        sourceKey: String(row.source_key),
        consumer: String(row.consumer),
        createdAt: toNumber(row.created_at, "created_at"),
      }));
    },
    async listLivePublishedActions(): Promise<readonly SitePublishedActionRecord[]> {
      const live = await readLive(true);
      if (!live.releaseId) return [];
      const release = await getRelease(live.releaseId);
      if (!release || release.state !== "active") return [];
      const manifest = await readReleaseManifest(live.releaseId);
      if (!manifest || !Array.isArray(manifest.pages)) return [];
      const actions: SitePublishedActionRecord[] = [];
      for (const rawPage of manifest.pages) {
        if (rawPage === null || typeof rawPage !== "object" || Array.isArray(rawPage)) continue;
        const page = rawPage as Record<string, unknown>;
        if (
          typeof page.pageKey !== "string" ||
          typeof page.locale !== "string" ||
          typeof page.path !== "string"
        ) {
          continue;
        }
        for (const ref of collectSiteActionReferences(page.tree)) {
          actions.push({
            action: ref.action,
            nodeId: ref.nodeId,
            pageKey: page.pageKey,
            locale: page.locale,
            path: page.path,
            releaseId: release.id,
          });
        }
      }
      actions.sort((a, b) =>
        `${a.locale}:${a.path}:${a.action}:${a.nodeId ?? ""}`.localeCompare(
          `${b.locale}:${b.path}:${b.action}:${b.nodeId ?? ""}`,
        ),
      );
      return actions;
    },
    async createRelease(input: {
      baseGeneration: number;
      manifest: Record<string, unknown>;
      digest: string;
      effectiveAt: number | null;
      mode: "active" | "failed";
      failureCode?: string | null;
      failureDetail?: Record<string, unknown> | null;
      routes?: readonly {
        readonly locale: string;
        readonly path: string;
        readonly kind: "page" | "redirect";
        readonly targetKey: string;
      }[];
      dependencies?: readonly {
        readonly sourceKey: string;
        readonly consumer: string;
      }[];
      at: number;
    }): Promise<SiteCreateReleaseOutcome> {
      const live = await readLive(true);
      if (live.generation !== input.baseGeneration) {
        return { status: "stale_generation", currentGeneration: live.generation };
      }
      const id = newId();
      if (input.mode === "failed") {
        await session.run(sql`
          INSERT INTO site_release (
            id, base_release_id, manifest, digest, state, generation, effective_at,
            failure_code, failure_detail, created_at, updated_at, activated_at
          ) VALUES (
            ${id}, ${live.releaseId}, ${jsonValue(dialect, input.manifest)}, ${input.digest},
            'failed', NULL, ${input.effectiveAt}, ${input.failureCode ?? "preparation_failed"},
            ${jsonValue(dialect, input.failureDetail ?? {})}, ${input.at}, ${input.at}, NULL
          )
        `);
        const failed = await getRelease(id);
        if (!failed) throw new Error("Failed release insert failed");
        return { status: "ok", release: failed };
      }
      const generation = input.baseGeneration + 1;
      await session.run(sql`
        INSERT INTO site_release (
          id, base_release_id, manifest, digest, state, generation, effective_at,
          failure_code, failure_detail, created_at, updated_at, activated_at
        ) VALUES (
          ${id}, ${live.releaseId}, ${jsonValue(dialect, input.manifest)}, ${input.digest},
          'active', ${generation}, ${input.effectiveAt}, NULL, NULL, ${input.at}, ${input.at},
          ${input.at}
        )
      `);
      for (const route of input.routes ?? []) {
        await session.run(sql`
          INSERT INTO site_route (id, release_id, locale, path, kind, target_key, created_at)
          VALUES (
            ${newId()}, ${id}, ${route.locale}, ${route.path}, ${route.kind},
            ${route.targetKey}, ${input.at}
          )
        `);
      }
      for (const dependency of input.dependencies ?? []) {
        await session.run(sql`
          INSERT INTO site_dependency (id, release_id, source_key, consumer, created_at)
          VALUES (
            ${newId()}, ${id}, ${dependency.sourceKey}, ${dependency.consumer}, ${input.at}
          )
        `);
      }
      await session.run(sql`
        UPDATE site_release
        SET state = 'superseded', updated_at = ${input.at}
        WHERE state = 'active' AND id <> ${id}
      `);
      await session.run(sql`
        UPDATE site_live
        SET release_id = ${id}, generation = ${generation}, updated_at = ${input.at}
        WHERE singleton = ${boolValue(dialect, true)}
      `);
      const created = await getRelease(id);
      if (!created) throw new Error("Active release insert failed");
      return { status: "ok", release: created };
    },
    async activateRelease(input: {
      releaseId: string;
      baseGeneration: number;
      at: number;
    }): Promise<SiteActivateOutcome> {
      const live = await readLive(true);
      if (live.generation !== input.baseGeneration) {
        return { status: "stale_generation", currentGeneration: live.generation };
      }
      const release = await getRelease(input.releaseId);
      if (!release) return { status: "release_missing" };
      if (release.state === "failed" || release.state === "preparing") {
        return { status: "release_not_ready", state: release.state };
      }
      if (live.releaseId === release.id) {
        return {
          status: "ok",
          release,
          generation: live.generation,
          previousReleaseId: live.releaseId,
        };
      }
      const generation = input.baseGeneration + 1;
      await session.run(sql`
        UPDATE site_release
        SET state = 'superseded', updated_at = ${input.at}
        WHERE state = 'active' AND id <> ${input.releaseId}
      `);
      await session.run(sql`
        UPDATE site_release
        SET state = 'active', generation = ${generation}, activated_at = ${input.at},
            updated_at = ${input.at}
        WHERE id = ${input.releaseId}
      `);
      await session.run(sql`
        UPDATE site_live
        SET release_id = ${input.releaseId}, generation = ${generation}, updated_at = ${input.at}
        WHERE singleton = ${boolValue(dialect, true)}
      `);
      const activated = await getRelease(input.releaseId);
      if (!activated) throw new Error("Release activation lost its row");
      return {
        status: "ok",
        release: activated,
        generation,
        previousReleaseId: live.releaseId,
      };
    },
    async createReadyRelease(input: {
      baseGeneration: number;
      manifest: Record<string, unknown>;
      digest: string;
      effectiveAt: number;
      routes?: readonly {
        readonly locale: string;
        readonly path: string;
        readonly kind: "page" | "redirect";
        readonly targetKey: string;
      }[];
      dependencies?: readonly {
        readonly sourceKey: string;
        readonly consumer: string;
      }[];
      at: number;
    }): Promise<SiteCreateReleaseOutcome> {
      const live = await readLive(true);
      if (live.generation !== input.baseGeneration) {
        return { status: "stale_generation", currentGeneration: live.generation };
      }
      const id = newId();
      await session.run(sql`
        INSERT INTO site_release (
          id, base_release_id, manifest, digest, state, generation, effective_at,
          failure_code, failure_detail, created_at, updated_at, activated_at
        ) VALUES (
          ${id}, ${live.releaseId}, ${jsonValue(dialect, input.manifest)}, ${input.digest},
          'ready', NULL, ${input.effectiveAt}, NULL, NULL, ${input.at}, ${input.at}, NULL
        )
      `);
      for (const route of input.routes ?? []) {
        await session.run(sql`
          INSERT INTO site_route (id, release_id, locale, path, kind, target_key, created_at)
          VALUES (
            ${newId()}, ${id}, ${route.locale}, ${route.path}, ${route.kind},
            ${route.targetKey}, ${input.at}
          )
        `);
      }
      for (const dependency of input.dependencies ?? []) {
        await session.run(sql`
          INSERT INTO site_dependency (id, release_id, source_key, consumer, created_at)
          VALUES (
            ${newId()}, ${id}, ${dependency.sourceKey}, ${dependency.consumer}, ${input.at}
          )
        `);
      }
      const created = await getRelease(id);
      if (!created) throw new Error("Ready release insert failed");
      return { status: "ok", release: created };
    },
    async markReleaseFailed(input: {
      releaseId: string;
      failureCode: string;
      failureDetail: Record<string, unknown>;
      at: number;
    }): Promise<SiteReleaseRecord | null> {
      await session.run(sql`
        UPDATE site_release
        SET state = 'failed', failure_code = ${input.failureCode},
            failure_detail = ${jsonValue(dialect, input.failureDetail)},
            updated_at = ${input.at}
        WHERE id = ${input.releaseId} AND state = 'ready'
      `);
      return getRelease(input.releaseId);
    },
    async listSchedules(): Promise<readonly SiteScheduleRecord[]> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT ${SCHEDULE_COLUMNS} FROM site_schedule
        ORDER BY scheduled_at ASC, created_at ASC, id ASC
      `);
      return rows.map(mapSchedule);
    },
    async getSchedule(id: string): Promise<SiteScheduleRecord | null> {
      return getScheduleRow(id);
    },
    async createSchedule(input: {
      action: SiteScheduleAction;
      scope: SiteScheduleScope;
      pageKey: string | null;
      locale: string | null;
      releaseId: string | null;
      baseGeneration: number;
      baseReleaseId: string | null;
      scheduledAt: number;
      at: number;
    }): Promise<SiteScheduleRecord> {
      const id = newId();
      await session.run(sql`
        INSERT INTO site_schedule (
          id, action, scope, page_key, locale, release_id, base_generation,
          base_release_id, scheduled_at, state, failure_code, failure_detail,
          applied_generation, created_at, updated_at, revision
        ) VALUES (
          ${id}, ${input.action}, ${input.scope}, ${input.pageKey}, ${input.locale},
          ${input.releaseId}, ${input.baseGeneration}, ${input.baseReleaseId},
          ${input.scheduledAt}, 'scheduled', NULL, NULL, NULL, ${input.at}, ${input.at}, 1
        )
      `);
      const created = await getScheduleRow(id);
      if (!created) throw new Error("Site schedule insert failed");
      return created;
    },
    async markScheduleApplied(input: {
      id: string;
      appliedGeneration: number;
      at: number;
    }): Promise<SiteScheduleRecord | null> {
      await session.run(sql`
        UPDATE site_schedule
        SET state = 'applied', applied_generation = ${input.appliedGeneration},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id} AND state = 'scheduled'
      `);
      return getScheduleRow(input.id);
    },
    async markScheduleMissed(input: {
      id: string;
      failureCode: string;
      failureDetail: Record<string, unknown>;
      at: number;
    }): Promise<SiteScheduleRecord | null> {
      await session.run(sql`
        UPDATE site_schedule
        SET state = 'missed', failure_code = ${input.failureCode},
            failure_detail = ${jsonValue(dialect, input.failureDetail)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id} AND state = 'scheduled'
      `);
      return getScheduleRow(input.id);
    },
    async markScheduleFailed(input: {
      id: string;
      failureCode: string;
      failureDetail: Record<string, unknown>;
      at: number;
    }): Promise<SiteScheduleRecord | null> {
      await session.run(sql`
        UPDATE site_schedule
        SET state = 'failed', failure_code = ${input.failureCode},
            failure_detail = ${jsonValue(dialect, input.failureDetail)},
            updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id} AND state = 'scheduled'
      `);
      return getScheduleRow(input.id);
    },
    async cancelSchedule(input: { id: string; at: number }): Promise<SiteScheduleRecord | null> {
      await session.run(sql`
        UPDATE site_schedule
        SET state = 'cancelled', updated_at = ${input.at}, revision = revision + 1
        WHERE id = ${input.id} AND state = 'scheduled'
      `);
      return getScheduleRow(input.id);
    },
    async getPolicy(): Promise<SitePolicyRecord> {
      return getPolicy(false);
    },
    async updatePolicy(input: {
      maintenance: boolean;
      message: string;
      retryAt: number | null;
      updatedByUserId: string | null;
      at: number;
    }): Promise<SitePolicyRecord> {
      const current = await getPolicy(true);
      const revision = current.revision + 1;
      await session.run(sql`
        INSERT INTO site_policy (
          revision, maintenance, message, retry_at, updated_at, updated_by_user_id
        ) VALUES (
          ${revision}, ${boolValue(dialect, input.maintenance)}, ${input.message},
          ${input.retryAt}, ${input.at}, ${input.updatedByUserId}
        )
      `);
      const saved = await session.all<Record<string, unknown>>(sql`
        SELECT ${POLICY_COLUMNS} FROM site_policy WHERE revision = ${revision} LIMIT 1
      `);
      if (!saved[0]) throw new Error("Site policy insert failed");
      return mapPolicy(saved[0]);
    },
  };
}
