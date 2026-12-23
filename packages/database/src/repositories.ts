import {
  type AuditOutcome,
  type DomainMapping,
  type InstallationRecord,
  type NewInstallation,
  newId,
} from "@sbp/core";
import {
  DELEGABLE_ABILITIES,
  evaluatePolicy,
  OWNER_BOOTSTRAP_RULES,
  OWNER_BOOTSTRAP_SCOPE_KEY,
  OWNER_ROLE_NAME,
  POLICY_SCOPES,
  type PolicyGrant,
  type PolicyPort,
  type PolicyRole,
  type PolicyRule,
  type PolicyScope,
  type PolicySnapshot,
  ROLE_PRESETS,
  type RoleRuleInput,
} from "@sbp/permissions";
import { type SQL, sql } from "drizzle-orm";
import { createBackupOperations } from "./backup-ops";
import { createBillingOperations } from "./billing-ops";
import { createBookingOperations } from "./booking-ops";
import { createBrandOperations } from "./brand-ops";
import { createBusinessOperations } from "./business-ops";
import { createCatalogOperations } from "./catalog-ops";
import { createCmsOperations } from "./cms-ops";
import { createCrmOperations } from "./crm-ops";
import { createDeveloperOperations } from "./developer-ops";
import { createDocumentOperations } from "./document-ops";
import { createEngagementOperations } from "./engagement-ops";
import { createExperimentOperations } from "./experiment-ops";
import { createFormOperations } from "./form-ops";
import { createFunnelOperations } from "./funnel-ops";
import { createGiftCardOperations } from "./gift-card-ops";
import { createHelpOperations } from "./help-ops";
import { createIntegrationOperations } from "./integrations-ops";
import { createInteractiveOperations } from "./interactive-ops";
import { createLinkOperations } from "./links-ops";
import { createLocalizationOperations } from "./localization-ops";
import { createLoyaltyOperations } from "./loyalty-ops";
import { createMediaOperations } from "./media-ops";
import { createMembershipOperations } from "./membership-ops";
import { createMfaOperations } from "./mfa-ops";
import { createModuleOperations } from "./module-ops";
import { createNavigationOperations } from "./navigation-ops";
import { createNotificationOperations } from "./notifications-ops";
import { createOfferOperations } from "./offer-ops";
import { createOrderOperations } from "./order-ops";
import { createPaymentOperations } from "./payment-ops";
import { createPortalOperations } from "./portal-ops";
import { createPresetOperations } from "./preset-ops";
import { createPrivacyOperations } from "./privacy-ops";
import { createQueueOperations } from "./queue-ops";
import { createQuoteOperations } from "./quote-ops";
import { createReferralOperations } from "./referral-ops";
import { createResourceOperations } from "./resource-ops";
import { createScheduleOperations } from "./schedule-ops";
import { createScopeRecordOperations } from "./scope-record-ops";
import { createSearchOperations } from "./search-ops";
import { createSecurityOperations } from "./security-ops";
import { createSeoOperations } from "./seo-ops";
import { createServiceIdentityOperations } from "./service-identity-ops";
import { createSetupOperations } from "./setup-ops";
import { createSiteAdminOperations } from "./site-admin-ops";
import { createSiteDiagnosticOperations } from "./site-diagnostics-ops";
import { createSiteOperations } from "./site-ops";
import { createStudioOperations } from "./studio-ops";
import { createTaskOperations } from "./task-ops";
import { createTelemetryOperations } from "./telemetry-ops";
import { createTemplateOperations } from "./template-ops";
import type {
  AuditInput,
  AuditRecord,
  ClaimedJob,
  DatabaseDialect,
  EnqueueJobInput,
  EnqueueJobResult,
  IncidentRecord,
  InstallClaimRecord,
  JobAttemptRecord,
  JobCancelOutcome,
  JobRecord,
  JobRetryOutcome,
  JobState,
  JobWithAttempts,
  OutboxInput,
  OutboxRecord,
  ProbeRecord,
  ProbeState,
  RecordProbeInput,
  ReserveClaimResult,
  UnitOfWorkContext,
} from "./types";

export interface QuerySession {
  all<T extends Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}

function toNumber(value: unknown, field: string): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "string" && value.length > 0 && Number.isFinite(Number(value))) {
    return Number(value);
  }
  throw new Error(`Expected numeric database value for ${field}`);
}

function toJson<T>(value: unknown): T {
  if (typeof value === "string") {
    return JSON.parse(value) as T;
  }
  return value as T;
}

function jsonValue(dialect: DatabaseDialect, value: unknown): SQL | string {
  const serialized = JSON.stringify(value);
  if (dialect === "postgres") {
    return sql`${serialized}::jsonb`;
  }
  return serialized;
}

function singletonValue(dialect: DatabaseDialect): SQL {
  return dialect === "postgres" ? sql`true` : sql`1`;
}

function boolValue(dialect: DatabaseDialect, value: boolean): SQL {
  return dialect === "postgres" ? sql`${value}` : sql`${value ? 1 : 0}`;
}

const SENSITIVE_AUDIT_KEY =
  /(password|passwd|credential|secret|token|cookie|authorization|api[_-]?key|email|phone|ssn|body|content)/i;

function assertSafeAuditChange(value: unknown, path = "change"): void {
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      assertSafeAuditChange(entry, `${path}[${index}]`);
    }
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_AUDIT_KEY.test(key)) {
        throw new Error(`Audit change contains disallowed field at ${path}.${key}`);
      }
      assertSafeAuditChange(nested, `${path}.${key}`);
    }
  }
}

function redactAuditChange(value: unknown): Record<string, unknown> {
  const redactValue = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(redactValue);
    if (entry !== null && typeof entry === "object") {
      const result: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(entry as Record<string, unknown>)) {
        result[key] = SENSITIVE_AUDIT_KEY.test(key) ? "[redacted]" : redactValue(nested);
      }
      return result;
    }
    return entry;
  };
  const redacted = redactValue(value);
  return redacted !== null && typeof redacted === "object" && !Array.isArray(redacted)
    ? (redacted as Record<string, unknown>)
    : {};
}

