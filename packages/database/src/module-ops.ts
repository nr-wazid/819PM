import {
  moduleActionMatches,
  moduleProvidedActions,
  moduleProvidedSearchRegistrations,
  newId,
} from "@sbp/core";
import { type SQL, sql } from "drizzle-orm";
import type {
  DatabaseDialect,
  ModuleActivationRecord,
  ModuleChangedRecord,
  ModuleFailureRecord,
  ModuleManifestRecord,
  ModuleRecord,
  ModuleRequirement,
  ModuleState,
  ModuleTransitionInput,
  ModuleTransitionOutcome,
} from "./types";

export interface ModuleSession {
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
function toJson<T>(value: unknown): T {
  return typeof value === "string" ? (JSON.parse(value) as T) : (value as T);
}
function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  return dialect === "postgres" ? sql`${serialized}::jsonb` : serialized;
}
function mapRecord(row: Record<string, unknown>): ModuleRecord {
  const requires = toJson<ModuleRequirement[]>(row.requires);
  return {
    key: String(row.key),
    version: String(row.version),
    requires: Array.isArray(requires) ? requires : [],
    provides: toJson<Record<string, unknown>>(row.provides),
    configSchema: toJson<Record<string, unknown>>(row.config_schema),
    source: String(row.source) === "third-party" ? "third-party" : "builtin",
    extensionKey:
      row.extension_key === null || row.extension_key === undefined
        ? null
        : String(row.extension_key),
    activation: {
      key: String(row.key),
      state: String(row.state) as ModuleState,
      config: toJson<Record<string, unknown>>(row.config),
      generation: toNumber(row.generation, "generation"),
      updatedAt: toNumber(row.updated_at, "updated_at"),
      revision: toNumber(row.revision, "revision"),
    },
  };
}
function routesOf(record: ModuleRecord): string[] {
  const routes = record.provides.routes;
  return Array.isArray(routes)
    ? routes.filter((route): route is string => typeof route === "string")
    : [];
}
function computeRoutes(records: readonly ModuleRecord[]): string[] {
  const routes = new Set<string>();
  for (const record of records) {
    if (record.activation.state === "active") {
      for (const route of routesOf(record)) routes.add(route);
    }
  }
  return [...routes].sort();
}
function computeSearchRegistrations(records: readonly ModuleRecord[]): string[] {
  const entries = new Set<string>();
  for (const record of records) {
    if (record.activation.state === "active") {
      for (const entry of moduleProvidedSearchRegistrations(record.provides)) entries.add(entry);
    }
  }
  return [...entries].sort();
}

