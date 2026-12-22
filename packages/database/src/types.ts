import type { AuditOutcome, Clock, InstallationRecord, NewInstallation } from "@sbp/core";
import type { PolicyPort } from "@sbp/permissions";

export type DatabaseDialect = "sqlite" | "postgres";

export const JOB_STATES = ["pending", "leased", "completed", "failed", "cancelled"] as const;
export type JobState = (typeof JOB_STATES)[number];

export const PROBE_STATES = ["ok", "degraded", "failed"] as const;
export type ProbeState = (typeof PROBE_STATES)[number];

export interface JobRecord {
  readonly id: string;
  readonly kind: string;
  readonly dedupeKey: string;
  readonly dueAt: number;
  readonly priority: number;
  readonly state: JobState;
  readonly leaseUntil: number | null;
  readonly fence: number;
  readonly attempt: number;
  readonly payload: Record<string, unknown>;
  readonly trace: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface EnqueueJobInput {
  readonly kind: string;
  readonly dedupeKey: string;
  readonly dueAt: number;
  readonly priority?: number;
  readonly payload: Record<string, unknown>;
  readonly trace: string;
  readonly now: number;
}

export interface EnqueueJobResult {
  readonly job: JobRecord;
  readonly created: boolean;
}

export interface ClaimedJob {
  readonly job: JobRecord;
  readonly attemptNumber: number;
}

export interface ProbeRecord {
  readonly id: string;
  readonly key: string;
  readonly observedAt: number;
  readonly latencyMs: number;
  readonly state: ProbeState;
  readonly detailCode: string;
}

export interface RecordProbeInput {
  readonly key: string;
  readonly observedAt: number;
  readonly latencyMs: number;
  readonly state: ProbeState;
  readonly detailCode: string;
}

export interface InstallClaimRecord {
  readonly singleton: boolean;
  readonly claimedBy: string | null;
  readonly claimedAt: number | null;
  readonly pendingEmail: string | null;
  readonly pendingAt: number | null;
}

export type ReserveClaimResult = "reserved" | "claimed" | "in_progress";

export interface LoginRecordInput {
  readonly userId?: string;
  readonly method: string;
  readonly outcome: string;
  readonly at: number;
}

export interface AuditInput {
  readonly id?: string;
  readonly actorKey: string;
  readonly action: string;
  readonly targetKey: string;
  readonly outcome: AuditOutcome;
  readonly change: Record<string, unknown>;
  readonly trace: string;
  readonly at: number;
}

export interface AuditRecord extends Omit<AuditInput, "id"> {
  readonly id: string;
}

export interface AuditQueryInput {
  readonly target?: string;
  readonly actor?: string;
  readonly action?: string;
  readonly outcome?: AuditOutcome;
  readonly trace?: string;
  readonly from?: number;
  readonly to?: number;
  readonly limit: number;
  readonly cursor?: { readonly at: number; readonly id: string };
}

export interface AuditQueryResult {
  readonly items: readonly AuditRecord[];
  readonly next: { readonly at: number; readonly id: string } | null;
}

export interface OutboxInput {
  readonly id?: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly streamSequence: number;
  readonly eventType: string;
  readonly eventVersion: number;
  readonly occurredAt: number;
  readonly trace: string;
  readonly payload: Record<string, unknown>;
  readonly availableAt: number;
}

export interface OutboxRecord extends Omit<OutboxInput, "id"> {
  readonly id: string;
}

export interface UnitOfWorkContext {
  readonly installations: {
    create(input: NewInstallation): Promise<InstallationRecord>;
    getSingleton(): Promise<InstallationRecord | null>;
  };
  readonly audit: {
    append(input: AuditInput): Promise<AuditRecord>;
    query(input: AuditQueryInput): Promise<AuditQueryResult>;
  };
  readonly outbox: {
    append(input: OutboxInput): Promise<OutboxRecord>;
  };
  readonly jobs: {
    enqueue(input: EnqueueJobInput): Promise<EnqueueJobResult>;
    claimNextDue(input: { now: number; leaseMs: number }): Promise<ClaimedJob | null>;
    lockLeased(input: { jobId: string; fence: number; now: number }): Promise<JobRecord | null>;
    complete(input: { jobId: string; fence: number; now: number }): Promise<boolean>;
    fail(input: { jobId: string; fence: number; now: number; retryAt?: number }): Promise<boolean>;
  };
  readonly attempts: {
    finish(input: { jobId: string; number: number; now: number; result: string }): Promise<void>;
  };
  readonly probes: {
    record(input: RecordProbeInput): Promise<ProbeRecord>;
  };
  readonly installClaims: {
    get(): Promise<InstallClaimRecord | null>;
    reservePending(input: { email: string; now: number }): Promise<ReserveClaimResult>;
    releasePending(input: { email: string }): Promise<void>;
    finalize(input: { email: string; userId: string; at: number }): Promise<boolean>;
  };
  readonly loginRecords: {
    append(input: LoginRecordInput): Promise<void>;
  };
  readonly policy: PolicyPort;
}

export interface MigrationDefinition {
  readonly id: string;
  readonly ordinal: number;
  readonly checksum: string;
  readonly sql: string;
  readonly appMin: string;
  readonly appMax: string;
}

export interface MigrationOptions {
  readonly migrations?: readonly MigrationDefinition[];
  readonly clock?: Clock;
}

export interface MigrationResult {
  readonly dialect: DatabaseDialect;
  readonly applied: readonly string[];
  readonly alreadyApplied: readonly string[];
  readonly checksumVerified: number;
  readonly schemaLevel: number;
}

export interface DatabaseHandle {
  readonly dialect: DatabaseDialect;
  readonly databaseIdentity: string;
  migrate(options?: MigrationOptions): Promise<MigrationResult>;
  transaction<T>(work: (context: UnitOfWorkContext) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
