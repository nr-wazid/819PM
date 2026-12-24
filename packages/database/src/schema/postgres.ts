import type { AuditOutcome, DomainMapping, EnvironmentClass, OperatingState } from "@sbp/core";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { JobState, ProbeState } from "../types";

export const installation = pgTable(
  "installation",
  {
    singleton: boolean("singleton").primaryKey().notNull().default(true),
    id: text("id").notNull().unique(),
    domainMappings: jsonb("domain_mappings")
      .$type<DomainMapping[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    environmentClass: text("environment_class").$type<EnvironmentClass>().notNull(),
    databaseIdentity: text("database_identity").notNull(),
    schemaLevel: integer("schema_level").notNull(),
    operatingState: text("operating_state").$type<OperatingState>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("installation_singleton_check", sql.raw("singleton = true")),
    check(
      "installation_environment_class_check",
      sql.raw("environment_class in ('standalone', 'managed', 'serverless')"),
    ),
    check(
      "installation_operating_state_check",
      sql.raw("operating_state in ('installing', 'active', 'maintenance')"),
    ),
    check("installation_schema_level_check", sql.raw("schema_level >= 0")),
    check("installation_revision_check", sql.raw("revision > 0")),
  ],
);

export const schemaJournal = pgTable(
  "schema_journal",
  {
    dialect: text("dialect").notNull(),
    migrationId: text("migration_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    checksum: text("checksum").notNull(),
    appMin: text("app_min").notNull(),
    appMax: text("app_max").notNull(),
    startedAt: bigint("started_at", { mode: "number" }).notNull(),
    completedAt: bigint("completed_at", { mode: "number" }).notNull(),
    disposition: text("disposition").$type<"applied">().notNull().default("applied"),
  },
  (table) => [
    primaryKey({ columns: [table.dialect, table.migrationId] }),
    uniqueIndex("schema_journal_dialect_ordinal_uq").on(table.dialect, table.ordinal),
    check("schema_journal_ordinal_check", sql.raw("ordinal >= 0")),
    check("schema_journal_disposition_check", sql.raw("disposition = 'applied'")),
  ],
);

export const audit = pgTable(
  "audit",
  {
    id: text("id").primaryKey(),
    actorKey: text("actor_key").notNull(),
    action: text("action").notNull(),
    targetKey: text("target_key").notNull(),
    outcome: text("outcome").$type<AuditOutcome>().notNull(),
    change: jsonb("change").$type<Record<string, unknown>>().notNull(),
    trace: text("trace").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("audit_target_at_idx").on(table.targetKey, table.at),
    check("audit_outcome_check", sql.raw("outcome in ('success', 'denied', 'failure')")),
  ],
);

export const outbox = pgTable(
  "outbox",
  {
    id: text("id").primaryKey(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    streamSequence: integer("stream_sequence").notNull(),
    eventType: text("event_type").notNull(),
    eventVersion: integer("event_version").notNull(),
    occurredAt: bigint("occurred_at", { mode: "number" }).notNull(),
    trace: text("trace").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    availableAt: bigint("available_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("outbox_stream_sequence_uq").on(
      table.aggregateType,
      table.aggregateId,
      table.streamSequence,
    ),
    index("outbox_available_at_idx").on(table.availableAt),
    check("outbox_stream_sequence_check", sql.raw("stream_sequence > 0")),
    check("outbox_event_version_check", sql.raw("event_version > 0")),
  ],
);

export const job = pgTable(
  "job",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    dedupeKey: text("dedupe_key").notNull().unique(),
    dueAt: bigint("due_at", { mode: "number" }).notNull(),
    priority: integer("priority").notNull().default(0),
    state: text("state").$type<JobState>().notNull().default("pending"),
    leaseUntil: bigint("lease_until", { mode: "number" }),
    fence: integer("fence").notNull().default(0),
    attempt: integer("attempt").notNull().default(0),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    trace: text("trace").notNull(),
    timeoutMs: integer("timeout_ms"),
    concurrencyKey: text("concurrency_key"),
    concurrencyLimit: integer("concurrency_limit"),
    moduleKey: text("module_key"),
    moduleGeneration: integer("module_generation"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("job_state_due_idx").on(table.state, table.dueAt),
    check(
      "job_state_check",
      sql.raw("state in ('pending', 'leased', 'completed', 'failed', 'cancelled')"),
    ),
    check("job_fence_check", sql.raw("fence >= 0")),
    check("job_attempt_check", sql.raw("attempt >= 0")),
    check("job_revision_check", sql.raw("revision > 0")),
    check(
      "job_module_binding_check",
      sql.raw("(module_key is null and module_generation is null) or (module_key is not null)"),
    ),
    check(
      "job_module_generation_check",
      sql.raw("module_generation is null or module_generation > 0"),
    ),
  ],
);

export const jobAttempt = pgTable(
  "job_attempt",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => job.id),
    number: integer("number").notNull(),
    startedAt: bigint("started_at", { mode: "number" }).notNull(),
    endedAt: bigint("ended_at", { mode: "number" }),
    result: text("result").notNull(),
  },
  (table) => [
    uniqueIndex("job_attempt_job_number_uq").on(table.jobId, table.number),
    check("job_attempt_number_check", sql.raw("number > 0")),
  ],
);

export const jobSchedule = pgTable(
  "job_schedule",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    kind: text("kind").notNull(),
    rule: jsonb("rule").$type<Record<string, unknown>>().notNull(),
    zone: text("zone").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    priority: integer("priority").notNull().default(0),
    catchUpPolicy: text("catch_up_policy").notNull(),
    nextAt: bigint("next_at", { mode: "number" }).notNull(),
    enabled: boolean("enabled").notNull().default(true),
    timeoutMs: integer("timeout_ms"),
    concurrencyKey: text("concurrency_key"),
    concurrencyLimit: integer("concurrency_limit"),
    lastTickAt: bigint("last_tick_at", { mode: "number" }),
    lastJobId: text("last_job_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("job_schedule_enabled_next_idx").on(table.enabled, table.nextAt),
    check("job_schedule_catch_up_policy_check", sql.raw("catch_up_policy in ('skip', 'run_once')")),
    check("job_schedule_timeout_check", sql.raw("timeout_ms is null or timeout_ms > 0")),
    check(
      "job_schedule_concurrency_check",
      sql.raw(
        "(concurrency_key is null and concurrency_limit is null) or (concurrency_key is not null and concurrency_limit is not null and concurrency_limit > 0)",
      ),
    ),
    check("job_schedule_revision_check", sql.raw("revision > 0")),
  ],
);

export const probe = pgTable(
  "probe",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull(),
    observedAt: bigint("observed_at", { mode: "number" }).notNull(),
    latencyMs: integer("latency_ms").notNull(),
    state: text("state").$type<ProbeState>().notNull(),
    detailCode: text("detail_code").notNull(),
  },
  (table) => [
    index("probe_key_observed_at_idx").on(table.key, table.observedAt),
    check("probe_state_check", sql.raw("state in ('ok', 'degraded', 'failed')")),
    check("probe_latency_check", sql.raw("latency_ms >= 0")),
  ],
);

export const policyRole = pgTable(
  "policy_role",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    system: boolean("system").notNull().default(false),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [check("policy_role_revision_check", sql.raw("revision > 0"))],
);

export const policyRule = pgTable(
  "policy_rule",
  {
    id: text("id").primaryKey(),
    roleId: text("role_id")
      .notNull()
      .references(() => policyRole.id),
    ability: text("ability").notNull(),
    scope: text("scope").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("policy_rule_role_ability_scope_uq").on(table.roleId, table.ability, table.scope),
    check(
      "policy_rule_scope_check",
      sql.raw("scope in ('installation', 'business', 'location', 'branch', 'assigned', 'self')"),
    ),
  ],
);

export const policyGrant = pgTable(
  "policy_grant",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    roleId: text("role_id")
      .notNull()
      .references(() => policyRole.id),
    scopeKey: text("scope_key").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("policy_grant_user_role_scope_uq").on(table.userId, table.roleId, table.scopeKey),
  ],
);

export const policyHead = pgTable(
  "policy_head",
  {
    singleton: boolean("singleton").primaryKey().notNull().default(true),
    revision: integer("revision").notNull().default(0),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  () => [
    check("policy_head_singleton_check", sql.raw("singleton = true")),
    check("policy_head_revision_check", sql.raw("revision >= 0")),
  ],
);

export const authUser = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
});

export const authSession = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
  },
  (table) => [index("auth_session_user_id_idx").on(table.userId)],
);

export const authAccount = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    index("auth_account_user_id_idx").on(table.userId),
    uniqueIndex("auth_account_provider_account_uq").on(table.providerId, table.accountId),
  ],
);

export const authVerification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("auth_verification_identifier_idx").on(table.identifier)],
);

export const installClaim = pgTable(
  "install_claim",
  {
    singleton: boolean("singleton").primaryKey().notNull().default(true),
    claimedBy: text("claimed_by").references(() => authUser.id),
    claimedAt: bigint("claimed_at", { mode: "number" }),
    pendingEmail: text("pending_email"),
    pendingAt: bigint("pending_at", { mode: "number" }),
  },
  () => [check("install_claim_singleton_check", sql.raw("singleton = true"))],
);

export const loginRecord = pgTable(
  "login_record",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").references(() => authUser.id),
    method: text("method").notNull(),
    outcome: text("outcome").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
  },
  (table) => [index("login_record_user_at_idx").on(table.userId, table.at)],
);

export const privacyPolicy = pgTable(
  "privacy_policy",
  {
    purpose: text("purpose").notNull(),
    version: integer("version").notNull(),
    textRef: text("text_ref").notNull(),
  },
  (table) => [primaryKey({ columns: [table.purpose, table.version] })],
);

export const consent = pgTable(
  "consent",
  {
    id: text("id").primaryKey(),
    subject: text("subject").notNull(),
    channel: text("channel").notNull(),
    purpose: text("purpose").notNull(),
    version: integer("version").notNull(),
    choice: text("choice").$type<"granted" | "denied">().notNull(),
    source: text("source").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("consent_subject_purpose_channel_at_idx").on(
      table.subject,
      table.purpose,
      table.channel,
      table.at,
    ),
    check("consent_choice_check", sql.raw("choice in ('granted', 'denied')")),
  ],
);

export const preference = pgTable(
  "preference",
  {
    subject: text("subject").notNull(),
    purpose: text("purpose").notNull(),
    channel: text("channel").notNull(),
    decisionId: text("decision_id")
      .notNull()
      .references(() => consent.id),
  },
  (table) => [primaryKey({ columns: [table.subject, table.purpose, table.channel] })],
);

export const dataRequest = pgTable("data_request", {
  id: text("id").primaryKey(),
  subject: text("subject").notNull(),
  kind: text("kind").notNull(),
  due: bigint("due", { mode: "number" }).notNull(),
  state: text("state").notNull(),
  holdReason: text("hold_reason"),
  verifiedVia: text("verified_via"),
  verifiedAt: bigint("verified_at", { mode: "number" }),
  requestedAt: bigint("requested_at", { mode: "number" }).notNull().default(0),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull().default(0),
  revision: integer("revision").notNull().default(1),
});

export const privacyFieldMask = pgTable(
  "privacy_field_mask",
  {
    resourceType: text("resource_type").notNull(),
    fieldKey: text("field_key").notNull(),
    requiredAbility: text("required_ability").notNull(),
    mode: text("mode").$type<"omit" | "redact">().notNull().default("omit"),
    masked: boolean("masked").notNull().default(true),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    primaryKey({ columns: [table.resourceType, table.fieldKey] }),
    check("privacy_field_mask_mode_check", sql.raw("mode in ('omit', 'redact')")),
    check("privacy_field_mask_revision_check", sql.raw("revision > 0")),
  ],
);

export const serviceIdentity = pgTable(
  "service_identity",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    abilities: jsonb("abilities").$type<string[]>().notNull(),
    scopeKey: text("scope_key").notNull(),
    state: text("state").$type<"active" | "revoked">().notNull().default("active"),
    expiresAt: bigint("expires_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    rotatedAt: bigint("rotated_at", { mode: "number" }),
    revokedAt: bigint("revoked_at", { mode: "number" }),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("service_identity_name_uq").on(table.name),
    uniqueIndex("service_identity_token_hash_uq").on(table.tokenHash),
    index("service_identity_state_idx").on(table.state),
    check("service_identity_state_check", sql.raw("state in ('active', 'revoked')")),
    check("service_identity_revision_check", sql.raw("revision > 0")),
  ],
);

