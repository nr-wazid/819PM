import type { AuditOutcome, Clock, InstallationRecord, NewInstallation } from "@sbp/core";

export type DatabaseDialect = "sqlite" | "postgres";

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
  };
  readonly outbox: {
    append(input: OutboxInput): Promise<OutboxRecord>;
  };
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