function mapInstallation(row: Record<string, unknown>): InstallationRecord {
  return {
    id: String(row.id),
    domainMappings: toJson<DomainMapping[]>(row.domain_mappings),
    environmentClass: String(row.environment_class) as InstallationRecord["environmentClass"],
    databaseIdentity: String(row.database_identity),
    schemaLevel: toNumber(row.schema_level, "schema_level"),
    operatingState: String(row.operating_state) as InstallationRecord["operatingState"],
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

function mapJob(row: Record<string, unknown>): JobRecord {
  return {
    id: String(row.id),
    kind: String(row.kind),
    dedupeKey: String(row.dedupe_key),
    dueAt: toNumber(row.due_at, "due_at"),
    priority: toNumber(row.priority, "priority"),
    state: String(row.state) as JobState,
    leaseUntil: row.lease_until === null ? null : toNumber(row.lease_until, "lease_until"),
    fence: toNumber(row.fence, "fence"),
    attempt: toNumber(row.attempt, "attempt"),
    payload: toJson<Record<string, unknown>>(row.payload),
    trace: String(row.trace),
    timeoutMs:
      row.timeout_ms === null || row.timeout_ms === undefined
        ? null
        : toNumber(row.timeout_ms, "timeout_ms"),
    concurrencyKey:
      row.concurrency_key === null || row.concurrency_key === undefined
        ? null
        : String(row.concurrency_key),
    concurrencyLimit:
      row.concurrency_limit === null || row.concurrency_limit === undefined
        ? null
        : toNumber(row.concurrency_limit, "concurrency_limit"),
    moduleKey:
      row.module_key === null || row.module_key === undefined ? null : String(row.module_key),
    moduleGeneration:
      row.module_generation === null || row.module_generation === undefined
        ? null
        : toNumber(row.module_generation, "module_generation"),
    createdAt: toNumber(row.created_at, "created_at"),
    updatedAt: toNumber(row.updated_at, "updated_at"),
    revision: toNumber(row.revision, "revision"),
  };
}

const JOB_COLUMNS = sql`id, kind, dedupe_key, due_at, priority, state, lease_until, fence, attempt, payload, trace, timeout_ms, concurrency_key, concurrency_limit, module_key, module_generation, created_at, updated_at, revision`;

function mapIncident(row: Record<string, unknown>): IncidentRecord {
  return {
    key: String(row.key),
    opened: toNumber(row.opened, "opened"),
    restored: row.restored === null ? null : toNumber(row.restored, "restored"),
    worst: String(row.worst) as "degraded" | "failed",
  };
}

function validateInteger(value: number, name: string, minimum = 0): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${name} must be a safe integer >= ${minimum}`);
  }
}

export function createUnitOfWorkContext(
  dialect: DatabaseDialect,
  session: QuerySession,
): UnitOfWorkContext {
  const policy: PolicyPort = {
    async getSnapshot(): Promise<PolicySnapshot> {
      const roleRows = await session.all<Record<string, unknown>>(
        sql`SELECT id, name, system FROM policy_role ORDER BY id`,
      );
      const ruleRows = await session.all<Record<string, unknown>>(
        sql`SELECT id, role_id, ability, scope FROM policy_rule ORDER BY id`,
      );
      const grantRows = await session.all<Record<string, unknown>>(
        sql`SELECT id, user_id, role_id, scope_key FROM policy_grant ORDER BY id`,
      );
      const headRows = await session.all<Record<string, unknown>>(
        sql`SELECT revision FROM policy_head WHERE singleton = ${singletonValue(dialect)} LIMIT 1`,
      );
      const maskRows = await session.all<Record<string, unknown>>(sql`
        SELECT resource_type, field_key, required_ability, mode, masked
        FROM privacy_field_mask
        ORDER BY resource_type ASC, field_key ASC
      `);

      const roles: PolicyRole[] = roleRows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        system: Boolean(row.system),
      }));
      const rules: PolicyRule[] = ruleRows.map((row) => ({
        id: String(row.id),
        roleId: String(row.role_id),
        ability: String(row.ability),
        scope: String(row.scope) as PolicyScope,
      }));
      const grants: PolicyGrant[] = grantRows.map((row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        roleId: String(row.role_id),
        scopeKey: String(row.scope_key),
      }));
      const head = headRows[0];
      return {
        revision: head ? toNumber(head.revision, "revision") : 0,
        roles,
        rules,
        grants,
        fieldMasks: maskRows.map((row) => ({
          resourceType: String(row.resource_type),
          fieldKey: String(row.field_key),
          requiredAbility: String(row.required_ability),
          mode: String(row.mode) === "redact" ? ("redact" as const) : ("omit" as const),
          masked: Boolean(row.masked),
        })),
      };
    },

    async bootstrapOwner(input) {
      if (input.userId.trim().length === 0) {
        throw new Error("Owner bootstrap requires a non-empty userId");
      }
      validateInteger(input.at, "at");
      const scopeKey = input.scopeKey ?? OWNER_BOOTSTRAP_SCOPE_KEY;
      if (scopeKey.trim().length === 0) {
        throw new Error("Owner bootstrap requires a non-empty scopeKey");
      }

      if (dialect === "postgres") {
        await session.run(sql`
          INSERT INTO policy_head (singleton, revision, updated_at)
          VALUES (true, 0, ${input.at})
          ON CONFLICT (singleton) DO NOTHING
        `);
      } else {
        await session.run(sql`
          INSERT OR IGNORE INTO policy_head (singleton, revision, updated_at)
          VALUES (1, 0, ${input.at})
        `);
      }

      const headRows =
        dialect === "postgres"
          ? await session.all<Record<string, unknown>>(sql`
              SELECT revision FROM policy_head
              WHERE singleton = ${singletonValue(dialect)}
              FOR UPDATE
            `)
          : await session.all<Record<string, unknown>>(sql`
              SELECT revision FROM policy_head
              WHERE singleton = ${singletonValue(dialect)}
              LIMIT 1
            `);
      const head = headRows[0];
      const currentRevision = head ? toNumber(head.revision, "revision") : 0;

      let created = false;
      let roleId: string;
      const roleRows = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM policy_role WHERE name = ${OWNER_ROLE_NAME} LIMIT 1
      `);
      const existingRole = roleRows[0];
      if (existingRole) {
        roleId = String(existingRole.id);
      } else {
        roleId = newId();
        created = true;
        await session.run(sql`
          INSERT INTO policy_role (id, name, system, created_at, updated_at, revision)
          VALUES (${roleId}, ${OWNER_ROLE_NAME}, ${boolValue(dialect, true)}, ${input.at}, ${input.at}, 1)
        `);
      }

      const existingRuleRows = await session.all<Record<string, unknown>>(sql`
        SELECT ability, scope FROM policy_rule WHERE role_id = ${roleId}
      `);
      const ruleKeys = new Set(
        existingRuleRows.map((row) => `${String(row.ability)}|${String(row.scope)}`),
      );
      for (const rule of OWNER_BOOTSTRAP_RULES) {
        if (ruleKeys.has(`${rule.ability}|${rule.scope}`)) {
          continue;
        }
        created = true;
        await session.run(sql`
          INSERT INTO policy_rule (id, role_id, ability, scope, created_at)
          VALUES (${newId()}, ${roleId}, ${rule.ability}, ${rule.scope}, ${input.at})
        `);
      }

      let grantId: string;
      const existingGrantRows = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM policy_grant
        WHERE user_id = ${input.userId} AND role_id = ${roleId} AND scope_key = ${scopeKey}
        LIMIT 1
      `);
      const existingGrant = existingGrantRows[0];
      if (existingGrant) {
        grantId = String(existingGrant.id);
      } else {
        grantId = newId();
        created = true;
        await session.run(sql`
          INSERT INTO policy_grant (id, user_id, role_id, scope_key, created_at)
          VALUES (${grantId}, ${input.userId}, ${roleId}, ${scopeKey}, ${input.at})
        `);
      }

      let policyRevision = currentRevision;
      if (created) {
        await session.run(sql`
          UPDATE policy_head
          SET revision = revision + 1, updated_at = ${input.at}
          WHERE singleton = ${singletonValue(dialect)}
        `);
        policyRevision = currentRevision + 1;
      }

      return { roleId, grantId, policyRevision, created };
    },

    async applyGrantChange(input) {
      validateInteger(input.at, "at");
      if (input.roleRef.trim().length === 0 || input.targetUserId.trim().length === 0) {
        throw new Error("Grant change requires roleRef and targetUserId");
      }
      if (input.scopeKey.trim().length === 0) {
        throw new Error("Grant change requires scopeKey");
      }

      if (dialect === "postgres") {
        await session.run(sql`
          INSERT INTO policy_head (singleton, revision, updated_at)
          VALUES (true, 0, ${input.at})
          ON CONFLICT (singleton) DO NOTHING
        `);
      } else {
        await session.run(sql`
          INSERT OR IGNORE INTO policy_head (singleton, revision, updated_at)
          VALUES (1, 0, ${input.at})
        `);
      }
      const headRows =
        dialect === "postgres"
          ? await session.all<Record<string, unknown>>(sql`
              SELECT revision FROM policy_head
              WHERE singleton = ${singletonValue(dialect)}
              FOR UPDATE
            `)
          : await session.all<Record<string, unknown>>(sql`
              SELECT revision FROM policy_head
              WHERE singleton = ${singletonValue(dialect)}
              LIMIT 1
            `);
      const headRevision = headRows[0] ? toNumber(headRows[0].revision, "revision") : 0;

      const snapshot = await policy.getSnapshot();
      const actorDecision = evaluatePolicy(snapshot, {
        userId: input.actorUserId,
        ability: "roles.manage",
        scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
      });
      if (!actorDecision.allowed) {
        return { status: "forbidden" };
      }

      let changed = false;
      let roleId: string;
      let roleName: string;
      const roleRows = await session.all<Record<string, unknown>>(sql`
        SELECT id, name FROM policy_role
        WHERE id = ${input.roleRef} OR name = ${input.roleRef}
        LIMIT 1
      `);
      const existingRole = roleRows[0];
      if (existingRole) {
        roleId = String(existingRole.id);
        roleName = String(existingRole.name);
      } else {
        const preset = ROLE_PRESETS[input.roleRef];
        if (!preset) {
          return { status: "role_not_found" };
        }
        roleId = newId();
        roleName = input.roleRef;
        changed = true;
        await session.run(sql`
          INSERT INTO policy_role (id, name, system, created_at, updated_at, revision)
          VALUES (${roleId}, ${roleName}, ${boolValue(dialect, preset.system)}, ${input.at}, ${input.at}, 1)
        `);
        for (const rule of preset.rules) {
          await session.run(sql`
            INSERT INTO policy_rule (id, role_id, ability, scope, created_at)
            VALUES (${newId()}, ${roleId}, ${rule.ability}, ${rule.scope}, ${input.at})
          `);
        }
      }

      let grantId: string | undefined;
      const grantRows = await session.all<Record<string, unknown>>(sql`
        SELECT id FROM policy_grant
        WHERE user_id = ${input.targetUserId} AND role_id = ${roleId} AND scope_key = ${input.scopeKey}
        LIMIT 1
      `);
      const existingGrant = grantRows[0];
      if (input.enabled) {
        if (existingGrant) {
          grantId = String(existingGrant.id);
        } else {
          grantId = newId();
          changed = true;
          await session.run(sql`
            INSERT INTO policy_grant (id, user_id, role_id, scope_key, created_at)
            VALUES (${grantId}, ${input.targetUserId}, ${roleId}, ${input.scopeKey}, ${input.at})
          `);
        }
      } else if (existingGrant) {
        if (roleName === OWNER_ROLE_NAME) {
          const ownerCounts = await session.all<Record<string, unknown>>(sql`
            SELECT COUNT(*) AS count
            FROM policy_grant g
            JOIN policy_role r ON r.id = g.role_id
            WHERE r.name = ${OWNER_ROLE_NAME}
          `);
          if (Number(ownerCounts[0]?.count ?? 0) <= 1) {
            return { status: "last_owner" };
          }
        }
        changed = true;
        await session.run(sql`
          DELETE FROM policy_grant WHERE id = ${String(existingGrant.id)}
        `);
      }

      let policyRevision = headRevision;
      if (changed) {
        await session.run(sql`
          UPDATE policy_head
          SET revision = revision + 1, updated_at = ${input.at}
          WHERE singleton = ${singletonValue(dialect)}
        `);
        policyRevision = headRevision + 1;
      }
      return {
        status: "ok",
        roleId,
        policyRevision,
        changed,
        ...(grantId && input.enabled ? { grantId } : {}),
      };
    },

    async upsertRole(input) {
      validateInteger(input.at, "at");
      const roleName = input.roleName.trim();
      if (!/^[a-z][a-z0-9_-]{1,40}$/.test(roleName)) return { status: "invalid_role" };
      if (input.rules.length === 0 || input.rules.length > 50) return { status: "invalid_role" };
      const seen = new Set<string>();
      const rules: RoleRuleInput[] = [];
      for (const rule of input.rules) {
        if (!(DELEGABLE_ABILITIES as readonly string[]).includes(rule.ability)) {
          return { status: "invalid_role" };
        }
        if (!(POLICY_SCOPES as readonly string[]).includes(rule.scope)) {
          return { status: "invalid_role" };
        }
        const key = `${rule.ability}|${rule.scope}`;
        if (seen.has(key)) return { status: "invalid_role" };
        seen.add(key);
        rules.push({ ability: rule.ability, scope: rule.scope });
      }

      if (dialect === "postgres") {
        await session.run(sql`
          INSERT INTO policy_head (singleton, revision, updated_at)
          VALUES (true, 0, ${input.at})
          ON CONFLICT (singleton) DO NOTHING
        `);
      } else {
        await session.run(sql`
          INSERT OR IGNORE INTO policy_head (singleton, revision, updated_at)
          VALUES (1, 0, ${input.at})
        `);
      }
      const headRows =
        dialect === "postgres"
          ? await session.all<Record<string, unknown>>(sql`
              SELECT revision FROM policy_head
              WHERE singleton = ${singletonValue(dialect)}
              FOR UPDATE
            `)
          : await session.all<Record<string, unknown>>(sql`
              SELECT revision FROM policy_head
              WHERE singleton = ${singletonValue(dialect)}
              LIMIT 1
            `);
      const headRevision = headRows[0] ? toNumber(headRows[0].revision, "revision") : 0;

      const snapshot = await policy.getSnapshot();
      const actorDecision = evaluatePolicy(snapshot, {
        userId: input.actorUserId,
        ability: "roles.manage",
        scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
      });
      if (!actorDecision.allowed) return { status: "forbidden" };

      const roleRows = await session.all<Record<string, unknown>>(sql`
        SELECT id, system FROM policy_role WHERE name = ${roleName} LIMIT 1
      `);
      const existingRole = roleRows[0];
      let roleId: string;
      let created = false;
      let changed = false;
      if (existingRole) {
        if (existingRole.system) return { status: "system_role" };
        roleId = String(existingRole.id);
        const existingRules = await session.all<Record<string, unknown>>(sql`
          SELECT ability, scope FROM policy_rule WHERE role_id = ${roleId}
        `);
        const existingKeys = new Set(
          existingRules.map((row) => `${String(row.ability)}|${String(row.scope)}`),
        );
        const same =
          existingKeys.size === seen.size && [...seen].every((key) => existingKeys.has(key));
        if (!same) {
          changed = true;
          await session.run(sql`DELETE FROM policy_rule WHERE role_id = ${roleId}`);
          for (const rule of rules) {
            await session.run(sql`
              INSERT INTO policy_rule (id, role_id, ability, scope, created_at)
              VALUES (${newId()}, ${roleId}, ${rule.ability}, ${rule.scope}, ${input.at})
            `);
          }
          await session.run(sql`
            UPDATE policy_role
            SET updated_at = ${input.at}, revision = revision + 1
            WHERE id = ${roleId}
          `);
        }
      } else {
        created = true;
        changed = true;
        roleId = newId();
        await session.run(sql`
          INSERT INTO policy_role (id, name, system, created_at, updated_at, revision)
          VALUES (${roleId}, ${roleName}, ${boolValue(dialect, false)}, ${input.at}, ${input.at}, 1)
        `);
        for (const rule of rules) {
          await session.run(sql`
            INSERT INTO policy_rule (id, role_id, ability, scope, created_at)
            VALUES (${newId()}, ${roleId}, ${rule.ability}, ${rule.scope}, ${input.at})
          `);
        }
      }

      let policyRevision = headRevision;
      if (changed) {
        await session.run(sql`
          UPDATE policy_head
          SET revision = revision + 1, updated_at = ${input.at}
          WHERE singleton = ${singletonValue(dialect)}
        `);
        policyRevision = headRevision + 1;
      }
      return {
        status: "ok",
        roleId,
        roleName,
        system: false,
        rules,
        policyRevision,
        created,
        changed,
      };
    },
  };

  const mediaOps = createMediaOperations(dialect, session);
  return {
    installations: {
      async create(input: NewInstallation): Promise<InstallationRecord> {
        const record: InstallationRecord = {
          id: input.id,
          domainMappings: [...input.domainMappings],
          environmentClass: input.environmentClass,
          databaseIdentity: input.databaseIdentity,
          schemaLevel: input.schemaLevel,
          operatingState: input.operatingState,
          createdAt: input.createdAt,
          updatedAt: input.updatedAt,
          revision: input.revision,
        };
        await session.run(sql`
          INSERT INTO installation (
            singleton, id, domain_mappings, environment_class, database_identity,
            schema_level, operating_state, created_at, updated_at, revision
          ) VALUES (
            ${singletonValue(dialect)}, ${record.id},
            ${jsonValue(dialect, record.domainMappings)}, ${record.environmentClass},
            ${record.databaseIdentity}, ${record.schemaLevel}, ${record.operatingState},
            ${record.createdAt}, ${record.updatedAt}, ${record.revision}
          )
        `);
        return record;
      },

      async setDomainMappings(input: {
        domainMappings: readonly { readonly hostname: string; readonly verifiedAt: number }[];
        at: number;
      }): Promise<InstallationRecord> {
        const updated = await session.all<Record<string, unknown>>(sql`
          UPDATE installation
          SET domain_mappings = ${jsonValue(dialect, [...input.domainMappings])},
              updated_at = ${input.at}, revision = revision + 1
          WHERE singleton = ${singletonValue(dialect)}
          RETURNING id, domain_mappings, environment_class, database_identity, schema_level,
                    operating_state, created_at, updated_at, revision
        `);
        if (!updated[0]) throw new Error("Installation is missing");
        return mapInstallation(updated[0]);
      },

      async getSingleton(): Promise<InstallationRecord | null> {
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT id, domain_mappings, environment_class, database_identity, schema_level,
                 operating_state, created_at, updated_at, revision
          FROM installation
          WHERE singleton = ${singletonValue(dialect)}
          LIMIT 1
        `);
        const row = rows[0];
        return row ? mapInstallation(row) : null;
      },
    },

    audit: {
      async append(input: AuditInput): Promise<AuditRecord> {
        assertSafeAuditChange(input.change);
        const record: AuditRecord = { ...input, id: input.id ?? newId() };
        await session.run(sql`
          INSERT INTO audit (id, actor_key, action, target_key, outcome, change, trace, at)
          VALUES (
            ${record.id}, ${record.actorKey}, ${record.action}, ${record.targetKey},
            ${record.outcome}, ${jsonValue(dialect, record.change)}, ${record.trace}, ${record.at}
          )
        `);
        return record;
      },
      async query(input) {
        validateInteger(input.limit, "limit", 1);
        if (input.limit > 100) throw new Error("limit must be <= 100");
        const conditions: SQL[] = [];
        if (input.target !== undefined) conditions.push(sql`target_key = ${input.target}`);
        if (input.actor !== undefined) conditions.push(sql`actor_key = ${input.actor}`);
        if (input.action !== undefined) conditions.push(sql`action = ${input.action}`);
        if (input.outcome !== undefined) conditions.push(sql`outcome = ${input.outcome}`);
        if (input.trace !== undefined) conditions.push(sql`trace = ${input.trace}`);
        if (input.from !== undefined) {
          validateInteger(input.from, "from");
          conditions.push(sql`at >= ${input.from}`);
        }
        if (input.to !== undefined) {
          validateInteger(input.to, "to");
          conditions.push(sql`at <= ${input.to}`);
        }
        if (input.cursor) {
          validateInteger(input.cursor.at, "cursor.at");
          conditions.push(
            sql`(at < ${input.cursor.at} OR (at = ${input.cursor.at} AND id < ${input.cursor.id}))`,
          );
        }
        const where =
          conditions.length > 0 ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT id, actor_key, action, target_key, outcome, change, trace, at
          FROM audit
          ${where}
          ORDER BY at DESC, id DESC
          LIMIT ${input.limit + 1}
        `);
        const mapped: AuditRecord[] = rows.map((row) => ({
          id: String(row.id),
          actorKey: String(row.actor_key),
          action: String(row.action),
          targetKey: String(row.target_key),
          outcome: String(row.outcome) as AuditOutcome,
          change: redactAuditChange(toJson<unknown>(row.change)),
          trace: String(row.trace),
          at: toNumber(row.at, "at"),
        }));
        const hasMore = mapped.length > input.limit;
        const items = hasMore ? mapped.slice(0, input.limit) : mapped;
        const last = items[items.length - 1];
        return { items, next: hasMore && last ? { at: last.at, id: last.id } : null };
      },
    },

    outbox: {
      async append(input: OutboxInput): Promise<OutboxRecord> {
        const record: OutboxRecord = { ...input, id: input.id ?? newId() };
        await session.run(sql`
          INSERT INTO outbox (
            id, aggregate_type, aggregate_id, stream_sequence, event_type, event_version,
            occurred_at, trace, payload, available_at
          ) VALUES (
            ${record.id}, ${record.aggregateType}, ${record.aggregateId}, ${record.streamSequence},
            ${record.eventType}, ${record.eventVersion}, ${record.occurredAt}, ${record.trace},
            ${jsonValue(dialect, record.payload)}, ${record.availableAt}
          )
        `);
        return record;
      },
      async nextStreamSequence(aggregateType: string, aggregateId: string): Promise<number> {
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT COALESCE(MAX(stream_sequence), 0) AS seq FROM outbox
          WHERE aggregate_type = ${aggregateType} AND aggregate_id = ${aggregateId}
        `);
        return toNumber(rows[0]?.seq ?? 0, "seq") + 1;
      },
      async listByTrace(trace: string, limit = 100): Promise<readonly OutboxRecord[]> {
        if (trace.trim().length === 0) throw new Error("trace must be non-empty");
        validateInteger(limit, "limit", 1);
        if (limit > 500) throw new Error("limit must be <= 500");
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT id, aggregate_type, aggregate_id, stream_sequence, event_type,
                 event_version, occurred_at, trace, payload, available_at
          FROM outbox
          WHERE trace = ${trace}
          ORDER BY occurred_at ASC, id ASC
          LIMIT ${limit}
        `);
        return rows.map((row) => ({
          id: String(row.id),
          aggregateType: String(row.aggregate_type),
          aggregateId: String(row.aggregate_id),
          streamSequence: toNumber(row.stream_sequence, "stream_sequence"),
          eventType: String(row.event_type),
          eventVersion: toNumber(row.event_version, "event_version"),
          occurredAt: toNumber(row.occurred_at, "occurred_at"),
          trace: String(row.trace),
          payload: toJson<Record<string, unknown>>(row.payload),
          availableAt: toNumber(row.available_at, "available_at"),
        }));
      },
    },

    jobs: {
      async enqueue(input: EnqueueJobInput): Promise<EnqueueJobResult> {
        if (input.kind.trim().length === 0 || input.dedupeKey.trim().length === 0) {
          throw new Error("Job requires non-empty kind and dedupeKey");
        }
        if (input.trace.trim().length === 0) {
          throw new Error("Job requires a non-empty trace");
        }
        validateInteger(input.dueAt, "dueAt");
        validateInteger(input.now, "now");
        const priority = input.priority ?? 0;
        if (!Number.isSafeInteger(priority)) {
          throw new Error("priority must be a safe integer");
        }
        const timeoutMs = input.timeoutMs ?? null;
        const concurrencyKey = input.concurrencyKey ?? null;
        const concurrencyLimit = input.concurrencyLimit ?? null;
        if (timeoutMs !== null) validateInteger(timeoutMs, "timeoutMs", 1);
        if ((concurrencyKey === null) !== (concurrencyLimit === null)) {
          throw new Error("concurrencyKey and concurrencyLimit must be provided together");
        }
        if (concurrencyKey !== null && concurrencyKey.trim().length === 0) {
          throw new Error("concurrencyKey must be non-empty");
        }
        if (concurrencyLimit !== null) validateInteger(concurrencyLimit, "concurrencyLimit", 1);
        const requiredModule =
          input.requiredModule === undefined || input.requiredModule === null
            ? null
            : input.requiredModule;
        if (requiredModule !== null && requiredModule.trim().length === 0) {
          throw new Error("requiredModule must be non-empty");
        }
        const jobId = newId();
        if (dialect === "postgres") {
          await session.run(sql`
            INSERT INTO job (
              id, kind, dedupe_key, due_at, priority, state, lease_until, fence, attempt,
              payload, trace, timeout_ms, concurrency_key, concurrency_limit,
              module_key, module_generation, created_at, updated_at, revision
            ) VALUES (
              ${jobId}, ${input.kind}, ${input.dedupeKey}, ${input.dueAt}, ${priority},
              'pending', NULL, 0, 0, ${jsonValue(dialect, input.payload)}, ${input.trace},
              ${timeoutMs}, ${concurrencyKey}, ${concurrencyLimit},
              ${requiredModule}, NULL, ${input.now}, ${input.now}, 1
            ) ON CONFLICT (dedupe_key) DO NOTHING
          `);
        } else {
          await session.run(sql`
            INSERT OR IGNORE INTO job (
              id, kind, dedupe_key, due_at, priority, state, lease_until, fence, attempt,
              payload, trace, timeout_ms, concurrency_key, concurrency_limit,
              module_key, module_generation, created_at, updated_at, revision
            ) VALUES (
              ${jobId}, ${input.kind}, ${input.dedupeKey}, ${input.dueAt}, ${priority},
              'pending', NULL, 0, 0, ${jsonValue(dialect, input.payload)}, ${input.trace},
              ${timeoutMs}, ${concurrencyKey}, ${concurrencyLimit},
              ${requiredModule}, NULL, ${input.now}, ${input.now}, 1
            )
          `);
        }
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT ${JOB_COLUMNS} FROM job WHERE dedupe_key = ${input.dedupeKey} LIMIT 1
        `);
        const row = rows[0];
        if (!row) {
          throw new Error("Job enqueue did not produce a row");
        }
        return { job: mapJob(row), created: String(row.id) === jobId };
      },

      async claimNextDue(input): Promise<ClaimedJob | null> {
        validateInteger(input.now, "now");
        validateInteger(input.leaseMs, "leaseMs", 1);
        if (dialect === "postgres") {
          await session.run(sql`
            SELECT pg_advisory_xact_lock(hashtext(concurrency_key))
            FROM (
              SELECT DISTINCT concurrency_key FROM job
              WHERE concurrency_key IS NOT NULL AND concurrency_limit IS NOT NULL
                AND ((state = 'pending' AND due_at <= ${input.now})
                  OR (state = 'leased' AND lease_until <= ${input.now}))
              ORDER BY concurrency_key
            ) AS due_keys
          `);
        }
        const lockClause = dialect === "postgres" ? sql` FOR UPDATE SKIP LOCKED` : sql``;
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT ${JOB_COLUMNS} FROM job
          WHERE (
              (state = 'pending' AND due_at <= ${input.now})
              OR (state = 'leased' AND lease_until <= ${input.now})
            )
            AND (
              module_key IS NULL OR EXISTS (
                SELECT 1 FROM activation AS module_activation
                WHERE module_activation.key = job.module_key
                  AND module_activation.state = 'active'
              )
            )
            AND (
              concurrency_key IS NULL OR concurrency_limit IS NULL
              OR (
                SELECT COUNT(*) FROM job AS j2
                WHERE j2.concurrency_key = job.concurrency_key
                  AND j2.id <> job.id
                  AND j2.state = 'leased'
                  AND j2.lease_until IS NOT NULL
                  AND j2.lease_until > ${input.now}
              ) < job.concurrency_limit
            )
          ORDER BY priority DESC, due_at ASC, id ASC
          LIMIT 1${lockClause}
        `);
        const row = rows[0];
        if (!row) {
          return null;
        }
        const current = mapJob(row);
        const fence = current.fence + 1;
        const attemptNumber = current.attempt + 1;
        const leaseUntil = input.now + input.leaseMs;
        let moduleGeneration: number | null = null;
        if (current.moduleKey !== null) {
          const activations = await session.all<Record<string, unknown>>(sql`
            SELECT generation FROM activation
            WHERE key = ${current.moduleKey} AND state = 'active'
            LIMIT 1
          `);
          const activation = activations[0];
          if (!activation) return null;
          moduleGeneration = toNumber(activation.generation, "generation");
        }
        await session.run(sql`
          UPDATE job
          SET state = 'leased', lease_until = ${leaseUntil}, fence = ${fence},
              attempt = ${attemptNumber}, module_generation = ${moduleGeneration},
              updated_at = ${input.now}, revision = revision + 1
          WHERE id = ${current.id} AND fence = ${current.fence} AND state = ${current.state}
        `);
        await session.run(sql`
          INSERT INTO job_attempt (id, job_id, number, started_at, ended_at, result)
          VALUES (${newId()}, ${current.id}, ${attemptNumber}, ${input.now}, NULL, 'running')
        `);
        return {
          attemptNumber,
          job: {
            ...current,
            state: "leased",
            leaseUntil,
            fence,
            attempt: attemptNumber,
            moduleGeneration,
            updatedAt: input.now,
            revision: current.revision + 1,
          },
        };
      },

      async lockLeased(input): Promise<JobRecord | null> {
        validateInteger(input.now, "now");
        validateInteger(input.fence, "fence", 1);
        const lockClause = dialect === "postgres" ? sql` FOR UPDATE` : sql``;
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT ${JOB_COLUMNS} FROM job
          WHERE id = ${input.jobId} AND state = 'leased' AND fence = ${input.fence}
            AND lease_until IS NOT NULL AND lease_until >= ${input.now}
          LIMIT 1${lockClause}
        `);
        const row = rows[0];
        return row ? mapJob(row) : null;
      },

      async complete(input): Promise<boolean> {
        validateInteger(input.now, "now");
        const rows = await session.all<Record<string, unknown>>(sql`
          UPDATE job
          SET state = 'completed', lease_until = NULL, updated_at = ${input.now},
              revision = revision + 1
          WHERE id = ${input.jobId} AND state = 'leased' AND fence = ${input.fence}
            AND lease_until IS NOT NULL AND lease_until >= ${input.now}
          RETURNING id
        `);
        return rows.length === 1;
      },

      async fail(input): Promise<boolean> {
        validateInteger(input.now, "now");
        const retry = input.retryAt !== undefined;
        if (retry) {
          validateInteger(input.retryAt as number, "retryAt");
        }
        const nextState = retry ? sql`'pending'` : sql`'failed'`;
        const dueExpression = retry ? sql`${input.retryAt as number}` : sql`due_at`;
        const rows = await session.all<Record<string, unknown>>(sql`
          UPDATE job
          SET state = ${nextState}, due_at = ${dueExpression}, lease_until = NULL,
              updated_at = ${input.now}, revision = revision + 1
          WHERE id = ${input.jobId} AND state = 'leased' AND fence = ${input.fence}
            AND lease_until IS NOT NULL AND lease_until >= ${input.now}
          RETURNING id
        `);
        return rows.length === 1;
      },

      async pauseForModule(input): Promise<boolean> {
        validateInteger(input.now, "now");
        const rows = await session.all<Record<string, unknown>>(sql`
          UPDATE job
          SET state = 'pending', due_at = ${input.now}, lease_until = NULL,
              fence = fence + 1, updated_at = ${input.now}, revision = revision + 1
          WHERE id = ${input.jobId} AND state = 'leased' AND fence = ${input.fence}
            AND lease_until IS NOT NULL AND lease_until >= ${input.now}
          RETURNING id
        `);
        return rows.length === 1;
      },

      async list(input = {}): Promise<readonly JobWithAttempts[]> {
        const limit = input.limit ?? 100;
        validateInteger(limit, "limit", 1);
        if (limit > 200) throw new Error("limit must be <= 200");
        const stateFilter = input.state ? sql`WHERE state = ${input.state}` : sql``;
        const jobRows = await session.all<Record<string, unknown>>(sql`
          SELECT ${JOB_COLUMNS} FROM job
          ${stateFilter}
          ORDER BY updated_at DESC, id DESC
          LIMIT ${limit}
        `);
        const jobs = jobRows.map(mapJob);
        const ids = new Set(jobs.map((job) => job.id));
        const attemptRows = await session.all<Record<string, unknown>>(
          sql`SELECT job_id, number, started_at, ended_at, result FROM job_attempt ORDER BY job_id, number`,
        );
        const attemptsByJob = new Map<string, JobAttemptRecord[]>();
        for (const row of attemptRows) {
          const jobId = String(row.job_id);
          if (!ids.has(jobId)) continue;
          const list = attemptsByJob.get(jobId) ?? [];
          list.push({
            number: toNumber(row.number, "number"),
            startedAt: toNumber(row.started_at, "started_at"),
            endedAt: row.ended_at === null ? null : toNumber(row.ended_at, "ended_at"),
            result: String(row.result),
          });
          attemptsByJob.set(jobId, list);
        }
        return jobs.map((job) => ({
          ...job,
          attempts: (attemptsByJob.get(job.id) ?? []).sort((a, b) => a.number - b.number),
        }));
      },

      async retry(input): Promise<JobRetryOutcome> {
        validateInteger(input.expectedAttempt, "expectedAttempt", 1);
        validateInteger(input.at, "at");
        const rows = await session.all<Record<string, unknown>>(sql`
          UPDATE job
          SET state = 'pending', due_at = ${input.at}, lease_until = NULL,
              updated_at = ${input.at}, revision = revision + 1
          WHERE id = ${input.jobId} AND state = 'failed' AND attempt = ${input.expectedAttempt}
          RETURNING id
        `);
        if (rows.length === 1) {
          return { status: "ok", jobId: input.jobId, state: "pending" };
        }
        const existing = await session.all<Record<string, unknown>>(sql`
          SELECT state, attempt FROM job WHERE id = ${input.jobId} LIMIT 1
        `);
        const row = existing[0];
        if (!row) return { status: "not_found" };
        if (String(row.state) !== "failed") return { status: "not_retryable" };
        return { status: "stale_attempt" };
      },

      async getByDedupeKey(dedupeKey: string): Promise<JobRecord | null> {
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT ${JOB_COLUMNS} FROM job WHERE dedupe_key = ${dedupeKey} LIMIT 1
        `);
        return rows[0] ? mapJob(rows[0]) : null;
      },

      async cancel(input): Promise<JobCancelOutcome> {
        validateInteger(input.at, "at");
        if (input.expectedAttempt !== undefined) {
          validateInteger(input.expectedAttempt, "expectedAttempt", 1);
        }
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT state, attempt FROM job WHERE id = ${input.jobId} LIMIT 1
        `);
        const row = rows[0];
        if (!row) return { status: "not_found" };
        const state = String(row.state) as JobState;
        const attempt = toNumber(row.attempt, "attempt");
        if (input.expectedAttempt !== undefined && attempt !== input.expectedAttempt) {
          return { status: "stale_attempt" };
        }
        if (state !== "pending" && state !== "leased" && state !== "failed") {
          return { status: "not_cancellable" };
        }
        const updated = await session.all<Record<string, unknown>>(sql`
          UPDATE job
          SET state = 'cancelled', lease_until = NULL, updated_at = ${input.at},
              revision = revision + 1
          WHERE id = ${input.jobId} AND state = ${state} AND attempt = ${attempt}
          RETURNING id
        `);
        if (updated.length !== 1) {
          const again = await session.all<Record<string, unknown>>(sql`
            SELECT state, attempt FROM job WHERE id = ${input.jobId} LIMIT 1
          `);
          const current = again[0];
          if (!current) return { status: "not_found" };
          if (
            input.expectedAttempt !== undefined &&
            toNumber(current.attempt, "attempt") !== input.expectedAttempt
          ) {
            return { status: "stale_attempt" };
          }
          const currentState = String(current.state);
          if (
            currentState !== "pending" &&
            currentState !== "leased" &&
            currentState !== "failed"
          ) {
            return { status: "not_cancellable" };
          }
          return { status: "stale_attempt" };
        }
        if (state === "leased") {
          await session.run(sql`
            UPDATE job_attempt
            SET ended_at = ${input.at}, result = 'cancelled'
            WHERE job_id = ${input.jobId} AND ended_at IS NULL
          `);
        }
        return { status: "ok", jobId: input.jobId, previousState: state };
      },

      async oldestDue(now: number) {
        validateInteger(now, "now");
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT id, kind, due_at FROM job
          WHERE (state = 'pending' AND due_at <= ${now})
             OR (state = 'leased' AND lease_until IS NOT NULL AND lease_until <= ${now})
          ORDER BY due_at ASC, id ASC
          LIMIT 1
        `);
        const row = rows[0];
        return row
          ? { id: String(row.id), kind: String(row.kind), dueAt: toNumber(row.due_at, "due_at") }
          : null;
      },
    },

    attempts: {
      async finish(input): Promise<void> {
        validateInteger(input.number, "number", 1);
        validateInteger(input.now, "now");
        await session.run(sql`
          UPDATE job_attempt
          SET ended_at = ${input.now}, result = ${input.result}
          WHERE job_id = ${input.jobId} AND number = ${input.number} AND ended_at IS NULL
        `);
      },
    },

    probes: {
      async record(input: RecordProbeInput): Promise<ProbeRecord> {
        validateInteger(input.observedAt, "observedAt");
        validateInteger(input.latencyMs, "latencyMs");
        if (!["ok", "degraded", "failed"].includes(input.state)) {
          throw new Error(`Invalid probe state: ${input.state}`);
        }
        if (input.key.trim().length === 0 || input.detailCode.trim().length === 0) {
          throw new Error("Probe requires non-empty key and detailCode");
        }
        const record: ProbeRecord = {
          id: newId(),
          key: input.key,
          observedAt: input.observedAt,
          latencyMs: input.latencyMs,
          state: input.state as ProbeState,
          detailCode: input.detailCode,
        };
        await session.run(sql`
          INSERT INTO probe (id, key, observed_at, latency_ms, state, detail_code)
          VALUES (
            ${record.id}, ${record.key}, ${record.observedAt}, ${record.latencyMs},
            ${record.state}, ${record.detailCode}
          )
        `);
        return record;
      },

      async latest(): Promise<readonly ProbeRecord[]> {
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT id, key, observed_at, latency_ms, state, detail_code
          FROM probe
          ORDER BY observed_at DESC, id DESC
        `);
        const byKey = new Map<string, ProbeRecord>();
        for (const row of rows) {
          const key = String(row.key);
          if (byKey.has(key)) continue;
          byKey.set(key, {
            id: String(row.id),
            key,
            observedAt: toNumber(row.observed_at, "observed_at"),
            latencyMs: toNumber(row.latency_ms, "latency_ms"),
            state: String(row.state) as ProbeState,
            detailCode: String(row.detail_code),
          });
        }
        return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
      },

      async lastSuccessAt(key: string): Promise<number | null> {
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT MAX(observed_at) AS at FROM probe WHERE key = ${key} AND state = 'ok'
        `);
        const value = rows[0]?.at;
        return value === null || value === undefined ? null : toNumber(value, "at");
      },
      async usageBytes(): Promise<number> {
        if (dialect === "postgres") {
          const rows = await session.all<Record<string, unknown>>(sql`
            SELECT pg_database_size(current_database()) AS bytes
          `);
          return toNumber(rows[0]?.bytes ?? 0, "bytes");
        }
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()
        `);
        return toNumber(rows[0]?.bytes ?? 0, "bytes");
      },
    },

    health: {
      async reconcileIncident(input): Promise<IncidentRecord | null> {
        validateInteger(input.now, "now");
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT key, opened, restored, worst FROM incident WHERE key = ${input.key} LIMIT 1
        `);
        const existing = rows[0];
        if (input.state === "ok") {
          if (!existing) return null;
          if (existing.restored === null) {
            await session.run(sql`
              UPDATE incident SET restored = ${input.now} WHERE key = ${input.key} AND restored IS NULL
            `);
            return mapIncident({ ...existing, restored: input.now });
          }
          return mapIncident(existing);
        }
        const worst: "degraded" | "failed" = input.state === "failed" ? "failed" : "degraded";
        if (!existing) {
          await session.run(sql`
            INSERT INTO incident (key, opened, restored, worst)
            VALUES (${input.key}, ${input.now}, NULL, ${worst})
          `);
          return { key: input.key, opened: input.now, restored: null, worst };
        }
        if (existing.restored !== null) {
          await session.run(sql`
            UPDATE incident SET opened = ${input.now}, restored = NULL, worst = ${worst}
            WHERE key = ${input.key}
          `);
          return { key: input.key, opened: input.now, restored: null, worst };
        }
        const mergedWorst: "degraded" | "failed" =
          existing.worst === "failed" || worst === "failed" ? "failed" : "degraded";
        if (mergedWorst !== String(existing.worst)) {
          await session.run(sql`
            UPDATE incident SET worst = ${mergedWorst} WHERE key = ${input.key}
          `);
        }
        return mapIncident({ ...existing, worst: mergedWorst });
      },
    },

    installClaims: {
      async get(): Promise<InstallClaimRecord | null> {
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT claimed_by, claimed_at, pending_email, pending_at
          FROM install_claim
          WHERE singleton = ${singletonValue(dialect)}
          LIMIT 1
        `);
        const row = rows[0];
        if (!row) {
          return null;
        }
        return {
          singleton: true,
          claimedBy: row.claimed_by === null ? null : String(row.claimed_by),
          claimedAt: row.claimed_at === null ? null : toNumber(row.claimed_at, "claimed_at"),
          pendingEmail: row.pending_email === null ? null : String(row.pending_email),
          pendingAt: row.pending_at === null ? null : toNumber(row.pending_at, "pending_at"),
        };
      },

      async reservePending(input): Promise<ReserveClaimResult> {
        validateInteger(input.now, "now");
        if (input.email.trim().length === 0) {
          throw new Error("Claim reservation requires an email");
        }
        const inserted =
          dialect === "postgres"
            ? await session.all<Record<string, unknown>>(sql`
                INSERT INTO install_claim (singleton, claimed_by, claimed_at, pending_email, pending_at)
                VALUES (${singletonValue(dialect)}, NULL, NULL, ${input.email}, ${input.now})
                ON CONFLICT (singleton) DO NOTHING
                RETURNING singleton
              `)
            : await session.all<Record<string, unknown>>(sql`
                INSERT OR IGNORE INTO install_claim (singleton, claimed_by, claimed_at, pending_email, pending_at)
                VALUES (${singletonValue(dialect)}, NULL, NULL, ${input.email}, ${input.now})
                RETURNING singleton
              `);
        if (inserted.length === 1) {
          return "reserved";
        }
        const rows = await session.all<Record<string, unknown>>(sql`
          SELECT claimed_by, pending_email
          FROM install_claim
          WHERE singleton = ${singletonValue(dialect)}
          LIMIT 1
        `);
        const row = rows[0];
        if (!row) {
          throw new Error("Install claim state disappeared during reservation");
        }
        if (row.claimed_by !== null) {
          return "claimed";
        }
        if (row.pending_email === null) {
          const claimedRow = await session.all<Record<string, unknown>>(sql`
            UPDATE install_claim
            SET pending_email = ${input.email}, pending_at = ${input.now}
            WHERE singleton = ${singletonValue(dialect)}
              AND claimed_by IS NULL AND pending_email IS NULL
            RETURNING singleton
          `);
          return claimedRow.length === 1 ? "reserved" : "in_progress";
        }
        return "in_progress";
      },

      async releasePending(input): Promise<void> {
        await session.run(sql`
          DELETE FROM install_claim
          WHERE singleton = ${singletonValue(dialect)}
            AND claimed_by IS NULL AND pending_email = ${input.email}
        `);
      },

      async finalize(input): Promise<boolean> {
        validateInteger(input.at, "at");
        const rows = await session.all<Record<string, unknown>>(sql`
          UPDATE install_claim
          SET claimed_by = ${input.userId}, claimed_at = ${input.at},
              pending_email = NULL, pending_at = NULL
          WHERE singleton = ${singletonValue(dialect)}
            AND claimed_by IS NULL AND pending_email = ${input.email}
          RETURNING singleton
        `);
        return rows.length === 1;
      },
    },

    loginRecords: {
      async append(input): Promise<void> {
        validateInteger(input.at, "at");
        if (input.method.trim().length === 0 || input.outcome.trim().length === 0) {
          throw new Error("Login record requires non-empty method and outcome");
        }
        await session.run(sql`
          INSERT INTO login_record (id, user_id, method, outcome, at)
          VALUES (${newId()}, ${input.userId ?? null}, ${input.method}, ${input.outcome}, ${input.at})
        `);
      },
    },

    policy,
    integrations: createIntegrationOperations(dialect, session),
    business: createBusinessOperations(dialect, session),
    localization: createLocalizationOperations(dialect, session),
    media: mediaOps,
    brand: createBrandOperations(dialect, session),
    cms: createCmsOperations(dialect, session, {
      validateMedia: async (assetVersionId) => {
        const version = await mediaOps.getVersion(assetVersionId);
        if (!version) return false;
        const asset = await mediaOps.getAsset(version.assetId);
        const blob = await mediaOps.getBlob(version.blobId);
        return Boolean(asset && asset.state === "ready" && blob && blob.state === "clean");
      },
    }),
    studio: createStudioOperations(dialect, session),
    navigation: createNavigationOperations(dialect, session),
    seo: createSeoOperations(dialect, session),
    search: createSearchOperations(dialect, session),
    setup: createSetupOperations(dialect, session),
    help: createHelpOperations(dialect, session),
    documents: createDocumentOperations(dialect, session),
    catalog: createCatalogOperations(dialect, session),
    presets: createPresetOperations(dialect, session),
    templates: createTemplateOperations(dialect, session),
    site: createSiteOperations(dialect, session),
    siteDiagnostics: createSiteDiagnosticOperations(dialect, session),
    siteAdmin: createSiteAdminOperations(dialect, session),
    mfa: createMfaOperations(dialect, session),
    scopeRecords: createScopeRecordOperations(session),
    security: createSecurityOperations(dialect, session),
    schedules: createScheduleOperations(dialect, session),
    telemetry: createTelemetryOperations(dialect, session),
    notifications: createNotificationOperations(dialect, session),
    interactive: createInteractiveOperations(dialect, session),
    orders: createOrderOperations(dialect, session),
    billing: createBillingOperations(dialect, session),
    giftCards: createGiftCardOperations(dialect, session),
    loyalty: createLoyaltyOperations(dialect, session),
    memberships: createMembershipOperations(dialect, session),
    referrals: createReferralOperations(dialect, session),
    payments: createPaymentOperations(dialect, session),
    portal: createPortalOperations(dialect, session),
    queue: createQueueOperations(dialect, session),
    booking: createBookingOperations(dialect, session),
    forms: createFormOperations(dialect, session),
    resources: createResourceOperations(dialect, session),
    tasks: createTaskOperations(dialect, session),
    privacy: createPrivacyOperations(dialect, session),
    serviceIdentities: createServiceIdentityOperations(dialect, session),
    modules: createModuleOperations(dialect, session),
    crm: createCrmOperations(dialect, session),
    links: createLinkOperations(dialect, session),
    engagement: createEngagementOperations(dialect, session),
    offers: createOfferOperations(dialect, session),
    funnels: createFunnelOperations(dialect, session),
    experiments: createExperimentOperations(dialect, session),
    quotes: createQuoteOperations(dialect, session),
    backup: createBackupOperations(dialect, session),
    developer: createDeveloperOperations(dialect, session),
  };
}