export const privacyExport = pgTable(
  "privacy_export",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id")
      .notNull()
      .references(() => dataRequest.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    scopeKey: text("scope_key").notNull(),
    contributors: jsonb("contributors").$type<Array<{ key: string; count: number }>>().notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    digest: text("digest").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    revokedAt: bigint("revoked_at", { mode: "number" }),
    accessCount: integer("access_count").notNull().default(0),
    lastAccessedAt: bigint("last_accessed_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("privacy_export_token_hash_uq").on(table.tokenHash),
    index("privacy_export_request_idx").on(table.requestId),
    index("privacy_export_expires_idx").on(table.expiresAt),
    check("privacy_export_access_count_check", sql.raw("access_count >= 0")),
    check("privacy_export_revision_check", sql.raw("revision > 0")),
  ],
);

export const privacyHold = pgTable(
  "privacy_hold",
  {
    id: text("id").primaryKey(),
    subject: text("subject").notNull(),
    dataClass: text("data_class").notNull(),
    reason: text("reason").notNull(),
    state: text("state").$type<"active" | "released">().notNull().default("active"),
    createdByUserId: text("created_by_user_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    releasedByUserId: text("released_by_user_id"),
    releasedAt: bigint("released_at", { mode: "number" }),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("privacy_hold_subject_state_idx").on(table.subject, table.state),
    check("privacy_hold_state_check", sql.raw("state in ('active', 'released')")),
    check("privacy_hold_revision_check", sql.raw("revision > 0")),
  ],
);

export const privacyRetentionRule = pgTable(
  "privacy_retention_rule",
  {
    dataClass: text("data_class").primaryKey(),
    retentionDays: integer("retention_days").notNull(),
    action: text("action").$type<"delete" | "anonymize">().notNull().default("delete"),
    enabled: boolean("enabled").notNull().default(true),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("privacy_retention_rule_days_check", sql.raw("retention_days >= 0")),
    check("privacy_retention_rule_action_check", sql.raw("action in ('delete', 'anonymize')")),
    check("privacy_retention_rule_revision_check", sql.raw("revision > 0")),
  ],
);

export const privacyErasureEvent = pgTable(
  "privacy_erasure_event",
  {
    id: text("id").primaryKey(),
    requestId: text("request_id").notNull(),
    subject: text("subject").notNull(),
    dataClass: text("data_class").notNull(),
    action: text("action").$type<"erased" | "anonymized" | "retained" | "replayed">().notNull(),
    affected: integer("affected").notNull().default(0),
    holdReason: text("hold_reason"),
    at: bigint("at", { mode: "number" }).notNull(),
    trace: text("trace").notNull(),
  },
  (table) => [
    index("privacy_erasure_event_request_idx").on(table.requestId),
    index("privacy_erasure_event_subject_idx").on(table.subject),
    check(
      "privacy_erasure_event_action_check",
      sql.raw("action in ('erased', 'anonymized', 'retained', 'replayed')"),
    ),
    check("privacy_erasure_event_affected_check", sql.raw("affected >= 0")),
  ],
);

export const incident = pgTable(
  "incident",
  {
    key: text("key").primaryKey(),
    opened: bigint("opened", { mode: "number" }).notNull(),
    restored: bigint("restored", { mode: "number" }),
    worst: text("worst").$type<"degraded" | "failed">().notNull(),
  },
  () => [check("incident_worst_check", sql.raw("worst in ('degraded', 'failed')"))],
);

export const notice = pgTable(
  "notice",
  {
    id: text("id").primaryKey(),
    recipientUserId: text("recipient_user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    sourceKey: text("source_key").notNull(),
    kind: text("kind").notNull(),
    target: text("target").notNull(),
    severity: text("severity").$type<"info" | "warning" | "critical">().notNull(),
    readAt: bigint("read_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("notice_recipient_source_uq").on(table.recipientUserId, table.sourceKey),
    index("notice_recipient_read_idx").on(table.recipientUserId, table.readAt),
    check("notice_severity_check", sql.raw("severity in ('info', 'warning', 'critical')")),
  ],
);

export const noticePreference = pgTable(
  "notice_preference",
  {
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    channel: text("channel").notNull(),
    mode: text("mode").$type<"immediate" | "digest" | "off">().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.kind, table.channel] }),
    check("notice_preference_mode_check", sql.raw("mode in ('immediate', 'digest', 'off')")),
  ],
);

export const developerClient = pgTable(
  "developer_client",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull().unique(),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    secretRef: text("secret_ref").notNull().unique(),
    secretHash: text("secret_hash").notNull().unique(),
    revokedAt: bigint("revoked_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [check("developer_client_revision_check", sql.raw("revision > 0"))],
);

export const extension = pgTable(
  "extension",
  {
    key: text("key").primaryKey(),
    version: text("version").notNull(),
    manifest: jsonb("manifest").$type<Record<string, unknown>>().notNull(),
    trust: text("trust").notNull(),
    state: text("state").notNull().default("installed"),
    installedAt: bigint("installed_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("extension_trust_check", sql.raw("trust in ('trusted', 'untrusted')")),
    check("extension_state_check", sql.raw("state in ('installed', 'disabled')")),
    check("extension_revision_check", sql.raw("revision > 0")),
  ],
);

export const developerTraceRef = pgTable(
  "developer_trace_ref",
  {
    trace: text("trace").notNull(),
    eventId: text("event_id").notNull(),
    deliveryKey: text("delivery_key").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.trace, table.eventId, table.deliveryKey] }),
    index("developer_trace_ref_trace_at_idx").on(table.trace, table.at),
  ],
);