export function createModuleOperations(dialect: DatabaseDialect, session: ModuleSession) {
  async function readAll(lock: boolean): Promise<ModuleRecord[]> {
    const lockClause = dialect === "postgres" && lock ? sql` FOR UPDATE` : sql``;
    const rows = await session.all<Record<string, unknown>>(sql`
      SELECT m.key, m.version, m.requires, m.provides, m.config_schema,
             m.source, m.extension_key,
             a.state, a.config, a.generation, a.updated_at, a.revision
      FROM manifest m
      JOIN activation a ON a.key = m.key
      ORDER BY m.key${lockClause}
    `);
    return rows.map(mapRecord);
  }

  return {
    async list(): Promise<readonly ModuleRecord[]> {
      return readAll(false);
    },
    async getActivation(key: string): Promise<ModuleActivationRecord | null> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT key, state, config, generation, updated_at, revision
        FROM activation WHERE key = ${key} LIMIT 1
      `);
      const row = rows[0];
      if (!row) return null;
      return {
        key: String(row.key),
        state: String(row.state) as ModuleState,
        config: toJson<Record<string, unknown>>(row.config),
        generation: toNumber(row.generation, "generation"),
        updatedAt: toNumber(row.updated_at, "updated_at"),
        revision: toNumber(row.revision, "revision"),
      };
    },
    async registeredRoutes(): Promise<readonly string[]> {
      return computeRoutes(await readAll(false));
    },
    async registeredSearch(): Promise<readonly string[]> {
      return computeSearchRegistrations(await readAll(false));
    },

    async registerManifest(input: {
      key: string;
      version: string;
      requires: readonly ModuleRequirement[];
      provides: Readonly<Record<string, unknown>>;
      configSchema: Readonly<Record<string, unknown>>;
      extensionKey: string;
      at: number;
    }): Promise<ModuleRecord | null> {
      const existing = await readAll(true);
      if (existing.some((record) => record.key === input.key)) return null;
      await session.run(sql`
        INSERT INTO manifest (
          key, version, requires, provides, config_schema, source, extension_key
        ) VALUES (
          ${input.key}, ${input.version}, ${jsonValue(dialect, input.requires)},
          ${jsonValue(dialect, input.provides)}, ${jsonValue(dialect, input.configSchema)},
          'third-party', ${input.extensionKey}
        )
      `);
      await session.run(sql`
        INSERT INTO activation (key, state, config, generation, updated_at, revision)
        VALUES (${input.key}, 'inactive', ${jsonValue(dialect, {})}, 1, ${input.at}, 1)
      `);
      const records = await readAll(false);
      return records.find((record) => record.key === input.key) ?? null;
    },

    async applyTransition(input: ModuleTransitionInput): Promise<ModuleTransitionOutcome> {
      if (!Number.isSafeInteger(input.at) || input.at < 0)
        throw new Error("at must be a safe integer");
      if (!Number.isSafeInteger(input.expectedGeneration) || input.expectedGeneration < 1) {
        throw new Error("expectedGeneration must be a positive integer");
      }
      const records = await readAll(true);
      const byKey = new Map(records.map((record) => [record.key, record]));
      const primary = byKey.get(input.key);
      if (!primary) return { status: "not_found" };
      if (primary.activation.generation !== input.expectedGeneration)
        return { status: "stale_generation" };
      const isCore = input.key === "core" || primary.provides.core === true;

      if (input.target === "active") {
        if (primary.activation.state === "active") {
          return {
            status: "ok",
            key: primary.key,
            state: "active",
            generation: primary.activation.generation,
            changed: [],
            registeredRoutes: computeRoutes(records),
          };
        }
        const order: string[] = [];
        const visitState = new Map<string, "visiting" | "done">();
        const stack: string[] = [];
        let failure: ModuleTransitionOutcome | null = null;
        const visit = (modKey: string): void => {
          if (failure) return;
          const mod = byKey.get(modKey);
          if (!mod) {
            failure = { status: "dependency_missing", dependency: modKey };
            return;
          }
          const state = visitState.get(modKey);
          if (state === "done") return;
          if (state === "visiting") {
            const index = stack.indexOf(modKey);
            failure = {
              status: "dependency_cycle",
              path: [...stack.slice(index), modKey].join(" -> "),
            };
            return;
          }
          visitState.set(modKey, "visiting");
          stack.push(modKey);
          for (const req of mod.requires) {
            const dep = byKey.get(req.key);
            if (!dep) {
              failure = { status: "dependency_missing", dependency: req.key };
              return;
            }
            if (req.version !== "*" && dep.version !== req.version) {
              failure = {
                status: "dependency_version",
                dependency: req.key,
                requiredVersion: req.version,
                actualVersion: dep.version,
              };
              return;
            }
            if (dep.activation.state !== "active") visit(req.key);
          }
          stack.pop();
          visitState.set(modKey, "done");
          order.push(modKey);
        };
        visit(input.key);
        if (failure) return failure;

        const plannedRoutes = new Map<string, string>();
        for (const record of records) {
          if (record.activation.state === "active") {
            for (const route of routesOf(record)) plannedRoutes.set(route, record.key);
          }
        }
        for (const modKey of order) {
          const record = byKey.get(modKey);
          if (!record) continue;
          for (const route of routesOf(record)) {
            const owner = plannedRoutes.get(route);
            if (owner && owner !== modKey) {
              return { status: "route_conflict", route, module: owner };
            }
            plannedRoutes.set(route, modKey);
          }
        }

        if (input.validateModule) {
          for (const modKey of order) {
            const record = byKey.get(modKey);
            if (!record) continue;
            const validation = await input.validateModule(record);
            if (!validation.ok) {
              return {
                status: "validation_failed",
                code: validation.code,
                message: validation.message,
                issues: validation.issues ?? [],
              };
            }
          }
        }

        const changed: ModuleChangedRecord[] = [];
        for (const modKey of order) {
          const record = byKey.get(modKey);
          if (!record) continue;
          const nextGeneration = record.activation.generation + 1;
          await session.run(sql`
            UPDATE activation
            SET state = 'active', generation = ${nextGeneration}, updated_at = ${input.at},
                revision = revision + 1
            WHERE key = ${modKey}
          `);
          for (const stage of ["prepare", "activate"] as const) {
            await session.run(sql`
              INSERT INTO transition (key, generation, stage, at, detail)
              VALUES (${modKey}, ${nextGeneration}, ${stage}, ${input.at}, ${jsonValue(dialect, { target: "active" })})
            `);
          }
          record.activation = {
            ...record.activation,
            state: "active",
            generation: nextGeneration,
            updatedAt: input.at,
            revision: record.activation.revision + 1,
          };
          changed.push({ key: modKey, state: "active", generation: nextGeneration, changed: true });
        }
        const updatedPrimary = byKey.get(input.key);
        return {
          status: "ok",
          key: input.key,
          state: "active",
          generation: updatedPrimary?.activation.generation ?? input.expectedGeneration,
          changed,
          registeredRoutes: computeRoutes(records),
        };
      }

      if (primary.activation.state === "inactive") {
        return {
          status: "ok",
          key: primary.key,
          state: "inactive",
          generation: primary.activation.generation,
          changed: [],
          registeredRoutes: computeRoutes(records),
        };
      }
      if (isCore) return { status: "core_module" };

      const providedActions = moduleProvidedActions(primary.provides);
      const liveActionBlockers = (input.livePublishedActions ?? [])
        .filter((entry) =>
          providedActions.some((actionKey) =>
            moduleActionMatches(primary.key, actionKey, entry.action),
          ),
        )
        .sort((a, b) =>
          `${a.locale}:${a.path}:${a.action}`.localeCompare(`${b.locale}:${b.path}:${b.action}`),
        );
      if (liveActionBlockers.length > 0) {
        return { status: "live_actions", actions: liveActionBlockers };
      }

      const requiresTransitively = (startKey: string, targetKey: string): boolean => {
        const seen = new Set<string>();
        const walk = (current: string): boolean => {
          if (current === targetKey) return true;
          if (seen.has(current)) return false;
          seen.add(current);
          const mod = byKey.get(current);
          if (!mod) return false;
          return mod.requires.some((req) => walk(req.key));
        };
        return walk(startKey);
      };
      const blockers = records
        .filter(
          (record) =>
            record.key !== input.key &&
            record.activation.state === "active" &&
            requiresTransitively(record.key, input.key),
        )
        .map((record) => record.key)
        .sort();
      if (blockers.length > 0) return { status: "dependants_active", blockers };

      const nextGeneration = primary.activation.generation + 1;
      await session.run(sql`
        UPDATE activation
        SET state = 'inactive', generation = ${nextGeneration}, updated_at = ${input.at},
            revision = revision + 1
        WHERE key = ${input.key}
      `);
      for (const stage of ["drain", "disable"] as const) {
        await session.run(sql`
          INSERT INTO transition (key, generation, stage, at, detail)
          VALUES (${input.key}, ${nextGeneration}, ${stage}, ${input.at}, ${jsonValue(dialect, { target: "inactive" })})
        `);
      }
      primary.activation = {
        ...primary.activation,
        state: "inactive",
        generation: nextGeneration,
        updatedAt: input.at,
        revision: primary.activation.revision + 1,
      };
      return {
        status: "ok",
        key: primary.key,
        state: "inactive",
        generation: nextGeneration,
        changed: [
          { key: primary.key, state: "inactive", generation: nextGeneration, changed: true },
        ],
        registeredRoutes: computeRoutes(records),
      };
    },

    async recordFailure(input: ModuleFailureRecord): Promise<void> {
      const rows = await session.all<Record<string, unknown>>(sql`
        SELECT generation FROM activation WHERE key = ${input.key} LIMIT 1
      `);
      const row = rows[0];
      if (!row) return;
      const generation = toNumber(row.generation, "generation") + 1;
      if (dialect === "postgres") {
        await session.run(sql`
          INSERT INTO transition (key, generation, stage, at, detail)
          VALUES (${input.key}, ${generation}, 'failed', ${input.at}, ${jsonValue(dialect, input.detail)})
          ON CONFLICT (key, generation, stage) DO NOTHING
        `);
      } else {
        await session.run(sql`
          INSERT OR IGNORE INTO transition (key, generation, stage, at, detail)
          VALUES (${input.key}, ${generation}, 'failed', ${input.at}, ${jsonValue(dialect, input.detail)})
        `);
      }
      void newId;
    },
  };
}