export const developerIdempotency = pgTable(
  "developer_idempotency",
  {
    key: text("key").primaryKey(),
    action: text("action").notNull(),
    actorKey: text("actor_key").notNull(),
    requestHash: text("request_hash").notNull(),
    statusCode: integer("status_code").notNull(),
    response: jsonb("response").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  () => [check("developer_idempotency_status_check", sql.raw("status_code between 200 and 599"))],
);

export const connection = pgTable("connection", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  provider: text("provider").notNull(),
  label: text("label").notNull(),
  config: jsonb("config").$type<Record<string, unknown>>().notNull(),
  secretRef: text("secret_ref"),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  state: text("state").$type<"configured" | "connected" | "error" | "disconnected">().notNull(),
  capabilities: jsonb("capabilities").$type<string[]>().notNull(),
  checkedAt: bigint("checked_at", { mode: "number" }),
  lastErrorCode: text("last_error_code"),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  revision: integer("revision").notNull().default(1),
});
export const connectionSecret = pgTable("connection_secret", {
  id: text("id").primaryKey(),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  tag: text("tag").notNull(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
});
export const inbound = pgTable(
  "inbound",
  {
    id: text("id").primaryKey(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id),
    providerId: text("provider_id").notNull(),
    received: bigint("received", { mode: "number" }).notNull(),
    status: text("status").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  },
  (table) => [
    uniqueIndex("inbound_connection_provider_uq").on(table.connectionId, table.providerId),
  ],
);
export const delivery = pgTable(
  "delivery",
  {
    id: text("id").primaryKey(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => connection.id),
    eventId: text("event_id").notNull(),
    attempt: integer("attempt").notNull(),
    status: text("status").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("delivery_connection_event_attempt_uq").on(
      table.connectionId,
      table.eventId,
      table.attempt,
    ),
    index("delivery_connection_event_idx").on(table.connectionId, table.eventId),
  ],
);

export const apiCredential = pgTable(
  "api_credential",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    keyPrefix: text("key_prefix").notNull(),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    state: text("state").notNull().default("active"),
    expiresAt: bigint("expires_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    rotatedAt: bigint("rotated_at", { mode: "number" }),
    revokedAt: bigint("revoked_at", { mode: "number" }),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("api_credential_state_idx").on(table.state),
    check("api_credential_state_check", sql.raw("state in ('active', 'revoked')")),
    check("api_credential_revision_check", sql.raw("revision > 0")),
  ],
);

export const outboundSubscription = pgTable(
  "outbound_subscription",
  {
    id: text("id").primaryKey(),
    connectionId: text("connection_id")
      .notNull()
      .unique()
      .references(() => connection.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    eventTypes: jsonb("event_types").$type<string[]>().notNull(),
    secretRef: text("secret_ref"),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("outbound_subscription_enabled_idx").on(table.enabled),
    check("outbound_subscription_revision_check", sql.raw("revision > 0")),
  ],
);

export const outboundSubscriptionSecret = pgTable("outbound_subscription_secret", {
  id: text("id").primaryKey(),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  tag: text("tag").notNull(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
});

export const authTwoFactor = pgTable(
  "two_factor",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    verified: boolean("verified").notNull().default(true),
    failedVerificationCount: integer("failed_verification_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("auth_two_factor_user_id_idx").on(table.userId),
    index("auth_two_factor_secret_idx").on(table.secret),
  ],
);

export const mfaUsedCode = pgTable(
  "mfa_used_code",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [
    uniqueIndex("mfa_used_code_user_kind_hash_uq").on(table.userId, table.kind, table.codeHash),
    index("mfa_used_code_used_at_idx").on(table.usedAt),
  ],
);

export const postgresAuthSchema = {
  user: authUser,
  session: authSession,
  account: authAccount,
  verification: authVerification,
  twoFactor: authTwoFactor,
};

export const scopeRecord = pgTable(
  "scope_record",
  {
    id: text("id").primaryKey(),
    businessKey: text("business_key").notNull(),
    locationKey: text("location_key"),
    ownerUserId: text("owner_user_id").references(() => authUser.id, { onDelete: "set null" }),
    assignedUserId: text("assigned_user_id").references(() => authUser.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    detail: text("detail").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("scope_record_business_location_idx").on(table.businessKey, table.locationKey),
    index("scope_record_owner_idx").on(table.ownerUserId),
    index("scope_record_assigned_idx").on(table.assignedUserId),
    check("scope_record_revision_check", sql.raw("revision > 0")),
  ],
);

export const loginThrottle = pgTable(
  "login_throttle",
  {
    key: text("key").primaryKey(),
    failures: integer("failures").notNull().default(0),
    windowStartedAt: bigint("window_started_at", { mode: "number" }).notNull(),
    lockedUntil: bigint("locked_until", { mode: "number" }),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  () => [check("login_throttle_failures_check", sql.raw("failures >= 0"))],
);

export const securityAlert = pgTable(
  "security_alert",
  {
    id: text("id").primaryKey(),
    rule: text("rule").notNull(),
    fingerprint: text("fingerprint").notNull().unique(),
    severity: text("severity").notNull(),
    state: text("state").notNull(),
    firstAt: bigint("first_at", { mode: "number" }).notNull(),
    lastAt: bigint("last_at", { mode: "number" }).notNull(),
    occurrences: integer("occurrences").notNull().default(1),
    acknowledgedAt: bigint("acknowledged_at", { mode: "number" }),
    acknowledgedBy: text("acknowledged_by"),
    acknowledgementReason: text("acknowledgement_reason"),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("security_alert_state_last_at_idx").on(table.state, table.lastAt),
    index("security_alert_rule_idx").on(table.rule),
    check("security_alert_severity_check", sql.raw("severity in ('info', 'warning', 'critical')")),
    check("security_alert_state_check", sql.raw("state in ('open', 'acknowledged')")),
    check("security_alert_occurrences_check", sql.raw("occurrences > 0")),
    check("security_alert_revision_check", sql.raw("revision > 0")),
  ],
);

export const sessionWarning = pgTable(
  "session_warning",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => authUser.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    alertId: text("alert_id").references(() => securityAlert.id, { onDelete: "set null" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    acknowledgedAt: bigint("acknowledged_at", { mode: "number" }),
  },
  (table) => [index("session_warning_user_created_idx").on(table.userId, table.createdAt)],
);

export const timingSpan = pgTable(
  "timing_span",
  {
    id: text("id").primaryKey(),
    trace: text("trace").notNull(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    startedAt: bigint("started_at", { mode: "number" }).notNull(),
    durationMs: integer("duration_ms").notNull(),
    outcome: text("outcome").notNull(),
    attributes: jsonb("attributes").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("timing_span_trace_started_idx").on(table.trace, table.startedAt),
    index("timing_span_started_idx").on(table.startedAt),
    check("timing_span_kind_check", sql.raw("kind in ('request', 'job', 'provider')")),
    check("timing_span_duration_check", sql.raw("duration_ms >= 0")),
  ],
);

export const business = pgTable(
  "business",
  {
    singleton: boolean("singleton").primaryKey().notNull().default(true),
    name: text("name").notNull(),
    locale: text("locale").notNull(),
    currency: text("currency").notNull(),
    contact: jsonb("contact").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("business_singleton_check", sql.raw("singleton = true")),
    check("business_revision_check", sql.raw("revision > 0")),
  ],
);

export const location = pgTable(
  "location",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    address: jsonb("address").$type<Record<string, unknown>>().notNull(),
    zone: text("zone").notNull(),
    contact: jsonb("contact").$type<Record<string, unknown>>().notNull().default({}),
    active: boolean("active").notNull().default(true),
    hoursVersion: integer("hours_version").notNull().default(0),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("location_active_idx").on(table.active),
    check("location_hours_version_check", sql.raw("hours_version >= 0")),
    check("location_revision_check", sql.raw("revision > 0")),
  ],
);

export const department = pgTable(
  "department",
  {
    id: text("id").primaryKey(),
    locationId: text("location_id")
      .notNull()
      .references(() => location.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    contact: jsonb("contact").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull().default(0),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [uniqueIndex("department_location_name_uq").on(table.locationId, table.name)],
);

export const businessHours = pgTable(
  "business_hours",
  {
    id: text("id").primaryKey(),
    locationId: text("location_id")
      .notNull()
      .references(() => location.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
  },
  (table) => [
    index("business_hours_location_weekday_idx").on(table.locationId, table.weekday),
    check("business_hours_weekday_check", sql.raw("weekday >= 0 AND weekday <= 6")),
  ],
);

export const businessException = pgTable(
  "business_exception",
  {
    id: text("id").primaryKey(),
    locationId: text("location_id")
      .notNull()
      .references(() => location.id, { onDelete: "cascade" }),
    day: text("day").notNull(),
    intervals: jsonb("intervals").$type<Array<{ start: string; end: string }>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [uniqueIndex("business_exception_location_day_uq").on(table.locationId, table.day)],
);

export const folder = pgTable("folder", {
  id: text("id").primaryKey(),
  parentId: text("parent_id"),
  name: text("name").notNull(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  revision: integer("revision").notNull().default(1),
});

export const asset = pgTable(
  "asset",
  {
    id: text("id").primaryKey(),
    folderId: text("folder_id"),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    alt: text("alt").notNull(),
    tags: jsonb("tags").$type<string[]>().notNull(),
    visibility: text("visibility").$type<"public" | "restricted">().notNull(),
    state: text("state")
      .$type<"draft" | "processing" | "ready" | "failed" | "archived">()
      .notNull(),
    currentVersionId: text("current_version_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("asset_visibility_check", sql.raw("visibility in ('public', 'restricted')")),
    check(
      "asset_state_check",
      sql.raw("state in ('draft', 'processing', 'ready', 'failed', 'archived')"),
    ),
    check("asset_revision_check", sql.raw("revision > 0")),
  ],
);

export const upload = pgTable(
  "upload",
  {
    id: text("id").primaryKey(),
    assetId: text("asset_id")
      .notNull()
      .references(() => asset.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    declaredSize: integer("declared_size").notNull(),
    contentType: text("content_type").notNull(),
    visibility: text("visibility").$type<"public" | "restricted">().notNull(),
    state: text("state")
      .$type<"reserved" | "quarantined" | "finalized" | "rejected" | "expired">()
      .notNull(),
    digest: text("digest"),
    width: integer("width"),
    height: integer("height"),
    quarantineKey: text("quarantine_key").notNull(),
    versionId: text("version_id"),
    errorCode: text("error_code"),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("upload_asset_idx").on(table.assetId),
    check("upload_declared_size_check", sql.raw("declared_size > 0")),
    check("upload_visibility_check", sql.raw("visibility in ('public', 'restricted')")),
    check(
      "upload_state_check",
      sql.raw("state in ('reserved', 'quarantined', 'finalized', 'rejected', 'expired')"),
    ),
    check("upload_revision_check", sql.raw("revision > 0")),
  ],
);

export const blob = pgTable(
  "blob",
  {
    id: text("id").primaryKey(),
    digest: text("digest").notNull(),
    visibility: text("visibility").$type<"public" | "restricted">().notNull(),
    blobKey: text("blob_key").notNull(),
    size: integer("size").notNull(),
    contentType: text("content_type").notNull(),
    width: integer("width"),
    height: integer("height"),
    state: text("state").$type<"quarantined" | "clean" | "deleted">().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("blob_digest_visibility_uq").on(table.digest, table.visibility),
    check("blob_visibility_check", sql.raw("visibility in ('public', 'restricted')")),
    check("blob_size_check", sql.raw("size >= 0")),
    check("blob_state_check", sql.raw("state in ('quarantined', 'clean', 'deleted')")),
  ],
);

export const assetVersion = pgTable(
  "asset_version",
  {
    id: text("id").primaryKey(),
    assetId: text("asset_id")
      .notNull()
      .references(() => asset.id, { onDelete: "cascade" }),
    uploadId: text("upload_id").notNull(),
    blobId: text("blob_id")
      .notNull()
      .references(() => blob.id, { onDelete: "restrict" }),
    digest: text("digest").notNull(),
    focus: jsonb("focus").$type<Record<string, unknown>>().notNull(),
    crop: jsonb("crop").$type<Record<string, unknown>>().notNull(),
    processing: jsonb("processing")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("asset_version_upload_uq").on(table.uploadId),
    index("asset_version_asset_idx").on(table.assetId),
  ],
);

export const variant = pgTable(
  "variant",
  {
    id: text("id").primaryKey(),
    versionId: text("version_id")
      .notNull()
      .references(() => assetVersion.id, { onDelete: "cascade" }),
    recipe: text("recipe").notNull(),
    blobId: text("blob_id")
      .notNull()
      .references(() => blob.id, { onDelete: "restrict" }),
    blobKey: text("blob_key").notNull(),
    digest: text("digest").notNull(),
    size: integer("size").notNull(),
    contentType: text("content_type").notNull(),
    width: integer("width"),
    height: integer("height"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("variant_version_recipe_uq").on(table.versionId, table.recipe),
    check("variant_size_check", sql.raw("size >= 0")),
  ],
);

export const assetUsage = pgTable(
  "asset_usage",
  {
    id: text("id").primaryKey(),
    versionId: text("version_id")
      .notNull()
      .references(() => assetVersion.id, { onDelete: "cascade" }),
    consumer: text("consumer").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [uniqueIndex("asset_usage_version_consumer_uq").on(table.versionId, table.consumer)],
);

export const assetBatch = pgTable(
  "asset_batch",
  {
    id: text("id").primaryKey(),
    batchKey: text("batch_key"),
    folderId: text("folder_id"),
    visibility: text("visibility").$type<"public" | "restricted">().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("asset_batch_key_uq").on(table.batchKey),
    check("asset_batch_visibility_check", sql.raw("visibility in ('public', 'restricted')")),
  ],
);

export const assetBatchItem = pgTable(
  "asset_batch_item",
  {
    id: text("id").primaryKey(),
    batchId: text("batch_id")
      .notNull()
      .references(() => assetBatch.id, { onDelete: "cascade" }),
    itemIndex: integer("item_index").notNull(),
    assetId: text("asset_id")
      .notNull()
      .references(() => asset.id, { onDelete: "restrict" }),
    uploadId: text("upload_id")
      .notNull()
      .references(() => upload.id, { onDelete: "restrict" }),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    declaredSize: integer("declared_size").notNull(),
    state: text("state").notNull(),
    errorCode: text("error_code"),
    retryCount: integer("retry_count").notNull().default(0),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("asset_batch_item_index_uq").on(table.batchId, table.itemIndex),
    index("asset_batch_item_batch_idx").on(table.batchId),
    index("asset_batch_item_upload_idx").on(table.uploadId),
    check("asset_batch_item_size_check", sql.raw("declared_size > 0")),
  ],
);

export const sitePage = pgTable(
  "site_page",
  {
    key: text("key").primaryKey(),
    access: text("access").$type<"public" | "protected" | "password">().notNull(),
    layoutKey: text("layout_key").notNull(),
    passwordHash: text("password_hash"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("site_page_access_check", sql.raw("access in ('public', 'protected', 'password')")),
    check("site_page_revision_check", sql.raw("revision > 0")),
  ],
);

export const siteError = pgTable(
  "site_error",
  {
    status: integer("status").primaryKey(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    layoutKey: text("layout_key").notNull().default("default"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("site_error_status_check", sql.raw("status in (401, 403, 404, 500)")),
    check("site_error_revision_check", sql.raw("revision > 0")),
  ],
);

export const siteLive = pgTable(
  "site_live",
  {
    singleton: boolean("singleton").primaryKey().notNull().default(true),
    releaseId: text("release_id"),
    generation: integer("generation").notNull().default(0),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  () => [
    check("site_live_singleton_check", sql.raw("singleton = true")),
    check("site_live_generation_check", sql.raw("generation >= 0")),
  ],
);

export const siteRelease = pgTable(
  "site_release",
  {
    id: text("id").primaryKey(),
    baseReleaseId: text("base_release_id"),
    manifest: jsonb("manifest").$type<Record<string, unknown>>().notNull(),
    digest: text("digest").notNull(),
    state: text("state")
      .$type<"preparing" | "ready" | "active" | "superseded" | "failed">()
      .notNull(),
    generation: integer("generation"),
    effectiveAt: bigint("effective_at", { mode: "number" }),
    failureCode: text("failure_code"),
    failureDetail: jsonb("failure_detail").$type<Record<string, unknown>>(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    activatedAt: bigint("activated_at", { mode: "number" }),
  },
  (table) => [
    index("site_release_state_idx").on(table.state),
    check(
      "site_release_state_check",
      sql.raw("state in ('preparing', 'ready', 'active', 'superseded', 'failed')"),
    ),
    check("site_release_generation_check", sql.raw("generation IS NULL OR generation > 0")),
  ],
);

export const siteRoute = pgTable(
  "site_route",
  {
    id: text("id").primaryKey(),
    releaseId: text("release_id")
      .notNull()
      .references(() => siteRelease.id, { onDelete: "cascade" }),
    locale: text("locale").notNull(),
    path: text("path").notNull(),
    kind: text("kind").$type<"page" | "redirect">().notNull(),
    targetKey: text("target_key").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("site_route_release_locale_path_uq").on(table.releaseId, table.locale, table.path),
    check("site_route_kind_check", sql.raw("kind in ('page', 'redirect')")),
  ],
);

export const siteDependency = pgTable(
  "site_dependency",
  {
    id: text("id").primaryKey(),
    releaseId: text("release_id")
      .notNull()
      .references(() => siteRelease.id, { onDelete: "cascade" }),
    sourceKey: text("source_key").notNull(),
    consumer: text("consumer").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [index("site_dependency_release_source_idx").on(table.releaseId, table.sourceKey)],
);

export const siteSchedule = pgTable(
  "site_schedule",
  {
    id: text("id").primaryKey(),
    action: text("action").notNull(),
    scope: text("scope").notNull(),
    pageKey: text("page_key"),
    locale: text("locale"),
    releaseId: text("release_id").references(() => siteRelease.id),
    baseGeneration: integer("base_generation").notNull(),
    baseReleaseId: text("base_release_id"),
    scheduledAt: bigint("scheduled_at", { mode: "number" }).notNull(),
    state: text("state").notNull().default("scheduled"),
    failureCode: text("failure_code"),
    failureDetail: jsonb("failure_detail").$type<Record<string, unknown>>(),
    appliedGeneration: integer("applied_generation"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("site_schedule_state_scheduled_idx").on(table.state, table.scheduledAt),
    check("site_schedule_action_check", sql.raw("action in ('publish', 'unpublish', 'expire')")),
    check("site_schedule_scope_check", sql.raw("scope in ('page', 'site')")),
    check(
      "site_schedule_target_check",
      sql.raw(
        "(scope = 'site' and page_key is null and locale is null) or (scope = 'page' and page_key is not null)",
      ),
    ),
    check(
      "site_schedule_state_check",
      sql.raw("state in ('scheduled', 'applied', 'cancelled', 'missed', 'failed')"),
    ),
    check("site_schedule_base_generation_check", sql.raw("base_generation >= 0")),
    check(
      "site_schedule_applied_generation_check",
      sql.raw("applied_generation is null or applied_generation > 0"),
    ),
    check("site_schedule_revision_check", sql.raw("revision > 0")),
  ],
);

export const sitePolicy = pgTable(
  "site_policy",
  {
    revision: integer("revision").primaryKey(),
    maintenance: boolean("maintenance").notNull(),
    message: text("message").notNull().default(""),
    retryAt: bigint("retry_at", { mode: "number" }),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    updatedByUserId: text("updated_by_user_id"),
  },
  () => [check("site_policy_revision_check", sql.raw("revision > 0"))],
);

export const siteCookieCategory = pgTable(
  "site_cookie_category",
  {
    key: text("key").primaryKey(),
    name: text("name").notNull(),
    description: text("description").notNull(),
    required: boolean("required").notNull().default(false),
    defaultEnabled: boolean("default_enabled").notNull().default(false),
    purpose: text("purpose"),
    channel: text("channel"),
    version: integer("version").notNull().default(1),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  () => [check("site_cookie_category_version_check", sql.raw("version > 0"))],
);

export const siteScript = pgTable(
  "site_script",
  {
    id: text("id").primaryKey(),
    provider: text("provider").notNull(),
    purpose: text("purpose").notNull(),
    placement: text("placement").$type<"head" | "body_start" | "body_end">().notNull(),
    origin: text("origin").notNull().default(""),
    consentCategory: text("consent_category").notNull().default("analytics"),
    digest: text("digest").notNull(),
    approvedByUserId: text("approved_by_user_id"),
    enabled: boolean("enabled").notNull().default(false),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  () => [
    check(
      "site_script_placement_check",
      sql.raw("placement in ('head', 'body_start', 'body_end')"),
    ),
  ],
);

export const siteLegalPage = pgTable(
  "site_legal_page",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    locale: text("locale").notNull(),
    pageKey: text("page_key").notNull(),
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    version: integer("version").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("site_legal_page_kind_locale_version_uq").on(
      table.kind,
      table.locale,
      table.version,
    ),
    check("site_legal_page_version_check", sql.raw("version > 0")),
  ],
);

export const siteFinding = pgTable(
  "site_finding",
  {
    id: text("id").primaryKey(),
    subject: text("subject").notNull(),
    rule: text("rule").notNull(),
    releaseId: text("release_id")
      .notNull()
      .references(() => siteRelease.id, { onDelete: "cascade" }),
    status: text("status").$type<"open" | "resolved" | "manual_check_required">().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("site_finding_release_idx").on(table.releaseId),
    check(
      "site_finding_status_check",
      sql.raw("status in ('open', 'resolved', 'manual_check_required')"),
    ),
  ],
);

export const seoMeta = pgTable(
  "seo_meta",
  {
    subject: text("subject").notNull(),
    locale: text("locale").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    canonical: text("canonical"),
    socialImageAssetVersionId: text("social_image_asset_version_id"),
    indexable: boolean("indexable").notNull().default(true),
    schemaJson: jsonb("schema_json").$type<Record<string, unknown>>().notNull(),
    revision: integer("revision").notNull().default(1),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    updatedByUserId: text("updated_by_user_id"),
  },
  (table) => [
    primaryKey({ columns: [table.subject, table.locale] }),
    check("seo_meta_revision_check", sql.raw("revision > 0")),
  ],
);

export const seoScan = pgTable(
  "seo_scan",
  {
    id: text("id").primaryKey(),
    scanId: text("scan_id").notNull(),
    releaseId: text("release_id")
      .notNull()
      .references(() => siteRelease.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    checkedAt: bigint("checked_at", { mode: "number" }).notNull(),
    result: text("result")
      .$type<"ok" | "broken_internal" | "redirected" | "private" | "expired" | "unreachable">()
      .notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("seo_scan_release_checked_idx").on(table.releaseId, table.checkedAt),
    index("seo_scan_scan_id_idx").on(table.scanId),
    uniqueIndex("seo_scan_scan_url_uq").on(table.scanId, table.url),
    check(
      "seo_scan_result_check",
      sql.raw(
        "result in ('ok', 'broken_internal', 'redirected', 'private', 'expired', 'unreachable')",
      ),
    ),
  ],
);

export const seoApprovedOrigin = pgTable(
  "seo_approved_origin",
  {
    origin: text("origin").primaryKey(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    createdByUserId: text("created_by_user_id"),
  },
  (table) => [index("seo_approved_origin_created_idx").on(table.createdAt)],
);

export const seoLinkFinding = pgTable(
  "seo_link_finding",
  {
    id: text("id").primaryKey(),
    scanId: text("scan_id").notNull(),
    releaseId: text("release_id")
      .notNull()
      .references(() => siteRelease.id, { onDelete: "cascade" }),
    sourceUrl: text("source_url").notNull(),
    sourcePageKey: text("source_page_key").notNull(),
    sourceKind: text("source_kind").$type<"page" | "menu">().notNull(),
    nodeIds: jsonb("node_ids").$type<string[]>().notNull(),
    linkKind: text("link_kind").$type<"internal" | "external">().notNull(),
    target: text("target").notNull(),
    resolvedPath: text("resolved_path"),
    result: text("result")
      .$type<
        | "ok"
        | "redirected"
        | "broken_internal"
        | "broken_external"
        | "unreachable_external"
        | "unapproved_external"
        | "not_checked"
        | "unsafe_target"
      >()
      .notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>(),
    checkedAt: bigint("checked_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("seo_link_finding_release_checked_idx").on(table.releaseId, table.checkedAt),
    index("seo_link_finding_scan_idx").on(table.scanId),
    uniqueIndex("seo_link_finding_scan_source_target_uq").on(
      table.scanId,
      table.sourceUrl,
      table.target,
    ),
    check("seo_link_finding_source_kind_check", sql.raw("source_kind in ('page', 'menu')")),
    check("seo_link_finding_link_kind_check", sql.raw("link_kind in ('internal', 'external')")),
    check(
      "seo_link_finding_result_check",
      sql.raw(
        "result in ('ok', 'redirected', 'broken_internal', 'broken_external', 'unreachable_external', 'unapproved_external', 'not_checked', 'unsafe_target')",
      ),
    ),
  ],
);

export const seoPreviewProvider = pgTable(
  "seo_preview_provider",
  {
    key: text("key").primaryKey(),
    kind: text("kind").$type<"search" | "social">().notNull(),
    label: text("label").notNull(),
    state: text("state").$type<"connected" | "revoked">().notNull(),
    revision: integer("revision").notNull().default(1),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    updatedByUserId: text("updated_by_user_id"),
  },
  () => [
    check("seo_preview_provider_kind_check", sql.raw("kind in ('search', 'social')")),
    check("seo_preview_provider_state_check", sql.raw("state in ('connected', 'revoked')")),
    check("seo_preview_provider_revision_check", sql.raw("revision > 0")),
  ],
);

export const siteDiagnosticRun = pgTable(
  "site_diagnostic_run",
  {
    id: text("id").primaryKey(),
    releaseId: text("release_id")
      .notNull()
      .references(() => siteRelease.id, { onDelete: "cascade" }),
    generation: integer("generation").notNull(),
    summary: jsonb("summary").$type<Record<string, unknown>>().notNull(),
    createdByUserId: text("created_by_user_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("site_diagnostic_run_release_created_idx").on(table.releaseId, table.createdAt),
  ],
);

export const siteDiagnosticFinding = pgTable(
  "site_diagnostic_finding",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => siteDiagnosticRun.id, { onDelete: "cascade" }),
    releaseId: text("release_id")
      .notNull()
      .references(() => siteRelease.id, { onDelete: "cascade" }),
    category: text("category").$type<"contrast" | "alt_text" | "focus" | "performance">().notNull(),
    rule: text("rule").notNull(),
    severity: text("severity").$type<"info" | "warning" | "error">().notNull(),
    subject: text("subject").notNull(),
    nodeId: text("node_id"),
    message: text("message").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("site_diagnostic_finding_run_idx").on(table.runId),
    index("site_diagnostic_finding_release_category_idx").on(table.releaseId, table.category),
    check(
      "site_diagnostic_finding_category_check",
      sql.raw("category in ('contrast', 'alt_text', 'focus', 'performance')"),
    ),
    check(
      "site_diagnostic_finding_severity_check",
      sql.raw("severity in ('info', 'warning', 'error')"),
    ),
  ],
);

export const siteManualCheck = pgTable(
  "site_manual_check",
  {
    releaseId: text("release_id")
      .notNull()
      .references(() => siteRelease.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    status: text("status").$type<"pending" | "passed" | "failed">().notNull().default("pending"),
    note: text("note"),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    updatedByUserId: text("updated_by_user_id"),
  },
  (table) => [
    primaryKey({ columns: [table.releaseId, table.key] }),
    check("site_manual_check_status_check", sql.raw("status in ('pending', 'passed', 'failed')")),
  ],
);

export const crmContact = pgTable(
  "crm_contact",
  {
    id: text("id").primaryKey(),
    display: text("display").notNull(),
    ownerUserId: text("owner_user_id"),
    state: text("state").notNull().default("active"),
    mergedIntoId: text("merged_into_id"),
    fields: jsonb("fields").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("crm_contact_state_idx").on(table.state),
    index("crm_contact_merged_into_idx").on(table.mergedIntoId),
    check("crm_contact_state_check", sql.raw("state in ('active', 'candidate', 'merged')")),
    check("crm_contact_revision_check", sql.raw("revision > 0")),
  ],
);

export const crmChannel = pgTable(
  "crm_channel",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id")
      .notNull()
      .references(() => crmContact.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    normalized: text("normalized").notNull(),
    verifiedAt: bigint("verified_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("crm_channel_lookup_idx").on(table.kind, table.normalized),
    index("crm_channel_contact_idx").on(table.contactId),
    check("crm_channel_kind_check", sql.raw("kind in ('email', 'phone', 'subject')")),
  ],
);

export const crmStage = pgTable(
  "crm_stage",
  {
    id: text("id").primaryKey(),
    pipeline: text("pipeline").notNull(),
    label: text("label").notNull(),
    position: integer("position").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("crm_stage_pipeline_label_uq").on(table.pipeline, table.label),
    uniqueIndex("crm_stage_pipeline_position_uq").on(table.pipeline, table.position),
    check("crm_stage_position_check", sql.raw("position > 0")),
    check("crm_stage_revision_check", sql.raw("revision > 0")),
  ],
);

export const crmLead = pgTable(
  "crm_lead",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id")
      .notNull()
      .references(() => crmContact.id, { onDelete: "cascade" }),
    stageId: text("stage_id")
      .notNull()
      .references(() => crmStage.id),
    source: text("source").notNull(),
    score: integer("score").notNull().default(0),
    assignedUserId: text("assigned_user_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("crm_lead_contact_idx").on(table.contactId),
    index("crm_lead_stage_idx").on(table.stageId),
    check("crm_lead_score_check", sql.raw("score >= 0")),
    check("crm_lead_revision_check", sql.raw("revision > 0")),
  ],
);

export const crmActivity = pgTable(
  "crm_activity",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id")
      .notNull()
      .references(() => crmContact.id, { onDelete: "cascade" }),
    sourceKey: text("source_key").notNull().unique(),
    kind: text("kind").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
    summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [index("crm_activity_contact_at_idx").on(table.contactId, table.at)],
);

export const crmNote = pgTable(
  "crm_note",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id")
      .notNull()
      .references(() => crmContact.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id").notNull(),
    visibility: text("visibility").notNull(),
    body: text("body").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("crm_note_contact_idx").on(table.contactId),
    check("crm_note_visibility_check", sql.raw("visibility in ('team', 'private')")),
    check("crm_note_revision_check", sql.raw("revision > 0")),
  ],
);

export const crmReview = pgTable(
  "crm_review",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    status: text("status").notNull().default("open"),
    candidateContactIds: jsonb("candidate_contact_ids")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    newContactId: text("new_contact_id"),
    sourceKey: text("source_key"),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    resolvedAt: bigint("resolved_at", { mode: "number" }),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("crm_review_status_idx").on(table.status),
    index("crm_review_new_contact_idx").on(table.newContactId),
    check("crm_review_kind_check", sql.raw("kind in ('duplicate_candidate', 'ambiguous_channel')")),
    check("crm_review_status_check", sql.raw("status in ('open', 'resolved', 'dismissed')")),
    check("crm_review_revision_check", sql.raw("revision > 0")),
  ],
);

export const crmMerge = pgTable(
  "crm_merge",
  {
    id: text("id").primaryKey(),
    canonicalContactId: text("canonical_contact_id")
      .notNull()
      .references(() => crmContact.id),
    sourceContactId: text("source_contact_id")
      .notNull()
      .references(() => crmContact.id),
    choices: jsonb("choices").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    mapping: jsonb("mapping").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    reversedAt: bigint("reversed_at", { mode: "number" }),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("crm_merge_canonical_idx").on(table.canonicalContactId),
    index("crm_merge_source_idx").on(table.sourceContactId),
    check("crm_merge_revision_check", sql.raw("revision > 0")),
  ],
);

export const crmScoreRule = pgTable(
  "crm_score_rule",
  {
    id: text("id").primaryKey(),
    label: text("label").notNull(),
    metric: text("metric").notNull(),
    comparator: text("comparator").notNull(),
    value: text("value").notNull(),
    points: integer("points").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("crm_score_rule_label_uq").on(table.label),
    index("crm_score_rule_enabled_idx").on(table.enabled),
    check(
      "crm_score_rule_metric_check",
      sql.raw("metric in ('activity_count', 'channel_count', 'source', 'activity_kind')"),
    ),
    check("crm_score_rule_comparator_check", sql.raw("comparator in ('gte', 'eq', 'contains')")),
    check("crm_score_rule_points_check", sql.raw("points >= 0 and points <= 1000")),
    check("crm_score_rule_revision_check", sql.raw("revision > 0")),
  ],
);

export const crmSegment = pgTable(
  "crm_segment",
  {
    id: text("id").primaryKey(),
    label: text("label").notNull(),
    rules: jsonb("rules").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("crm_segment_label_uq").on(table.label),
    check("crm_segment_revision_check", sql.raw("revision > 0")),
  ],
);

export const crmTag = pgTable(
  "crm_tag",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id")
      .notNull()
      .references(() => crmContact.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    normalized: text("normalized").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("crm_tag_contact_normalized_uq").on(table.contactId, table.normalized),
    index("crm_tag_normalized_idx").on(table.normalized),
  ],
);

export const crmImportRun = pgTable(
  "crm_import_run",
  {
    id: text("id").primaryKey(),
    installationId: text("installation_id").notNull().default(""),
    actorKey: text("actor_key").notNull().default("legacy"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    totalRows: integer("total_rows").notNull(),
    createdCount: integer("created_count").notNull(),
    updatedCount: integer("updated_count").notNull(),
    candidateCount: integer("candidate_count").notNull(),
    skippedCount: integer("skipped_count").notNull(),
    errorCount: integer("error_count").notNull(),
    outcomes: jsonb("outcomes")
      .$type<Record<string, unknown>[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("crm_import_run_scope_idempotency_uq").on(
      table.installationId,
      table.actorKey,
      table.idempotencyKey,
    ),
    check(
      "crm_import_run_counts_check",
      sql.raw(
        "total_rows >= 0 and created_count >= 0 and updated_count >= 0 and candidate_count >= 0 and skipped_count >= 0 and error_count >= 0",
      ),
    ),
    check("crm_import_run_revision_check", sql.raw("revision > 0")),
  ],
);

export const crmBulkRun = pgTable(
  "crm_bulk_run",
  {
    id: text("id").primaryKey(),
    installationId: text("installation_id").notNull().default(""),
    actorKey: text("actor_key").notNull().default("legacy"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    targetCount: integer("target_count").notNull(),
    updatedCount: integer("updated_count").notNull(),
    skippedCount: integer("skipped_count").notNull(),
    tagsAdded: integer("tags_added").notNull(),
    tagsRemoved: integer("tags_removed").notNull(),
    fieldsChanged: integer("fields_changed").notNull(),
    outcomes: jsonb("outcomes")
      .$type<Record<string, unknown>[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("crm_bulk_run_scope_idempotency_uq").on(
      table.installationId,
      table.actorKey,
      table.idempotencyKey,
    ),
    check(
      "crm_bulk_run_counts_check",
      sql.raw(
        "target_count >= 0 and updated_count >= 0 and skipped_count >= 0 and tags_added >= 0 and tags_removed >= 0 and fields_changed >= 0",
      ),
    ),
    check("crm_bulk_run_revision_check", sql.raw("revision > 0")),
  ],
);

export const shortLink = pgTable(
  "short_link",
  {
    id: text("id").primaryKey(),
    slug: text("slug").notNull(),
    domain: text("domain"),
    target: text("target").notNull(),
    utm: jsonb("utm").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    expiresAt: bigint("expires_at", { mode: "number" }),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("short_link_slug_uq").on(table.slug),
    index("short_link_enabled_idx").on(table.enabled),
    check("short_link_expires_check", sql.raw("expires_at is null or expires_at > 0")),
    check("short_link_revision_check", sql.raw("revision > 0")),
  ],
);

export const shortLinkQr = pgTable(
  "short_link_qr",
  {
    id: text("id").primaryKey(),
    linkId: text("link_id")
      .notNull()
      .references(() => shortLink.id, { onDelete: "cascade" }),
    format: text("format").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("short_link_qr_link_format_uq").on(table.linkId, table.format),
    index("short_link_qr_link_idx").on(table.linkId),
    check("short_link_qr_format_check", sql.raw("format in ('svg')")),
    check("short_link_qr_version_check", sql.raw("version > 0")),
  ],
);

export const shortLinkTouch = pgTable(
  "short_link_touch",
  {
    id: text("id").primaryKey(),
    linkId: text("link_id")
      .notNull()
      .references(() => shortLink.id, { onDelete: "cascade" }),
    visitKey: text("visit_key").notNull(),
    occurredAt: bigint("occurred_at", { mode: "number" }).notNull(),
    sourceKey: text("source_key").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("short_link_touch_source_key_uq").on(table.sourceKey),
    index("short_link_touch_link_occurred_idx").on(table.linkId, table.occurredAt),
    check("short_link_touch_version_check", sql.raw("occurred_at >= 0")),
  ],
);

export const shortLinkUtmPreset = pgTable(
  "short_link_utm_preset",
  {
    id: text("id").primaryKey(),
    label: text("label").notNull(),
    utm: jsonb("utm").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("short_link_utm_preset_label_uq").on(table.label),
    check("short_link_utm_preset_revision_check", sql.raw("revision > 0")),
  ],
);

export const backup = pgTable(
  "backup",
  {
    id: text("id").primaryKey(),
    snapshotKey: text("snapshot_key").notNull(),
    kind: text("kind").notNull().default("disaster"),
    destinationRef: text("destination_ref").notNull(),
    schemaVersion: text("schema_version").notNull(),
    cutoffAt: bigint("cutoff_at", { mode: "number" }).notNull(),
    state: text("state").notNull().default("preparing"),
    manifestRef: text("manifest_ref").notNull(),
    recoveryKeyRef: text("recovery_key_ref").notNull(),
    databaseDigest: text("database_digest"),
    databaseBytes: bigint("database_bytes", { mode: "number" }),
    verifiedAt: bigint("verified_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("backup_snapshot_key_uq").on(table.snapshotKey),
    index("backup_state_idx").on(table.state),
    index("backup_destination_ref_idx").on(table.destinationRef),
    check("backup_kind_check", sql.raw("kind in ('disaster')")),
    check(
      "backup_state_check",
      sql.raw("state in ('preparing', 'captured', 'verified', 'failed')"),
    ),
    check("backup_cutoff_check", sql.raw("cutoff_at >= 0")),
    check("backup_database_bytes_check", sql.raw("database_bytes is null or database_bytes >= 0")),
    check("backup_revision_check", sql.raw("revision > 0")),
  ],
);

export const backupObject = pgTable(
  "backup_object",
  {
    id: text("id").primaryKey(),
    backupId: text("backup_id")
      .notNull()
      .references(() => backup.id, { onDelete: "cascade" }),
    blobKey: text("blob_key").notNull(),
    digest: text("digest").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    fileRef: text("file_ref").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("backup_object_backup_blob_uq").on(table.backupId, table.blobKey),
    index("backup_object_backup_idx").on(table.backupId),
    check("backup_object_size_check", sql.raw("size >= 0")),
  ],
);

export const restore = pgTable(
  "restore",
  {
    id: text("id").primaryKey(),
    backupId: text("backup_id")
      .notNull()
      .references(() => backup.id),
    targetRef: text("target_ref").notNull(),
    targetStorageBucket: text("target_storage_bucket").notNull(),
    state: text("state").notNull().default("verifying"),
    report: jsonb("report").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    verifiedAt: bigint("verified_at", { mode: "number" }),
    cutoverAt: bigint("cutover_at", { mode: "number" }),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("restore_backup_idx").on(table.backupId),
    index("restore_state_idx").on(table.state),
    check(
      "restore_state_check",
      sql.raw("state in ('verifying', 'verified', 'cutover', 'failed')"),
    ),
    check("restore_revision_check", sql.raw("revision > 0")),
  ],
);

export const recoveryGate = pgTable(
  "recovery_gate",
  {
    singleton: boolean("singleton").primaryKey().notNull().default(true),
    isolated: boolean("isolated").notNull().default(false),
    restoreId: text("restore_id"),
    backupId: text("backup_id"),
    reason: text("reason").notNull().default(""),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("recovery_gate_singleton_check", sql.raw("singleton = true")),
    check("recovery_gate_revision_check", sql.raw("revision > 0")),
  ],
);

export const searchIndexState = pgTable(
  "search_index_state",
  {
    audience: text("audience").$type<"public" | "staff" | "portal">().primaryKey(),
    activeGeneration: integer("active_generation").notNull().default(0),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  () => [
    check(
      "search_index_state_audience_check",
      sql.raw("audience in ('public', 'staff', 'portal')"),
    ),
    check("search_index_state_generation_check", sql.raw("active_generation >= 0")),
  ],
);

export const searchRow = pgTable(
  "search_row",
  {
    audience: text("audience").$type<"public" | "staff" | "portal">().notNull(),
    subject: text("subject").notNull(),
    locale: text("locale").notNull(),
    generation: integer("generation").notNull(),
    projection: jsonb("projection").$type<Record<string, unknown>>().notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.audience, table.subject, table.locale, table.generation] }),
    index("search_row_audience_generation_locale_idx").on(
      table.audience,
      table.generation,
      table.locale,
    ),
    check("search_row_audience_check", sql.raw("audience in ('public', 'staff', 'portal')")),
    check("search_row_generation_check", sql.raw("generation > 0")),
  ],
);

export const searchMetric = pgTable(
  "search_metric",
  {
    day: text("day").notNull(),
    termKey: text("term_key").notNull(),
    scope: text("scope").$type<"public" | "staff" | "portal">().notNull(),
    results: integer("results").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.day, table.termKey, table.scope] }),
    check("search_metric_scope_check", sql.raw("scope in ('public', 'staff', 'portal')")),
    check("search_metric_results_check", sql.raw("results >= 0")),
    check("search_metric_clicks_check", sql.raw("clicks >= 0")),
  ],
);

export const searchZeroResult = pgTable(
  "search_zero_result",
  {
    day: text("day").notNull(),
    scope: text("scope").$type<"public" | "staff" | "portal">().notNull(),
    count: integer("count").notNull().default(0),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.day, table.scope] }),
    check("search_zero_result_scope_check", sql.raw("scope in ('public', 'staff', 'portal')")),
    check("search_zero_result_count_check", sql.raw("count >= 0")),
  ],
);

export const template = pgTable(
  "template",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<"section">().notNull(),
    key: text("key").notNull().unique(),
    title: text("title").notNull(),
    purpose: text("purpose").notNull().default("general"),
    industry: text("industry").notNull().default("general"),
    ownerUserId: text("owner_user_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("template_kind_check", sql.raw("kind in ('section')")),
    check("template_revision_check", sql.raw("revision > 0")),
  ],
);

export const templateVersion = pgTable(
  "template_version",
  {
    id: text("id").primaryKey(),
    templateId: text("template_id")
      .notNull()
      .references(() => template.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    content: jsonb("content").$type<Record<string, unknown>>().notNull(),
    requires: jsonb("requires").$type<Record<string, unknown>>().notNull(),
    rights: text("rights").notNull(),
    createdByUserId: text("created_by_user_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("template_version_template_number_uq").on(table.templateId, table.number),
    check("template_version_number_check", sql.raw("number > 0")),
  ],
);

export const templateImportMap = pgTable(
  "template_import_map",
  {
    id: text("id").primaryKey(),
    runId: text("run_id").notNull(),
    source: text("source").notNull(),
    destination: text("destination").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [uniqueIndex("template_import_map_run_source_uq").on(table.runId, table.source)],
);

export const templateImportResult = pgTable(
  "template_import_result",
  {
    runId: text("run_id").primaryKey(),
    templateVersionId: text("template_version_id")
      .notNull()
      .references(() => templateVersion.id, { onDelete: "cascade" }),
    targetDesignId: text("target_design_id").notNull(),
    mode: text("mode").$type<"copy" | "linked">().notNull(),
    result: jsonb("result").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  () => [check("template_import_result_mode_check", sql.raw("mode in ('copy', 'linked')"))],
);

export const preset = pgTable(
  "preset",
  {
    key: text("key").notNull(),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    modules: jsonb("modules").$type<Record<string, unknown>>().notNull(),
    vocabulary: jsonb("vocabulary").$type<Record<string, unknown>>().notNull(),
    templates: jsonb("templates").$type<Record<string, unknown>[]>().notNull(),
    pages: jsonb("pages").$type<Record<string, unknown>[]>().notNull(),
    defaults: jsonb("defaults").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.key, table.number] }),
    check("preset_number_check", sql.raw("number > 0")),
  ],
);

export const presetApplication = pgTable(
  "preset_application",
  {
    runKey: text("run_key").primaryKey(),
    presetKey: text("preset_key").notNull(),
    presetNumber: integer("preset_number").notNull(),
    baseline: jsonb("baseline").$type<Record<string, unknown>>().notNull(),
    report: jsonb("report").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("preset_application_preset_idx").on(table.presetKey, table.presetNumber),
    check("preset_application_number_check", sql.raw("preset_number > 0")),
  ],
);

export const setup = pgTable(
  "setup",
  {
    singleton: boolean("singleton").primaryKey().notNull().default(true),
    presetKey: text("preset_key"),
    presetNumber: integer("preset_number"),
    step: text("step").notNull().default("identity"),
    completed: jsonb("completed").$type<Record<string, unknown>>().notNull(),
    version: integer("version").notNull().default(1),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  () => [
    check("setup_singleton_check", sql.raw("singleton = true")),
    check("setup_version_check", sql.raw("version > 0")),
    check("setup_preset_number_check", sql.raw("preset_number IS NULL OR preset_number > 0")),
  ],
);

export const setupCheck = pgTable(
  "setup_check",
  {
    key: text("key").primaryKey(),
    observed: bigint("observed", { mode: "number" }).notNull(),
    status: text("status").$type<"passed" | "blocked" | "warning">().notNull(),
    reason: text("reason"),
    target: text("target").notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  () => [check("setup_check_status_check", sql.raw("status in ('passed', 'blocked', 'warning')"))],
);

export const helpArticle = pgTable(
  "help_article",
  {
    key: text("key").notNull(),
    locale: text("locale").notNull(),
    releaseRange: text("release_range").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    surface: text("surface").notNull().default("any"),
    errorCode: text("error_code"),
    requiresModules: jsonb("requires_modules").$type<string[]>().notNull(),
    requiresAbilities: jsonb("requires_abilities").$type<string[]>().notNull(),
    actions: jsonb("actions").$type<Record<string, unknown>[]>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.key, table.locale, table.releaseRange] })],
);

export const helpWalkthrough = pgTable(
  "help_walkthrough",
  {
    key: text("key").notNull(),
    version: integer("version").notNull(),
    title: text("title").notNull(),
    steps: jsonb("steps").$type<Record<string, unknown>[]>().notNull(),
    requires: jsonb("requires").$type<Record<string, unknown>>().notNull(),
    releaseRange: text("release_range").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.key, table.version] })],
);

export const helpProgress = pgTable(
  "help_progress",
  {
    userId: text("user_id").notNull(),
    guideKey: text("guide_key").notNull(),
    step: text("step").notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.guideKey] })],
);

export const catalogCategory = pgTable(
  "catalog_category",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    parentId: text("parent_id"),
    position: integer("position").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("catalog_category_position_check", sql.raw("position >= 0")),
    check("catalog_category_revision_check", sql.raw("revision > 0")),
  ],
);

export const catalogService = pgTable(
  "catalog_service",
  {
    id: text("id").primaryKey(),
    categoryId: text("category_id")
      .notNull()
      .references(() => catalogCategory.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    kind: text("kind").$type<"menu_item" | "service" | "package">().notNull(),
    pricing: text("pricing").$type<"fixed" | "starting" | "free" | "quote">().notNull(),
    durationMin: integer("duration_min"),
    beforeMin: integer("before_min").notNull().default(0),
    afterMin: integer("after_min").notNull().default(0),
    bookable: boolean("bookable").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("catalog_service_category_idx").on(table.categoryId),
    check("catalog_service_kind_check", sql.raw("kind in ('menu_item', 'service', 'package')")),
    check(
      "catalog_service_pricing_check",
      sql.raw("pricing in ('fixed', 'starting', 'free', 'quote')"),
    ),
    check("catalog_service_duration_check", sql.raw("duration_min IS NULL OR duration_min > 0")),
    check("catalog_service_before_check", sql.raw("before_min >= 0")),
    check("catalog_service_after_check", sql.raw("after_min >= 0")),
    check("catalog_service_revision_check", sql.raw("revision > 0")),
  ],
);

export const catalogOffering = pgTable(
  "catalog_offering",
  {
    serviceId: text("service_id")
      .notNull()
      .references(() => catalogService.id, { onDelete: "cascade" }),
    locationId: text("location_id").notNull(),
    amount: integer("amount"),
    currency: text("currency").notNull(),
    visible: boolean("visible").notNull().default(true),
    version: integer("version").notNull().default(1),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.serviceId, table.locationId] }),
    check("catalog_offering_amount_check", sql.raw("amount IS NULL OR amount >= 0")),
    check("catalog_offering_version_check", sql.raw("version > 0")),
  ],
);

export const catalogOfferingHistory = pgTable(
  "catalog_offering_history",
  {
    serviceId: text("service_id").notNull(),
    locationId: text("location_id").notNull(),
    version: integer("version").notNull(),
    amount: integer("amount"),
    currency: text("currency").notNull(),
    visible: boolean("visible").notNull(),
    recordedAt: bigint("recorded_at", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.serviceId, table.locationId, table.version] }),
    check("catalog_offering_history_version_check", sql.raw("version > 0")),
  ],
);

export const catalogPackageLine = pgTable(
  "catalog_package_line",
  {
    packageServiceId: text("package_service_id")
      .notNull()
      .references(() => catalogService.id, { onDelete: "cascade" }),
    itemServiceId: text("item_service_id")
      .notNull()
      .references(() => catalogService.id, { onDelete: "cascade" }),
    units: integer("units").notNull().default(1),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.packageServiceId, table.itemServiceId] }),
    check("catalog_package_line_units_check", sql.raw("units > 0")),
    check("catalog_package_line_self_check", sql.raw("package_service_id <> item_service_id")),
  ],
);

export const catalogExtra = pgTable(
  "catalog_extra",
  {
    id: text("id").primaryKey(),
    serviceId: text("service_id")
      .notNull()
      .references(() => catalogService.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    price: integer("price").notNull(),
    minutes: integer("minutes").notNull(),
    maxQuantity: integer("max_quantity").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  () => [
    check("catalog_extra_price_check", sql.raw("price >= 0")),
    check("catalog_extra_minutes_check", sql.raw("minutes > 0")),
    check("catalog_extra_limit_check", sql.raw("max_quantity > 0")),
  ],
);

export const menu = pgTable(
  "menu",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull(),
    locale: text("locale").notNull(),
    headRevisionId: text("head_revision_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("menu_key_locale_uq").on(table.key, table.locale),
    check("menu_revision_check", sql.raw("revision > 0")),
  ],
);

export const menuRevision = pgTable(
  "menu_revision",
  {
    id: text("id").primaryKey(),
    menuId: text("menu_id")
      .notNull()
      .references(() => menu.id, { onDelete: "cascade" }),
    baseRevisionId: text("base_revision_id"),
    layout: text("layout").$type<"bar" | "dropdown" | "mega" | "drawer">().notNull(),
    tree: jsonb("tree").$type<Record<string, unknown>>().notNull(),
    unresolved: jsonb("unresolved").$type<unknown[]>().notNull(),
    status: text("status").$type<"draft" | "published" | "superseded">().notNull(),
    publishedAt: bigint("published_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("menu_revision_menu_idx").on(table.menuId),
    check("menu_revision_layout_check", sql.raw("layout in ('bar', 'dropdown', 'mega', 'drawer')")),
    check("menu_revision_status_check", sql.raw("status in ('draft', 'published', 'superseded')")),
    check("menu_revision_revision_check", sql.raw("revision > 0")),
  ],
);

export const menuTarget = pgTable(
  "menu_target",
  {
    id: text("id").primaryKey(),
    revisionId: text("revision_id")
      .notNull()
      .references(() => menuRevision.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    subject: text("subject").notNull(),
    kind: text("kind").$type<"subject" | "collection" | "external">().notNull(),
    destination: text("destination"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("menu_target_revision_node_uq").on(table.revisionId, table.nodeId),
    check("menu_target_kind_check", sql.raw("kind in ('subject', 'collection', 'external')")),
  ],
);

export const design = pgTable(
  "design",
  {
    id: text("id").primaryKey(),
    pageKey: text("page_key").notNull(),
    locale: text("locale").notNull(),
    headRevisionId: text("head_revision_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("design_page_locale_uq").on(table.pageKey, table.locale),
    check("design_revision_check", sql.raw("revision > 0")),
  ],
);

export const designRevision = pgTable(
  "design_revision",
  {
    id: text("id").primaryKey(),
    designId: text("design_id")
      .notNull()
      .references(() => design.id, { onDelete: "cascade" }),
    baseRevisionId: text("base_revision_id"),
    schemaVersion: integer("schema_version").notNull(),
    tree: jsonb("tree").$type<Record<string, unknown>>().notNull(),
    authorUserId: text("author_user_id").notNull(),
    issues: jsonb("issues").$type<unknown[]>().notNull(),
    status: text("status").$type<"draft" | "released">().notNull(),
    releasedAt: bigint("released_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("design_revision_design_idx").on(table.designId),
    check("design_revision_status_check", sql.raw("status in ('draft', 'released')")),
    check("design_revision_schema_version_check", sql.raw("schema_version > 0")),
    check("design_revision_revision_check", sql.raw("revision > 0")),
  ],
);

export const designBinding = pgTable(
  "design_binding",
  {
    id: text("id").primaryKey(),
    revisionId: text("revision_id")
      .notNull()
      .references(() => designRevision.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    prop: text("prop").notNull(),
    fieldId: text("field_id").notNull(),
    sourceKey: text("source_key").notNull(),
    subfield: text("subfield"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("design_binding_revision_node_prop_uq").on(
      table.revisionId,
      table.nodeId,
      table.prop,
    ),
  ],
);

export const designSharedSection = pgTable(
  "design_shared_section",
  {
    key: text("key").primaryKey(),
    content: jsonb("content").$type<Record<string, unknown>>().notNull(),
    revision: integer("revision").notNull().default(1),
    updatedByUserId: text("updated_by_user_id").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  () => [check("design_shared_section_revision_check", sql.raw("revision > 0"))],
);

export const cmsCollection = pgTable(
  "cms_collection",
  {
    key: text("key").primaryKey(),
    activeSchemaId: text("active_schema_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [check("cms_collection_revision_check", sql.raw("revision > 0"))],
);

export const cmsSchema = pgTable(
  "cms_schema",
  {
    id: text("id").primaryKey(),
    collectionKey: text("collection_key")
      .notNull()
      .references(() => cmsCollection.key, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    fields: jsonb("fields").$type<unknown[]>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("cms_schema_collection_number_uq").on(table.collectionKey, table.number),
    check("cms_schema_number_check", sql.raw("number > 0")),
  ],
);

export const cmsEntry = pgTable(
  "cms_entry",
  {
    id: text("id").primaryKey(),
    collectionKey: text("collection_key")
      .notNull()
      .references(() => cmsCollection.key, { onDelete: "cascade" }),
    headRevisionId: text("head_revision_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("cms_entry_collection_idx").on(table.collectionKey),
    check("cms_entry_revision_check", sql.raw("revision > 0")),
  ],
);

export const cmsEntryRevision = pgTable(
  "cms_entry_revision",
  {
    id: text("id").primaryKey(),
    entryId: text("entry_id")
      .notNull()
      .references(() => cmsEntry.id, { onDelete: "cascade" }),
    schemaId: text("schema_id")
      .notNull()
      .references(() => cmsSchema.id, { onDelete: "restrict" }),
    locale: text("locale").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    status: text("status").$type<"draft" | "published" | "superseded">().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("cms_entry_revision_entry_locale_idx").on(table.entryId, table.locale),
    check(
      "cms_entry_revision_status_check",
      sql.raw("status in ('draft', 'published', 'superseded')"),
    ),
    check("cms_entry_revision_revision_check", sql.raw("revision > 0")),
  ],
);

export const cmsSchemaMigration = pgTable(
  "cms_schema_migration",
  {
    id: text("id").primaryKey(),
    collectionKey: text("collection_key")
      .notNull()
      .references(() => cmsCollection.key, { onDelete: "cascade" }),
    fromSchemaId: text("from_schema_id")
      .notNull()
      .references(() => cmsSchema.id, { onDelete: "restrict" }),
    proposedFields: jsonb("proposed_fields").$type<unknown[]>().notNull(),
    report: jsonb("report").$type<Record<string, unknown>>().notNull(),
    state: text("state").$type<"planned" | "promoted" | "failed">().notNull(),
    promotedSchemaId: text("promoted_schema_id").references(() => cmsSchema.id, {
      onDelete: "restrict",
    }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    index("cms_schema_migration_collection_idx").on(table.collectionKey, table.createdAt),
    check(
      "cms_schema_migration_state_check",
      sql.raw("state in ('planned', 'promoted', 'failed')"),
    ),
    check("cms_schema_migration_revision_check", sql.raw("revision > 0")),
  ],
);

export const cmsPublication = pgTable(
  "cms_publication",
  {
    id: text("id").primaryKey(),
    collectionKey: text("collection_key")
      .notNull()
      .references(() => cmsCollection.key, { onDelete: "cascade" }),
    entryId: text("entry_id")
      .notNull()
      .references(() => cmsEntry.id, { onDelete: "cascade" }),
    revisionId: text("revision_id")
      .notNull()
      .references(() => cmsEntryRevision.id),
    locale: text("locale").notNull(),
    templatePageKey: text("template_page_key").notNull(),
    pageKey: text("page_key").notNull(),
    slug: text("slug").notNull(),
    path: text("path").notNull(),
    state: text("state").notNull().default("published"),
    expiresAt: bigint("expires_at", { mode: "number" }),
    publishedAt: bigint("published_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("cms_publication_entry_locale_uq").on(
      table.collectionKey,
      table.entryId,
      table.locale,
    ),
    uniqueIndex("cms_publication_page_locale_uq").on(table.pageKey, table.locale),
    index("cms_publication_state_idx").on(table.state, table.pageKey),
    check("cms_publication_state_check", sql.raw("state in ('published', 'expired', 'removed')")),
    check("cms_publication_revision_check", sql.raw("revision > 0")),
  ],
);

export const cmsPublicationBinding = pgTable(
  "cms_publication_binding",
  {
    id: text("id").primaryKey(),
    publicationId: text("publication_id")
      .notNull()
      .references(() => cmsPublication.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    prop: text("prop").notNull(),
    fieldId: text("field_id").notNull(),
    sourceKey: text("source_key").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("cms_publication_binding_uq").on(
      table.publicationId,
      table.nodeId,
      table.prop,
      table.fieldId,
      table.sourceKey,
    ),
  ],
);

export const cmsFieldBinding = pgTable(
  "cms_field_binding",
  {
    id: text("id").primaryKey(),
    collectionKey: text("collection_key")
      .notNull()
      .references(() => cmsCollection.key, { onDelete: "cascade" }),
    fieldId: text("field_id").notNull(),
    consumer: text("consumer").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("cms_field_binding_uq").on(table.collectionKey, table.fieldId, table.consumer),
  ],
);

export const cmsUniqueValue = pgTable(
  "cms_unique_value",
  {
    id: text("id").primaryKey(),
    collectionKey: text("collection_key")
      .notNull()
      .references(() => cmsCollection.key, { onDelete: "cascade" }),
    fieldId: text("field_id").notNull(),
    scope: text("scope").notNull(),
    value: text("value").notNull(),
    ownerEntryId: text("owner_entry_id")
      .notNull()
      .references(() => cmsEntry.id, { onDelete: "cascade" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("cms_unique_value_uq").on(
      table.collectionKey,
      table.fieldId,
      table.scope,
      table.value,
    ),
    index("cms_unique_value_owner_idx").on(table.ownerEntryId),
  ],
);

export const cmsRelation = pgTable(
  "cms_relation",
  {
    id: text("id").primaryKey(),
    sourceRevisionId: text("source_revision_id")
      .notNull()
      .references(() => cmsEntryRevision.id, { onDelete: "cascade" }),
    fieldKey: text("field_key").notNull(),
    targetKey: text("target_key").notNull(),
    position: integer("position").notNull(),
  },
  (table) => [
    uniqueIndex("cms_relation_source_field_pos_uq").on(
      table.sourceRevisionId,
      table.fieldKey,
      table.position,
    ),
  ],
);

export const brandRevision = pgTable(
  "brand_revision",
  {
    id: text("id").primaryKey(),
    parentId: text("parent_id"),
    tokens: jsonb("tokens").$type<Record<string, unknown>>().notNull(),
    resolvedTokens: jsonb("resolved_tokens").$type<Record<string, unknown>>().notNull(),
    issues: jsonb("issues").$type<unknown[]>().notNull(),
    components: jsonb("components").$type<Record<string, unknown>>().notNull(),
    logoVersionId: text("logo_version_id").references(() => assetVersion.id, {
      onDelete: "restrict",
    }),
    state: text("state").$type<"draft" | "published" | "superseded">().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    publishedAt: bigint("published_at", { mode: "number" }),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("brand_revision_state_check", sql.raw("state in ('draft', 'published', 'superseded')")),
    check("brand_revision_revision_check", sql.raw("revision > 0")),
  ],
);

export const fontFace = pgTable(
  "font_face",
  {
    id: text("id").primaryKey(),
    family: text("family").notNull(),
    weight: integer("weight").notNull(),
    assetVersionId: text("asset_version_id")
      .notNull()
      .references(() => assetVersion.id, { onDelete: "restrict" }),
    rightsRef: text("rights_ref").notNull(),
    reviewed: boolean("reviewed").notNull().default(false),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  () => [check("font_face_weight_check", sql.raw("weight > 0"))],
);

export const icon = pgTable("icon", {
  key: text("key").primaryKey(),
  assetVersionId: text("asset_version_id")
    .notNull()
    .references(() => assetVersion.id, { onDelete: "restrict" }),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});

export const localeConfig = pgTable(
  "locale_config",
  {
    tag: text("tag").primaryKey(),
    fallback: text("fallback"),
    enabled: boolean("enabled").notNull().default(true),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("locale_config_revision_check", sql.raw("revision > 0")),
    check("locale_config_fallback_check", sql.raw("fallback IS NULL OR fallback <> tag")),
  ],
);

export const translationSource = pgTable(
  "translation_source",
  {
    subjectKey: text("subject_key").primaryKey(),
    version: integer("version").notNull().default(1),
    fields: jsonb("fields").$type<Record<string, unknown>>().notNull(),
    requiredFields: jsonb("required_fields").$type<string[]>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("translation_source_version_check", sql.raw("version > 0")),
    check("translation_source_revision_check", sql.raw("revision > 0")),
  ],
);

export const translation = pgTable(
  "translation",
  {
    id: text("id").primaryKey(),
    subjectKey: text("subject_key").notNull(),
    locale: text("locale").notNull(),
    fieldKey: text("field_key").notNull(),
    sourceVersion: integer("source_version").notNull(),
    value: jsonb("value").$type<unknown>().notNull(),
    state: text("state").$type<"draft" | "approved" | "stale">().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("translation_subject_locale_field_uq").on(
      table.subjectKey,
      table.locale,
      table.fieldKey,
    ),
    check("translation_state_check", sql.raw("state in ('draft', 'approved', 'stale')")),
    check("translation_source_version_check", sql.raw("source_version > 0")),
    check("translation_revision_check", sql.raw("revision > 0")),
  ],
);

export const localPath = pgTable(
  "local_path",
  {
    id: text("id").primaryKey(),
    locale: text("locale").notNull(),
    path: text("path").notNull(),
    subjectKey: text("subject_key").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [uniqueIndex("local_path_locale_path_uq").on(table.locale, table.path)],
);

export const moduleManifest = pgTable(
  "manifest",
  {
    key: text("key").primaryKey(),
    version: text("version").notNull(),
    requires: jsonb("requires")
      .$type<{ key: string; version: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    provides: jsonb("provides")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    configSchema: jsonb("config_schema")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    source: text("source").notNull().default("builtin"),
    extensionKey: text("extension_key"),
  },
  () => [
    check("module_manifest_source_check", sql.raw("source in ('builtin', 'third-party')")),
    check(
      "module_manifest_extension_check",
      sql.raw(
        "(source = 'builtin' and extension_key is null) or (source = 'third-party' and extension_key is not null)",
      ),
    ),
  ],
);

export const moduleActivation = pgTable(
  "activation",
  {
    key: text("key")
      .primaryKey()
      .references(() => moduleManifest.key),
    state: text("state").$type<"inactive" | "active" | "failed">().notNull(),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    generation: integer("generation").notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("activation_state_check", sql.raw("state in ('inactive', 'active', 'failed')")),
    check("activation_generation_check", sql.raw("generation > 0")),
    check("activation_revision_check", sql.raw("revision > 0")),
  ],
);

export const moduleTransition = pgTable(
  "transition",
  {
    key: text("key").notNull(),
    generation: integer("generation").notNull(),
    stage: text("stage").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  },
  (table) => [primaryKey({ columns: [table.key, table.generation, table.stage] })],
);

export const documentChecklist = pgTable(
  "document_checklist",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id").notNull(),
    ownerUserId: text("owner_user_id").notNull(),
    dueAt: bigint("due_at", { mode: "number" }),
    state: text("state").$type<"open" | "completed" | "cancelled">().notNull().default("open"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("document_checklist_state_check", sql.raw("state in ('open', 'completed', 'cancelled')")),
    check("document_checklist_revision_check", sql.raw("revision > 0")),
  ],
);
export const documentItem = pgTable(
  "document_item",
  {
    id: text("id").primaryKey(),
    checklistId: text("checklist_id").notNull(),
    label: text("label").notNull(),
    required: boolean("required").notNull().default(true),
    allowedTypes: jsonb("allowed_types").$type<string[]>().notNull(),
    state: text("state")
      .$type<"requested" | "quarantined" | "ready_for_review" | "accepted" | "needs_changes">()
      .notNull()
      .default("requested"),
    position: integer("position").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check(
      "document_item_state_check",
      sql.raw(
        "state in ('requested', 'quarantined', 'ready_for_review', 'accepted', 'needs_changes')",
      ),
    ),
    check("document_item_position_check", sql.raw("position >= 0")),
    check("document_item_revision_check", sql.raw("revision > 0")),
  ],
);
export const documentVersion = pgTable(
  "document_version",
  {
    id: text("id").primaryKey(),
    itemId: text("item_id").notNull(),
    number: integer("number").notNull(),
    filename: text("filename").notNull(),
    contentType: text("content_type").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    blobKey: text("blob_key").notNull(),
    digest: text("digest").notNull(),
    state: text("state")
      .$type<"quarantined" | "ready_for_review" | "accepted" | "needs_changes">()
      .notNull()
      .default("quarantined"),
    reviewReason: text("review_reason"),
    reviewedByUserId: text("reviewed_by_user_id"),
    reviewedAt: bigint("reviewed_at", { mode: "number" }),
    uploadedBy: text("uploaded_by").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    check("document_version_number_check", sql.raw("number > 0")),
    check("document_version_size_check", sql.raw("size >= 0")),
    check(
      "document_version_state_check",
      sql.raw("state in ('quarantined', 'ready_for_review', 'accepted', 'needs_changes')"),
    ),
    check("document_version_revision_check", sql.raw("revision > 0")),
    uniqueIndex("document_version_item_number_uq").on(table.itemId, table.number),
  ],
);
export const documentFileGrant = pgTable(
  "document_file_grant",
  {
    id: text("id").primaryKey(),
    versionId: text("version_id").notNull(),
    subject: text("subject").notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    revokedAt: bigint("revoked_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("document_file_grant_expires_check", sql.raw("expires_at >= 0")),
    check("document_file_grant_revision_check", sql.raw("revision > 0")),
  ],
);

export const quote = pgTable(
  "quote",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id").notNull(),
    currency: text("currency").notNull(),
    status: text("status")
      .$type<"draft" | "sent" | "accepted" | "declined">()
      .notNull()
      .default("draft"),
    currentRevisionId: text("current_revision_id"),
    createdByUserId: text("created_by_user_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  () => [
    check("quote_status_check", sql.raw("status in ('draft', 'sent', 'accepted', 'declined')")),
    check("quote_revision_check", sql.raw("revision > 0")),
  ],
);
export const quoteRevision = pgTable(
  "quote_revision",
  {
    id: text("id").primaryKey(),
    quoteId: text("quote_id").notNull(),
    number: integer("number").notNull(),
    lines: jsonb("lines").$type<Record<string, unknown>[]>().notNull(),
    currency: text("currency").notNull(),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    validUntil: bigint("valid_until", { mode: "number" }).notNull(),
    terms: text("terms").notNull(),
    state: text("state")
      .$type<"draft" | "sent" | "superseded" | "accepted" | "declined">()
      .notNull()
      .default("draft"),
    contentDigest: text("content_digest").notNull(),
    sentAt: bigint("sent_at", { mode: "number" }),
    approvalTokenHash: text("approval_token_hash"),
    templateId: text("template_id"),
    templateSnapshot: jsonb("template_snapshot").$type<Record<string, unknown>>(),
    approvalRequirement: text("approval_requirement")
      .$type<"none" | "document_evidence" | "signed_document_evidence">()
      .notNull()
      .default("none"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    check("quote_revision_number_check", sql.raw("number > 0")),
    check("quote_revision_total_check", sql.raw("total_minor >= 0")),
    check("quote_revision_valid_until_check", sql.raw("valid_until >= 0")),
    check(
      "quote_revision_state_check",
      sql.raw("state in ('draft', 'sent', 'superseded', 'accepted', 'declined')"),
    ),
    check("quote_revision_revision_check", sql.raw("revision > 0")),
    check(
      "quote_revision_approval_requirement_check",
      sql.raw("approval_requirement in ('none', 'document_evidence', 'signed_document_evidence')"),
    ),
    uniqueIndex("quote_revision_quote_number_uq").on(table.quoteId, table.number),
  ],
);
export const quoteTemplate = pgTable(
  "quote_template",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    title: text("title").notNull(),
    intro: text("intro").notNull().default(""),
    footer: text("footer").notNull().default(""),
    defaultTerms: text("default_terms").notNull(),
    validityDays: integer("validity_days").notNull(),
    approvalRequirement: text("approval_requirement")
      .$type<"none" | "document_evidence" | "signed_document_evidence">()
      .notNull()
      .default("none"),
    version: integer("version").notNull().default(1),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    check("quote_template_validity_check", sql.raw("validity_days between 1 and 365")),
    check("quote_template_version_check", sql.raw("version > 0")),
    check(
      "quote_template_approval_check",
      sql.raw("approval_requirement in ('none', 'document_evidence', 'signed_document_evidence')"),
    ),
    uniqueIndex("quote_template_name_uq").on(table.name),
  ],
);
export const quotePdf = pgTable(
  "quote_pdf",
  {
    id: text("id").primaryKey(),
    revisionId: text("revision_id").notNull(),
    revisionDigest: text("revision_digest").notNull(),
    templateVersion: integer("template_version"),
    approvalRequirement: text("approval_requirement")
      .$type<"none" | "document_evidence" | "signed_document_evidence">()
      .notNull(),
    blobKey: text("blob_key").notNull(),
    digest: text("digest").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    generatedByKey: text("generated_by_key").notNull(),
    generatedAt: bigint("generated_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    check("quote_pdf_size_check", sql.raw("size >= 0")),
    check(
      "quote_pdf_template_version_check",
      sql.raw("template_version is null or template_version > 0"),
    ),
    check(
      "quote_pdf_approval_check",
      sql.raw("approval_requirement in ('none', 'document_evidence', 'signed_document_evidence')"),
    ),
    uniqueIndex("quote_pdf_revision_uq").on(table.revisionId),
  ],
);
export const quoteDecision = pgTable(
  "quote_decision",
  {
    revisionId: text("revision_id").primaryKey(),
    quoteId: text("quote_id").notNull(),
    actorKey: text("actor_key").notNull(),
    outcome: text("outcome").$type<"accepted" | "declined">().notNull(),
    evidenceId: text("evidence_id"),
    revisionDigest: text("revision_digest").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
  },
  () => [check("quote_decision_outcome_check", sql.raw("outcome in ('accepted', 'declined')"))],
);

export const serviceOrder = pgTable(
  "service_order",
  {
    id: text("id").primaryKey(),
    sourceKey: text("source_key").notNull(),
    contactId: text("contact_id").notNull(),
    assignedUserId: text("assigned_user_id").notNull(),
    agreement: jsonb("agreement").$type<Record<string, unknown>>().notNull(),
    state: text("state")
      .$type<"planned" | "active" | "waiting" | "completed" | "cancelled">()
      .notNull()
      .default("planned"),
    checklistId: text("checklist_id"),
    version: integer("version").notNull().default(1),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    check(
      "service_order_state_check",
      sql.raw("state in ('planned', 'active', 'waiting', 'completed', 'cancelled')"),
    ),
    check("service_order_version_check", sql.raw("version > 0")),
    uniqueIndex("service_order_source_key_uq").on(table.sourceKey),
  ],
);
export const serviceOrderMilestone = pgTable(
  "service_order_milestone",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull(),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    dueAt: bigint("due_at", { mode: "number" }),
    customerVisible: boolean("customer_visible").notNull().default(true),
    required: boolean("required").notNull().default(true),
    completedAt: bigint("completed_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  },
  (table) => [
    check("service_order_milestone_position_check", sql.raw("position >= 0")),
    uniqueIndex("service_order_milestone_order_position_uq").on(table.orderId, table.position),
  ],
);
export const orderProgressFact = pgTable(
  "order_progress_fact",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull(),
    seq: integer("seq").notNull(),
    summary: text("summary").notNull(),
    public: boolean("public").notNull().default(false),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    check("order_progress_fact_seq_check", sql.raw("seq > 0")),
    uniqueIndex("order_progress_fact_order_seq_uq").on(table.orderId, table.seq),
  ],
);
export const orderHistory = pgTable(
  "order_history",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull(),
    seq: integer("seq").notNull(),
    kind: text("kind")
      .$type<"created" | "transitioned" | "reopened" | "milestone_completed" | "progress_added">()
      .notNull(),
    fromState: text("from_state"),
    toState: text("to_state"),
    reason: text("reason").notNull().default(""),
    actorUserId: text("actor_user_id").notNull(),
    change: jsonb("change").$type<Record<string, unknown>>().notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
  },
  (table) => [
    check("order_history_seq_check", sql.raw("seq > 0")),
    uniqueIndex("order_history_order_seq_uq").on(table.orderId, table.seq),
  ],
);

export const payment = pgTable(
  "payment",
  {
    id: text("id").primaryKey(),
    sourceKey: text("source_key").notNull(),
    purpose: text("purpose").notNull(),
    pricingVersion: text("pricing_version").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    state: text("state")
      .$type<
        | "pending"
        | "requires_action"
        | "settled"
        | "partially_refunded"
        | "refunded"
        | "failed"
        | "unknown"
        | "disputed"
        | "late"
      >()
      .notNull()
      .default("pending"),
    checkoutTokenHash: text("checkout_token_hash").notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    reconciliationReason: text("reconciliation_reason"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    version: integer("version").notNull().default(1),
  },
  (table) => [
    check("payment_amount_check", sql.raw("amount_minor > 0")),
    check(
      "payment_state_check",
      sql.raw(
        "state in ('pending', 'requires_action', 'settled', 'partially_refunded', 'refunded', 'failed', 'unknown', 'disputed', 'late')",
      ),
    ),
    check("payment_version_check", sql.raw("version > 0")),
    uniqueIndex("payment_source_key_uq").on(table.sourceKey),
    uniqueIndex("payment_checkout_token_uq").on(table.checkoutTokenHash),
  ],
);
export const paymentAttemptRef = pgTable(
  "payment_attempt_ref",
  {
    id: text("id").primaryKey(),
    paymentId: text("payment_id").notNull(),
    connectionId: text("connection_id").notNull(),
    key: text("key").notNull(),
    providerRef: text("provider_ref"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("payment_attempt_ref_key_uq").on(table.key),
    uniqueIndex("payment_attempt_ref_provider_uq").on(table.connectionId, table.providerRef),
  ],
);
export const paymentMovement = pgTable(
  "payment_movement",
  {
    id: text("id").primaryKey(),
    paymentId: text("payment_id").notNull(),
    externalKey: text("external_key").notNull(),
    kind: text("kind").$type<"charge" | "refund">().notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    postedAt: bigint("posted_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [uniqueIndex("payment_movement_external_key_uq").on(table.externalKey)],
);
export const paymentRefund = pgTable(
  "payment_refund",
  {
    id: text("id").primaryKey(),
    paymentId: text("payment_id").notNull(),
    requestKey: text("request_key").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    state: text("state")
      .$type<"pending" | "succeeded" | "failed" | "cancelled">()
      .notNull()
      .default("pending"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [uniqueIndex("payment_refund_request_uq").on(table.paymentId, table.requestKey)],
);

export const billingSeries = pgTable("billing_series", {
  name: text("name").primaryKey(),
  nextNumber: integer("next_number").notNull().default(1),
});
export const invoice = pgTable(
  "invoice",
  {
    id: text("id").primaryKey(),
    sourceKey: text("source_key").notNull(),
    number: text("number"),
    contactId: text("contact_id").notNull(),
    currency: text("currency").notNull(),
    lines: jsonb("lines").$type<Record<string, unknown>[]>().notNull(),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    dueDate: text("due_date").notNull(),
    state: text("state")
      .$type<"draft" | "issued" | "partial" | "paid" | "credited" | "void">()
      .notNull()
      .default("draft"),
    sellerSnapshot: jsonb("seller_snapshot").$type<Record<string, unknown>>(),
    recipientSnapshot: jsonb("recipient_snapshot").$type<Record<string, unknown>>(),
    issuedAt: bigint("issued_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("invoice_source_key_uq").on(table.sourceKey),
    uniqueIndex("invoice_number_uq").on(table.number),
  ],
);
export const invoiceApplication = pgTable(
  "invoice_application",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id").notNull(),
    movementId: text("movement_id").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("invoice_application_invoice_movement_uq").on(table.invoiceId, table.movementId),
  ],
);
export const billingReceipt = pgTable(
  "billing_receipt",
  {
    id: text("id").primaryKey(),
    movementId: text("movement_id").notNull(),
    invoiceId: text("invoice_id").notNull(),
    number: text("number").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("billing_receipt_movement_uq").on(table.movementId),
    uniqueIndex("billing_receipt_number_uq").on(table.number),
  ],
);
export const invoiceCredit = pgTable(
  "invoice_credit",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id").notNull(),
    number: text("number").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    reason: text("reason").notNull(),
    kind: text("kind").$type<"credit" | "credit_note">().notNull().default("credit"),
    paymentRefundId: text("payment_refund_id"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [uniqueIndex("invoice_credit_number_uq").on(table.number)],
);

export const giftCard = pgTable(
  "gift_card",
  {
    id: text("id").primaryKey(),
    lookupDigest: text("lookup_digest").notNull(),
    suffix: text("suffix").notNull(),
    currency: text("currency").notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }),
    state: text("state")
      .$type<"active" | "empty" | "expired" | "revoked">()
      .notNull()
      .default("active"),
    sourceKey: text("source_key").notNull(),
    fundingKind: text("funding_kind").$type<"verified_movement" | "adjustment">().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("gift_card_lookup_digest_uq").on(table.lookupDigest),
    uniqueIndex("gift_card_source_key_uq").on(table.sourceKey),
  ],
);
export const giftCardEntry = pgTable(
  "gift_card_entry",
  {
    id: text("id").primaryKey(),
    cardId: text("card_id").notNull(),
    delta: bigint("delta", { mode: "number" }).notNull(),
    reference: text("reference").notNull(),
    kind: text("kind").$type<"credit" | "debit" | "reversal">().notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [uniqueIndex("gift_card_entry_card_reference_uq").on(table.cardId, table.reference)],
);
export const giftCardHold = pgTable(
  "gift_card_hold",
  {
    id: text("id").primaryKey(),
    cardId: text("card_id").notNull(),
    orderKey: text("order_key").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    state: text("state")
      .$type<"active" | "captured" | "released" | "expired">()
      .notNull()
      .default("active"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("gift_card_hold_card_order_uq").on(table.cardId, table.orderKey),
    index("gift_card_hold_card_state_idx").on(table.cardId, table.state),
  ],
);

export const loyaltyAccount = pgTable("loyalty_account", {
  contactId: text("contact_id").primaryKey(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});
export const loyaltyProgram = pgTable(
  "loyalty_program",
  {
    id: text("id").primaryKey(),
    version: integer("version").notNull(),
    earnRules: jsonb("earn_rules").$type<Record<string, unknown>>().notNull(),
    expiry: jsonb("expiry").$type<Record<string, unknown>>().notNull(),
    active: boolean("active").notNull().default(false),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [uniqueIndex("loyalty_program_version_uq").on(table.version)],
);
export const loyaltyReward = pgTable(
  "loyalty_reward",
  {
    id: text("id").primaryKey(),
    programId: text("program_id").notNull(),
    cost: bigint("cost", { mode: "number" }).notNull(),
    benefit: jsonb("benefit").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [index("loyalty_reward_program_idx").on(table.programId)],
);
export const loyaltyPoints = pgTable(
  "loyalty_points",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id").notNull(),
    programId: text("program_id").notNull(),
    change: bigint("change", { mode: "number" }).notNull(),
    kind: text("kind").$type<"earn" | "redeem" | "reverse" | "adjust">().notNull(),
    sourceKey: text("source_key").notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }),
    reversesId: text("reverses_id"),
    rewardId: text("reward_id"),
    reason: text("reason"),
    at: bigint("at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("loyalty_points_source_key_uq").on(table.sourceKey),
    index("loyalty_points_contact_idx").on(table.contactId),
    index("loyalty_points_program_idx").on(table.programId),
  ],
);
export const loyaltyPointsConsumption = pgTable(
  "loyalty_points_consumption",
  {
    id: text("id").primaryKey(),
    redeemEntryId: text("redeem_entry_id").notNull(),
    earnEntryId: text("earn_entry_id").notNull(),
    points: bigint("points", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("loyalty_points_consumption_pair_uq").on(table.redeemEntryId, table.earnEntryId),
    index("loyalty_points_consumption_earn_idx").on(table.earnEntryId),
  ],
);

export const referralProgramRule = pgTable("referral_program_rule", {
  programId: text("program_id").primaryKey(),
  referrerPoints: integer("referrer_points").notNull(),
  referredPoints: integer("referred_points").notNull(),
  holdSeconds: integer("hold_seconds").notNull(),
  newCustomerOnly: boolean("new_customer_only").notNull().default(true),
  expiresDays: integer("expires_days").notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
  revision: integer("revision").notNull().default(1),
});
export const referralInvite = pgTable(
  "referral_invite",
  {
    id: text("id").primaryKey(),
    referrerContactId: text("referrer_contact_id").notNull(),
    programId: text("program_id").notNull(),
    linkId: text("link_id").notNull(),
    until: bigint("until", { mode: "number" }).notNull(),
    rule: jsonb("rule").$type<Record<string, unknown>>().notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("referral_invite_link_uq").on(table.linkId),
    index("referral_invite_referrer_idx").on(table.referrerContactId),
  ],
);
export const referralAttribution = pgTable(
  "referral_attribution",
  {
    id: text("id").primaryKey(),
    inviteId: text("invite_id").notNull(),
    referrerContactId: text("referrer_contact_id").notNull(),
    referredContactId: text("referred_contact_id").notNull(),
    campaignKey: text("campaign_key").notNull(),
    state: text("state").$type<"qualified" | "rejected" | "reversed">().notNull(),
    conflictReason: text("conflict_reason"),
    qualifyingKind: text("qualifying_kind").$type<"order" | "payment">().notNull(),
    qualifyingId: text("qualifying_id").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("referral_attribution_referred_campaign_uq").on(
      table.referredContactId,
      table.campaignKey,
    ),
    index("referral_attribution_invite_idx").on(table.inviteId),
    index("referral_attribution_referrer_idx").on(table.referrerContactId),
  ],
);
export const referralReward = pgTable(
  "referral_reward",
  {
    id: text("id").primaryKey(),
    attributionId: text("attribution_id").notNull(),
    side: text("side").$type<"referrer" | "referred">().notNull(),
    points: integer("points").notNull(),
    state: text("state").$type<"held" | "granted" | "reversed">().notNull(),
    pointsEntryId: text("points_entry_id"),
    releaseAt: bigint("release_at", { mode: "number" }),
    grantedAt: bigint("granted_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("referral_reward_attribution_side_uq").on(table.attributionId, table.side),
    index("referral_reward_state_idx").on(table.state),
  ],
);

export const membershipPlanVersion = pgTable(
  "membership_plan_version",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull(),
    version: integer("version").notNull(),
    services: jsonb("services").$type<string[]>().notNull(),
    units: integer("units").notNull(),
    period: jsonb("period").$type<Record<string, unknown>>().notNull(),
    priceMinor: bigint("price_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [uniqueIndex("membership_plan_key_version_uq").on(table.key, table.version)],
);
export const membership = pgTable(
  "membership",
  {
    id: text("id").primaryKey(),
    contactId: text("contact_id").notNull(),
    planVersionId: text("plan_version_id").notNull(),
    providerRef: text("provider_ref"),
    state: text("state").$type<"active" | "expired" | "cancelled">().notNull().default("active"),
    paidUntil: bigint("paid_until", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("membership_contact_plan_uq").on(table.contactId, table.planVersionId),
    index("membership_contact_idx").on(table.contactId),
  ],
);
export const membershipPeriod = pgTable(
  "membership_period",
  {
    id: text("id").primaryKey(),
    membershipId: text("membership_id").notNull(),
    sourceKey: text("source_key").notNull(),
    starts: bigint("starts", { mode: "number" }).notNull(),
    ends: bigint("ends", { mode: "number" }).notNull(),
    granted: integer("granted").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("membership_period_source_key_uq").on(table.sourceKey),
    uniqueIndex("membership_period_start_uq").on(table.membershipId, table.starts),
    index("membership_period_membership_idx").on(table.membershipId),
  ],
);
export const membershipUsage = pgTable(
  "membership_usage",
  {
    id: text("id").primaryKey(),
    periodId: text("period_id").notNull(),
    bookingId: text("booking_id").notNull(),
    units: integer("units").notNull(),
    state: text("state")
      .$type<"reserved" | "consumed" | "released">()
      .notNull()
      .default("reserved"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("membership_usage_booking_uq").on(table.bookingId),
    uniqueIndex("membership_usage_period_booking_uq").on(table.periodId, table.bookingId),
    index("membership_usage_period_idx").on(table.periodId),
  ],
);

export const orderAssignment = pgTable(
  "order_assignment",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull(),
    fromUserId: text("from_user_id").notNull(),
    toUserId: text("to_user_id").notNull(),
    reason: text("reason").notNull(),
    actorUserId: text("actor_user_id").notNull(),
    at: bigint("at", { mode: "number" }).notNull(),
  },
  (table) => [index("order_assignment_order_idx").on(table.orderId)],
);
export const orderFollowUp = pgTable(
  "order_follow_up",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").notNull(),
    sourceKey: text("source_key").notNull(),
    title: text("title").notNull(),
    assigneeUserId: text("assignee_user_id").notNull(),
    dueAt: bigint("due_at", { mode: "number" }),
    priority: integer("priority").notNull().default(3),
    state: text("state").$type<"open" | "done" | "cancelled">().notNull().default("open"),
    taskId: text("task_id"),
    reason: text("reason"),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("order_follow_up_source_key_uq").on(table.sourceKey),
    index("order_follow_up_order_state_idx").on(table.orderId, table.state),
  ],
);

export const paymentProviderEvent = pgTable(
  "payment_provider_event",
  {
    id: text("id").primaryKey(),
    paymentId: text("payment_id").notNull(),
    providerId: text("provider_id").notNull(),
    type: text("type")
      .$type<"payment.settled" | "refund.succeeded" | "dispute.opened" | "dispute.resolved">()
      .notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    state: text("state").$type<"deferred" | "applied" | "failed">().notNull().default("deferred"),
    receivedAt: bigint("received_at", { mode: "number" }).notNull(),
    appliedAt: bigint("applied_at", { mode: "number" }),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("payment_provider_event_provider_uq").on(table.providerId),
    index("payment_provider_event_payment_state_idx").on(table.paymentId, table.state),
  ],
);
export const paymentDispute = pgTable(
  "payment_dispute",
  {
    id: text("id").primaryKey(),
    paymentId: text("payment_id").notNull(),
    providerDisputeId: text("provider_dispute_id").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    state: text("state").$type<"opened" | "won" | "lost">().notNull().default("opened"),
    reason: text("reason"),
    openedAt: bigint("opened_at", { mode: "number" }).notNull(),
    resolvedAt: bigint("resolved_at", { mode: "number" }),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("payment_dispute_provider_uq").on(table.paymentId, table.providerDisputeId),
    index("payment_dispute_payment_state_idx").on(table.paymentId, table.state),
  ],
);

export const billingRefund = pgTable(
  "billing_refund",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id").notNull(),
    applicationId: text("application_id").notNull(),
    refundId: text("refund_id").notNull(),
    movementId: text("movement_id").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    currency: text("currency").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("billing_refund_refund_application_uq").on(table.refundId, table.applicationId),
    index("billing_refund_invoice_idx").on(table.invoiceId),
    index("billing_refund_application_idx").on(table.applicationId),
  ],
);
export const invoiceAdjustment = pgTable(
  "invoice_adjustment",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id").notNull(),
    sourceKey: text("source_key").notNull(),
    number: text("number").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    reason: text("reason").notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("invoice_adjustment_source_key_uq").on(table.sourceKey),
    uniqueIndex("invoice_adjustment_number_uq").on(table.number),
    index("invoice_adjustment_invoice_idx").on(table.invoiceId),
  ],
);
export const invoiceReminder = pgTable(
  "invoice_reminder",
  {
    id: text("id").primaryKey(),
    invoiceId: text("invoice_id").notNull(),
    sourceKey: text("source_key").notNull(),
    scheduledFor: bigint("scheduled_for", { mode: "number" }).notNull(),
    state: text("state").$type<"scheduled" | "sent" | "cancelled">().notNull().default("scheduled"),
    note: text("note"),
    sentAt: bigint("sent_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("invoice_reminder_source_key_uq").on(table.sourceKey),
    index("invoice_reminder_invoice_state_idx").on(table.invoiceId, table.state),
  ],
);

export const documentReminder = pgTable(
  "document_reminder",
  {
    id: text("id").primaryKey(),
    checklistId: text("checklist_id").notNull(),
    sourceKey: text("source_key").notNull(),
    scheduledFor: bigint("scheduled_for", { mode: "number" }).notNull(),
    state: text("state").$type<"scheduled" | "sent" | "cancelled">().notNull().default("scheduled"),
    note: text("note"),
    sentAt: bigint("sent_at", { mode: "number" }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
    revision: integer("revision").notNull().default(1),
  },
  (table) => [
    uniqueIndex("document_reminder_source_key_uq").on(table.sourceKey),
    index("document_reminder_checklist_state_idx").on(table.checklistId, table.state),
  ],
);

export const documentSignature = pgTable(
  "document_signature",
  {
    id: text("id").primaryKey(),
    versionId: text("version_id").notNull(),
    signerSubject: text("signer_subject").notNull(),
    signerUserId: text("signer_user_id").notNull(),
    digest: text("digest").notNull(),
    statement: text("statement").notNull(),
    evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull(),
    signedAt: bigint("signed_at", { mode: "number" }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("document_signature_version_signer_uq").on(table.versionId, table.signerSubject),
    index("document_signature_version_idx").on(table.versionId),
  ],
);

export const postgresSchema = {
  installation,
  schemaJournal,
  audit,
  outbox,
  job,
  jobAttempt,
  jobSchedule,
  probe,
  policyRole,
  policyRule,
  policyGrant,
  policyHead,
  authUser,
  authSession,
  authAccount,
  authVerification,
  installClaim,
  loginRecord,
  moduleManifest,
  moduleActivation,
  moduleTransition,
  privacyPolicy,
  consent,
  preference,
  dataRequest,
  privacyFieldMask,
  serviceIdentity,
  privacyExport,
  privacyHold,
  privacyRetentionRule,
  privacyErasureEvent,
  incident,
  notice,
  noticePreference,
  authTwoFactor,
  mfaUsedCode,
  scopeRecord,
  apiCredential,
  outboundSubscription,
  outboundSubscriptionSecret,
  loginThrottle,
  timingSpan,
  business,
  location,
  department,
  businessHours,
  businessException,
  folder,
  asset,
  upload,
  blob,
  assetVersion,
  variant,
  assetUsage,
  assetBatch,
  assetBatchItem,
  cmsCollection,
  cmsSchema,
  cmsEntry,
  cmsEntryRevision,
  cmsFieldBinding,
  cmsUniqueValue,
  cmsRelation,
  cmsPublication,
  cmsPublicationBinding,
  cmsSchemaMigration,
  design,
  designRevision,
  designBinding,
  designSharedSection,
  menu,
  menuRevision,
  menuTarget,
  sitePage,
  siteLive,
  siteRelease,
  siteRoute,
  siteDependency,
  catalogCategory,
  catalogService,
  catalogOffering,
  catalogOfferingHistory,
  catalogPackageLine,
  catalogExtra,
  helpArticle,
  helpWalkthrough,
  helpProgress,
  documentChecklist,
  documentItem,
  documentVersion,
  documentFileGrant,
  documentReminder,
  documentSignature,
  quote,
  quoteRevision,
  quoteTemplate,
  quotePdf,
  quoteDecision,
  serviceOrder,
  serviceOrderMilestone,
  orderProgressFact,
  orderHistory,
  orderAssignment,
  orderFollowUp,
  payment,
  paymentAttemptRef,
  paymentMovement,
  paymentRefund,
  paymentProviderEvent,
  paymentDispute,
  billingSeries,
  invoice,
  invoiceApplication,
  billingReceipt,
  invoiceCredit,
  billingRefund,
  invoiceAdjustment,
  invoiceReminder,
  giftCard,
  giftCardEntry,
  giftCardHold,
  loyaltyAccount,
  loyaltyProgram,
  loyaltyReward,
  loyaltyPoints,
  loyaltyPointsConsumption,
  referralProgramRule,
  referralInvite,
  referralAttribution,
  referralReward,
  membershipPlanVersion,
  membership,
  membershipPeriod,
  membershipUsage,
  setup,
  setupCheck,
  preset,
  presetApplication,
  template,
  templateVersion,
  templateImportMap,
  templateImportResult,
  searchIndexState,
  crmContact,
  crmChannel,
  crmStage,
  crmLead,
  crmActivity,
  crmNote,
  crmReview,
  crmMerge,
  crmScoreRule,
  crmSegment,
  crmTag,
  crmImportRun,
  crmBulkRun,
  shortLink,
  shortLinkQr,
  shortLinkTouch,
  shortLinkUtmPreset,
  backup,
  backupObject,
  restore,
  recoveryGate,
  searchRow,
  searchMetric,
  searchZeroResult,
  seoMeta,
  seoScan,
  sitePolicy,
  siteCookieCategory,
  siteScript,
  siteLegalPage,
  siteFinding,
  siteSchedule,
  siteError,
  brandRevision,
  fontFace,
  icon,
  localeConfig,
  translationSource,
  translation,
  localPath,
  securityAlert,
  sessionWarning,
  developerClient,
  developerTraceRef,
  developerIdempotency,
  extension,
  connection,
  connectionSecret,
  inbound,
  delivery,
};
