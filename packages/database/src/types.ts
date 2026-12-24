import type {
  AuditOutcome,
  Clock,
  ExceptionHours,
  InstallationRecord,
  NewInstallation,
  ScheduleCatchUpPolicy,
  ScheduleRule,
  WeekDayHours,
} from "@sbp/core";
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
  readonly timeoutMs: number | null;
  readonly concurrencyKey: string | null;
  readonly concurrencyLimit: number | null;
  readonly moduleKey: string | null;
  readonly moduleGeneration: number | null;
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
  readonly timeoutMs?: number | null;
  readonly concurrencyKey?: string | null;
  readonly concurrencyLimit?: number | null;
  readonly requiredModule?: string | null;
}

export type JobCancelOutcome =
  | { readonly status: "ok"; readonly jobId: string; readonly previousState: JobState }
  | { readonly status: "not_found" | "not_cancellable" | "stale_attempt" };

export interface JobAttemptRecord {
  readonly number: number;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly result: string;
}

export interface JobWithAttempts extends JobRecord {
  readonly attempts: readonly JobAttemptRecord[];
}

export type JobRetryOutcome =
  | { readonly status: "ok"; readonly jobId: string; readonly state: "pending" }
  | { readonly status: "not_found" }
  | { readonly status: "not_retryable" }
  | { readonly status: "stale_attempt" };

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

export interface IncidentRecord {
  readonly key: string;
  readonly opened: number;
  readonly restored: number | null;
  readonly worst: "degraded" | "failed";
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

export type ModuleState = "inactive" | "active" | "failed";

export interface ModuleRequirement {
  readonly key: string;
  readonly version: string;
}

export interface ModuleManifestRecord {
  readonly key: string;
  readonly version: string;
  readonly requires: readonly ModuleRequirement[];
  readonly provides: Readonly<Record<string, unknown>>;
  readonly configSchema: Readonly<Record<string, unknown>>;
  readonly source: "builtin" | "third-party";
  readonly extensionKey: string | null;
}

export interface ModuleActivationRecord {
  readonly key: string;
  readonly state: ModuleState;
  readonly config: Readonly<Record<string, unknown>>;
  readonly generation: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface ModuleRecord extends ModuleManifestRecord {
  activation: ModuleActivationRecord;
}

export interface ModuleChangedRecord {
  readonly key: string;
  readonly state: ModuleState;
  readonly generation: number;
  readonly changed: boolean;
}

export interface SitePublishedActionRecord {
  readonly action: string;
  readonly nodeId: string | null;
  readonly pageKey: string;
  readonly locale: string;
  readonly path: string;
  readonly releaseId: string;
}

export interface ModuleLiveActionBlocker extends SitePublishedActionRecord {}

export interface ModuleTransitionInput {
  readonly key: string;
  readonly target: "active" | "inactive";
  readonly expectedGeneration: number;
  readonly at: number;
  readonly livePublishedActions?: readonly SitePublishedActionRecord[];
  readonly validateModule?: (manifest: ModuleManifestRecord) => Promise<
    | { readonly ok: true }
    | {
        readonly ok: false;
        readonly code: string;
        readonly message: string;
        readonly issues?: readonly Record<string, unknown>[];
      }
  >;
}

export type ModuleTransitionOutcome =
  | {
      readonly status: "ok";
      readonly key: string;
      readonly state: ModuleState;
      readonly generation: number;
      readonly changed: readonly ModuleChangedRecord[];
      readonly registeredRoutes: readonly string[];
    }
  | { readonly status: "not_found" }
  | { readonly status: "stale_generation" }
  | { readonly status: "core_module" }
  | { readonly status: "dependency_missing"; readonly dependency: string }
  | {
      readonly status: "dependency_version";
      readonly dependency: string;
      readonly requiredVersion: string;
      readonly actualVersion: string;
    }
  | { readonly status: "dependency_cycle"; readonly path: string }
  | { readonly status: "dependants_active"; readonly blockers: readonly string[] }
  | { readonly status: "live_actions"; readonly actions: readonly ModuleLiveActionBlocker[] }
  | {
      readonly status: "validation_failed";
      readonly code: string;
      readonly message: string;
      readonly issues: readonly Record<string, unknown>[];
    }
  | { readonly status: "route_conflict"; readonly route: string; readonly module: string }
  | { readonly status: "invalid_transition"; readonly message: string };

export interface ModuleFailureRecord {
  readonly key: string;
  readonly at: number;
  readonly detail: Record<string, unknown>;
}

export type BackupKind = "disaster";
export type BackupState = "preparing" | "captured" | "verified" | "failed";

export interface BackupRecord {
  readonly id: string;
  readonly snapshotKey: string;
  readonly kind: BackupKind;
  readonly destinationRef: string;
  readonly schemaVersion: string;
  readonly cutoffAt: number;
  readonly state: BackupState;
  readonly manifestRef: string;
  readonly recoveryKeyRef: string;
  readonly databaseDigest: string | null;
  readonly databaseBytes: number | null;
  readonly verifiedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface BackupObjectRecord {
  readonly id: string;
  readonly backupId: string;
  readonly blobKey: string;
  readonly digest: string;
  readonly size: number;
  readonly fileRef: string;
  readonly createdAt: number;
}

export type RestoreState = "verifying" | "verified" | "cutover" | "failed";

export type BackupCopyState = "stored" | "verified" | "pruned";
export interface BackupCopyRecord {
  readonly id: string;
  readonly backupId: string;
  readonly destinationRef: string;
  readonly storageKey: string;
  readonly keyRef: string;
  readonly nonce: string;
  readonly plaintextDigest: string;
  readonly plaintextBytes: number;
  readonly ciphertextDigest: string;
  readonly ciphertextBytes: number;
  readonly archiveVersion: number;
  readonly state: BackupCopyState;
  readonly verifiedAt: number | null;
  readonly prunedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface BackupCopyPolicyRecord {
  readonly enabled: boolean;
  readonly intervalMinutes: number;
  readonly keep: number;
  readonly scheduleId: string | null;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface RestoreRecord {
  readonly id: string;
  readonly backupId: string;
  readonly targetRef: string;
  readonly targetStorageBucket: string;
  readonly state: RestoreState;
  readonly report: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly verifiedAt: number | null;
  readonly cutoverAt: number | null;
  readonly revision: number;
}

export interface RecoveryGateRecord {
  readonly isolated: boolean;
  readonly restoreId: string | null;
  readonly backupId: string | null;
  readonly reason: string;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface SnapshotBlobRecord {
  readonly blobKey: string;
  readonly digest: string;
  readonly size: number;
  readonly contentType: string;
}

export interface SnapshotInspection {
  readonly schemaJournal: readonly { readonly migrationId: string; readonly checksum: string }[];
  readonly counts: Readonly<Record<string, number>>;
  readonly configVersions: Readonly<Record<string, unknown>>;
}

export type ExperimentKind = "page" | "headline" | "form" | "offer";
export type ExperimentState = "draft" | "running" | "ended";
export type ExperimentGoal =
  "form_submission" | "booking_confirmed" | "offer_redeemed" | "funnel_completed";
export interface ExperimentWeightRecord {
  readonly key: string;
  readonly weightBps: number;
}
export interface ExperimentRecord {
  readonly id: string;
  readonly name: string;
  readonly target: string;
  readonly kind: ExperimentKind;
  readonly exclusionGroup: string;
  readonly variants: Record<string, unknown>[];
  readonly controlKey: string;
  readonly weights: ExperimentWeightRecord[] | null;
  readonly goal: ExperimentGoal | null;
  readonly state: ExperimentState;
  readonly startAt: number | null;
  readonly endAt: number | null;
  readonly conversionWindowMs: number | null;
  readonly outcome: Record<string, unknown> | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface ExperimentAssignmentRecord {
  readonly id: string;
  readonly experimentId: string;
  readonly exclusionGroup: string;
  readonly subjectKey: string;
  readonly variantKey: string;
  readonly exposedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface ExperimentConversionRecord {
  readonly id: string;
  readonly assignmentId: string;
  readonly experimentId: string;
  readonly goal: ExperimentGoal;
  readonly factKey: string;
  readonly occurredAt: number;
  readonly createdAt: number;
}

export type FunnelJourneyState = "active" | "completed" | "abandoned";
export interface FunnelVersionRecord {
  readonly id: string;
  readonly key: string;
  readonly version: number;
  readonly steps: Record<string, unknown>[];
  readonly goal: string;
  readonly inactivityMin: number;
  readonly createdAt: number;
}
export interface FunnelJourneyRecord {
  readonly id: string;
  readonly versionId: string;
  readonly correlation: string;
  readonly state: FunnelJourneyState;
  readonly lastAt: number;
  readonly completedAt: number | null;
  readonly abandonedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface FunnelStepFactRecord {
  readonly id: string;
  readonly journeyId: string;
  readonly stepKey: string;
  readonly sourceKey: string;
  readonly kind: string;
  readonly entityId: string;
  readonly occurredAt: number;
  readonly createdAt: number;
}

export type OfferKind = "percent" | "fixed";
export type OfferRedemptionState = "reserved" | "consumed" | "released" | "expired";
export interface OfferRecord {
  readonly id: string;
  readonly code: string;
  readonly kind: OfferKind;
  readonly amount: number;
  readonly currency: string | null;
  readonly rule: Record<string, unknown>;
  readonly starts: number;
  readonly ends: number;
  readonly totalLimit: number | null;
  readonly personLimit: number | null;
  readonly archivedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface OfferRedemptionRecord {
  readonly id: string;
  readonly offerId: string;
  readonly orderKey: string;
  readonly customerKey: string;
  readonly pricingVersion: string;
  readonly subtotal: number;
  readonly discount: number;
  readonly currency: string;
  readonly state: OfferRedemptionState;
  readonly until: number;
  readonly consumedAt: number | null;
  readonly releasedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export type EngagementPlacementKind =
  | "banner"
  | "inline"
  | "modal"
  | "fullscreen"
  | "slide_in"
  | "sidebar"
  | "floating"
  | "sticky_mobile";
export type EngagementPlacementState = "draft" | "active" | "paused" | "archived";
export interface EngagementPlacementRecord {
  readonly id: string;
  readonly name: string;
  readonly kind: EngagementPlacementKind;
  readonly slot: string;
  readonly priority: number;
  readonly groupKey: string;
  readonly state: EngagementPlacementState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type EngagementCreativeState =
  "draft" | "scheduled" | "active" | "paused" | "expired" | "archived";
export interface EngagementCreativeRecord {
  readonly id: string;
  readonly placementId: string;
  readonly designRevisionId: string | null;
  readonly name: string;
  readonly content: Record<string, unknown>;
  readonly trigger: Record<string, unknown>;
  readonly audience: Record<string, unknown>;
  readonly schedule: Record<string, unknown> | null;
  readonly caps: Record<string, unknown>;
  readonly action: Record<string, unknown>;
  readonly state: EngagementCreativeState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface EngagementExposureRecord {
  readonly id: string;
  readonly creativeId: string;
  readonly scopeKey: string;
  readonly windowKey: string;
  readonly shown: number;
  readonly lastShownAt: number | null;
  readonly dismissedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface EngagementDisplayRecord {
  readonly id: string;
  readonly creativeId: string;
  readonly idempotencyKey: string;
  readonly exposureId: string;
  readonly at: number;
}

export interface ShortLinkRecord {
  readonly id: string;
  readonly slug: string;
  readonly domain: string | null;
  readonly target: string;
  readonly utm: Record<string, string>;
  readonly expiresAt: number | null;
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface ShortLinkUtmPresetRecord {
  readonly id: string;
  readonly label: string;
  readonly utm: Record<string, string>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface ShortLinkQrRecord {
  readonly id: string;
  readonly linkId: string;
  readonly format: "svg";
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ShortLinkTouchRecord {
  readonly id: string;
  readonly linkId: string;
  readonly visitKey: string;
  readonly occurredAt: number;
  readonly sourceKey: string;
  readonly createdAt: number;
}

export type CrmContactState = "active" | "candidate" | "merged";

export interface CrmContactRecord {
  readonly id: string;
  readonly display: string;
  readonly ownerUserId: string | null;
  readonly state: CrmContactState;
  readonly mergedIntoId: string | null;
  readonly fields: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface CrmChannelRecord {
  readonly id: string;
  readonly contactId: string;
  readonly kind: "email" | "phone" | "subject";
  readonly normalized: string;
  readonly verifiedAt: number | null;
  readonly createdAt: number;
}

export interface CrmStageRecord {
  readonly id: string;
  readonly pipeline: string;
  readonly label: string;
  readonly position: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export type CrmScoreMetric = "activity_count" | "channel_count" | "source" | "activity_kind";
export type CrmScoreComparator = "gte" | "eq" | "contains";

export interface CrmScoreRuleRecord {
  readonly id: string;
  readonly label: string;
  readonly metric: CrmScoreMetric;
  readonly comparator: CrmScoreComparator;
  readonly value: string;
  readonly points: number;
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface CrmSegmentRecord {
  readonly id: string;
  readonly label: string;
  readonly rules: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface CrmTagRecord {
  readonly id: string;
  readonly contactId: string;
  readonly label: string;
  readonly normalized: string;
  readonly createdAt: number;
}

export interface CrmImportRunRecord {
  readonly id: string;
  readonly installationId: string;
  readonly actorKey: string;
  readonly idempotencyKey: string;
  readonly requestHash: string;
  readonly totalRows: number;
  readonly createdCount: number;
  readonly updatedCount: number;
  readonly candidateCount: number;
  readonly skippedCount: number;
  readonly errorCount: number;
  readonly outcomes: readonly Record<string, unknown>[];
  readonly createdAt: number;
  readonly revision: number;
}

export interface CrmBulkRunRecord {
  readonly id: string;
  readonly installationId: string;
  readonly actorKey: string;
  readonly idempotencyKey: string;
  readonly requestHash: string;
  readonly targetCount: number;
  readonly updatedCount: number;
  readonly skippedCount: number;
  readonly tagsAdded: number;
  readonly tagsRemoved: number;
  readonly fieldsChanged: number;
  readonly outcomes: readonly Record<string, unknown>[];
  readonly createdAt: number;
  readonly revision: number;
}

export interface CrmLeadRecord {
  readonly id: string;
  readonly contactId: string;
  readonly stageId: string;
  readonly source: string;
  readonly score: number;
  readonly assignedUserId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface CrmActivityRecord {
  readonly id: string;
  readonly contactId: string;
  readonly sourceKey: string;
  readonly kind: string;
  readonly at: number;
  readonly summary: Record<string, unknown>;
  readonly createdAt: number;
}

export interface CrmNoteRecord {
  readonly id: string;
  readonly contactId: string;
  readonly authorUserId: string;
  readonly visibility: "team" | "private";
  readonly body: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface CrmReviewRecord {
  readonly id: string;
  readonly kind: "duplicate_candidate" | "ambiguous_channel";
  readonly status: "open" | "resolved" | "dismissed";
  readonly candidateContactIds: readonly string[];
  readonly newContactId: string | null;
  readonly sourceKey: string | null;
  readonly detail: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly resolvedAt: number | null;
  readonly revision: number;
}

export interface CrmMergeRecord {
  readonly id: string;
  readonly canonicalContactId: string;
  readonly sourceContactId: string;
  readonly choices: Record<string, unknown>;
  readonly mapping: Record<string, unknown>;
  readonly createdAt: number;
  readonly reversedAt: number | null;
  readonly revision: number;
}

export type ConnectionState = "configured" | "connected" | "error" | "disconnected";
export interface ConnectionRecord {
  readonly id: string;
  readonly kind: string;
  readonly provider: string;
  readonly label: string;
  readonly config: Readonly<Record<string, unknown>>;
  readonly secretRef: string | null;
  readonly scopes: readonly string[];
  readonly state: ConnectionState;
  readonly capabilities: readonly string[];
  readonly checkedAt: number | null;
  readonly lastErrorCode: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface ConnectionSecretRecord {
  readonly id: string;
  readonly ciphertext: string;
  readonly iv: string;
  readonly tag: string;
  readonly createdAt: number;
}
export interface ApiCredentialRecord {
  readonly id: string;
  readonly name: string;
  readonly tokenHash: string;
  readonly keyPrefix: string;
  readonly scopes: readonly string[];
  readonly state: "active" | "revoked";
  readonly expiresAt: number | null;
  readonly createdAt: number;
  readonly rotatedAt: number | null;
  readonly revokedAt: number | null;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface OutboundSubscriptionRecord {
  readonly id: string;
  readonly connectionId: string;
  readonly url: string;
  readonly eventTypes: readonly string[];
  readonly secretRef: string | null;
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface SubscriptionSecretRecord {
  readonly id: string;
  readonly ciphertext: string;
  readonly iv: string;
  readonly tag: string;
  readonly createdAt: number;
}

export interface DeliveryRecord {
  readonly id: string;
  readonly connectionId: string;
  readonly eventId: string;
  readonly attempt: number;
  readonly status: string;
  readonly at: number;
}

export interface InboundInput {
  readonly connectionId: string;
  readonly providerId: string;
  readonly received: number;
  readonly status: string;
  readonly payload: Record<string, unknown>;
}
export interface DeliveryInput {
  readonly connectionId: string;
  readonly eventId: string;
  readonly attempt: number;
  readonly status: string;
  readonly at: number;
}
export type NoticeSeverity = "info" | "warning" | "critical";
export type ResourceKind = "staff" | "room" | "chair" | "equipment";

export interface ResourceRecord {
  readonly id: string;
  readonly kind: ResourceKind;
  readonly name: string;
  readonly capacity: number;
  readonly locationId: string;
  readonly enabled: boolean;
  readonly rosterZone: string | null;
  readonly rosterVersion: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface StaffProfileRecord {
  readonly resourceId: string;
  readonly userId: string | null;
  readonly publicBio: string | null;
  readonly publicVisible: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface ResourceQualificationRecord {
  readonly resourceId: string;
  readonly serviceId: string;
  readonly locationId: string;
  readonly createdAt: number;
}

export interface OfferingRequirementRecord {
  readonly serviceId: string;
  readonly locationId: string;
  readonly kind: ResourceKind;
  readonly units: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ResourceShiftRuleRecord {
  readonly id: string;
  readonly resourceId: string;
  readonly position: number;
  readonly zone: string;
  readonly effectiveDate: string;
  readonly rule: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ResourceBlockRecord {
  readonly id: string;
  readonly resourceId: string;
  readonly sourceKey: string;
  readonly start: number;
  readonly end: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ResourceCreateInput {
  readonly id?: string;
  readonly kind: ResourceKind;
  readonly name: string;
  readonly capacity: number;
  readonly locationId: string;
  readonly enabled: boolean;
  readonly staff?: {
    readonly userId: string | null;
    readonly publicBio: string | null;
    readonly publicVisible: boolean;
  };
  readonly at: number;
}

export type ResourceCreateOutcome =
  | {
      readonly status: "ok";
      readonly resource: ResourceRecord;
      readonly staff: StaffProfileRecord | null;
    }
  | { readonly status: "user_conflict" };

export type StaffProfileUpdateOutcome =
  | { readonly status: "ok"; readonly staff: StaffProfileRecord }
  | { readonly status: "not_found" }
  | { readonly status: "user_conflict" };

export interface ResourceCalendarSyncRecord {
  readonly id: string;
  readonly resourceId: string;
  readonly connectionId: string;
  readonly provider: "google" | "outlook";
  readonly calendarId: string;
  readonly lastSyncAt: number | null;
  readonly lastErrorCode: string | null;
  readonly state: "active" | "stale";
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type ResourceCalendarSyncCreateOutcome =
  | { readonly status: "ok"; readonly calendar: ResourceCalendarSyncRecord }
  | { readonly status: "exists" };

export interface ResourceRosterSaveInput {
  readonly resourceId: string;
  readonly zone: string;
  readonly rules: readonly {
    readonly effectiveDate: string;
    readonly rule: Record<string, unknown>;
  }[];
  readonly blocks?: readonly {
    readonly sourceKey: string;
    readonly start: number;
    readonly end: number;
  }[];
  readonly at: number;
}

export type ResourceRosterSaveOutcome =
  | {
      readonly status: "ok";
      readonly resource: ResourceRecord;
      readonly rules: readonly ResourceShiftRuleRecord[];
      readonly blocks: readonly ResourceBlockRecord[];
    }
  | { readonly status: "not_found" };

export interface FormRecord {
  readonly id: string;
  readonly key: string;
  readonly liveVersionId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface FormVersionRecord {
  readonly id: string;
  readonly formId: string;
  readonly number: number;
  readonly fields: readonly Record<string, unknown>[];
  readonly steps: readonly Record<string, unknown>[];
  readonly conditions: Record<string, unknown>;
  readonly actions: readonly Record<string, unknown>[];
  readonly createdAt: number;
  readonly publishedAt: number | null;
}
export type FormSubmissionStatus = "received" | "processed" | "failed";
export interface FormSubmissionRecord {
  readonly id: string;
  readonly formId: string;
  readonly versionId: string;
  readonly idempotencyKey: string;
  readonly requestHash: string;
  readonly subjectKey: string;
  readonly answers: Record<string, unknown>;
  readonly attribution: Record<string, unknown>;
  readonly identityStatus: string;
  readonly contactId: string | null;
  readonly reviewId: string | null;
  readonly activityId: string | null;
  readonly status: FormSubmissionStatus;
  readonly rateKey: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type FormActionOutcome = "completed" | "queued" | "failed" | "skipped";
export interface FormSubmissionActionRecord {
  readonly id: string;
  readonly submissionId: string;
  readonly actionKey: string;
  readonly actionKind: string;
  readonly outcome: FormActionOutcome;
  readonly detail: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type FormCreateOutcome =
  | { readonly status: "ok"; readonly form: FormRecord; readonly version: FormVersionRecord }
  | { readonly status: "key_conflict" };
export type FormVersionCreateOutcome =
  | { readonly status: "ok"; readonly version: FormVersionRecord; readonly form: FormRecord }
  | { readonly status: "not_found" };
export type FormPublishOutcome =
  | {
      readonly status: "ok";
      readonly form: FormRecord;
      readonly version: FormVersionRecord;
      readonly changed: boolean;
    }
  | { readonly status: "form_not_found" }
  | { readonly status: "version_not_found" }
  | { readonly status: "version_mismatch" };

export interface BookingEmbedRecord {
  readonly id: string;
  readonly name: string;
  readonly allowedOrigin: string;
  readonly locationId: string | null;
  readonly serviceId: string | null;
  readonly tokenHash: string;
  readonly revokedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface BookingSeriesRecord {
  readonly id: string;
  readonly rule: Record<string, unknown>;
  readonly zone: string;
  readonly until: string;
  readonly createdAt: number;
}
export type BookingHoldState = "active" | "converted" | "expired" | "released";
export interface BookingHoldRecord {
  readonly id: string;
  readonly serviceId: string;
  readonly locationId: string;
  readonly ownerKey: string;
  readonly idempotencyKey: string;
  readonly requestHash: string;
  readonly contact: Record<string, unknown>;
  readonly startAt: number;
  readonly endAt: number;
  readonly occupiedFrom: number;
  readonly occupiedTo: number;
  readonly zone: string;
  readonly expiresAt: number;
  readonly state: BookingHoldState;
  readonly terms: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type BookingStatus = "confirmed" | "cancelled" | "completed" | "no_show";
export interface BookingRecord {
  readonly id: string;
  readonly holdId: string;
  readonly contactId: string;
  readonly serviceId: string;
  readonly locationId: string;
  readonly startAt: number;
  readonly endAt: number;
  readonly occupiedFrom: number;
  readonly occupiedTo: number;
  readonly zone: string;
  readonly status: BookingStatus;
  readonly seriesId: string | null;
  readonly policy: Record<string, unknown>;
  readonly identityStatus: string;
  readonly reviewId: string | null;
  readonly activityId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly cancelledAt: number | null;
  readonly completedAt: number | null;
  readonly revision: number;
}
export type BookingAllocationStatus = "active" | "converted" | "released";
export interface BookingAllocationRecord {
  readonly id: string;
  readonly resourceId: string;
  readonly holdId: string;
  readonly bookingId: string | null;
  readonly kind: string;
  readonly units: number;
  readonly fromUtc: number;
  readonly toUtc: number;
  readonly status: BookingAllocationStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface BookingConflictRecord {
  readonly resourceId: string;
  readonly holdId: string;
  readonly bookingId: string | null;
  readonly fromUtc: number;
  readonly toUtc: number;
  readonly units: number;
  readonly status: BookingAllocationStatus;
}
export interface BookingHistoryRecord {
  readonly id: string;
  readonly bookingId: string;
  readonly seq: number;
  readonly action: string;
  readonly actorKey: string;
  readonly detail: Record<string, unknown>;
  readonly createdAt: number;
}

export interface QueueStateRecord {
  readonly locationId: string;
  readonly version: number;
  readonly updatedAt: number;
}
export type QueueTicketState = "waiting" | "called" | "serving" | "completed" | "skipped" | "left";
export interface QueueTicketRecord {
  readonly id: string;
  readonly locationId: string;
  readonly day: string;
  readonly number: number;
  readonly bookingId: string | null;
  readonly contactId: string | null;
  readonly urgency: number;
  readonly state: QueueTicketState;
  readonly arrivedAt: number;
  readonly calledAt: number | null;
  readonly completedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type QueueWaitState = "waiting" | "invited" | "accepted" | "declined" | "expired" | "left";
export interface QueueWaitEntryRecord {
  readonly id: string;
  readonly locationId: string;
  readonly serviceId: string;
  readonly contactId: string;
  readonly window: { readonly start: number; readonly end: number };
  readonly joinedAt: number;
  readonly state: QueueWaitState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type QueueInvitationState = "offered" | "accepted" | "declined" | "expired";
export interface QueueInvitationRecord {
  readonly id: string;
  readonly entryId: string;
  readonly locationId: string;
  readonly serviceId: string;
  readonly holdId: string;
  readonly untilAt: number;
  readonly state: QueueInvitationState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface InstrumentRecord {
  readonly id: string;
  readonly key: string;
  readonly version: number;
  readonly name: string;
  readonly kind: "screening" | "calculator" | "quiz" | "survey" | "eligibility";
  readonly formVersionId: string;
  readonly rules: Record<string, unknown>;
  readonly outputs: Record<string, unknown>;
  readonly scale: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface AssessmentResultRecord {
  readonly id: string;
  readonly instrumentId: string;
  readonly submissionId: string | null;
  readonly band: string;
  readonly bandLabel: string;
  readonly bandSummary: string;
  readonly score: string | null;
  readonly scoreFormatted: string | null;
  readonly reasons: readonly Record<string, unknown>[];
  readonly assumptions: readonly string[];
  readonly nextStep: string;
  readonly indicative: boolean;
  readonly routeToHuman: boolean;
  readonly currency: string | null;
  readonly rounding: string | null;
  readonly precision: number | null;
  readonly createdAt: number;
}

export type PortalProfileCorrectionState = "pending" | "applied" | "expired" | "cancelled";
export interface PortalProfileCorrectionRecord {
  readonly id: string;
  readonly linkId: string;
  readonly contactId: string;
  readonly userId: string;
  readonly changes: Record<string, string>;
  readonly tokenHash: string;
  readonly state: PortalProfileCorrectionState;
  readonly expiresAt: number;
  readonly verifiedAt: number | null;
  readonly appliedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface PortalLinkRecord {
  readonly id: string;
  readonly userId: string;
  readonly contactId: string;
  readonly verifiedAt: number;
  readonly revokedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface PortalAccessGrantRecord {
  readonly id: string;
  readonly subject: string;
  readonly resourceKey: string;
  readonly actions: readonly string[];
  readonly tokenHash: string;
  readonly expiresAt: number;
  readonly usedAt: number | null;
  readonly revokedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export type TaskState = "open" | "in_progress" | "done" | "cancelled";

export type TaskRecurrenceFrequency = "daily" | "weekly" | "monthly";

export interface TaskRecord {
  readonly id: string;
  readonly title: string;
  readonly assigneeUserId: string;
  readonly target: string;
  readonly dueAt: number | null;
  readonly priority: number;
  readonly state: TaskState;
  readonly sourceKey: string;
  readonly reminderGeneration: number;
  readonly recurrenceFrequency: TaskRecurrenceFrequency | null;
  readonly recurrenceInterval: number;
  readonly recurrenceUntil: number | null;
  readonly escalationMinutes: number | null;
  readonly parentTaskId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface TaskChangeRecord {
  readonly id: string;
  readonly taskId: string;
  readonly seq: number;
  readonly actorUserId: string;
  readonly kind: string;
  readonly reason: string;
  readonly change: Record<string, unknown>;
  readonly createdAt: number;
}

export interface TaskCreateInput {
  readonly id?: string;
  readonly title: string;
  readonly assigneeUserId: string;
  readonly target: string;
  readonly dueAt: number | null;
  readonly priority: number;
  readonly sourceKey: string;
  readonly actorUserId: string;
  readonly reason: string;
  readonly recurrenceFrequency?: TaskRecurrenceFrequency | null;
  readonly recurrenceInterval?: number;
  readonly recurrenceUntil?: number | null;
  readonly escalationMinutes?: number | null;
  readonly parentTaskId?: string | null;
  readonly at: number;
}

export type TaskCreateOutcome = {
  readonly status: "ok";
  readonly task: TaskRecord;
  readonly change: TaskChangeRecord | null;
  readonly created: boolean;
};

export interface TaskAssignmentInput {
  readonly id: string;
  readonly assigneeUserId: string;
  readonly setDue: boolean;
  readonly dueAt: number | null;
  readonly setEscalation: boolean;
  readonly escalationMinutes: number | null;
  readonly reason: string;
  readonly actorUserId: string;
  readonly at: number;
}

export interface TaskAssignmentOutcome {
  readonly task: TaskRecord;
  readonly change: TaskChangeRecord;
  readonly previousAssigneeUserId: string;
  readonly previousDueAt: number | null;
}

export interface TaskStateInput {
  readonly id: string;
  readonly state: TaskState;
  readonly reason: string;
  readonly actorUserId: string;
  readonly at: number;
}

export type TaskStateOutcome =
  | {
      readonly status: "ok";
      readonly task: TaskRecord;
      readonly change: TaskChangeRecord | null;
      readonly previousState: TaskState;
      readonly changed: boolean;
    }
  | { readonly status: "not_found" }
  | { readonly status: "invalid_transition"; readonly from: TaskState; readonly to: TaskState };

export interface NoticeRecord {
  readonly id: string;
  readonly recipientUserId: string;
  readonly sourceKey: string;
  readonly kind: string;
  readonly target: string;
  readonly severity: NoticeSeverity;
  readonly readAt: number | null;
  readonly createdAt: number;
}
export interface NoticeFanOutInput {
  readonly sourceKey: string;
  readonly kind: string;
  readonly target: string;
  readonly severity: NoticeSeverity;
  readonly at: number;
  readonly trace: string;
}
export interface NoticeFanOutResult {
  readonly created: readonly NoticeRecord[];
  readonly recipientCount: number;
}
export interface NoticeRecipientInput {
  readonly recipientUserId: string;
  readonly sourceKey: string;
  readonly kind: string;
  readonly target: string;
  readonly severity: NoticeSeverity;
  readonly at: number;
  readonly trace: string;
}
export interface NoticeRecipientResult {
  readonly created: boolean;
  readonly notice: NoticeRecord | null;
}
export interface NoticeListFilter {
  readonly state?: "all" | "unread";
  readonly kind?: string;
}
export type MarkNoticeReadOutcome =
  { readonly status: "ok"; readonly readAt: number } | { readonly status: "not_found" };

export type PrivacyChoice = "granted" | "denied";
export interface PrivacyPolicyRecord {
  readonly purpose: string;
  readonly version: number;
  readonly textRef: string;
}
export interface PrivacyConsentRecord {
  readonly id: string;
  readonly subject: string;
  readonly channel: string;
  readonly purpose: string;
  readonly version: number;
  readonly choice: PrivacyChoice;
  readonly source: string;
  readonly at: number;
}
export interface PrivacyDecision {
  readonly known: boolean;
  readonly policyVersion: number | null;
  readonly effective: PrivacyChoice;
  readonly at: number | null;
  readonly decisionId: string | null;
}
export interface PrivacySetInput {
  readonly subject: string;
  readonly purpose: string;
  readonly channel: string;
  readonly choice: PrivacyChoice;
  readonly policyVersion: number;
  readonly source: string;
  readonly at: number;
}
export type PrivacySetOutcome =
  | {
      readonly status: "ok";
      readonly decisionId: string;
      readonly effective: PrivacyChoice;
      readonly at: number;
      readonly policyVersion: number;
    }
  | { readonly status: "unknown_purpose" }
  | { readonly status: "stale_policy"; readonly currentVersion: number };
export type FieldMaskMode = "omit" | "redact";
export interface FieldMaskRecord {
  readonly resourceType: string;
  readonly fieldKey: string;
  readonly requiredAbility: string;
  readonly mode: FieldMaskMode;
  readonly masked: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface ServiceIdentityRecord {
  readonly id: string;
  readonly name: string;
  readonly keyPrefix: string;
  readonly abilities: readonly string[];
  readonly scopeKey: string;
  readonly state: "active" | "revoked";
  readonly expiresAt: number | null;
  readonly createdAt: number;
  readonly rotatedAt: number | null;
  readonly revokedAt: number | null;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface PrivacyRequestRecord {
  readonly id: string;
  readonly subject: string;
  readonly kind: string;
  readonly state: string;
  readonly due: number;
  readonly holdReason: string | null;
  readonly verifiedVia: string;
  readonly verifiedAt: number | null;
  readonly requestedAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface PrivacyExportContributor {
  readonly key: string;
  readonly count: number;
}
export interface PrivacyExportRecord {
  readonly id: string;
  readonly requestId: string;
  readonly subject: string;
  readonly scopeKey: string;
  readonly contributors: readonly PrivacyExportContributor[];
  readonly payload: Record<string, unknown>;
  readonly digest: string;
  readonly expiresAt: number;
  readonly revokedAt: number | null;
  readonly accessCount: number;
  readonly lastAccessedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface PrivacyHoldRecord {
  readonly id: string;
  readonly subject: string;
  readonly dataClass: string;
  readonly reason: string;
  readonly state: "active" | "released";
  readonly createdByUserId: string | null;
  readonly createdAt: number;
  readonly releasedByUserId: string | null;
  readonly releasedAt: number | null;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface PrivacyRetentionRuleRecord {
  readonly dataClass: string;
  readonly retentionDays: number;
  readonly action: "delete" | "anonymize";
  readonly enabled: boolean;
  readonly updatedAt: number;
  readonly revision: number;
}
export type PrivacyErasureAction = "erased" | "anonymized" | "retained" | "replayed";
export interface PrivacyErasureEventRecord {
  readonly id: string;
  readonly requestId: string;
  readonly subject: string;
  readonly dataClass: string;
  readonly action: PrivacyErasureAction;
  readonly affected: number;
  readonly holdReason: string | null;
  readonly at: number;
  readonly trace: string;
}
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

export interface DeveloperClientRecord {
  readonly id: string;
  readonly name: string;
  readonly scopes: readonly string[];
  readonly secretRef: string;
  readonly secretHash: string;
  readonly revokedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface ExtensionRecord {
  readonly key: string;
  readonly version: string;
  readonly manifest: Record<string, unknown>;
  readonly trust: "trusted" | "untrusted";
  readonly state: "installed" | "disabled";
  readonly installedAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface DeveloperTraceRefRecord {
  readonly trace: string;
  readonly eventId: string;
  readonly deliveryKey: string;
  readonly at: number;
}

export interface DeveloperIdempotencyRecord {
  readonly key: string;
  readonly action: string;
  readonly actorKey: string;
  readonly requestHash: string;
  readonly statusCode: number;
  readonly response: Record<string, unknown>;
  readonly createdAt: number;
}

export type MfaUsedCodeKind = "totp" | "recovery";

export interface MfaUsedCodeInput {
  readonly id?: string;
  readonly userId: string;
  readonly kind: MfaUsedCodeKind;
  readonly codeHash: string;
  readonly at: number;
}

export interface ScopeRecord {
  readonly id: string;
  readonly businessKey: string;
  readonly locationKey: string | null;
  readonly ownerUserId: string | null;
  readonly assignedUserId: string | null;
  readonly title: string;
  readonly detail: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface ScopeRecordCreateInput {
  readonly id?: string;
  readonly businessKey: string;
  readonly locationKey: string | null;
  readonly ownerUserId: string | null;
  readonly assignedUserId: string | null;
  readonly title: string;
  readonly detail: string;
  readonly at: number;
}

export interface ScheduleRecord {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly rule: ScheduleRule;
  readonly zone: string;
  readonly payload: Record<string, unknown>;
  readonly priority: number;
  readonly catchUpPolicy: ScheduleCatchUpPolicy;
  readonly nextAt: number;
  readonly enabled: boolean;
  readonly timeoutMs: number | null;
  readonly concurrencyKey: string | null;
  readonly concurrencyLimit: number | null;
  readonly lastTickAt: number | null;
  readonly lastJobId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface ScheduleCreateInput {
  readonly id?: string;
  readonly name: string;
  readonly kind: string;
  readonly rule: ScheduleRule;
  readonly zone: string;
  readonly payload: Record<string, unknown>;
  readonly priority: number;
  readonly catchUpPolicy: ScheduleCatchUpPolicy;
  readonly nextAt: number;
  readonly enabled: boolean;
  readonly timeoutMs: number | null;
  readonly concurrencyKey: string | null;
  readonly concurrencyLimit: number | null;
  readonly at: number;
}

export type SecurityAlertSeverity = "info" | "warning" | "critical";
export type SecurityAlertState = "open" | "acknowledged";

export interface LoginThrottleRecord {
  readonly key: string;
  readonly failures: number;
  readonly windowStartedAt: number;
  readonly lockedUntil: number | null;
  readonly updatedAt: number;
}

export interface SecurityAlertRecord {
  readonly id: string;
  readonly rule: string;
  readonly fingerprint: string;
  readonly severity: SecurityAlertSeverity;
  readonly state: SecurityAlertState;
  readonly firstAt: number;
  readonly lastAt: number;
  readonly occurrences: number;
  readonly acknowledgedAt: number | null;
  readonly acknowledgedBy: string | null;
  readonly acknowledgementReason: string | null;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface SessionWarningRecord {
  readonly id: string;
  readonly userId: string;
  readonly kind: string;
  readonly alertId: string | null;
  readonly createdAt: number;
  readonly acknowledgedAt: number | null;
}

export interface LoginFailureInput {
  readonly throttleKey: string;
  readonly fingerprint: string;
  readonly userId: string | null;
  readonly now: number;
  readonly windowMs: number;
  readonly maxFailures: number;
  readonly lockMs: number;
  readonly rule: string;
  readonly severity: SecurityAlertSeverity;
}

export interface LoginFailureOutcome {
  readonly throttle: LoginThrottleRecord;
  readonly locked: boolean;
  readonly thresholdReached: boolean;
  readonly alert: SecurityAlertRecord | null;
  readonly alertCreated: boolean;
  readonly alertReopened: boolean;
  readonly warning: SessionWarningRecord | null;
}

export interface SecurityAlertFilter {
  readonly state?: SecurityAlertState;
  readonly severity?: SecurityAlertSeverity;
  readonly rule?: string;
}

export type TimingSpanKind = "request" | "job" | "provider";

export interface TimingSpanInput {
  readonly trace: string;
  readonly kind: TimingSpanKind;
  readonly name: string;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly outcome: string;
  readonly attributes?: Record<string, unknown>;
  readonly at?: number;
}

export interface TimingSpanRecord {
  readonly id: string;
  readonly trace: string;
  readonly kind: TimingSpanKind;
  readonly name: string;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly outcome: string;
  readonly attributes: Record<string, unknown>;
  readonly createdAt: number;
}

export interface BusinessRecord {
  readonly singleton: boolean;
  readonly name: string;
  readonly locale: string;
  readonly currency: string;
  readonly contact: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface LocationRecord {
  readonly id: string;
  readonly name: string;
  readonly address: Record<string, unknown>;
  readonly zone: string;
  readonly contact: Record<string, unknown>;
  readonly active: boolean;
  readonly hoursVersion: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface DepartmentRecord {
  readonly id: string;
  readonly locationId: string;
  readonly name: string;
  readonly contact: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export type DepartmentCreateOutcome =
  | { readonly status: "ok"; readonly department: DepartmentRecord }
  | { readonly status: "location_missing" }
  | { readonly status: "location_archived" }
  | { readonly status: "name_conflict" };

export type DepartmentUpdateOutcome =
  | { readonly status: "ok"; readonly department: DepartmentRecord }
  | { readonly status: "not_found" }
  | { readonly status: "location_archived" }
  | { readonly status: "name_conflict" };

export interface LocationHoursConfig {
  readonly location: LocationRecord;
  readonly week: readonly WeekDayHours[];
  readonly exceptions: readonly ExceptionHours[];
  readonly zone: string;
  readonly version: number;
}

export interface SiteCookieCategoryRecord {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly required: boolean;
  readonly defaultEnabled: boolean;
  readonly purpose: string | null;
  readonly channel: string | null;
  readonly version: number;
  readonly updatedAt: number;
}

export interface SiteScriptRecord {
  readonly id: string;
  readonly provider: string;
  readonly purpose: string;
  readonly placement: "head" | "body_start" | "body_end";
  readonly origin: string;
  readonly consentCategory: string;
  readonly digest: string;
  readonly approvedByUserId: string | null;
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface SiteLegalPageRecord {
  readonly id: string;
  readonly kind: "privacy" | "terms" | "cookies" | "accessibility";
  readonly locale: string;
  readonly pageKey: string;
  readonly title: string;
  readonly body: string;
  readonly version: number;
  readonly createdAt: number;
}

export type CatalogKind = "menu_item" | "service" | "package";
export type CatalogPricing = "fixed" | "starting" | "free" | "quote";

export interface CatalogCategoryRecord {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly position: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface CatalogServiceRecord {
  readonly id: string;
  readonly categoryId: string;
  readonly title: string;
  readonly kind: CatalogKind;
  readonly pricing: CatalogPricing;
  readonly durationMin: number | null;
  readonly beforeMin: number;
  readonly afterMin: number;
  readonly bookable: boolean;
  readonly active: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface CatalogOfferingRecord {
  readonly serviceId: string;
  readonly locationId: string;
  readonly amount: number | null;
  readonly currency: string;
  readonly visible: boolean;
  readonly version: number;
  readonly updatedAt: number;
}

export interface CatalogOfferingHistoryRecord {
  readonly serviceId: string;
  readonly locationId: string;
  readonly version: number;
  readonly amount: number | null;
  readonly currency: string;
  readonly visible: boolean;
  readonly recordedAt: number;
}

export interface CatalogPackageLineRecord {
  readonly packageServiceId: string;
  readonly itemServiceId: string;
  readonly units: number;
  readonly createdAt: number;
}

export interface CatalogExtraRecord {
  readonly id: string;
  readonly serviceId: string;
  readonly name: string;
  readonly price: number;
  readonly minutes: number;
  readonly limit: number;
  readonly createdAt: number;
}

export interface HelpArticleRecord {
  readonly key: string;
  readonly locale: string;
  readonly releaseRange: string;
  readonly title: string;
  readonly body: string;
  readonly surface: string;
  readonly errorCode: string | null;
  readonly requiresModules: readonly string[];
  readonly requiresAbilities: readonly string[];
  readonly actions: readonly Readonly<Record<string, unknown>>[];
  readonly createdAt: number;
}

export interface HelpGuideRecord {
  readonly key: string;
  readonly version: number;
  readonly title: string;
  readonly steps: readonly Readonly<Record<string, unknown>>[];
  readonly requires: Readonly<Record<string, unknown>>;
  readonly releaseRange: string;
  readonly createdAt: number;
}

export interface HelpProgressRecord {
  readonly userId: string;
  readonly guideKey: string;
  readonly step: string;
  readonly updatedAt: number;
}

export interface SetupRecord {
  readonly singleton: boolean;
  readonly presetKey: string | null;
  readonly presetNumber: number | null;
  readonly step: string;
  readonly completed: Readonly<Record<string, unknown>>;
  readonly version: number;
  readonly updatedAt: number;
}

export interface SetupCheckRecord {
  readonly key: string;
  readonly observed: number;
  readonly status: "passed" | "blocked" | "warning";
  readonly reason: string | null;
  readonly target: string;
  readonly updatedAt: number;
}

export interface PresetRecord {
  readonly key: string;
  readonly number: number;
  readonly title: string;
  readonly description: string;
  readonly modules: Readonly<Record<string, unknown>>;
  readonly vocabulary: Readonly<Record<string, unknown>>;
  readonly templates: readonly Readonly<Record<string, unknown>>[];
  readonly pages: readonly Readonly<Record<string, unknown>>[];
  readonly defaults: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
}

export interface PresetApplicationRecord {
  readonly runKey: string;
  readonly presetKey: string;
  readonly presetNumber: number;
  readonly baseline: Readonly<Record<string, unknown>>;
  readonly report: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
}

export type TemplateKind = "section";

export interface TemplateRecord {
  readonly id: string;
  readonly kind: TemplateKind;
  readonly key: string;
  readonly title: string;
  readonly purpose: string;
  readonly industry: string;
  readonly ownerUserId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface TemplateVersionRecord {
  readonly id: string;
  readonly templateId: string;
  readonly number: number;
  readonly content: Readonly<Record<string, unknown>>;
  readonly requires: Readonly<Record<string, unknown>>;
  readonly rights: string;
  readonly createdByUserId: string | null;
  readonly createdAt: number;
}

export interface TemplateImportResultRecord {
  readonly runId: string;
  readonly templateVersionId: string;
  readonly targetDesignId: string;
  readonly mode: "copy" | "linked";
  readonly result: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
}

export type SearchAudience = "public" | "staff" | "portal";

export interface SearchIndexStateRecord {
  readonly audience: SearchAudience;
  readonly activeGeneration: number;
  readonly updatedAt: number;
}

export interface SearchRowRecord {
  readonly audience: SearchAudience;
  readonly subject: string;
  readonly locale: string;
  readonly generation: number;
  readonly projection: Record<string, unknown>;
  readonly updatedAt: number;
}

export type SeoScanResult =
  "ok" | "broken_internal" | "redirected" | "private" | "expired" | "unreachable";

export interface SeoMetaRecord {
  readonly subject: string;
  readonly locale: string;
  readonly title: string;
  readonly description: string;
  readonly canonical: string | null;
  readonly socialImageAssetVersionId: string | null;
  readonly indexable: boolean;
  readonly schema: Record<string, unknown>;
  readonly revision: number;
  readonly updatedAt: number;
  readonly updatedByUserId: string | null;
}

export interface SeoScanRecord {
  readonly id: string;
  readonly scanId: string;
  readonly releaseId: string;
  readonly url: string;
  readonly checkedAt: number;
  readonly result: SeoScanResult;
  readonly detail: Record<string, unknown> | null;
}

export type SeoLinkResult =
  | "ok"
  | "redirected"
  | "broken_internal"
  | "broken_external"
  | "unreachable_external"
  | "unapproved_external"
  | "not_checked"
  | "unsafe_target";

export interface SeoApprovedOriginRecord {
  readonly origin: string;
  readonly createdAt: number;
  readonly createdByUserId: string | null;
}

export type SeoPreviewProviderKind = "search" | "social";
export type SeoPreviewProviderState = "connected" | "revoked";

export interface SeoPreviewProviderRecord {
  readonly key: string;
  readonly kind: SeoPreviewProviderKind;
  readonly label: string;
  readonly state: SeoPreviewProviderState;
  readonly revision: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly updatedByUserId: string | null;
}

export interface SeoLinkFindingRecord {
  readonly id: string;
  readonly scanId: string;
  readonly releaseId: string;
  readonly sourceUrl: string;
  readonly sourcePageKey: string;
  readonly sourceKind: "page" | "menu";
  readonly nodeIds: readonly string[];
  readonly linkKind: "internal" | "external";
  readonly target: string;
  readonly resolvedPath: string | null;
  readonly result: SeoLinkResult;
  readonly detail: Record<string, unknown> | null;
  readonly checkedAt: number;
  readonly createdAt: number;
}

export interface SitePolicyRecord {
  revision: number;
  maintenance: boolean;
  message: string;
  retryAt: number | null;
  updatedAt: number;
  updatedByUserId: string | null;
}

export interface SitePageRecord {
  readonly key: string;
  readonly access: "public" | "protected" | "password";
  readonly layoutKey: string;
  readonly passwordHash: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface SiteErrorRecord {
  readonly status: 401 | 403 | 404 | 500;
  readonly title: string;
  readonly message: string;
  readonly layoutKey: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export type SiteDiagnosticCategory = "contrast" | "alt_text" | "focus" | "performance";
export type SiteDiagnosticSeverity = "info" | "warning" | "error";
export type SiteManualCheckStatus = "pending" | "passed" | "failed";

export interface SiteDiagnosticRunRecord {
  readonly id: string;
  readonly releaseId: string;
  readonly generation: number;
  readonly summary: Record<string, unknown>;
  readonly createdByUserId: string | null;
  readonly createdAt: number;
}

export interface SiteDiagnosticFindingRecord {
  readonly id: string;
  readonly runId: string;
  readonly releaseId: string;
  readonly category: SiteDiagnosticCategory;
  readonly rule: string;
  readonly severity: SiteDiagnosticSeverity;
  readonly subject: string;
  readonly nodeId: string | null;
  readonly message: string;
  readonly detail: Record<string, unknown>;
  readonly createdAt: number;
}

export interface SiteManualCheckRecord {
  readonly releaseId: string;
  readonly key: string;
  readonly label: string;
  readonly status: SiteManualCheckStatus;
  readonly note: string | null;
  readonly updatedAt: number;
  readonly updatedByUserId: string | null;
}

export interface SiteLiveRecord {
  readonly releaseId: string | null;
  readonly generation: number;
  readonly updatedAt: number;
}

export interface SiteReleaseRecord {
  readonly id: string;
  readonly baseReleaseId: string | null;
  readonly digest: string;
  readonly state: "preparing" | "ready" | "active" | "superseded" | "failed";
  readonly generation: number | null;
  readonly effectiveAt: number | null;
  readonly failureCode: string | null;
  readonly failureDetail: Record<string, unknown> | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly activatedAt: number | null;
}

export interface SiteRouteRecord {
  readonly id: string;
  readonly releaseId: string;
  readonly locale: string;
  readonly path: string;
  readonly kind: "page" | "redirect";
  readonly targetKey: string;
  readonly createdAt: number;
}

export interface SiteDependencyRecord {
  readonly id: string;
  readonly releaseId: string;
  readonly sourceKey: string;
  readonly consumer: string;
  readonly createdAt: number;
}

export type SiteScheduleAction = "publish" | "unpublish" | "expire";
export type SiteScheduleScope = "page" | "site";
export type SiteScheduleState = "scheduled" | "applied" | "cancelled" | "missed" | "failed";

export interface SiteScheduleRecord {
  readonly id: string;
  readonly action: SiteScheduleAction;
  readonly scope: SiteScheduleScope;
  readonly pageKey: string | null;
  readonly locale: string | null;
  readonly releaseId: string | null;
  readonly baseGeneration: number;
  readonly baseReleaseId: string | null;
  readonly scheduledAt: number;
  readonly state: SiteScheduleState;
  readonly failureCode: string | null;
  readonly failureDetail: Record<string, unknown> | null;
  readonly appliedGeneration: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export type SiteCreateReleaseOutcome =
  | { readonly status: "stale_generation"; readonly currentGeneration: number }
  | { readonly status: "ok"; readonly release: SiteReleaseRecord };

export type SiteActivateOutcome =
  | { readonly status: "stale_generation"; readonly currentGeneration: number }
  | { readonly status: "release_missing" }
  | { readonly status: "release_not_ready"; readonly state: string }
  | {
      readonly status: "ok";
      readonly release: SiteReleaseRecord;
      readonly generation: number;
      readonly previousReleaseId: string | null;
    };

export interface MenuRecord {
  readonly id: string;
  readonly key: string;
  readonly locale: string;
  readonly headRevisionId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface MenuRevisionRecord {
  readonly id: string;
  readonly menuId: string;
  readonly baseRevisionId: string | null;
  readonly layout: "bar" | "dropdown" | "mega" | "drawer";
  readonly tree: Record<string, unknown>;
  readonly unresolved: readonly {
    readonly nodeId: string;
    readonly code: "missing_target" | "missing_translation";
    readonly targetKind: "subject" | "collection" | "external";
    readonly targetKey: string;
    readonly message: string;
  }[];
  readonly status: "draft" | "published" | "superseded";
  readonly publishedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface MenuTargetEntityRecord {
  readonly id: string;
  readonly revisionId: string;
  readonly nodeId: string;
  readonly subject: string;
  readonly kind: "subject" | "collection" | "external";
  readonly destination: string | null;
  readonly createdAt: number;
}

export type MenuRevisionCreateOutcome =
  | { readonly status: "ok"; readonly revision: MenuRevisionRecord }
  | { readonly status: "menu_missing" }
  | { readonly status: "conflict"; readonly currentHeadRevisionId: string | null };

export type MenuPublishOutcome =
  | { readonly status: "ok"; readonly revision: MenuRevisionRecord }
  | { readonly status: "menu_missing" }
  | { readonly status: "revision_missing" }
  | { readonly status: "not_head"; readonly headRevisionId: string | null }
  | {
      readonly status: "unresolved";
      readonly unresolved: readonly MenuRevisionRecord["unresolved"][number][];
    };

export interface DesignRecord {
  readonly id: string;
  readonly pageKey: string;
  readonly locale: string;
  readonly headRevisionId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface DesignIssueRecord {
  readonly code: string;
  readonly severity: "warning" | "error";
  readonly nodeId: string | null;
  readonly fieldId: string | null;
  readonly sourceKey: string | null;
  readonly subfield: string | null;
  readonly message: string;
}

export interface DesignRevisionRecord {
  readonly id: string;
  readonly designId: string;
  readonly baseRevisionId: string | null;
  readonly schemaVersion: number;
  readonly tree: Record<string, unknown>;
  readonly authorUserId: string;
  readonly issues: readonly DesignIssueRecord[];
  readonly status: "draft" | "released";
  readonly releasedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface DesignBindingRecord {
  readonly id: string;
  readonly revisionId: string;
  readonly nodeId: string;
  readonly prop: string;
  readonly fieldId: string;
  readonly sourceKey: string;
  readonly subfield: string | null;
  readonly createdAt: number;
}

export interface DesignSharedSectionRecord {
  readonly key: string;
  readonly content: Record<string, unknown>;
  readonly revision: number;
  readonly updatedByUserId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type DesignRevisionCreateOutcome =
  | { readonly status: "ok"; readonly revision: DesignRevisionRecord }
  | { readonly status: "design_missing" }
  | { readonly status: "conflict"; readonly currentHeadRevisionId: string | null };

export type DesignReleaseOutcome =
  | { readonly status: "ok"; readonly revision: DesignRevisionRecord }
  | { readonly status: "design_missing" }
  | { readonly status: "revision_missing" }
  | { readonly status: "not_head"; readonly headRevisionId: string | null }
  | { readonly status: "blocked"; readonly issues: readonly DesignIssueRecord[] };

export type CmsStoredFieldType =
  | "text"
  | "rich_text"
  | "number"
  | "boolean"
  | "select"
  | "media"
  | "repeater"
  | "relation"
  | "computed";

export interface CmsSchemaSubfieldRecord {
  readonly key: string;
  readonly label: string;
  readonly type: "text" | "rich_text" | "number" | "boolean" | "select" | "media";
  readonly required: boolean;
  readonly options?: readonly string[];
  readonly min?: number;
  readonly max?: number;
}

export interface CmsSchemaFieldRecord {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly type: CmsStoredFieldType;
  readonly required: boolean;
  readonly unique: boolean;
  readonly options?: readonly string[];
  readonly subfields?: readonly CmsSchemaSubfieldRecord[];
  readonly targetCollection?: string;
  readonly multiple?: boolean;
  readonly formula?: string;
  readonly readAbility?: string;
  readonly writeAbility?: string;
  readonly min?: number;
  readonly max?: number;
}

export interface CmsSchemaFieldInputRecord {
  readonly id?: string;
  readonly key: string;
  readonly label?: string;
  readonly type: CmsStoredFieldType;
  readonly required?: boolean;
  readonly unique?: boolean;
  readonly options?: readonly string[];
  readonly subfields?: readonly {
    readonly key: string;
    readonly label?: string;
    readonly type: CmsSchemaSubfieldRecord["type"];
    readonly required?: boolean;
    readonly options?: readonly string[];
    readonly min?: number;
    readonly max?: number;
  }[];
  readonly targetCollection?: string;
  readonly multiple?: boolean;
  readonly formula?: string;
  readonly readAbility?: string;
  readonly writeAbility?: string;
  readonly min?: number;
  readonly max?: number;
}

export interface CmsRelationRecord {
  readonly id: string;
  readonly sourceRevisionId: string;
  readonly fieldKey: string;
  readonly targetKey: string;
  readonly position: number;
}

export interface CmsSchemaRecord {
  readonly id: string;
  readonly collectionKey: string;
  readonly number: number;
  readonly fields: readonly CmsSchemaFieldRecord[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface CmsCollectionRecord {
  readonly key: string;
  readonly activeSchemaId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export type CmsPublicationState = "published" | "expired" | "removed";

export interface CmsPublicationRecord {
  readonly id: string;
  readonly collectionKey: string;
  readonly entryId: string;
  readonly revisionId: string;
  readonly locale: string;
  readonly templatePageKey: string;
  readonly pageKey: string;
  readonly slug: string;
  readonly path: string;
  readonly state: CmsPublicationState;
  readonly expiresAt: number | null;
  readonly publishedAt: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface CmsPublicationBindingRecord {
  readonly id: string;
  readonly publicationId: string;
  readonly nodeId: string;
  readonly prop: string;
  readonly fieldId: string;
  readonly sourceKey: string;
  readonly createdAt: number;
}

export interface CmsPublicationRemovalRecord {
  readonly publication: CmsPublicationRecord;
  readonly bindingCount: number;
}

export interface CmsBindingRecord {
  readonly id: string;
  readonly collectionKey: string;
  readonly fieldId: string;
  readonly consumer: string;
  readonly createdAt: number;
}

export type CmsEntryStatus = "draft" | "published" | "superseded";

export interface CmsEntryRecord {
  readonly id: string;
  readonly collectionKey: string;
  readonly headRevisionId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface CmsEntryRevisionRecord {
  readonly id: string;
  readonly entryId: string;
  readonly schemaId: string;
  readonly locale: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly status: CmsEntryStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export type CmsSchemaMigrationState = "planned" | "promoted" | "failed";

export interface CmsSchemaMigrationRecord {
  readonly id: string;
  readonly collectionKey: string;
  readonly fromSchemaId: string;
  readonly proposedFields: readonly CmsSchemaFieldRecord[];
  readonly report: Readonly<Record<string, unknown>>;
  readonly state: CmsSchemaMigrationState;
  readonly promotedSchemaId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface CmsSchemaMigrationApplyOutcome {
  readonly status: "ok" | "collection_missing" | "schema_conflict";
  readonly schema?: CmsSchemaRecord;
}

export type CmsSchemaUpdateOutcome =
  | { readonly status: "ok"; readonly schema: CmsSchemaRecord; readonly changed: boolean }
  | { readonly status: "collection_missing" }
  | { readonly status: "field_missing"; readonly fieldId: string }
  | {
      readonly status: "type_change";
      readonly fieldId: string;
      readonly fieldKey: string;
      readonly previousType: CmsStoredFieldType;
      readonly nextType: CmsStoredFieldType;
    }
  | {
      readonly status: "field_bound";
      readonly fieldId: string;
      readonly consumers: readonly string[];
    };

export type CmsBindingCreateOutcome =
  | { readonly status: "ok"; readonly binding: CmsBindingRecord; readonly created: boolean }
  | { readonly status: "collection_missing" }
  | { readonly status: "field_missing" };

export type CmsEntryRevisionOutcome =
  | {
      readonly status: "ok";
      readonly entry: CmsEntryRecord;
      readonly revision: CmsEntryRevisionRecord;
    }
  | { readonly status: "collection_missing" }
  | { readonly status: "schema_missing" }
  | { readonly status: "entry_missing" }
  | {
      readonly status: "invalid_values";
      readonly errors: readonly {
        readonly fieldId: string;
        readonly fieldKey: string;
        readonly message: string;
      }[];
    }
  | {
      readonly status: "unique_conflict";
      readonly fieldId: string;
      readonly fieldKey: string;
      readonly value: string;
    };

export type BrandRevisionState = "draft" | "published" | "superseded";

export interface BrandIssueRecord {
  readonly code: string;
  readonly severity: "warning" | "error";
  readonly token: string;
  readonly relatedToken: string | null;
  readonly source: readonly string[];
  readonly fallback: string | null;
  readonly ratio: number | null;
  readonly message: string;
}

export interface BrandComponentsRecord {
  readonly button: { readonly background: string; readonly color: string };
  readonly body: {
    readonly background: string;
    readonly color: string;
    readonly font: string | null;
  };
  readonly heading: { readonly color: string; readonly font: string | null };
}

export interface BrandRevisionRecord {
  readonly id: string;
  readonly parentId: string | null;
  readonly tokens: Readonly<Record<string, unknown>>;
  readonly resolvedTokens: Readonly<Record<string, unknown>>;
  readonly issues: readonly BrandIssueRecord[];
  readonly components: BrandComponentsRecord;
  readonly logoVersionId: string | null;
  readonly state: BrandRevisionState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly publishedAt: number | null;
  readonly revision: number;
}

export type BrandRevisionCreateOutcome =
  | { readonly status: "ok"; readonly revision: BrandRevisionRecord }
  | { readonly status: "parent_missing" }
  | { readonly status: "token_cycle"; readonly cycle: readonly string[] }
  | { readonly status: "invalid_token"; readonly token: string; readonly message: string };

export type BrandPublishOutcome =
  | { readonly status: "ok"; readonly revision: BrandRevisionRecord }
  | { readonly status: "missing" };

export interface FontFaceRecord {
  readonly id: string;
  readonly family: string;
  readonly weight: number;
  readonly assetVersionId: string;
  readonly rightsRef: string;
  readonly reviewed: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface IconRecord {
  readonly key: string;
  readonly assetVersionId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type AssetVisibility = "public" | "restricted";
export type AssetState = "draft" | "processing" | "ready" | "failed" | "archived";
export type UploadState = "reserved" | "quarantined" | "finalized" | "rejected" | "expired";
export type BlobState = "quarantined" | "clean" | "deleted";

export interface FolderRecord {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface AssetBatchRecord {
  readonly id: string;
  readonly batchKey: string | null;
  readonly folderId: string | null;
  readonly visibility: AssetVisibility;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface AssetBatchItemRecord {
  readonly id: string;
  readonly batchId: string;
  readonly itemIndex: number;
  readonly assetId: string;
  readonly uploadId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly declaredSize: number;
  readonly state: string;
  readonly errorCode: string | null;
  readonly retryCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface AssetRecord {
  readonly id: string;
  readonly folderId: string | null;
  readonly kind: string;
  readonly title: string;
  readonly alt: string;
  readonly tags: readonly string[];
  readonly visibility: AssetVisibility;
  readonly state: AssetState;
  readonly currentVersionId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface UploadRecord {
  readonly id: string;
  readonly assetId: string;
  readonly filename: string;
  readonly declaredSize: number;
  readonly contentType: string;
  readonly visibility: AssetVisibility;
  readonly state: UploadState;
  readonly digest: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly quarantineKey: string;
  readonly versionId: string | null;
  readonly errorCode: string | null;
  readonly expiresAt: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface BlobRecord {
  readonly id: string;
  readonly digest: string;
  readonly visibility: AssetVisibility;
  readonly blobKey: string;
  readonly size: number;
  readonly contentType: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly state: BlobState;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface AssetVersionRecord {
  readonly id: string;
  readonly assetId: string;
  readonly uploadId: string;
  readonly blobId: string;
  readonly digest: string;
  readonly focus: Record<string, unknown>;
  readonly crop: Record<string, unknown>;
  readonly processing: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface AssetUsageRecord {
  readonly id: string;
  readonly versionId: string;
  readonly consumer: string;
  readonly createdAt: number;
}

export interface VariantRecord {
  readonly id: string;
  readonly versionId: string;
  readonly recipe: string;
  readonly blobId: string;
  readonly blobKey: string;
  readonly digest: string;
  readonly size: number;
  readonly contentType: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type CreateUploadOutcome =
  | { readonly status: "ok"; readonly upload: UploadRecord }
  | { readonly status: "asset_missing" }
  | { readonly status: "asset_archived" }
  | { readonly status: "kind_mismatch" }
  | {
      readonly status: "quota_exceeded";
      readonly usedBytes: number;
      readonly quotaBytes: number;
    };

export type FinalizeUploadOutcome =
  | {
      readonly status: "ok";
      readonly versionId: string;
      readonly assetId: string;
      readonly state: "processing" | "ready";
      readonly newlyFinalized: boolean;
    }
  | { readonly status: "asset_missing" }
  | { readonly status: "upload_missing" }
  | { readonly status: "upload_asset_mismatch" }
  | { readonly status: "upload_rejected" }
  | { readonly status: "upload_expired" }
  | { readonly status: "upload_not_ready" }
  | { readonly status: "asset_archived" };

export interface LocaleConfigRecord {
  readonly tag: string;
  readonly fallback: string | null;
  readonly enabled: boolean;
  readonly isDefault: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface TranslationSourceRecord {
  readonly subject: string;
  readonly version: number;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly requiredFields: readonly string[];
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export type TranslationState = "draft" | "approved" | "stale";

export interface TranslationRecord {
  readonly id: string;
  readonly subject: string;
  readonly locale: string;
  readonly fieldKey: string;
  readonly sourceVersion: number;
  readonly value: unknown;
  readonly state: TranslationState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface LocalPathRecord {
  readonly id: string;
  readonly locale: string;
  readonly path: string;
  readonly subject: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export type LocaleUpsertOutcome =
  | { readonly status: "ok"; readonly locale: LocaleConfigRecord }
  | { readonly status: "fallback_missing"; readonly fallback: string }
  | { readonly status: "fallback_cycle"; readonly path: string }
  | { readonly status: "default_required" };

export type TranslationSaveOutcome =
  | {
      readonly status: "ok";
      readonly state: TranslationState;
      readonly conflict: boolean;
      readonly currentSourceVersion: number;
      readonly path: string | null;
    }
  | { readonly status: "source_missing" }
  | { readonly status: "source_conflict"; readonly currentSourceVersion: number }
  | { readonly status: "locale_missing" }
  | { readonly status: "locale_disabled" }
  | { readonly status: "path_invalid" }
  | { readonly status: "path_conflict"; readonly path: string; readonly subject: string };

export type TranslationApproveOutcome =
  | { readonly status: "ok"; readonly sourceVersion: number; readonly fieldCount: number }
  | { readonly status: "source_missing" }
  | { readonly status: "locale_missing" }
  | { readonly status: "locale_disabled" }
  | {
      readonly status: "source_conflict";
      readonly currentSourceVersion: number;
      readonly fields: readonly string[];
    }
  | { readonly status: "required_missing"; readonly missingRequired: readonly string[] };

export type DocumentChecklistState = "open" | "completed" | "cancelled";
export type DocumentRequirementState =
  "requested" | "quarantined" | "ready_for_review" | "accepted" | "needs_changes";
export type DocumentVersionState =
  "quarantined" | "ready_for_review" | "accepted" | "needs_changes";
export interface DocumentChecklistRecord {
  readonly id: string;
  readonly contactId: string;
  readonly ownerUserId: string;
  readonly dueAt: number | null;
  readonly state: DocumentChecklistState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface DocumentRequirementItemRecord {
  readonly id: string;
  readonly checklistId: string;
  readonly label: string;
  readonly required: boolean;
  readonly allowedTypes: readonly string[];
  readonly state: DocumentRequirementState;
  readonly position: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface DocumentVersionRecord {
  readonly id: string;
  readonly itemId: string;
  readonly number: number;
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
  readonly blobKey: string;
  readonly digest: string;
  readonly state: DocumentVersionState;
  readonly reviewReason: string | null;
  readonly reviewedByUserId: string | null;
  readonly reviewedAt: number | null;
  readonly uploadedBy: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface DocumentFileGrantRecord {
  readonly id: string;
  readonly versionId: string;
  readonly subject: string;
  readonly expiresAt: number;
  readonly scope: string;
  readonly note: string | null;
  readonly revokedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type DocumentReminderState = "scheduled" | "sent" | "cancelled";
export interface DocumentReminderRecord {
  readonly id: string;
  readonly checklistId: string;
  readonly sourceKey: string;
  readonly scheduledFor: number;
  readonly state: DocumentReminderState;
  readonly note: string | null;
  readonly sentAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type QuoteStatus = "draft" | "sent" | "accepted" | "declined";
export type QuoteRevisionState = "draft" | "sent" | "superseded" | "accepted" | "declined";
export type QuoteDecisionOutcome = "accepted" | "declined";
export type QuoteApprovalRequirement = "none" | "document_evidence" | "signed_document_evidence";
export interface QuoteTemplateRecord {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly intro: string;
  readonly footer: string;
  readonly defaultTerms: string;
  readonly validityDays: number;
  readonly approvalRequirement: QuoteApprovalRequirement;
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}
export interface QuoteTemplateSnapshot {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly title: string;
  readonly intro: string;
  readonly footer: string;
}
export interface QuotePdfRecord {
  readonly id: string;
  readonly revisionId: string;
  readonly revisionDigest: string;
  readonly templateVersion: number | null;
  readonly approvalRequirement: QuoteApprovalRequirement;
  readonly blobKey: string;
  readonly digest: string;
  readonly size: number;
  readonly generatedByKey: string;
  readonly generatedAt: number;
  readonly createdAt: number;
}
export interface QuoteRecord {
  readonly id: string;
  readonly contactId: string;
  readonly currency: string;
  readonly createdByUserId: string | null;
  readonly status: QuoteStatus;
  readonly currentRevisionId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface QuoteRevisionRecord {
  readonly id: string;
  readonly quoteId: string;
  readonly number: number;
  readonly lines: readonly Readonly<Record<string, unknown>>[];
  readonly currency: string;
  readonly totalMinor: number;
  readonly validUntil: number;
  readonly terms: string;
  readonly state: QuoteRevisionState;
  readonly contentDigest: string;
  readonly sentAt: number | null;
  readonly approvalTokenHash: string | null;
  readonly templateId: string | null;
  readonly templateSnapshot: QuoteTemplateSnapshot | null;
  readonly approvalRequirement: QuoteApprovalRequirement;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface QuoteDecisionRecord {
  readonly revisionId: string;
  readonly quoteId: string;
  readonly actorKey: string;
  readonly outcome: QuoteDecisionOutcome;
  readonly evidenceId: string | null;
  readonly revisionDigest: string;
  readonly at: number;
}
export type OrderState = "planned" | "active" | "waiting" | "completed" | "cancelled";
export type OrderHistoryKind =
  "created" | "transitioned" | "reopened" | "milestone_completed" | "progress_added";
export interface ServiceOrderRecord {
  readonly id: string;
  readonly sourceKey: string;
  readonly contactId: string;
  readonly assignedUserId: string;
  readonly agreement: Record<string, unknown>;
  readonly state: OrderState;
  readonly checklistId: string | null;
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}
export interface OrderMilestoneRecord {
  readonly id: string;
  readonly orderId: string;
  readonly position: number;
  readonly title: string;
  readonly dueAt: number | null;
  readonly customerVisible: boolean;
  readonly required: boolean;
  readonly completedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}
export interface OrderProgressFactRecord {
  readonly id: string;
  readonly orderId: string;
  readonly seq: number;
  readonly summary: string;
  readonly public: boolean;
  readonly createdAt: number;
}
export interface OrderHistoryRecord {
  readonly id: string;
  readonly orderId: string;
  readonly seq: number;
  readonly kind: OrderHistoryKind;
  readonly fromState: OrderState | null;
  readonly toState: OrderState | null;
  readonly reason: string;
  readonly actorUserId: string;
  readonly change: Record<string, unknown>;
  readonly at: number;
}
export type PaymentState =
  | "pending"
  | "requires_action"
  | "settled"
  | "partially_refunded"
  | "refunded"
  | "failed"
  | "unknown"
  | "disputed"
  | "late";
export type PaymentMovementKind = "charge" | "refund";
export type PaymentRefundState = "pending" | "succeeded" | "failed" | "cancelled";
export interface PaymentRecord {
  readonly id: string;
  readonly sourceKey: string;
  readonly purpose: string;
  readonly pricingVersion: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly state: PaymentState;
  readonly checkoutTokenHash: string;
  readonly expiresAt: number;
  readonly reconciliationReason: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly version: number;
}
export interface PaymentAttemptRecord {
  readonly id: string;
  readonly paymentId: string;
  readonly connectionId: string;
  readonly key: string;
  readonly providerRef: string | null;
  readonly createdAt: number;
}
export interface PaymentMovementRecord {
  readonly id: string;
  readonly paymentId: string;
  readonly externalKey: string;
  readonly kind: PaymentMovementKind;
  readonly amountMinor: number;
  readonly postedAt: number;
  readonly createdAt: number;
}
export interface PaymentRefundRecord {
  readonly id: string;
  readonly paymentId: string;
  readonly requestKey: string;
  readonly amountMinor: number;
  readonly state: PaymentRefundState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type InvoiceState = "draft" | "issued" | "partial" | "paid" | "credited" | "void";
export interface InvoiceRecord {
  readonly id: string;
  readonly sourceKey: string;
  readonly number: string | null;
  readonly contactId: string;
  readonly currency: string;
  readonly lines: readonly Readonly<Record<string, unknown>>[];
  readonly totalMinor: number;
  readonly dueDate: string;
  readonly state: InvoiceState;
  readonly sellerSnapshot: Record<string, unknown> | null;
  readonly recipientSnapshot: Record<string, unknown> | null;
  readonly issuedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface InvoiceApplicationRecord {
  readonly id: string;
  readonly invoiceId: string;
  readonly movementId: string;
  readonly amountMinor: number;
  readonly createdAt: number;
}
export interface BillingReceiptRecord {
  readonly id: string;
  readonly movementId: string;
  readonly invoiceId: string;
  readonly number: string;
  readonly snapshot: Record<string, unknown>;
  readonly createdAt: number;
}
export type InvoiceCreditKind = "credit" | "credit_note";
export interface InvoiceCreditRecord {
  readonly id: string;
  readonly invoiceId: string;
  readonly number: string;
  readonly amountMinor: number;
  readonly reason: string;
  readonly kind: InvoiceCreditKind;
  readonly paymentRefundId: string | null;
  readonly createdAt: number;
}
export interface BillingRefundRecord {
  readonly id: string;
  readonly invoiceId: string;
  readonly applicationId: string;
  readonly refundId: string;
  readonly movementId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly createdAt: number;
}
export interface InvoiceAdjustmentRecord {
  readonly id: string;
  readonly invoiceId: string;
  readonly sourceKey: string;
  readonly number: string;
  readonly amountMinor: number;
  readonly reason: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type InvoiceReminderState = "scheduled" | "sent" | "cancelled";
export interface InvoiceReminderRecord {
  readonly id: string;
  readonly invoiceId: string;
  readonly sourceKey: string;
  readonly scheduledFor: number;
  readonly state: InvoiceReminderState;
  readonly note: string | null;
  readonly sentAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type GiftCardState = "active" | "empty" | "expired" | "revoked";
export type GiftCardFundingKind = "verified_movement" | "adjustment";
export type GiftCardEntryKind = "credit" | "debit" | "reversal";
export type GiftCardHoldState = "active" | "captured" | "released" | "expired";
export interface GiftCardRecord {
  readonly id: string;
  readonly lookupDigest: string;
  readonly suffix: string;
  readonly currency: string;
  readonly expiresAt: number | null;
  readonly state: GiftCardState;
  readonly sourceKey: string;
  readonly fundingKind: GiftCardFundingKind;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface GiftCardEntryRecord {
  readonly id: string;
  readonly cardId: string;
  readonly delta: number;
  readonly reference: string;
  readonly kind: GiftCardEntryKind;
  readonly at: number;
  readonly createdAt: number;
}
export interface GiftCardHoldRecord {
  readonly id: string;
  readonly cardId: string;
  readonly orderKey: string;
  readonly amountMinor: number;
  readonly expiresAt: number;
  readonly state: GiftCardHoldState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type LoyaltyPointsKind = "earn" | "redeem" | "reverse" | "adjust";
export interface LoyaltyAccountRecord {
  readonly contactId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}
export interface LoyaltyProgramRecord {
  readonly id: string;
  readonly version: number;
  readonly earnRules: Record<string, unknown>;
  readonly expiry: Record<string, unknown>;
  readonly active: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface LoyaltyRewardRecord {
  readonly id: string;
  readonly programId: string;
  readonly cost: number;
  readonly benefit: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface LoyaltyPointsRecord {
  readonly id: string;
  readonly contactId: string;
  readonly programId: string;
  readonly change: number;
  readonly kind: LoyaltyPointsKind;
  readonly sourceKey: string;
  readonly expiresAt: number | null;
  readonly reversesId: string | null;
  readonly rewardId: string | null;
  readonly reason: string | null;
  readonly at: number;
  readonly createdAt: number;
}
export interface LoyaltyConsumptionRecord {
  readonly id: string;
  readonly redeemEntryId: string;
  readonly earnEntryId: string;
  readonly points: number;
  readonly createdAt: number;
}
export type ReferralAttributionState = "qualified" | "rejected" | "reversed";
export type ReferralRewardSide = "referrer" | "referred";
export type ReferralRewardState = "held" | "granted" | "reversed";
export interface ReferralProgramRuleRecord {
  readonly programId: string;
  readonly referrerPoints: number;
  readonly referredPoints: number;
  readonly holdSeconds: number;
  readonly newCustomerOnly: boolean;
  readonly expiresDays: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface ReferralInviteRecord {
  readonly id: string;
  readonly referrerContactId: string;
  readonly programId: string;
  readonly linkId: string;
  readonly until: number;
  readonly rule: Record<string, unknown>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface ReferralAttributionRecord {
  readonly id: string;
  readonly inviteId: string;
  readonly referrerContactId: string;
  readonly referredContactId: string;
  readonly campaignKey: string;
  readonly state: ReferralAttributionState;
  readonly conflictReason: string | null;
  readonly qualifyingKind: "order" | "payment";
  readonly qualifyingId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface ReferralRewardRecord {
  readonly id: string;
  readonly attributionId: string;
  readonly side: ReferralRewardSide;
  readonly points: number;
  readonly state: ReferralRewardState;
  readonly pointsEntryId: string | null;
  readonly releaseAt: number | null;
  readonly grantedAt: number | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type MembershipState = "active" | "expired" | "cancelled";
export type MembershipUsageState = "reserved" | "consumed" | "released";
export interface MembershipPlanVersionRecord {
  readonly id: string;
  readonly key: string;
  readonly version: number;
  readonly services: readonly string[];
  readonly units: number;
  readonly period: Record<string, unknown>;
  readonly priceMinor: number;
  readonly currency: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface MembershipRecord {
  readonly id: string;
  readonly contactId: string;
  readonly planVersionId: string;
  readonly providerRef: string | null;
  readonly state: MembershipState;
  readonly paidUntil: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface MembershipPeriodRecord {
  readonly id: string;
  readonly membershipId: string;
  readonly sourceKey: string;
  readonly starts: number;
  readonly ends: number;
  readonly granted: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface MembershipUsageRecord {
  readonly id: string;
  readonly periodId: string;
  readonly bookingId: string;
  readonly units: number;
  readonly state: MembershipUsageState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type OrderFollowUpState = "open" | "done" | "cancelled";
export interface OrderAssignmentRecord {
  readonly id: string;
  readonly orderId: string;
  readonly fromUserId: string;
  readonly toUserId: string;
  readonly reason: string;
  readonly actorUserId: string;
  readonly at: number;
}
export interface OrderFollowUpRecord {
  readonly id: string;
  readonly orderId: string;
  readonly sourceKey: string;
  readonly title: string;
  readonly assigneeUserId: string;
  readonly dueAt: number | null;
  readonly priority: number;
  readonly state: OrderFollowUpState;
  readonly taskId: string | null;
  readonly reason: string | null;
  readonly createdByUserId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
export type PaymentProviderEventType =
  "payment.settled" | "refund.succeeded" | "dispute.opened" | "dispute.resolved";
export type PaymentProviderEventState = "deferred" | "applied" | "failed";
export interface PaymentProviderEventRecord {
  readonly id: string;
  readonly paymentId: string;
  readonly providerId: string;
  readonly type: PaymentProviderEventType;
  readonly payload: Record<string, unknown>;
  readonly state: PaymentProviderEventState;
  readonly receivedAt: number;
  readonly appliedAt: number | null;
  readonly revision: number;
}
export type PaymentDisputeState = "opened" | "won" | "lost";
export interface PaymentDisputeRecord {
  readonly id: string;
  readonly paymentId: string;
  readonly providerDisputeId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly state: PaymentDisputeState;
  readonly reason: string | null;
  readonly openedAt: number;
  readonly resolvedAt: number | null;
  readonly updatedAt: number;
  readonly revision: number;
}
export interface DocumentSignatureRecord {
  readonly id: string;
  readonly versionId: string;
  readonly signerSubject: string;
  readonly signerUserId: string;
  readonly digest: string;
  readonly statement: string;
  readonly evidence: Record<string, unknown>;
  readonly signedAt: number;
  readonly createdAt: number;
}
export interface UnitOfWorkContext {
  readonly installations: {
    create(input: NewInstallation): Promise<InstallationRecord>;
    getSingleton(): Promise<InstallationRecord | null>;
    setDomainMappings(input: {
      domainMappings: readonly { readonly hostname: string; readonly verifiedAt: number }[];
      at: number;
    }): Promise<InstallationRecord>;
  };
  readonly audit: {
    append(input: AuditInput): Promise<AuditRecord>;
    query(input: AuditQueryInput): Promise<AuditQueryResult>;
  };
  readonly outbox: {
    append(input: OutboxInput): Promise<OutboxRecord>;
    nextStreamSequence(aggregateType: string, aggregateId: string): Promise<number>;
    listByTrace(trace: string, limit?: number): Promise<readonly OutboxRecord[]>;
  };
  readonly jobs: {
    enqueue(input: EnqueueJobInput): Promise<EnqueueJobResult>;
    claimNextDue(input: { now: number; leaseMs: number }): Promise<ClaimedJob | null>;
    lockLeased(input: { jobId: string; fence: number; now: number }): Promise<JobRecord | null>;
    complete(input: { jobId: string; fence: number; now: number }): Promise<boolean>;
    fail(input: { jobId: string; fence: number; now: number; retryAt?: number }): Promise<boolean>;
    pauseForModule(input: { jobId: string; fence: number; now: number }): Promise<boolean>;
    oldestDue(now: number): Promise<{ id: string; kind: string; dueAt: number } | null>;
    list(input?: { state?: JobState; limit?: number }): Promise<readonly JobWithAttempts[]>;
    retry(input: { jobId: string; expectedAttempt: number; at: number }): Promise<JobRetryOutcome>;
    getByDedupeKey(dedupeKey: string): Promise<JobRecord | null>;
    cancel(input: {
      jobId: string;
      expectedAttempt?: number;
      at: number;
    }): Promise<JobCancelOutcome>;
  };
  readonly schedules: {
    create(input: ScheduleCreateInput): Promise<ScheduleRecord | null>;
    get(id: string): Promise<ScheduleRecord | null>;
    getByName(name: string): Promise<ScheduleRecord | null>;
    list(): Promise<readonly ScheduleRecord[]>;
    due(now: number): Promise<readonly ScheduleRecord[]>;
    lockDue(id: string, now: number): Promise<ScheduleRecord | null>;
    recordTick(input: {
      scheduleId: string;
      nextAt: number;
      jobId: string | null;
      at: number;
    }): Promise<ScheduleRecord | null>;
    cancel(id: string, at: number): Promise<{ schedule: ScheduleRecord; changed: boolean } | null>;
  };
  readonly attempts: {
    finish(input: { jobId: string; number: number; now: number; result: string }): Promise<void>;
  };
  readonly probes: {
    record(input: RecordProbeInput): Promise<ProbeRecord>;
    latest(): Promise<readonly ProbeRecord[]>;
    lastSuccessAt(key: string): Promise<number | null>;
    usageBytes(): Promise<number>;
  };
  readonly health: {
    reconcileIncident(input: {
      key: string;
      state: "ok" | "degraded" | "failed" | "unknown";
      now: number;
    }): Promise<IncidentRecord | null>;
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
  readonly integrations: {
    listConnections(): Promise<readonly ConnectionRecord[]>;
    getConnection(id: string): Promise<ConnectionRecord | null>;
    getSecret(secretRef: string): Promise<ConnectionSecretRecord | null>;
    createConnection(input: {
      id: string;
      kind: string;
      provider: string;
      label: string;
      config: Record<string, unknown>;
      secret?: { ciphertext: string; iv: string; tag: string };
      scopes: string[];
      state: ConnectionState;
      createdAt: number;
    }): Promise<ConnectionRecord>;
    updateTest(
      id: string,
      input: {
        state: ConnectionState;
        capabilities: string[];
        checkedAt: number;
        lastErrorCode: string | null;
        updatedAt: number;
      },
    ): Promise<ConnectionRecord | null>;
    renewConnection(input: {
      id: string;
      config: Record<string, unknown>;
      secret?: { ciphertext: string; iv: string; tag: string };
      at: number;
    }): Promise<ConnectionRecord | null>;
    disconnect(id: string, updatedAt: number): Promise<ConnectionRecord | null>;
    recordInbound(input: InboundInput): Promise<boolean>;
    recordDelivery(input: DeliveryInput): Promise<boolean>;
    listDeliveries(connectionId: string, eventId: string): Promise<readonly DeliveryRecord[]>;
    createCredential(input: {
      name: string;
      tokenHash: string;
      keyPrefix: string;
      scopes: string[];
      expiresAt: number | null;
      at: number;
    }): Promise<ApiCredentialRecord>;
    listCredentials(): Promise<readonly ApiCredentialRecord[]>;
    getCredential(id: string): Promise<ApiCredentialRecord | null>;
    authenticateCredential(input: {
      tokenHash: string;
      now: number;
    }): Promise<ApiCredentialRecord | null>;
    rotateCredential(
      id: string,
      input: { tokenHash: string; keyPrefix: string; at: number },
    ): Promise<ApiCredentialRecord | null>;
    revokeCredential(
      id: string,
      at: number,
    ): Promise<{ credential: ApiCredentialRecord; changed: boolean } | null>;
    upsertSubscription(input: {
      connectionId: string;
      url: string;
      eventTypes: string[];
      secret?: { ciphertext: string; iv: string; tag: string };
      at: number;
    }): Promise<{ subscription: OutboundSubscriptionRecord; secretCreated: boolean } | null>;
    getSubscriptionByConnection(connectionId: string): Promise<OutboundSubscriptionRecord | null>;
    getSubscriptionSecret(secretRef: string): Promise<SubscriptionSecretRecord | null>;
    rotateSubscriptionSecret(input: {
      connectionId: string;
      secret: { ciphertext: string; iv: string; tag: string };
      at: number;
    }): Promise<{ subscription: OutboundSubscriptionRecord; secretCreated: boolean } | null>;
    disableSubscription(
      connectionId: string,
      at: number,
    ): Promise<{ subscription: OutboundSubscriptionRecord; changed: boolean } | null>;
  };
  readonly mfa: {
    claimUsedCode(input: MfaUsedCodeInput): Promise<boolean>;
    releaseUsedCode(input: {
      userId: string;
      kind: MfaUsedCodeKind;
      codeHash: string;
    }): Promise<void>;
    pruneUsedCodes(before: number): Promise<void>;
  };
  readonly security: {
    getThrottle(key: string): Promise<LoginThrottleRecord | null>;
    clearLoginFailures(key: string): Promise<void>;
    recordLoginFailure(input: LoginFailureInput): Promise<LoginFailureOutcome>;
    listAlerts(filter?: SecurityAlertFilter): Promise<readonly SecurityAlertRecord[]>;
    getAlert(id: string): Promise<SecurityAlertRecord | null>;
    acknowledgeAlert(input: {
      alertId: string;
      actorUserId: string;
      reason: string;
      at: number;
    }): Promise<SecurityAlertRecord | null>;
    listSessionWarnings(userId: string): Promise<readonly SessionWarningRecord[]>;
    acknowledgeSessionWarning(input: {
      warningId: string;
      userId: string;
      at: number;
    }): Promise<SessionWarningRecord | null>;
  };
  readonly business: {
    getBusiness(): Promise<BusinessRecord | null>;
    upsertBusiness(input: {
      name: string;
      locale: string;
      currency: string;
      contact: Record<string, unknown>;
      at: number;
    }): Promise<BusinessRecord>;
    listLocations(): Promise<readonly LocationRecord[]>;
    getLocation(id: string): Promise<LocationRecord | null>;
    createLocation(input: {
      id?: string;
      name: string;
      address: Record<string, unknown>;
      zone: string;
      contact?: Record<string, unknown>;
      active?: boolean;
      at: number;
    }): Promise<LocationRecord>;
    updateLocation(
      id: string,
      input: {
        name?: string;
        address?: Record<string, unknown>;
        contact?: Record<string, unknown>;
        active?: boolean;
        at: number;
      },
    ): Promise<LocationRecord | null>;
    listDepartments(locationId: string): Promise<readonly DepartmentRecord[]>;
    getDepartment(id: string): Promise<DepartmentRecord | null>;
    createDepartment(input: {
      locationId: string;
      name: string;
      contact?: Record<string, unknown>;
      at: number;
    }): Promise<DepartmentCreateOutcome>;
    updateDepartment(
      id: string,
      input: {
        name?: string;
        contact?: Record<string, unknown>;
        at: number;
      },
    ): Promise<DepartmentUpdateOutcome>;
    getHoursConfig(locationId: string): Promise<LocationHoursConfig | null>;
    saveHours(input: {
      locationId: string;
      week: readonly WeekDayHours[];
      exceptions: readonly ExceptionHours[];
      zone: string;
      at: number;
    }): Promise<LocationHoursConfig | null>;
  };
  readonly catalog: {
    listCategories(): Promise<readonly CatalogCategoryRecord[]>;
    getCategory(id: string): Promise<CatalogCategoryRecord | null>;
    createCategory(input: {
      name: string;
      parentId: string | null;
      position: number;
      at: number;
    }): Promise<CatalogCategoryRecord>;
    updateCategory(
      id: string,
      input: {
        name?: string;
        parentId?: string | null;
        position?: number;
        at: number;
      },
    ): Promise<CatalogCategoryRecord | null>;
    listServices(): Promise<readonly CatalogServiceRecord[]>;
    getService(id: string): Promise<CatalogServiceRecord | null>;
    createService(input: {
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
    }): Promise<CatalogServiceRecord>;
    updateService(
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
    ): Promise<CatalogServiceRecord | null>;
    listOfferings(serviceId: string): Promise<readonly CatalogOfferingRecord[]>;
    getOffering(serviceId: string, locationId: string): Promise<CatalogOfferingRecord | null>;
    saveOffering(input: {
      serviceId: string;
      locationId: string;
      amount: number | null;
      currency: string;
      visible: boolean;
      at: number;
    }): Promise<CatalogOfferingRecord>;
    listOfferingHistory(
      serviceId: string,
      locationId: string,
    ): Promise<readonly CatalogOfferingHistoryRecord[]>;
    getOfferingSnapshot(
      serviceId: string,
      locationId: string,
      version: number,
    ): Promise<CatalogOfferingHistoryRecord | null>;
    listPackageLines(packageServiceId?: string): Promise<readonly CatalogPackageLineRecord[]>;
    createPackageLine(input: {
      packageServiceId: string;
      itemServiceId: string;
      units: number;
      at: number;
    }): Promise<{ status: "ok"; line: CatalogPackageLineRecord } | { status: "exists" }>;
    listExtras(serviceId: string): Promise<readonly CatalogExtraRecord[]>;
    createExtra(input: {
      serviceId: string;
      name: string;
      price: number;
      minutes: number;
      limit: number;
      at: number;
    }): Promise<CatalogExtraRecord>;
  };
  readonly help: {
    listArticles(): Promise<readonly HelpArticleRecord[]>;
    listGuides(): Promise<readonly HelpGuideRecord[]>;
    getGuide(key: string): Promise<HelpGuideRecord | null>;
    getProgress(userId: string, guideKey: string): Promise<HelpProgressRecord | null>;
    saveProgress(input: {
      userId: string;
      guideKey: string;
      step: string;
      at: number;
    }): Promise<HelpProgressRecord>;
  };
  readonly setup: {
    getSingleton(): Promise<SetupRecord>;
    setPreset(input: { presetKey: string; presetNumber: number; at: number }): Promise<SetupRecord>;
    update(input: {
      step: string;
      completed: Record<string, unknown>;
      version: number;
      updatedAt: number;
    }): Promise<SetupRecord>;
    getCheck(key: string): Promise<SetupCheckRecord | null>;
    listChecks(): Promise<readonly SetupCheckRecord[]>;
    upsertCheck(input: {
      key: string;
      observed: number;
      status: "passed" | "blocked" | "warning";
      reason: string | null;
      target: string;
      at: number;
    }): Promise<SetupCheckRecord>;
  };
  readonly presets: {
    listPresets(): Promise<readonly PresetRecord[]>;
    getPreset(key: string, number: number): Promise<PresetRecord | null>;
    getLatestPreset(key: string): Promise<PresetRecord | null>;
    insertPresetIfAbsent(input: {
      key: string;
      number: number;
      title: string;
      description: string;
      modules: Readonly<Record<string, unknown>>;
      vocabulary: Readonly<Record<string, unknown>>;
      templates: readonly Readonly<Record<string, unknown>>[];
      pages: readonly Readonly<Record<string, unknown>>[];
      defaults: Readonly<Record<string, unknown>>;
      createdAt: number;
    }): Promise<PresetRecord | null>;
    getApplication(runKey: string): Promise<PresetApplicationRecord | null>;
    listApplications(presetKey?: string): Promise<readonly PresetApplicationRecord[]>;
    recordApplication(input: {
      runKey: string;
      presetKey: string;
      presetNumber: number;
      baseline: Record<string, unknown>;
      report: Record<string, unknown>;
      at: number;
    }): Promise<void>;
  };
  readonly templates: {
    getTemplate(id: string): Promise<TemplateRecord | null>;
    getTemplateByKey(key: string): Promise<TemplateRecord | null>;
    listTemplates(): Promise<readonly TemplateRecord[]>;
    createTemplate(input: {
      key: string;
      kind: TemplateKind;
      title: string;
      purpose: string;
      industry: string;
      ownerUserId: string | null;
      content: Record<string, unknown>;
      requires: Record<string, unknown>;
      rights: string;
      createdByUserId: string | null;
      at: number;
    }): Promise<
      | {
          status: "ok";
          template: TemplateRecord;
          version: TemplateVersionRecord;
        }
      | { status: "key_conflict" }
    >;
    getVersion(id: string): Promise<TemplateVersionRecord | null>;
    getVersionByNumber(templateId: string, number: number): Promise<TemplateVersionRecord | null>;
    listVersions(templateId: string): Promise<readonly TemplateVersionRecord[]>;
    getLatestVersion(templateId: string): Promise<TemplateVersionRecord | null>;
    createVersion(input: {
      templateId: string;
      content: Record<string, unknown>;
      requires: Record<string, unknown>;
      rights: string;
      createdByUserId: string | null;
      at: number;
    }): Promise<{ status: "ok"; version: TemplateVersionRecord } | { status: "template_missing" }>;
    getImportResult(runId: string): Promise<TemplateImportResultRecord | null>;
    recordImport(input: {
      runId: string;
      templateVersionId: string;
      targetDesignId: string;
      mode: "copy" | "linked";
      result: Record<string, unknown>;
      mappings: readonly { source: string; destination: string }[];
      at: number;
    }): Promise<void>;
  };
  readonly search: {
    getIndexState(audience: SearchAudience): Promise<SearchIndexStateRecord>;
    ensureActiveGeneration(input: { audience: SearchAudience; at: number }): Promise<number>;
    listRows(input: {
      audience: SearchAudience;
      generation: number;
      locale: string;
    }): Promise<readonly SearchRowRecord[]>;
    replaceGeneration(input: {
      audience: SearchAudience;
      generation: number;
      rows: readonly {
        readonly subject: string;
        readonly locale: string;
        readonly projection: Record<string, unknown>;
      }[];
      at: number;
    }): Promise<{ previousGeneration: number; activeGeneration: number }>;
    upsertRow(input: {
      audience: SearchAudience;
      subject: string;
      locale: string;
      generation: number;
      projection: Record<string, unknown>;
      at: number;
    }): Promise<void>;
    deleteRow(input: {
      audience: SearchAudience;
      subject: string;
      locale: string;
      generation: number;
    }): Promise<void>;
    deleteRowsForSubject(input: { audience: SearchAudience; subject: string }): Promise<number>;
    incrementMetric(input: {
      day: string;
      termKey: string;
      scope: SearchAudience;
      resultsDelta: number;
      clicksDelta: number;
      at: number;
    }): Promise<void>;
    incrementZeroResult(input: { day: string; scope: SearchAudience; at: number }): Promise<void>;
  };
  readonly seo: {
    getMeta(subject: string, locale: string): Promise<SeoMetaRecord | null>;
    listMeta(): Promise<readonly SeoMetaRecord[]>;
    upsertMeta(input: {
      subject: string;
      locale: string;
      title: string;
      description: string;
      canonical: string | null;
      socialImageAssetVersionId: string | null;
      indexable: boolean;
      schema: Record<string, unknown>;
      updatedByUserId: string | null;
      at: number;
    }): Promise<SeoMetaRecord>;
    insertScanBatch(input: {
      releaseId: string;
      scanId: string;
      checkedAt: number;
      entries: readonly {
        readonly url: string;
        readonly result: SeoScanResult;
        readonly detail: Record<string, unknown> | null;
      }[];
      at: number;
    }): Promise<readonly SeoScanRecord[]>;
    listScans(releaseId: string): Promise<readonly SeoScanRecord[]>;
    listApprovedOrigins(): Promise<readonly SeoApprovedOriginRecord[]>;
    replaceApprovedOrigins(input: {
      origins: readonly string[];
      createdByUserId: string | null;
      at: number;
    }): Promise<readonly SeoApprovedOriginRecord[]>;
    insertLinkFindings(input: {
      scanId: string;
      releaseId: string;
      checkedAt: number;
      findings: readonly {
        readonly sourceUrl: string;
        readonly sourcePageKey: string;
        readonly sourceKind: "page" | "menu";
        readonly nodeIds: readonly string[];
        readonly linkKind: "internal" | "external";
        readonly target: string;
        readonly resolvedPath: string | null;
        readonly result: SeoLinkResult;
        readonly detail: Record<string, unknown> | null;
      }[];
      at: number;
    }): Promise<readonly SeoLinkFindingRecord[]>;
    listLinkFindings(scanId: string): Promise<readonly SeoLinkFindingRecord[]>;
    listPreviewProviders(): Promise<readonly SeoPreviewProviderRecord[]>;
    upsertPreviewProvider(input: {
      key: string;
      kind: SeoPreviewProviderKind;
      label: string;
      state: SeoPreviewProviderState;
      updatedByUserId: string | null;
      at: number;
    }): Promise<SeoPreviewProviderRecord>;
  };
  readonly siteDiagnostics: {
    getRun(id: string): Promise<SiteDiagnosticRunRecord | null>;
    getLatestRun(releaseId: string): Promise<SiteDiagnosticRunRecord | null>;
    createRun(input: {
      releaseId: string;
      generation: number;
      summary: Record<string, unknown>;
      createdByUserId: string | null;
      at: number;
      findings: readonly {
        readonly category: SiteDiagnosticCategory;
        readonly rule: string;
        readonly severity: SiteDiagnosticSeverity;
        readonly subject: string;
        readonly nodeId: string | null;
        readonly message: string;
        readonly detail: Record<string, unknown>;
      }[];
    }): Promise<SiteDiagnosticRunRecord>;
    listFindings(runId: string): Promise<readonly SiteDiagnosticFindingRecord[]>;
    ensureManualChecks(input: {
      releaseId: string;
      checks: readonly { readonly key: string; readonly label: string }[];
      at: number;
    }): Promise<readonly SiteManualCheckRecord[]>;
    listManualChecks(releaseId: string): Promise<readonly SiteManualCheckRecord[]>;
    upsertManualCheck(input: {
      releaseId: string;
      key: string;
      label: string;
      status: SiteManualCheckStatus;
      note: string | null;
      updatedByUserId: string | null;
      at: number;
    }): Promise<SiteManualCheckRecord>;
  };
  readonly siteAdmin: {
    listCookieCategories(): Promise<readonly SiteCookieCategoryRecord[]>;
    getCookieCategory(key: string): Promise<SiteCookieCategoryRecord | null>;
    listScripts(): Promise<readonly SiteScriptRecord[]>;
    getScript(id: string): Promise<SiteScriptRecord | null>;
    createScript(input: {
      provider: string;
      purpose: string;
      placement: "head" | "body_start" | "body_end";
      origin: string;
      consentCategory: string;
      digest: string;
      at: number;
    }): Promise<SiteScriptRecord>;
    setScriptApproval(input: {
      id: string;
      approvedByUserId: string | null;
      at: number;
    }): Promise<SiteScriptRecord | null>;
    setScriptEnabled(input: {
      id: string;
      enabled: boolean;
      at: number;
    }): Promise<SiteScriptRecord | null>;
    listLegalPages(): Promise<readonly SiteLegalPageRecord[]>;
    getLatestLegalPage(kind: string, locale: string): Promise<SiteLegalPageRecord | null>;
    createLegalPage(input: {
      kind: string;
      locale: string;
      pageKey: string;
      title: string;
      body: string;
      at: number;
    }): Promise<SiteLegalPageRecord>;
  };
  readonly site: {
    listPages(): Promise<readonly SitePageRecord[]>;
    getPolicy(): Promise<SitePolicyRecord>;
    updatePolicy(input: {
      maintenance: boolean;
      message: string;
      retryAt: number | null;
      updatedByUserId: string | null;
      at: number;
    }): Promise<SitePolicyRecord>;
    getPage(key: string): Promise<SitePageRecord | null>;
    upsertPage(input: {
      key: string;
      access?: "public" | "protected" | "password";
      layoutKey?: string;
      passwordHash?: string | null;
      at: number;
    }): Promise<SitePageRecord>;
    listErrors(): Promise<readonly SiteErrorRecord[]>;
    getError(status: number): Promise<SiteErrorRecord | null>;
    upsertError(input: {
      status: 401 | 403 | 404 | 500;
      title: string;
      message: string;
      layoutKey: string;
      at: number;
    }): Promise<SiteErrorRecord>;
    getLive(): Promise<SiteLiveRecord>;
    getRelease(id: string): Promise<SiteReleaseRecord | null>;
    getReleaseManifest(id: string): Promise<Record<string, unknown> | null>;
    listReleases(): Promise<readonly SiteReleaseRecord[]>;
    listRoutes(releaseId: string): Promise<readonly SiteRouteRecord[]>;
    listDependencies(releaseId: string): Promise<readonly SiteDependencyRecord[]>;
    listLivePublishedActions(): Promise<readonly SitePublishedActionRecord[]>;
    createRelease(input: {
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
    }): Promise<SiteCreateReleaseOutcome>;
    activateRelease(input: {
      releaseId: string;
      baseGeneration: number;
      at: number;
    }): Promise<SiteActivateOutcome>;
    createReadyRelease(input: {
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
    }): Promise<SiteCreateReleaseOutcome>;
    markReleaseFailed(input: {
      releaseId: string;
      failureCode: string;
      failureDetail: Record<string, unknown>;
      at: number;
    }): Promise<SiteReleaseRecord | null>;
    listSchedules(): Promise<readonly SiteScheduleRecord[]>;
    getSchedule(id: string): Promise<SiteScheduleRecord | null>;
    createSchedule(input: {
      action: SiteScheduleAction;
      scope: SiteScheduleScope;
      pageKey: string | null;
      locale: string | null;
      releaseId: string | null;
      baseGeneration: number;
      baseReleaseId: string | null;
      scheduledAt: number;
      at: number;
    }): Promise<SiteScheduleRecord>;
    markScheduleApplied(input: {
      id: string;
      appliedGeneration: number;
      at: number;
    }): Promise<SiteScheduleRecord | null>;
    markScheduleMissed(input: {
      id: string;
      failureCode: string;
      failureDetail: Record<string, unknown>;
      at: number;
    }): Promise<SiteScheduleRecord | null>;
    markScheduleFailed(input: {
      id: string;
      failureCode: string;
      failureDetail: Record<string, unknown>;
      at: number;
    }): Promise<SiteScheduleRecord | null>;
    cancelSchedule(input: { id: string; at: number }): Promise<SiteScheduleRecord | null>;
  };
  readonly navigation: {
    getOrCreateMenu(input: {
      key: string;
      locale: string;
      at: number;
    }): Promise<{ readonly menu: MenuRecord; readonly created: boolean }>;
    getMenu(id: string): Promise<MenuRecord | null>;
    listMenus(): Promise<readonly MenuRecord[]>;
    getRevision(id: string): Promise<MenuRevisionRecord | null>;
    listRevisions(menuId: string): Promise<readonly MenuRevisionRecord[]>;
    listTargets(revisionId: string): Promise<readonly MenuTargetEntityRecord[]>;
    createRevision(input: {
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
    }): Promise<MenuRevisionCreateOutcome>;
    publishRevision(input: {
      menuId: string;
      revisionId: string;
      at: number;
    }): Promise<MenuPublishOutcome>;
  };
  readonly studio: {
    getOrCreateDesign(input: {
      pageKey: string;
      locale: string;
      at: number;
    }): Promise<{ readonly design: DesignRecord; readonly created: boolean }>;
    getDesign(id: string): Promise<DesignRecord | null>;
    listDesigns(): Promise<readonly DesignRecord[]>;
    getRevision(id: string): Promise<DesignRevisionRecord | null>;
    listRevisions(designId: string): Promise<readonly DesignRevisionRecord[]>;
    listHeadRevisions(): Promise<readonly DesignRevisionRecord[]>;
    createRevision(input: {
      designId: string;
      baseRevisionId: string | null;
      schemaVersion: number;
      tree: Record<string, unknown>;
      authorUserId: string;
      issues: readonly DesignIssueRecord[];
      bindings: readonly {
        readonly nodeId: string;
        readonly prop: string;
        readonly fieldId: string;
        readonly sourceKey: string;
        readonly subfield?: string | null;
      }[];
      at: number;
    }): Promise<DesignRevisionCreateOutcome>;
    releaseRevision(input: {
      designId: string;
      revisionId: string;
      at: number;
    }): Promise<DesignReleaseOutcome>;
    listBindings(revisionId: string): Promise<readonly DesignBindingRecord[]>;
    getSharedSection(key: string): Promise<DesignSharedSectionRecord | null>;
    listSharedSections(): Promise<readonly DesignSharedSectionRecord[]>;
    createSharedSection(input: {
      key: string;
      content: Record<string, unknown>;
      userId: string;
      at: number;
    }): Promise<DesignSharedSectionRecord | null>;
    updateSharedSection(input: {
      key: string;
      content: Record<string, unknown>;
      userId: string;
      at: number;
      expectedRevision: number;
    }): Promise<DesignSharedSectionRecord | null>;
  };
  readonly cms: {
    listCollections(): Promise<readonly CmsCollectionRecord[]>;
    getCollection(
      key: string,
    ): Promise<readonly [CmsCollectionRecord, CmsSchemaRecord | null] | null>;
    createCollection(input: {
      key: string;
      fields: readonly CmsSchemaFieldInputRecord[];
      at: number;
    }): Promise<{ collection: CmsCollectionRecord; schema: CmsSchemaRecord } | null>;
    updateSchema(input: {
      collectionKey: string;
      fields: readonly CmsSchemaFieldInputRecord[];
      at: number;
    }): Promise<CmsSchemaUpdateOutcome>;
    getSchema(id: string): Promise<CmsSchemaRecord | null>;
    listSchemas(collectionKey: string): Promise<readonly CmsSchemaRecord[]>;
    listLatestEntryRevisions(
      collectionKey: string,
    ): Promise<
      readonly { readonly entry: CmsEntryRecord; readonly revision: CmsEntryRevisionRecord }[]
    >;
    createSchemaMigration(input: {
      collectionKey: string;
      fromSchemaId: string;
      proposedFields: readonly CmsSchemaFieldRecord[];
      report: Record<string, unknown>;
      state: CmsSchemaMigrationState;
      at: number;
    }): Promise<CmsSchemaMigrationRecord>;
    getSchemaMigration(id: string): Promise<CmsSchemaMigrationRecord | null>;
    listSchemaMigrations(collectionKey: string): Promise<readonly CmsSchemaMigrationRecord[]>;
    updateSchemaMigration(input: {
      id: string;
      state: CmsSchemaMigrationState;
      promotedSchemaId?: string | null;
      report?: Record<string, unknown>;
      at: number;
    }): Promise<CmsSchemaMigrationRecord | null>;
    applySchemaMigration(input: {
      collectionKey: string;
      fromSchemaId: string;
      fields: readonly CmsSchemaFieldRecord[];
      revisionUpdates: readonly {
        readonly revisionId: string;
        readonly entryId: string;
        readonly data: Record<string, unknown>;
      }[];
      uniqueClaims: readonly {
        readonly fieldId: string;
        readonly scope: string;
        readonly value: string;
        readonly ownerEntryId: string;
      }[];
      at: number;
    }): Promise<CmsSchemaMigrationApplyOutcome>;
    createBinding(input: {
      collectionKey: string;
      fieldId: string;
      consumer: string;
      at: number;
    }): Promise<CmsBindingCreateOutcome>;
    listBindings(collectionKey: string): Promise<readonly CmsBindingRecord[]>;
    listFieldConsumers(collectionKey: string, fieldId: string): Promise<readonly string[]>;
    createEntryStub(input: {
      id: string;
      collectionKey: string;
      at: number;
    }): Promise<CmsEntryRecord | null>;
    createEntryRevision(input: {
      collectionKey: string;
      entryId?: string | null;
      schemaId?: string | null;
      locale: string;
      values: Readonly<Record<string, unknown>>;
      canWrite?: (field: CmsSchemaFieldRecord) => boolean;
      at: number;
    }): Promise<CmsEntryRevisionOutcome>;
    listRelationsForRevision(revisionId: string): Promise<readonly CmsRelationRecord[]>;
    getEntry(id: string): Promise<CmsEntryRecord | null>;
    getEntryRevision(id: string): Promise<CmsEntryRevisionRecord | null>;
    listEntryRevisions(entryId: string): Promise<readonly CmsEntryRevisionRecord[]>;
    listEntryRevisionsForCollection(
      collectionKey: string,
      locale?: string,
    ): Promise<readonly { entry: CmsEntryRecord; revision: CmsEntryRevisionRecord }[]>;
    getLatestEntryRevisionForLocale(
      entryId: string,
      locale: string,
    ): Promise<CmsEntryRevisionRecord | null>;
    getPublicationById(id: string): Promise<CmsPublicationRecord | null>;
    getPublicationForEntryLocale(
      collectionKey: string,
      entryId: string,
      locale: string,
    ): Promise<CmsPublicationRecord | null>;
    listPublications(
      collectionKey: string,
      entryId?: string,
    ): Promise<readonly CmsPublicationRecord[]>;
    upsertPublication(input: {
      collectionKey: string;
      entryId: string;
      revisionId: string;
      locale: string;
      templatePageKey: string;
      pageKey: string;
      slug: string;
      path: string;
      expiresAt: number | null;
      at: number;
    }): Promise<CmsPublicationRecord>;
    listPublicationBindings(publicationId: string): Promise<readonly CmsPublicationBindingRecord[]>;
    replacePublicationBindings(input: {
      publicationId: string;
      bindings: readonly {
        readonly nodeId: string;
        readonly prop: string;
        readonly fieldId: string;
        readonly sourceKey: string;
      }[];
      at: number;
    }): Promise<readonly CmsPublicationBindingRecord[]>;
    publishEntryRevision(input: {
      entryId: string;
      revisionId: string;
      locale: string;
      at: number;
    }): Promise<CmsEntryRevisionRecord | null>;
    clearPublication(input: {
      publicationId: string;
      state: "expired" | "removed";
      at: number;
    }): Promise<CmsPublicationRemovalRecord | null>;
    expirePublicationsForRemoval(input: {
      scope: "page" | "site";
      pageKey: string | null;
      locale: string | null;
      at: number;
    }): Promise<readonly CmsPublicationRemovalRecord[]>;
  };
  readonly brand: {
    createRevision(input: {
      id?: string;
      parentId?: string | null;
      tokens: Readonly<Record<string, unknown>>;
      logoVersionId?: string | null;
      at: number;
    }): Promise<BrandRevisionCreateOutcome>;
    getRevision(id: string): Promise<BrandRevisionRecord | null>;
    listRevisions(): Promise<readonly BrandRevisionRecord[]>;
    getLatestRevision(): Promise<BrandRevisionRecord | null>;
    getPublishedRevision(): Promise<BrandRevisionRecord | null>;
    publishRevision(id: string, at: number): Promise<BrandPublishOutcome>;
    getFontAvailability(): Promise<{
      readonly approvedFamilies: readonly string[];
      readonly registeredFamilies: readonly string[];
    }>;
    listFontFaces(): Promise<readonly FontFaceRecord[]>;
    getFontFace(id: string): Promise<FontFaceRecord | null>;
    createFontFace(input: {
      family: string;
      weight: number;
      assetVersionId: string;
      rightsRef: string;
      reviewed: boolean;
      at: number;
    }): Promise<FontFaceRecord>;
    updateFontFace(input: {
      id: string;
      rightsRef?: string;
      reviewed?: boolean;
      at: number;
    }): Promise<FontFaceRecord | null>;
    deleteFontFace(id: string): Promise<boolean>;
    listIcons(): Promise<readonly IconRecord[]>;
    getIcon(key: string): Promise<IconRecord | null>;
    upsertIcon(input: { key: string; assetVersionId: string; at: number }): Promise<IconRecord>;
    deleteIcon(key: string): Promise<boolean>;
  };
  readonly media: {
    listFolders(): Promise<readonly FolderRecord[]>;
    getFolder(id: string): Promise<FolderRecord | null>;
    createFolder(input: {
      parentId: string | null;
      name: string;
      at: number;
    }): Promise<FolderRecord>;
    updateFolder(input: {
      id: string;
      parentId?: string | null;
      name?: string;
      at: number;
    }): Promise<FolderRecord | null>;
    deleteFolder(id: string): Promise<boolean>;
    countChildFolders(parentId: string): Promise<number>;
    countAssetsInFolder(folderId: string): Promise<number>;
    createAsset(input: {
      id?: string;
      folderId?: string | null;
      kind?: string;
      title: string;
      alt: string;
      tags: readonly string[];
      visibility: AssetVisibility;
      at: number;
    }): Promise<AssetRecord>;
    importAsset(input: {
      id: string;
      kind: string;
      title: string;
      alt: string;
      tags: readonly string[];
      visibility: AssetVisibility;
      currentVersionId: string | null;
      createdAt: number;
      updatedAt: number;
      blobs: readonly {
        id: string;
        digest: string;
        visibility: AssetVisibility;
        blobKey: string;
        size: number;
        contentType: string;
        width: number | null;
        height: number | null;
        createdAt: number;
        updatedAt: number;
      }[];
      versions: readonly {
        id: string;
        uploadId: string;
        blobId: string;
        digest: string;
        focus: Record<string, unknown>;
        crop: Record<string, unknown>;
        processing: Record<string, unknown>;
        createdAt: number;
        updatedAt: number;
      }[];
      variants: readonly {
        id: string;
        versionId: string;
        recipe: string;
        blobId: string;
        blobKey: string;
        digest: string;
        size: number;
        contentType: string;
        width: number | null;
        height: number | null;
        createdAt: number;
        updatedAt: number;
      }[];
    }): Promise<AssetRecord>;
    getAsset(id: string): Promise<AssetRecord | null>;
    updateAsset(input: {
      id: string;
      title?: string;
      alt?: string;
      tags?: readonly string[];
      folderId?: string | null;
      at: number;
    }): Promise<AssetRecord | null>;
    listAssets(): Promise<readonly AssetRecord[]>;
    usedStorageBytes(): Promise<number>;
    createUpload(input: {
      id?: string;
      assetId: string;
      filename: string;
      declaredSize: number;
      contentType: string;
      expiresAt: number;
      quotaBytes: number;
      at: number;
    }): Promise<CreateUploadOutcome>;
    getUpload(id: string): Promise<UploadRecord | null>;
    markUploadRejected(id: string, errorCode: string, at: number): Promise<UploadRecord | null>;
    markUploadExpired(id: string, at: number): Promise<UploadRecord | null>;
    markUploadQuarantined(input: {
      uploadId: string;
      digest: string;
      width: number | null;
      height: number | null;
      contentType: string;
      quarantineKey: string;
      at: number;
    }): Promise<UploadRecord | null>;
    finalizeUpload(input: {
      assetId: string;
      uploadId: string;
      alt: string;
      focus: Record<string, unknown>;
      crop: Record<string, unknown>;
      processing: Record<string, unknown>;
      at: number;
    }): Promise<FinalizeUploadOutcome>;
    getVersion(id: string): Promise<AssetVersionRecord | null>;
    listVersions(assetId: string): Promise<readonly AssetVersionRecord[]>;
    recordAssetUsage(input: {
      versionId: string;
      consumer: string;
      at: number;
    }): Promise<AssetUsageRecord>;
    listAssetUsages(
      assetId: string,
      versionId?: string | null,
    ): Promise<readonly AssetUsageRecord[]>;
    listVariants(versionId: string): Promise<readonly VariantRecord[]>;
    getVariant(versionId: string, recipe: string): Promise<VariantRecord | null>;
    getBlob(id: string): Promise<BlobRecord | null>;
    findBlobByDigest(digest: string, visibility: AssetVisibility): Promise<BlobRecord | null>;
    createQuarantinedBlob(input: {
      digest: string;
      visibility: AssetVisibility;
      blobKey: string;
      size: number;
      contentType: string;
      width: number;
      height: number;
      at: number;
    }): Promise<BlobRecord>;
    getOrCreateCleanBlob(input: {
      digest: string;
      visibility: AssetVisibility;
      blobKey: string;
      size: number;
      contentType: string;
      width: number | null;
      height: number | null;
      at: number;
    }): Promise<BlobRecord>;
    upsertVariant(input: {
      versionId: string;
      recipe: string;
      blobId: string;
      blobKey: string;
      digest: string;
      size: number;
      contentType: string;
      width: number | null;
      height: number | null;
      at: number;
    }): Promise<VariantRecord>;
    completeMediaProcess(input: {
      uploadId: string;
      versionId: string;
      assetId: string;
      at: number;
    }): Promise<{ readonly upload: UploadRecord | null; readonly asset: AssetRecord | null }>;
    syncBatchItemForUpload(input: {
      uploadId: string;
      state: string;
      errorCode: string | null;
      at: number;
    }): Promise<void>;
    getBatch(id: string): Promise<AssetBatchRecord | null>;
    getBatchByKey(batchKey: string): Promise<AssetBatchRecord | null>;
    listBatches(): Promise<readonly AssetBatchRecord[]>;
    createBatch(input: {
      batchKey: string | null;
      folderId: string | null;
      visibility: AssetVisibility;
      items: readonly {
        itemIndex: number;
        assetId: string;
        uploadId: string;
        filename: string;
        contentType: string;
        declaredSize: number;
      }[];
      at: number;
    }): Promise<AssetBatchRecord>;
    listBatchItems(batchId: string): Promise<readonly AssetBatchItemRecord[]>;
    getBatchItem(batchId: string, itemId: string): Promise<AssetBatchItemRecord | null>;
    retryBatchItem(input: {
      batchId: string;
      itemId: string;
      uploadId: string;
      at: number;
    }): Promise<AssetBatchItemRecord | null>;
  };
  readonly localization: {
    listLocales(): Promise<readonly LocaleConfigRecord[]>;
    getLocale(tag: string): Promise<LocaleConfigRecord | null>;
    upsertLocale(input: {
      tag: string;
      fallback?: string | null;
      enabled?: boolean;
      default?: boolean;
      at: number;
    }): Promise<LocaleUpsertOutcome>;
    listSources(): Promise<readonly TranslationSourceRecord[]>;
    getSource(subject: string): Promise<TranslationSourceRecord | null>;
    saveSource(input: {
      subject: string;
      fields: Record<string, unknown>;
      requiredFields: readonly string[];
      at: number;
    }): Promise<TranslationSourceRecord>;
    listTranslations(subject?: string): Promise<readonly TranslationRecord[]>;
    getLocalPath(locale: string, path: string): Promise<LocalPathRecord | null>;
    getLocalPathForSubject(subject: string, locale: string): Promise<LocalPathRecord | null>;
    saveTranslation(input: {
      subject: string;
      locale: string;
      sourceVersion: number;
      fields: Record<string, unknown>;
      path?: string;
      at: number;
    }): Promise<TranslationSaveOutcome>;
    approveTranslation(input: {
      subject: string;
      locale: string;
      sourceVersion: number;
      at: number;
    }): Promise<TranslationApproveOutcome>;
  };
  readonly telemetry: {
    recordSpan(input: TimingSpanInput): Promise<TimingSpanRecord>;
    listRecent(limit?: number): Promise<readonly TimingSpanRecord[]>;
    listByTrace(trace: string, limit?: number): Promise<readonly TimingSpanRecord[]>;
  };
  readonly scopeRecords: {
    create(input: ScopeRecordCreateInput): Promise<ScopeRecord>;
    get(id: string): Promise<ScopeRecord | null>;
    list(): Promise<readonly ScopeRecord[]>;
    listOwnedBy(ownerUserId: string): Promise<readonly ScopeRecord[]>;
    deleteOwnedBy(ownerUserId: string): Promise<number>;
    userExists(userId: string): Promise<boolean>;
  };
  readonly notifications: {
    fanOut(input: NoticeFanOutInput): Promise<NoticeFanOutResult>;
    createForRecipient(input: NoticeRecipientInput): Promise<NoticeRecipientResult>;
    listForRecipient(
      recipientUserId: string,
      filter?: NoticeListFilter,
    ): Promise<readonly NoticeRecord[]>;
    countUnread(recipientUserId: string): Promise<number>;
    markRead(input: {
      noticeId: string;
      recipientUserId: string;
      at: number;
    }): Promise<MarkNoticeReadOutcome>;
  };
  readonly privacy: {
    listPolicies(): Promise<readonly PrivacyPolicyRecord[]>;
    getDecision(input: {
      subject: string;
      purpose: string;
      channel: string;
    }): Promise<PrivacyDecision>;
    setPreference(input: PrivacySetInput): Promise<PrivacySetOutcome>;
    listConsentsForSubject(subject: string): Promise<readonly PrivacyConsentRecord[]>;
    listFieldMasks(): Promise<readonly FieldMaskRecord[]>;
    upsertFieldMask(input: {
      resourceType: string;
      fieldKey: string;
      requiredAbility: string;
      mode: FieldMaskMode;
      masked: boolean;
      at: number;
    }): Promise<{ mask: FieldMaskRecord | null; policyRevision: number; changed: boolean }>;
    createRequest(input: {
      id?: string;
      subject: string;
      kind: string;
      due: number;
      state: string;
      holdReason?: string | null;
      verifiedVia: string;
      verifiedAt: number | null;
      at: number;
    }): Promise<PrivacyRequestRecord>;
    getRequest(id: string): Promise<PrivacyRequestRecord | null>;
    listRequests(input?: {
      kind?: string;
      subject?: string;
      limit?: number;
    }): Promise<readonly PrivacyRequestRecord[]>;
    updateRequest(input: {
      id: string;
      state: string;
      holdReason?: string | null;
      at: number;
    }): Promise<PrivacyRequestRecord | null>;
    createExport(input: {
      id?: string;
      requestId: string;
      subject: string;
      scopeKey: string;
      contributors: readonly PrivacyExportContributor[];
      payload: Record<string, unknown>;
      digest: string;
      tokenHash: string;
      expiresAt: number;
      at: number;
    }): Promise<PrivacyExportRecord>;
    getExportByTokenHash(tokenHash: string): Promise<PrivacyExportRecord | null>;
    getExportById(id: string): Promise<PrivacyExportRecord | null>;
    recordExportAccess(input: { id: string; at: number }): Promise<PrivacyExportRecord | null>;
    listExportsBefore(cutoff: number): Promise<readonly PrivacyExportRecord[]>;
    deleteExport(id: string): Promise<boolean>;
    eraseConsentForSubject(subject: string): Promise<{ preferences: number; consents: number }>;
    erasePreferenceFor(input: {
      subject: string;
      purpose: string;
      channel: string;
    }): Promise<number>;
    createHold(input: {
      id?: string;
      subject: string;
      dataClass: string;
      reason: string;
      createdByUserId: string | null;
      at: number;
    }): Promise<PrivacyHoldRecord>;
    getHold(id: string): Promise<PrivacyHoldRecord | null>;
    listHolds(input?: {
      subject?: string;
      state?: "active" | "released";
    }): Promise<readonly PrivacyHoldRecord[]>;
    releaseHold(input: {
      id: string;
      releasedByUserId: string | null;
      reason?: string;
      at: number;
    }): Promise<PrivacyHoldRecord | null>;
    listActiveHolds(subject: string): Promise<readonly PrivacyHoldRecord[]>;
    upsertRetentionRule(input: {
      dataClass: string;
      retentionDays: number;
      action: "delete" | "anonymize";
      enabled: boolean;
      at: number;
    }): Promise<PrivacyRetentionRuleRecord>;
    listRetentionRules(): Promise<readonly PrivacyRetentionRuleRecord[]>;
    getRetentionRule(dataClass: string): Promise<PrivacyRetentionRuleRecord | null>;
    listCompletedRequestsBefore(cutoff: number): Promise<readonly PrivacyRequestRecord[]>;
    deleteRequest(id: string): Promise<boolean>;
    insertErasureEvents(input: {
      requestId: string;
      subject: string;
      at: number;
      trace: string;
      results: readonly {
        dataClass: string;
        action: PrivacyErasureAction;
        affected: number;
        holdReason: string | null;
      }[];
    }): Promise<readonly PrivacyErasureEventRecord[]>;
    listErasureEvents(input?: {
      requestId?: string;
      subject?: string;
    }): Promise<readonly PrivacyErasureEventRecord[]>;
  };
  readonly serviceIdentities: {
    list(): Promise<readonly ServiceIdentityRecord[]>;
    get(id: string): Promise<ServiceIdentityRecord | null>;
    getByName(name: string): Promise<ServiceIdentityRecord | null>;
    getByTokenHash(tokenHash: string): Promise<ServiceIdentityRecord | null>;
    create(input: {
      id?: string;
      name: string;
      tokenHash: string;
      keyPrefix: string;
      abilities: readonly string[];
      scopeKey: string;
      expiresAt: number | null;
      at: number;
    }): Promise<ServiceIdentityRecord>;
    rotate(input: {
      id: string;
      tokenHash: string;
      keyPrefix: string;
      at: number;
    }): Promise<ServiceIdentityRecord | null>;
    revoke(input: { id: string; at: number }): Promise<ServiceIdentityRecord | null>;
  };
  readonly modules: {
    list(): Promise<readonly ModuleRecord[]>;
    getActivation(key: string): Promise<ModuleActivationRecord | null>;
    registeredRoutes(): Promise<readonly string[]>;
    registeredSearch(): Promise<readonly string[]>;
    registerManifest(input: {
      key: string;
      version: string;
      requires: readonly ModuleRequirement[];
      provides: Readonly<Record<string, unknown>>;
      configSchema: Readonly<Record<string, unknown>>;
      extensionKey: string;
      at: number;
    }): Promise<ModuleRecord | null>;
    applyTransition(input: ModuleTransitionInput): Promise<ModuleTransitionOutcome>;
    recordFailure(input: ModuleFailureRecord): Promise<void>;
  };
  readonly interactive: {
    createInstrument(input: {
      id?: string;
      key: string;
      version: number;
      name: string;
      kind: "screening" | "calculator" | "quiz" | "survey" | "eligibility";
      formVersionId: string;
      rules: Record<string, unknown>;
      outputs: Record<string, unknown>;
      scale: number | null;
      at: number;
    }): Promise<InstrumentRecord>;
    getInstrument(id: string): Promise<InstrumentRecord | null>;
    getInstrumentByKeyVersion(key: string, version: number): Promise<InstrumentRecord | null>;
    getLatestInstrumentByKey(key: string): Promise<InstrumentRecord | null>;
    listInstruments(): Promise<readonly InstrumentRecord[]>;
    listInstrumentsByFormVersion(formVersionId: string): Promise<readonly InstrumentRecord[]>;
    createAssessmentResult(input: {
      id?: string;
      instrumentId: string;
      submissionId: string | null;
      band: string;
      bandLabel: string;
      bandSummary: string;
      score: string | null;
      scoreFormatted: string | null;
      reasons: readonly Record<string, unknown>[];
      assumptions: readonly string[];
      nextStep: string;
      indicative: boolean;
      routeToHuman: boolean;
      currency: string | null;
      rounding: string | null;
      precision: number | null;
      at: number;
    }): Promise<AssessmentResultRecord>;
    getAssessmentResult(id: string): Promise<AssessmentResultRecord | null>;
    listAssessmentResultsForSubmission(
      submissionId: string,
    ): Promise<readonly AssessmentResultRecord[]>;
    listAssessmentResultsForInstrument(
      instrumentId: string,
    ): Promise<readonly AssessmentResultRecord[]>;
  };
  readonly portal: {
    createLink(input: {
      id?: string;
      userId: string;
      contactId: string;
      verifiedAt: number;
      at: number;
    }): Promise<PortalLinkRecord>;
    getLink(id: string): Promise<PortalLinkRecord | null>;
    getLinkForPair(userId: string, contactId: string): Promise<PortalLinkRecord | null>;
    updateLink(input: {
      id: string;
      verifiedAt?: number;
      revokedAt?: number | null;
      at: number;
    }): Promise<PortalLinkRecord | null>;
    listLinksForUser(userId: string): Promise<readonly PortalLinkRecord[]>;
    revokeLinksForContact(
      contactId: string,
      keepUserId: string | null,
      at: number,
    ): Promise<number>;
    createGrant(input: {
      id?: string;
      subject: string;
      resourceKey: string;
      actions: readonly string[];
      tokenHash: string;
      expiresAt: number;
      at: number;
    }): Promise<PortalAccessGrantRecord>;
    getGrant(id: string): Promise<PortalAccessGrantRecord | null>;
    getGrantByTokenHash(tokenHash: string): Promise<PortalAccessGrantRecord | null>;
    getGrantByTokenHashForUpdate(tokenHash: string): Promise<PortalAccessGrantRecord | null>;
    updateGrant(input: {
      id: string;
      usedAt?: number | null;
      revokedAt?: number | null;
      at: number;
    }): Promise<PortalAccessGrantRecord | null>;
    revokeActiveGrantsForContact(contactId: string, at: number): Promise<number>;
    createProfileCorrection(input: {
      id?: string;
      linkId: string;
      contactId: string;
      userId: string;
      changes: Record<string, string>;
      tokenHash: string;
      expiresAt: number;
      at: number;
    }): Promise<PortalProfileCorrectionRecord>;
    getProfileCorrection(id: string): Promise<PortalProfileCorrectionRecord | null>;
    getProfileCorrectionForUpdate(id: string): Promise<PortalProfileCorrectionRecord | null>;
    listPendingProfileCorrectionsForLink(
      linkId: string,
    ): Promise<readonly PortalProfileCorrectionRecord[]>;
    cancelPendingProfileCorrections(linkId: string, at: number): Promise<number>;
    updateProfileCorrection(input: {
      id: string;
      state: PortalProfileCorrectionState;
      verifiedAt?: number | null;
      appliedAt?: number | null;
      at: number;
    }): Promise<PortalProfileCorrectionRecord | null>;
  };
  readonly queue: {
    lockQueue(locationId: string, at: number): Promise<QueueStateRecord>;
    getQueueState(locationId: string): Promise<QueueStateRecord>;
    bumpQueueVersion(locationId: string, at: number): Promise<QueueStateRecord>;
    nextTicketNumber(locationId: string, day: string): Promise<number>;
    createTicket(input: {
      id?: string;
      locationId: string;
      day: string;
      number: number;
      bookingId: string | null;
      contactId: string | null;
      urgency: number;
      state: QueueTicketState;
      arrivedAt: number;
      at: number;
    }): Promise<QueueTicketRecord>;
    getTicket(id: string): Promise<QueueTicketRecord | null>;
    getTicketByBooking(bookingId: string): Promise<QueueTicketRecord | null>;
    listTickets(locationId: string, day: string): Promise<readonly QueueTicketRecord[]>;
    updateTicket(input: {
      id: string;
      state: QueueTicketState;
      calledAt?: number | null;
      completedAt?: number | null;
      at: number;
    }): Promise<QueueTicketRecord | null>;
    createWaitEntry(input: {
      id?: string;
      locationId: string;
      serviceId: string;
      contactId: string;
      window: { readonly start: number; readonly end: number };
      joinedAt: number;
      state: QueueWaitState;
      at: number;
    }): Promise<QueueWaitEntryRecord>;
    getWaitEntry(id: string): Promise<QueueWaitEntryRecord | null>;
    listWaitEntries(input?: {
      locationId?: string;
      serviceId?: string;
      state?: QueueWaitState;
    }): Promise<readonly QueueWaitEntryRecord[]>;
    updateWaitEntry(input: {
      id: string;
      state: QueueWaitState;
      at: number;
    }): Promise<QueueWaitEntryRecord | null>;
    createInvitation(input: {
      id?: string;
      entryId: string;
      locationId: string;
      serviceId: string;
      holdId: string;
      untilAt: number;
      state: QueueInvitationState;
      at: number;
    }): Promise<QueueInvitationRecord>;
    getInvitation(id: string): Promise<QueueInvitationRecord | null>;
    listInvitations(input?: {
      locationId?: string;
      state?: QueueInvitationState;
    }): Promise<readonly QueueInvitationRecord[]>;
    updateInvitation(input: {
      id: string;
      state: QueueInvitationState;
      at: number;
    }): Promise<QueueInvitationRecord | null>;
  };
  readonly booking: {
    createEmbed(input: {
      id?: string;
      name: string;
      allowedOrigin: string;
      locationId: string | null;
      serviceId: string | null;
      tokenHash: string;
      at: number;
    }): Promise<BookingEmbedRecord>;
    getEmbed(id: string): Promise<BookingEmbedRecord | null>;
    getEmbedByTokenHash(tokenHash: string): Promise<BookingEmbedRecord | null>;
    getEmbedByTokenHashForUpdate(tokenHash: string): Promise<BookingEmbedRecord | null>;
    listEmbeds(): Promise<readonly BookingEmbedRecord[]>;
    revokeEmbed(input: { id: string; at: number }): Promise<BookingEmbedRecord | null>;
    createSeries(input: {
      id?: string;
      rule: Record<string, unknown>;
      zone: string;
      until: string;
      at: number;
    }): Promise<BookingSeriesRecord>;
    getSeries(id: string): Promise<BookingSeriesRecord | null>;
    listSeries(): Promise<readonly BookingSeriesRecord[]>;
    createHold(input: {
      id?: string;
      serviceId: string;
      locationId: string;
      ownerKey: string;
      idempotencyKey: string;
      requestHash: string;
      contact: Record<string, unknown>;
      startAt: number;
      endAt: number;
      occupiedFrom: number;
      occupiedTo: number;
      zone: string;
      expiresAt: number;
      state: BookingHoldState;
      terms: Record<string, unknown>;
      at: number;
    }): Promise<BookingHoldRecord>;
    getHold(id: string): Promise<BookingHoldRecord | null>;
    getHoldByIdempotency(idempotencyKey: string): Promise<BookingHoldRecord | null>;
    getHoldForUpdate(id: string): Promise<BookingHoldRecord | null>;
    updateHold(input: {
      id: string;
      state?: BookingHoldState;
      startAt?: number;
      endAt?: number;
      occupiedFrom?: number;
      occupiedTo?: number;
      expiresAt?: number;
      terms?: Record<string, unknown>;
      at: number;
    }): Promise<BookingHoldRecord | null>;
    createAllocation(input: {
      resourceId: string;
      holdId: string;
      bookingId: string | null;
      kind: string;
      units: number;
      fromUtc: number;
      toUtc: number;
      status: BookingAllocationStatus;
      at: number;
    }): Promise<BookingAllocationRecord>;
    listAllocationsForHold(holdId: string): Promise<readonly BookingAllocationRecord[]>;
    listAllocationsForBooking(bookingId: string): Promise<readonly BookingAllocationRecord[]>;
    releaseAllocationsForHold(holdId: string, at: number): Promise<number>;
    releaseAllocationsForBooking(bookingId: string, at: number): Promise<number>;
    listConflictingAllocations(input: {
      resourceIds: readonly string[];
      from: number;
      to: number;
      now: number;
      excludeHoldId?: string | null;
      excludeBookingId?: string | null;
    }): Promise<readonly BookingConflictRecord[]>;
    createBooking(input: {
      id?: string;
      holdId: string;
      contactId: string;
      serviceId: string;
      locationId: string;
      startAt: number;
      endAt: number;
      occupiedFrom: number;
      occupiedTo: number;
      zone: string;
      status: BookingStatus;
      seriesId: string | null;
      policy: Record<string, unknown>;
      identityStatus: string;
      reviewId: string | null;
      activityId: string | null;
      at: number;
    }): Promise<BookingRecord>;
    getBooking(id: string): Promise<BookingRecord | null>;
    getBookingForUpdate(id: string): Promise<BookingRecord | null>;
    getBookingByHold(holdId: string): Promise<BookingRecord | null>;
    listBookings(input?: {
      locationId?: string;
      contactIds?: readonly string[];
      status?: BookingStatus;
      from?: number;
      to?: number;
      limit?: number;
    }): Promise<readonly BookingRecord[]>;
    listAllBookings(): Promise<readonly BookingRecord[]>;
    updateBooking(input: {
      id: string;
      status?: BookingStatus;
      startAt?: number;
      endAt?: number;
      occupiedFrom?: number;
      occupiedTo?: number;
      policy?: Record<string, unknown>;
      cancelledAt?: number | null;
      completedAt?: number | null;
      at: number;
    }): Promise<BookingRecord | null>;
    appendHistory(input: {
      bookingId: string;
      action: string;
      actorKey: string;
      detail: Record<string, unknown>;
      at: number;
    }): Promise<BookingHistoryRecord>;
    listHistory(bookingId: string): Promise<readonly BookingHistoryRecord[]>;
  };
  readonly forms: {
    createForm(input: {
      id?: string;
      key: string;
      fields: readonly Record<string, unknown>[];
      steps: readonly Record<string, unknown>[];
      conditions: Record<string, unknown>;
      actions: readonly Record<string, unknown>[];
      at: number;
    }): Promise<FormCreateOutcome>;
    getForm(id: string): Promise<FormRecord | null>;
    getFormByKey(key: string): Promise<FormRecord | null>;
    listForms(): Promise<readonly FormRecord[]>;
    createFormVersion(input: {
      formId: string;
      fields: readonly Record<string, unknown>[];
      steps: readonly Record<string, unknown>[];
      conditions: Record<string, unknown>;
      actions: readonly Record<string, unknown>[];
      at: number;
    }): Promise<FormVersionCreateOutcome>;
    getFormVersion(id: string): Promise<FormVersionRecord | null>;
    listFormVersions(formId: string): Promise<readonly FormVersionRecord[]>;
    getLiveFormVersion(formId: string): Promise<FormVersionRecord | null>;
    publishFormVersion(input: {
      formId: string;
      versionId: string;
      at: number;
    }): Promise<FormPublishOutcome>;
    createFormSubmission(input: {
      id?: string;
      formId: string;
      versionId: string;
      idempotencyKey: string;
      requestHash: string;
      subjectKey: string;
      answers: Record<string, unknown>;
      attribution: Record<string, unknown>;
      identityStatus: string;
      contactId: string | null;
      reviewId: string | null;
      activityId: string | null;
      status: FormSubmissionStatus;
      rateKey: string;
      at: number;
    }): Promise<FormSubmissionRecord>;
    getFormSubmission(id: string): Promise<FormSubmissionRecord | null>;
    getFormSubmissionByIdempotency(
      versionId: string,
      idempotencyKey: string,
    ): Promise<FormSubmissionRecord | null>;
    listFormSubmissions(input: {
      formId: string;
      status?: FormSubmissionStatus;
      limit?: number;
    }): Promise<readonly FormSubmissionRecord[]>;
    countFormSubmissionsSince(input: {
      formId: string;
      rateKey: string;
      since: number;
    }): Promise<number>;
    updateFormSubmission(input: {
      id: string;
      status?: FormSubmissionStatus;
      identityStatus?: string;
      contactId?: string | null;
      reviewId?: string | null;
      activityId?: string | null;
      at: number;
    }): Promise<FormSubmissionRecord | null>;
    createFormSubmissionAction(input: {
      submissionId: string;
      actionKey: string;
      actionKind: string;
      outcome: FormActionOutcome;
      detail: Record<string, unknown>;
      at: number;
    }): Promise<FormSubmissionActionRecord>;
    listFormSubmissionActions(submissionId: string): Promise<readonly FormSubmissionActionRecord[]>;
    getFormSubmissionAction(
      submissionId: string,
      actionKey: string,
    ): Promise<FormSubmissionActionRecord | null>;
    updateFormSubmissionAction(input: {
      submissionId: string;
      actionKey: string;
      outcome: FormActionOutcome;
      detail: Record<string, unknown>;
      at: number;
    }): Promise<FormSubmissionActionRecord | null>;
  };
  readonly resources: {
    createResource(input: ResourceCreateInput): Promise<ResourceCreateOutcome>;
    getResource(id: string): Promise<ResourceRecord | null>;
    listResources(): Promise<readonly ResourceRecord[]>;
    updateResource(input: {
      id: string;
      name?: string;
      capacity?: number;
      enabled?: boolean;
      at: number;
    }): Promise<ResourceRecord | null>;
    getStaffProfile(resourceId: string): Promise<StaffProfileRecord | null>;
    listStaffProfiles(): Promise<readonly StaffProfileRecord[]>;
    updateStaffProfile(input: {
      resourceId: string;
      userId?: string | null;
      publicBio?: string | null;
      publicVisible?: boolean;
      at: number;
    }): Promise<StaffProfileUpdateOutcome>;
    addQualification(input: {
      resourceId: string;
      serviceId: string;
      locationId: string;
      at: number;
    }): Promise<{ readonly qualification: ResourceQualificationRecord; readonly created: boolean }>;
    removeQualification(input: {
      resourceId: string;
      serviceId: string;
      locationId: string;
    }): Promise<boolean>;
    listQualifications(resourceId?: string): Promise<readonly ResourceQualificationRecord[]>;
    getQualification(
      resourceId: string,
      serviceId: string,
      locationId: string,
    ): Promise<ResourceQualificationRecord | null>;
    replaceRequirements(input: {
      serviceId: string;
      locationId: string;
      requirements: readonly { readonly kind: ResourceKind; readonly units: number }[];
      at: number;
    }): Promise<readonly OfferingRequirementRecord[]>;
    listRequirements(
      serviceId: string,
      locationId: string,
    ): Promise<readonly OfferingRequirementRecord[]>;
    saveRoster(input: ResourceRosterSaveInput): Promise<ResourceRosterSaveOutcome>;
    lockLocationResources(locationId: string): Promise<readonly string[]>;
    listShiftRules(resourceId: string): Promise<readonly ResourceShiftRuleRecord[]>;
    listBlocks(resourceId: string): Promise<readonly ResourceBlockRecord[]>;
    createCalendarSync(input: {
      id?: string;
      resourceId: string;
      connectionId: string;
      provider: "google" | "outlook";
      calendarId: string;
      at: number;
    }): Promise<ResourceCalendarSyncCreateOutcome>;
    getCalendarSync(id: string): Promise<ResourceCalendarSyncRecord | null>;
    listCalendarSyncs(resourceId?: string): Promise<readonly ResourceCalendarSyncRecord[]>;
    updateCalendarSync(input: {
      id: string;
      state?: "active" | "stale";
      lastSyncAt?: number | null;
      lastErrorCode?: string | null;
      at: number;
    }): Promise<ResourceCalendarSyncRecord | null>;
    deleteCalendarSync(id: string): Promise<boolean>;
    syncCalendarBlocks(input: {
      resourceId: string;
      sourceKeyPrefix: string;
      blocks: readonly {
        readonly sourceKey: string;
        readonly start: number;
        readonly end: number;
      }[];
      at: number;
    }): Promise<{ readonly upserted: number; readonly removed: number; readonly total: number }>;
  };
  readonly tasks: {
    createTask(input: TaskCreateInput): Promise<TaskCreateOutcome>;
    getTask(id: string): Promise<TaskRecord | null>;
    getTaskBySourceKey(sourceKey: string): Promise<TaskRecord | null>;
    listTasks(): Promise<readonly TaskRecord[]>;
    updateAssignment(input: TaskAssignmentInput): Promise<TaskAssignmentOutcome | null>;
    updateState(input: TaskStateInput): Promise<TaskStateOutcome>;
    listChanges(taskId: string): Promise<readonly TaskChangeRecord[]>;
  };
  readonly crm: {
    createContact(input: {
      display: string;
      ownerUserId: string | null;
      state: CrmContactState;
      fields: Record<string, unknown>;
      at: number;
    }): Promise<CrmContactRecord>;
    getContact(id: string): Promise<CrmContactRecord | null>;
    getContactForUpdate(id: string): Promise<CrmContactRecord | null>;
    updateContact(input: {
      id: string;
      display?: string;
      ownerUserId?: string | null;
      state?: CrmContactState;
      mergedIntoId?: string | null;
      fields?: Record<string, unknown>;
      at: number;
    }): Promise<CrmContactRecord | null>;
    listContacts(): Promise<readonly CrmContactRecord[]>;
    searchContacts(query: string): Promise<readonly CrmContactRecord[]>;
    addChannel(input: {
      contactId: string;
      kind: "email" | "phone" | "subject";
      normalized: string;
      verifiedAt: number | null;
      at: number;
    }): Promise<CrmChannelRecord>;
    listChannels(contactId: string): Promise<readonly CrmChannelRecord[]>;
    verifyChannel(input: {
      contactId: string;
      kind: "email" | "phone" | "subject";
      normalized: string;
      at: number;
    }): Promise<CrmChannelRecord | null>;
    removeChannel(id: string): Promise<boolean>;
    findChannelMatches(
      kind: "email" | "phone" | "subject",
      normalized: string,
    ): Promise<
      readonly { readonly contact: CrmContactRecord; readonly channel: CrmChannelRecord }[]
    >;
    listStages(): Promise<readonly CrmStageRecord[]>;
    getStage(id: string): Promise<CrmStageRecord | null>;
    getDefaultStage(): Promise<CrmStageRecord | null>;
    createStage(input: {
      pipeline: string;
      label: string;
      position: number;
      at: number;
    }): Promise<CrmStageRecord>;
    updateStage(input: {
      id: string;
      label?: string;
      position?: number;
      at: number;
    }): Promise<CrmStageRecord | null>;
    deleteStage(id: string): Promise<boolean>;
    countLeadsForStage(stageId: string): Promise<number>;
    createLead(input: {
      contactId: string;
      stageId: string;
      source: string;
      score: number;
      assignedUserId: string | null;
      at: number;
    }): Promise<CrmLeadRecord>;
    listLeads(): Promise<readonly CrmLeadRecord[]>;
    listLeadsForContact(contactId: string): Promise<readonly CrmLeadRecord[]>;
    getLead(id: string): Promise<CrmLeadRecord | null>;
    updateLead(input: {
      id: string;
      stageId?: string;
      assignedUserId?: string | null;
      score?: number;
      at: number;
    }): Promise<CrmLeadRecord | null>;
    createActivityIfAbsent(input: {
      contactId: string;
      sourceKey: string;
      kind: string;
      at: number;
      summary: Record<string, unknown>;
      createdAt: number;
    }): Promise<{ readonly activity: CrmActivityRecord; readonly created: boolean }>;
    getActivityBySourceKey(sourceKey: string): Promise<CrmActivityRecord | null>;
    listActivitiesForContact(contactId: string): Promise<readonly CrmActivityRecord[]>;
    createNote(input: {
      contactId: string;
      authorUserId: string;
      visibility: "team" | "private";
      body: string;
      at: number;
    }): Promise<CrmNoteRecord>;
    listNotesForContact(contactId: string): Promise<readonly CrmNoteRecord[]>;
    createReview(input: {
      kind: "duplicate_candidate" | "ambiguous_channel";
      candidateContactIds: readonly string[];
      newContactId: string | null;
      sourceKey: string | null;
      detail: Record<string, unknown>;
      at: number;
    }): Promise<CrmReviewRecord>;
    listReviews(status?: "open" | "resolved" | "dismissed"): Promise<readonly CrmReviewRecord[]>;
    getReview(id: string): Promise<CrmReviewRecord | null>;
    resolveReview(input: {
      id: string;
      status: "resolved" | "dismissed";
      at: number;
    }): Promise<CrmReviewRecord | null>;
    createMerge(input: {
      canonicalContactId: string;
      sourceContactId: string;
      choices: Record<string, unknown>;
      mapping: Record<string, unknown>;
      at: number;
    }): Promise<CrmMergeRecord>;
    getMerge(id: string): Promise<CrmMergeRecord | null>;
    listMerges(): Promise<readonly CrmMergeRecord[]>;
    updateMergeMapping(input: {
      id: string;
      mapping: Record<string, unknown>;
    }): Promise<CrmMergeRecord | null>;
    markMergeReversed(id: string, at: number): Promise<CrmMergeRecord | null>;
    reassignChannels(fromContactId: string, toContactId: string): Promise<string[]>;
    reassignActivities(fromContactId: string, toContactId: string): Promise<string[]>;
    reassignLeads(fromContactId: string, toContactId: string): Promise<string[]>;
    reassignNotes(fromContactId: string, toContactId: string): Promise<string[]>;
    moveChannelsByIds(ids: readonly string[], toContactId: string): Promise<number>;
    moveActivitiesByIds(ids: readonly string[], toContactId: string): Promise<number>;
    moveLeadsByIds(ids: readonly string[], toContactId: string): Promise<number>;
    moveNotesByIds(ids: readonly string[], toContactId: string): Promise<number>;
    moveTagsByIds(ids: readonly string[], toContactId: string): Promise<number>;
    listScoreRules(): Promise<readonly CrmScoreRuleRecord[]>;
    getScoreRule(id: string): Promise<CrmScoreRuleRecord | null>;
    createScoreRule(input: {
      label: string;
      metric: CrmScoreMetric;
      comparator: CrmScoreComparator;
      value: string;
      points: number;
      enabled: boolean;
      at: number;
    }): Promise<CrmScoreRuleRecord>;
    updateScoreRule(input: {
      id: string;
      label?: string;
      metric?: CrmScoreMetric;
      comparator?: CrmScoreComparator;
      value?: string;
      points?: number;
      enabled?: boolean;
      at: number;
    }): Promise<CrmScoreRuleRecord | null>;
    deleteScoreRule(id: string): Promise<boolean>;
    listSegments(): Promise<readonly CrmSegmentRecord[]>;
    getSegment(id: string): Promise<CrmSegmentRecord | null>;
    createSegment(input: {
      label: string;
      rules: Record<string, unknown>;
      at: number;
    }): Promise<CrmSegmentRecord>;
    updateSegment(input: {
      id: string;
      label?: string;
      rules?: Record<string, unknown>;
      at: number;
    }): Promise<CrmSegmentRecord | null>;
    deleteSegment(id: string): Promise<boolean>;
    listTagsForContact(contactId: string): Promise<readonly CrmTagRecord[]>;
    listTags(): Promise<readonly CrmTagRecord[]>;
    getTagForContact(contactId: string, normalized: string): Promise<CrmTagRecord | null>;
    createTag(input: {
      contactId: string;
      label: string;
      normalized: string;
      at: number;
    }): Promise<CrmTagRecord>;
    removeTag(contactId: string, normalized: string): Promise<boolean>;
    deleteTagsForContact(contactId: string): Promise<number>;
    getImportRunByIdempotencyKey(input: {
      installationId: string;
      actorKey: string;
      idempotencyKey: string;
    }): Promise<CrmImportRunRecord | null>;
    getImportRun(id: string): Promise<CrmImportRunRecord | null>;
    createImportRun(input: {
      id: string;
      installationId: string;
      actorKey: string;
      idempotencyKey: string;
      requestHash: string;
      totalRows: number;
      createdCount: number;
      updatedCount: number;
      candidateCount: number;
      skippedCount: number;
      errorCount: number;
      outcomes: readonly Record<string, unknown>[];
      at: number;
    }): Promise<CrmImportRunRecord>;
    getBulkRunByIdempotencyKey(input: {
      installationId: string;
      actorKey: string;
      idempotencyKey: string;
    }): Promise<CrmBulkRunRecord | null>;
    getBulkRun(id: string): Promise<CrmBulkRunRecord | null>;
    createBulkRun(input: {
      id: string;
      installationId: string;
      actorKey: string;
      idempotencyKey: string;
      requestHash: string;
      targetCount: number;
      updatedCount: number;
      skippedCount: number;
      tagsAdded: number;
      tagsRemoved: number;
      fieldsChanged: number;
      outcomes: readonly Record<string, unknown>[];
      at: number;
    }): Promise<CrmBulkRunRecord>;
  };
  readonly links: {
    createLink(input: {
      slug: string;
      domain: string | null;
      target: string;
      utm: Record<string, string>;
      expiresAt: number | null;
      enabled: boolean;
      at: number;
    }): Promise<ShortLinkRecord>;
    createQr(input: {
      linkId: string;
      format: "svg";
      version: number;
      at: number;
    }): Promise<ShortLinkQrRecord>;
    getLink(id: string): Promise<ShortLinkRecord | null>;
    getLinkForUpdate(id: string): Promise<ShortLinkRecord | null>;
    getLinkBySlug(slug: string): Promise<ShortLinkRecord | null>;
    listLinks(): Promise<readonly ShortLinkRecord[]>;
    updateLink(input: {
      id: string;
      domain?: string | null;
      target?: string;
      utm?: Record<string, string>;
      expiresAt?: number | null;
      enabled?: boolean;
      at: number;
    }): Promise<ShortLinkRecord | null>;
    getQr(linkId: string, format: "svg"): Promise<ShortLinkQrRecord | null>;
    listQr(linkId: string): Promise<readonly ShortLinkQrRecord[]>;
    getOrCreateQr(input: { linkId: string; format: "svg"; at: number }): Promise<ShortLinkQrRecord>;
    createTouchIfAbsent(input: {
      linkId: string;
      visitKey: string;
      occurredAt: number;
      sourceKey: string;
      createdAt: number;
    }): Promise<{ readonly touch: ShortLinkTouchRecord; readonly created: boolean }>;
    getTouchBySourceKey(sourceKey: string): Promise<ShortLinkTouchRecord | null>;
    listTouches(linkId: string): Promise<readonly ShortLinkTouchRecord[]>;
    countTouches(linkId: string): Promise<number>;
    listUtmPresets(): Promise<readonly ShortLinkUtmPresetRecord[]>;
    getUtmPreset(id: string): Promise<ShortLinkUtmPresetRecord | null>;
    createUtmPreset(input: {
      label: string;
      utm: Record<string, string>;
      at: number;
    }): Promise<ShortLinkUtmPresetRecord>;
    updateUtmPreset(input: {
      id: string;
      label?: string;
      utm?: Record<string, string>;
      at: number;
    }): Promise<ShortLinkUtmPresetRecord | null>;
    deleteUtmPreset(id: string): Promise<boolean>;
  };
  readonly engagement: {
    createPlacement(input: {
      id?: string;
      name: string;
      kind: EngagementPlacementKind;
      slot: string;
      priority: number;
      groupKey: string;
      state: EngagementPlacementState;
      at: number;
    }): Promise<EngagementPlacementRecord>;
    getPlacement(id: string): Promise<EngagementPlacementRecord | null>;
    getPlacementForUpdate(id: string): Promise<EngagementPlacementRecord | null>;
    listPlacements(): Promise<readonly EngagementPlacementRecord[]>;
    updatePlacement(input: {
      id: string;
      name: string;
      kind: EngagementPlacementKind;
      slot: string;
      priority: number;
      groupKey: string;
      at: number;
    }): Promise<EngagementPlacementRecord | null>;
    setPlacementState(input: {
      id: string;
      state: EngagementPlacementState;
      at: number;
    }): Promise<EngagementPlacementRecord | null>;
    createCreative(input: {
      id?: string;
      placementId: string;
      designRevisionId: string | null;
      name: string;
      content: Record<string, unknown>;
      trigger: Record<string, unknown>;
      audience: Record<string, unknown>;
      schedule: Record<string, unknown> | null;
      caps: Record<string, unknown>;
      action: Record<string, unknown>;
      state: EngagementCreativeState;
      at: number;
    }): Promise<EngagementCreativeRecord>;
    getCreative(id: string): Promise<EngagementCreativeRecord | null>;
    getCreativeForUpdate(id: string): Promise<EngagementCreativeRecord | null>;
    listCreatives(): Promise<readonly EngagementCreativeRecord[]>;
    listCreativesForPlacement(placementId: string): Promise<readonly EngagementCreativeRecord[]>;
    updateCreativeConfig(input: {
      id: string;
      designRevisionId: string | null;
      name: string;
      content: Record<string, unknown>;
      trigger: Record<string, unknown>;
      audience: Record<string, unknown>;
      caps: Record<string, unknown>;
      action: Record<string, unknown>;
      at: number;
    }): Promise<EngagementCreativeRecord | null>;
    scheduleCreative(input: {
      id: string;
      schedule: Record<string, unknown>;
      at: number;
    }): Promise<EngagementCreativeRecord | null>;
    setCreativeState(input: {
      id: string;
      state: EngagementCreativeState;
      at: number;
    }): Promise<EngagementCreativeRecord | null>;
    getExposure(input: {
      creativeId: string;
      scopeKey: string;
      windowKey: string;
    }): Promise<EngagementExposureRecord | null>;
    getExposureById(id: string): Promise<EngagementExposureRecord | null>;
    getExposureForUpdate(input: {
      creativeId: string;
      scopeKey: string;
      windowKey: string;
    }): Promise<EngagementExposureRecord | null>;
    listExposuresForCreativeScope(
      creativeId: string,
      scopeKey: string,
    ): Promise<readonly EngagementExposureRecord[]>;
    listExposuresForCreative(creativeId: string): Promise<readonly EngagementExposureRecord[]>;
    createExposure(input: {
      id?: string;
      creativeId: string;
      scopeKey: string;
      windowKey: string;
      at: number;
    }): Promise<EngagementExposureRecord>;
    reserveExposureShown(input: {
      id: string;
      at: number;
    }): Promise<EngagementExposureRecord | null>;
    dismissExposure(input: { id: string; at: number }): Promise<EngagementExposureRecord | null>;
    getDisplay(input: {
      creativeId: string;
      idempotencyKey: string;
    }): Promise<EngagementDisplayRecord | null>;
    createDisplay(input: {
      id?: string;
      creativeId: string;
      idempotencyKey: string;
      exposureId: string;
      at: number;
    }): Promise<EngagementDisplayRecord>;
  };
  readonly offers: {
    createOffer(input: {
      code: string;
      kind: OfferKind;
      amount: number;
      currency: string | null;
      rule: Record<string, unknown>;
      starts: number;
      ends: number;
      totalLimit: number | null;
      personLimit: number | null;
      at: number;
    }): Promise<OfferRecord>;
    getOffer(id: string): Promise<OfferRecord | null>;
    getOfferForUpdate(id: string): Promise<OfferRecord | null>;
    getOfferByCode(code: string): Promise<OfferRecord | null>;
    listOffers(): Promise<readonly OfferRecord[]>;
    archiveOffer(input: { id: string; at: number }): Promise<OfferRecord | null>;
    createRedemption(input: {
      offerId: string;
      orderKey: string;
      customerKey: string;
      pricingVersion: string;
      subtotal: number;
      discount: number;
      currency: string;
      until: number;
      at: number;
    }): Promise<OfferRedemptionRecord>;
    getRedemption(id: string): Promise<OfferRedemptionRecord | null>;
    getRedemptionForUpdate(id: string): Promise<OfferRedemptionRecord | null>;
    getRedemptionByOfferOrder(
      offerId: string,
      orderKey: string,
    ): Promise<OfferRedemptionRecord | null>;
    listRedemptions(offerId: string): Promise<readonly OfferRedemptionRecord[]>;
    countActiveRedemptions(offerId: string, now: number): Promise<number>;
    countActiveRedemptionsForCustomer(
      offerId: string,
      customerKey: string,
      now: number,
    ): Promise<number>;
    countConsumedRedemptions(offerId: string): Promise<number>;
    consumeRedemption(input: { id: string; at: number }): Promise<OfferRedemptionRecord | null>;
    releaseRedemption(input: { id: string; at: number }): Promise<OfferRedemptionRecord | null>;
    expireRedemption(input: { id: string; at: number }): Promise<OfferRedemptionRecord | null>;
  };
  readonly funnels: {
    createVersion(input: {
      key: string;
      steps: readonly Record<string, unknown>[];
      goal: string;
      inactivityMin: number;
      at: number;
    }): Promise<FunnelVersionRecord>;
    getVersion(id: string): Promise<FunnelVersionRecord | null>;
    getVersionByKeyVersion(key: string, version: number): Promise<FunnelVersionRecord | null>;
    getLatestVersion(key: string): Promise<FunnelVersionRecord | null>;
    listAllVersions(): Promise<readonly FunnelVersionRecord[]>;
    listVersionsByKey(key: string): Promise<readonly FunnelVersionRecord[]>;
    createJourney(input: {
      versionId: string;
      correlation: string;
      at: number;
    }): Promise<FunnelJourneyRecord>;
    getJourney(id: string): Promise<FunnelJourneyRecord | null>;
    getJourneyForUpdate(id: string): Promise<FunnelJourneyRecord | null>;
    getJourneyByVersionCorrelation(
      versionId: string,
      correlation: string,
    ): Promise<FunnelJourneyRecord | null>;
    getJourneyByKeyCorrelation(
      key: string,
      correlation: string,
    ): Promise<FunnelJourneyRecord | null>;
    listJourneys(versionId?: string): Promise<readonly FunnelJourneyRecord[]>;
    updateJourney(input: {
      id: string;
      state: FunnelJourneyState;
      lastAt: number;
      completedAt: number | null;
      abandonedAt: number | null;
      at: number;
    }): Promise<FunnelJourneyRecord | null>;
    getStepFactBySourceKey(
      journeyId: string,
      sourceKey: string,
    ): Promise<FunnelStepFactRecord | null>;
    createStepFact(input: {
      journeyId: string;
      stepKey: string;
      sourceKey: string;
      kind: string;
      entityId: string;
      occurredAt: number;
      at: number;
    }): Promise<FunnelStepFactRecord>;
    listStepFacts(journeyId: string): Promise<readonly FunnelStepFactRecord[]>;
  };
  readonly experiments: {
    createExperiment(input: {
      name: string;
      target: string;
      kind: ExperimentKind;
      exclusionGroup: string;
      variants: readonly Record<string, unknown>[];
      controlKey: string;
      at: number;
    }): Promise<ExperimentRecord>;
    getExperiment(id: string): Promise<ExperimentRecord | null>;
    getExperimentForUpdate(id: string): Promise<ExperimentRecord | null>;
    listExperiments(): Promise<readonly ExperimentRecord[]>;
    startExperiment(input: {
      id: string;
      weights: readonly ExperimentWeightRecord[];
      goal: ExperimentGoal;
      startAt: number;
      endAt: number;
      conversionWindowMs: number;
      at: number;
    }): Promise<ExperimentRecord | null>;
    endExperiment(input: {
      id: string;
      outcome: Record<string, unknown>;
      at: number;
    }): Promise<ExperimentRecord | null>;
    getAssignment(id: string): Promise<ExperimentAssignmentRecord | null>;
    getAssignmentForUpdate(id: string): Promise<ExperimentAssignmentRecord | null>;
    getAssignmentByExperimentSubject(
      experimentId: string,
      subjectKey: string,
    ): Promise<ExperimentAssignmentRecord | null>;
    getAssignmentByGroupSubject(
      exclusionGroup: string,
      subjectKey: string,
    ): Promise<ExperimentAssignmentRecord | null>;
    listAssignments(experimentId: string): Promise<readonly ExperimentAssignmentRecord[]>;
    createAssignmentIfAbsent(input: {
      experimentId: string;
      exclusionGroup: string;
      subjectKey: string;
      variantKey: string;
      at: number;
    }): Promise<{ readonly assignment: ExperimentAssignmentRecord; readonly created: boolean }>;
    setAssignmentExposed(input: {
      id: string;
      exposedAt: number;
      at: number;
    }): Promise<ExperimentAssignmentRecord | null>;
    getConversionByAssignmentFact(
      assignmentId: string,
      factKey: string,
    ): Promise<ExperimentConversionRecord | null>;
    getConversionByAssignmentGoal(
      assignmentId: string,
      goal: ExperimentGoal,
    ): Promise<ExperimentConversionRecord | null>;
    createConversion(input: {
      assignmentId: string;
      experimentId: string;
      goal: ExperimentGoal;
      factKey: string;
      occurredAt: number;
      at: number;
    }): Promise<ExperimentConversionRecord>;
    listConversions(experimentId: string): Promise<readonly ExperimentConversionRecord[]>;
  };
  readonly documents: {
    listChecklists(filter?: {
      contactId?: string;
      ownerUserId?: string;
    }): Promise<readonly DocumentChecklistRecord[]>;
    getChecklist(id: string): Promise<DocumentChecklistRecord | null>;
    getChecklistForUpdate(id: string): Promise<DocumentChecklistRecord | null>;
    createChecklist(input: {
      id?: string;
      contactId: string;
      ownerUserId: string;
      dueAt: number | null;
      state?: DocumentChecklistState;
      at: number;
    }): Promise<DocumentChecklistRecord>;
    updateChecklistState(input: {
      id: string;
      state: DocumentChecklistState;
      at: number;
    }): Promise<DocumentChecklistRecord | null>;
    listItems(checklistId: string): Promise<readonly DocumentRequirementItemRecord[]>;
    getItem(id: string): Promise<DocumentRequirementItemRecord | null>;
    getItemForUpdate(id: string): Promise<DocumentRequirementItemRecord | null>;
    createItem(input: {
      id?: string;
      checklistId: string;
      label: string;
      required: boolean;
      allowedTypes: readonly string[];
      position: number;
      at: number;
    }): Promise<DocumentRequirementItemRecord>;
    updateItemState(input: {
      id: string;
      state: DocumentRequirementState;
      at: number;
    }): Promise<DocumentRequirementItemRecord | null>;
    listVersions(itemId: string): Promise<readonly DocumentVersionRecord[]>;
    getVersion(id: string): Promise<DocumentVersionRecord | null>;
    getVersionForUpdate(id: string): Promise<DocumentVersionRecord | null>;
    createVersion(input: {
      id?: string;
      itemId: string;
      number: number;
      filename: string;
      contentType: string;
      size: number;
      blobKey: string;
      digest: string;
      state: DocumentVersionState;
      uploadedBy: string;
      at: number;
    }): Promise<DocumentVersionRecord>;
    updateVersionState(input: {
      id: string;
      state: DocumentVersionState;
      reviewReason?: string | null;
      reviewedByUserId?: string | null;
      reviewedAt?: number | null;
      at: number;
    }): Promise<DocumentVersionRecord | null>;
    listGrantsForVersion(versionId: string): Promise<readonly DocumentFileGrantRecord[]>;
    listGrantsForChecklist(checklistId: string): Promise<readonly DocumentFileGrantRecord[]>;
    listGrantsForSubject(subject: string): Promise<readonly DocumentFileGrantRecord[]>;
    listReminders(checklistId: string): Promise<readonly DocumentReminderRecord[]>;
    getReminder(id: string): Promise<DocumentReminderRecord | null>;
    getReminderBySourceKey(sourceKey: string): Promise<DocumentReminderRecord | null>;
    createReminder(input: {
      id?: string;
      checklistId: string;
      sourceKey: string;
      scheduledFor: number;
      note: string | null;
      at: number;
    }): Promise<DocumentReminderRecord>;
    updateReminderState(input: {
      id: string;
      state: DocumentReminderState;
      sentAt: number | null;
      at: number;
    }): Promise<DocumentReminderRecord | null>;
    getSignature(versionId: string, signerSubject: string): Promise<DocumentSignatureRecord | null>;
    listSignaturesForVersion(versionId: string): Promise<readonly DocumentSignatureRecord[]>;
    listSignaturesForChecklist(checklistId: string): Promise<readonly DocumentSignatureRecord[]>;
    createSignature(input: {
      id?: string;
      versionId: string;
      signerSubject: string;
      signerUserId: string;
      digest: string;
      statement: string;
      evidence: Record<string, unknown>;
      signedAt: number;
      at: number;
    }): Promise<DocumentSignatureRecord>;
    getGrant(id: string): Promise<DocumentFileGrantRecord | null>;
    getGrantForUpdate(id: string): Promise<DocumentFileGrantRecord | null>;
    createGrant(input: {
      id?: string;
      versionId: string;
      subject: string;
      expiresAt: number;
      scope?: string;
      note?: string | null;
      at: number;
    }): Promise<DocumentFileGrantRecord>;
    revokeGrant(input: {
      id: string;
      revokedAt: number;
      at: number;
    }): Promise<DocumentFileGrantRecord | null>;
  };
  readonly quotes: {
    listQuotes(filter?: { contactId?: string }): Promise<readonly QuoteRecord[]>;
    getQuote(id: string): Promise<QuoteRecord | null>;
    getQuoteForUpdate(id: string): Promise<QuoteRecord | null>;
    createQuote(input: {
      id?: string;
      contactId: string;
      currency: string;
      createdByUserId?: string | null;
      at: number;
    }): Promise<QuoteRecord>;
    updateQuote(input: {
      id: string;
      status?: QuoteStatus;
      currentRevisionId?: string | null;
      at: number;
    }): Promise<QuoteRecord | null>;
    listRevisions(quoteId: string): Promise<readonly QuoteRevisionRecord[]>;
    getRevision(id: string): Promise<QuoteRevisionRecord | null>;
    getRevisionForUpdate(id: string): Promise<QuoteRevisionRecord | null>;
    createRevision(input: {
      id?: string;
      quoteId: string;
      number: number;
      lines: readonly Record<string, unknown>[];
      currency: string;
      totalMinor: number;
      validUntil: number;
      terms: string;
      contentDigest: string;
      templateId?: string | null;
      templateSnapshot?: QuoteTemplateSnapshot | null;
      approvalRequirement?: QuoteApprovalRequirement;
      at: number;
    }): Promise<QuoteRevisionRecord>;
    updateRevisionState(input: {
      id: string;
      state: QuoteRevisionState;
      sentAt?: number | null;
      approvalTokenHash?: string | null;
      at: number;
    }): Promise<QuoteRevisionRecord | null>;
    supersedeSentRevisions(quoteId: string, keepRevisionId: string, at: number): Promise<number>;
    createDecision(input: {
      revisionId: string;
      quoteId: string;
      actorKey: string;
      outcome: QuoteDecisionOutcome;
      evidenceId: string | null;
      revisionDigest: string;
      at: number;
    }): Promise<QuoteDecisionRecord>;
    getDecision(revisionId: string): Promise<QuoteDecisionRecord | null>;
    listDecisions(quoteId: string): Promise<readonly QuoteDecisionRecord[]>;
    listQuoteTemplates(): Promise<readonly QuoteTemplateRecord[]>;
    getQuoteTemplate(id: string): Promise<QuoteTemplateRecord | null>;
    getQuoteTemplateByName(name: string): Promise<QuoteTemplateRecord | null>;
    createQuoteTemplate(input: {
      id?: string;
      name: string;
      title: string;
      intro: string;
      footer: string;
      defaultTerms: string;
      validityDays: number;
      approvalRequirement: QuoteApprovalRequirement;
      at: number;
    }): Promise<QuoteTemplateRecord>;
    updateQuoteTemplate(input: {
      id: string;
      name: string;
      title: string;
      intro: string;
      footer: string;
      defaultTerms: string;
      validityDays: number;
      approvalRequirement: QuoteApprovalRequirement;
      at: number;
    }): Promise<QuoteTemplateRecord | null>;
    getQuotePdf(revisionId: string): Promise<QuotePdfRecord | null>;
    createQuotePdf(input: {
      id?: string;
      revisionId: string;
      revisionDigest: string;
      templateVersion: number | null;
      approvalRequirement: QuoteApprovalRequirement;
      blobKey: string;
      digest: string;
      size: number;
      generatedByKey: string;
      generatedAt: number;
      at: number;
    }): Promise<QuotePdfRecord>;
  };
  readonly orders: {
    listOrders(filter?: {
      contactId?: string;
      assignedUserId?: string;
      state?: OrderState;
    }): Promise<readonly ServiceOrderRecord[]>;
    getOrder(id: string): Promise<ServiceOrderRecord | null>;
    getOrderForUpdate(id: string): Promise<ServiceOrderRecord | null>;
    getOrderBySourceKey(sourceKey: string): Promise<ServiceOrderRecord | null>;
    createOrder(input: {
      id?: string;
      sourceKey: string;
      contactId: string;
      assignedUserId: string;
      agreement: Record<string, unknown>;
      checklistId?: string | null;
      at: number;
    }): Promise<ServiceOrderRecord>;
    updateOrderAssignment(input: {
      id: string;
      assignedUserId: string;
      at: number;
    }): Promise<ServiceOrderRecord | null>;
    createAssignment(input: {
      id?: string;
      orderId: string;
      fromUserId: string;
      toUserId: string;
      reason: string;
      actorUserId: string;
      at: number;
    }): Promise<OrderAssignmentRecord>;
    listAssignments(orderId: string): Promise<readonly OrderAssignmentRecord[]>;
    createFollowUp(input: {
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
    }): Promise<OrderFollowUpRecord>;
    getFollowUp(id: string): Promise<OrderFollowUpRecord | null>;
    getFollowUpBySourceKey(sourceKey: string): Promise<OrderFollowUpRecord | null>;
    listFollowUps(orderId: string): Promise<readonly OrderFollowUpRecord[]>;
    updateFollowUpState(input: {
      id: string;
      state: OrderFollowUpState;
      at: number;
    }): Promise<OrderFollowUpRecord | null>;
    updateOrderState(input: {
      id: string;
      state?: OrderState;
      at: number;
    }): Promise<ServiceOrderRecord | null>;
    touchOrder(input: { id: string; at: number }): Promise<ServiceOrderRecord | null>;
    createMilestone(input: {
      id?: string;
      orderId: string;
      position: number;
      title: string;
      dueAt: number | null;
      customerVisible: boolean;
      required: boolean;
      at: number;
    }): Promise<OrderMilestoneRecord>;
    listMilestones(orderId: string): Promise<readonly OrderMilestoneRecord[]>;
    getMilestone(id: string): Promise<OrderMilestoneRecord | null>;
    completeMilestone(input: {
      id: string;
      completedAt: number;
      at: number;
    }): Promise<OrderMilestoneRecord | null>;
    listProgressFacts(orderId: string): Promise<readonly OrderProgressFactRecord[]>;
    createProgressFact(input: {
      id?: string;
      orderId: string;
      seq: number;
      summary: string;
      public: boolean;
      at: number;
    }): Promise<OrderProgressFactRecord>;
    listHistory(orderId: string): Promise<readonly OrderHistoryRecord[]>;
    createHistory(input: {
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
    }): Promise<OrderHistoryRecord>;
  };
  readonly payments: {
    listPayments(): Promise<readonly PaymentRecord[]>;
    getPayment(id: string): Promise<PaymentRecord | null>;
    getPaymentForUpdate(id: string): Promise<PaymentRecord | null>;
    getPaymentBySourceKey(sourceKey: string): Promise<PaymentRecord | null>;
    getCheckoutByTokenHash(hash: string): Promise<PaymentRecord | null>;
    createPayment(input: {
      id?: string;
      sourceKey: string;
      purpose: string;
      pricingVersion: string;
      amountMinor: number;
      currency: string;
      checkoutTokenHash: string;
      expiresAt: number;
      at: number;
    }): Promise<PaymentRecord>;
    updatePaymentState(input: {
      id: string;
      state: PaymentState;
      reconciliationReason?: string | null;
      at: number;
    }): Promise<PaymentRecord | null>;
    createAttemptRef(input: {
      id?: string;
      paymentId: string;
      connectionId: string;
      key: string;
      providerRef: string | null;
      at: number;
    }): Promise<PaymentAttemptRecord>;
    listAttempts(paymentId: string): Promise<readonly PaymentAttemptRecord[]>;
    listAttemptConnectionIds(): Promise<readonly string[]>;
    getAttemptByProviderRef(
      connectionId: string,
      providerRef: string,
    ): Promise<PaymentAttemptRecord | null>;
    createProviderEvent(input: {
      id?: string;
      paymentId: string;
      providerId: string;
      type: PaymentProviderEventType;
      payload: Record<string, unknown>;
      receivedAt: number;
    }): Promise<PaymentProviderEventRecord>;
    getProviderEventByProviderId(providerId: string): Promise<PaymentProviderEventRecord | null>;
    listProviderEvents(
      paymentId: string,
      state?: PaymentProviderEventState,
    ): Promise<readonly PaymentProviderEventRecord[]>;
    updateProviderEventState(input: {
      id: string;
      state: PaymentProviderEventState;
      appliedAt: number | null;
    }): Promise<PaymentProviderEventRecord | null>;
    createDispute(input: {
      id?: string;
      paymentId: string;
      providerDisputeId: string;
      amountMinor: number;
      currency: string;
      reason: string | null;
      openedAt: number;
    }): Promise<PaymentDisputeRecord>;
    getDisputeByProviderId(
      paymentId: string,
      providerDisputeId: string,
    ): Promise<PaymentDisputeRecord | null>;
    listDisputes(paymentId: string): Promise<readonly PaymentDisputeRecord[]>;
    updateDisputeState(input: {
      id: string;
      state: PaymentDisputeState;
      resolvedAt: number | null;
      at: number;
    }): Promise<PaymentDisputeRecord | null>;
    getMovement(id: string): Promise<PaymentMovementRecord | null>;
    createMovement(input: {
      id?: string;
      paymentId: string;
      externalKey: string;
      kind: PaymentMovementKind;
      amountMinor: number;
      postedAt: number;
      at: number;
    }): Promise<PaymentMovementRecord | null>;
    listMovements(paymentId: string): Promise<readonly PaymentMovementRecord[]>;
    createRefund(input: {
      id?: string;
      paymentId: string;
      requestKey: string;
      amountMinor: number;
      at: number;
    }): Promise<PaymentRefundRecord | null>;
    getRefundByRequestKey(
      paymentId: string,
      requestKey: string,
    ): Promise<PaymentRefundRecord | null>;
    getRefund(id: string): Promise<PaymentRefundRecord | null>;
    listRefunds(paymentId: string): Promise<readonly PaymentRefundRecord[]>;
    updateRefundState(input: {
      id: string;
      state: PaymentRefundState;
      at: number;
    }): Promise<PaymentRefundRecord | null>;
  };
  readonly billing: {
    allocateNumber(
      series: "invoice" | "receipt" | "credit" | "credit_note" | "adjustment",
      prefix: string,
    ): Promise<string>;
    listInvoices(filter?: {
      contactId?: string;
      state?: InvoiceState;
    }): Promise<readonly InvoiceRecord[]>;
    getInvoice(id: string): Promise<InvoiceRecord | null>;
    getInvoiceForUpdate(id: string): Promise<InvoiceRecord | null>;
    getInvoiceBySourceKey(sourceKey: string): Promise<InvoiceRecord | null>;
    createInvoice(input: {
      id?: string;
      sourceKey: string;
      contactId: string;
      currency: string;
      lines: readonly Record<string, unknown>[];
      totalMinor: number;
      dueDate: string;
      at: number;
    }): Promise<InvoiceRecord>;
    updateInvoice(input: {
      id: string;
      number?: string | null;
      state?: InvoiceState;
      sellerSnapshot?: Record<string, unknown> | null;
      recipientSnapshot?: Record<string, unknown> | null;
      issuedAt?: number | null;
      at: number;
    }): Promise<InvoiceRecord | null>;
    listApplications(invoiceId: string): Promise<readonly InvoiceApplicationRecord[]>;
    getApplication(invoiceId: string, movementId: string): Promise<InvoiceApplicationRecord | null>;
    sumApplicationsForMovement(movementId: string): Promise<number>;
    createApplication(input: {
      id?: string;
      invoiceId: string;
      movementId: string;
      amountMinor: number;
      at: number;
    }): Promise<InvoiceApplicationRecord>;
    listReceipts(invoiceId: string): Promise<readonly BillingReceiptRecord[]>;
    getReceipt(id: string): Promise<BillingReceiptRecord | null>;
    getReceiptByMovement(movementId: string): Promise<BillingReceiptRecord | null>;
    createReceipt(input: {
      id?: string;
      movementId: string;
      invoiceId: string;
      number: string;
      snapshot: Record<string, unknown>;
      at: number;
    }): Promise<BillingReceiptRecord>;
    listCredits(invoiceId: string): Promise<readonly InvoiceCreditRecord[]>;
    createCredit(input: {
      id?: string;
      invoiceId: string;
      number: string;
      amountMinor: number;
      reason: string;
      kind?: InvoiceCreditKind;
      paymentRefundId?: string | null;
      at: number;
    }): Promise<InvoiceCreditRecord>;
    listApplicationsByMovement(movementId: string): Promise<readonly InvoiceApplicationRecord[]>;
    listRefunds(invoiceId: string): Promise<readonly BillingRefundRecord[]>;
    getBillingRefund(refundId: string, applicationId: string): Promise<BillingRefundRecord | null>;
    createBillingRefund(input: {
      id?: string;
      invoiceId: string;
      applicationId: string;
      refundId: string;
      movementId: string;
      amountMinor: number;
      currency: string;
      at: number;
    }): Promise<BillingRefundRecord>;
    listAdjustments(invoiceId: string): Promise<readonly InvoiceAdjustmentRecord[]>;
    getAdjustmentBySourceKey(sourceKey: string): Promise<InvoiceAdjustmentRecord | null>;
    createAdjustment(input: {
      id?: string;
      invoiceId: string;
      sourceKey: string;
      number: string;
      amountMinor: number;
      reason: string;
      at: number;
    }): Promise<InvoiceAdjustmentRecord>;
    listReminders(invoiceId: string): Promise<readonly InvoiceReminderRecord[]>;
    getReminder(id: string): Promise<InvoiceReminderRecord | null>;
    getReminderBySourceKey(sourceKey: string): Promise<InvoiceReminderRecord | null>;
    createReminder(input: {
      id?: string;
      invoiceId: string;
      sourceKey: string;
      scheduledFor: number;
      note: string | null;
      at: number;
    }): Promise<InvoiceReminderRecord>;
    updateReminderState(input: {
      id: string;
      state: InvoiceReminderState;
      sentAt: number | null;
      at: number;
    }): Promise<InvoiceReminderRecord | null>;
  };
  readonly giftCards: {
    getCard(id: string): Promise<GiftCardRecord | null>;
    getCardForUpdate(id: string): Promise<GiftCardRecord | null>;
    getCardByLookupDigest(digest: string): Promise<GiftCardRecord | null>;
    getCardBySourceKey(sourceKey: string): Promise<GiftCardRecord | null>;
    listCards(): Promise<readonly GiftCardRecord[]>;
    createCard(input: {
      id?: string;
      lookupDigest: string;
      suffix: string;
      currency: string;
      expiresAt: number | null;
      sourceKey: string;
      fundingKind: GiftCardFundingKind;
      at: number;
    }): Promise<GiftCardRecord>;
    updateCardState(input: {
      id: string;
      state: GiftCardState;
      at: number;
    }): Promise<GiftCardRecord | null>;
    listEntries(cardId: string): Promise<readonly GiftCardEntryRecord[]>;
    getEntryByReference(cardId: string, reference: string): Promise<GiftCardEntryRecord | null>;
    createEntry(input: {
      id?: string;
      cardId: string;
      delta: number;
      reference: string;
      kind: GiftCardEntryKind;
      at: number;
    }): Promise<GiftCardEntryRecord>;
    sumCreditsByReference(reference: string): Promise<number>;
    listHolds(cardId: string): Promise<readonly GiftCardHoldRecord[]>;
    getHold(id: string): Promise<GiftCardHoldRecord | null>;
    getHoldForUpdate(id: string): Promise<GiftCardHoldRecord | null>;
    getHoldByOrderKey(cardId: string, orderKey: string): Promise<GiftCardHoldRecord | null>;
    createHold(input: {
      id?: string;
      cardId: string;
      orderKey: string;
      amountMinor: number;
      expiresAt: number;
      at: number;
    }): Promise<GiftCardHoldRecord>;
    updateHoldState(input: {
      id: string;
      state: GiftCardHoldState;
      at: number;
    }): Promise<GiftCardHoldRecord | null>;
  };
  readonly loyalty: {
    getProgram(id: string): Promise<LoyaltyProgramRecord | null>;
    getProgramForUpdate(id: string): Promise<LoyaltyProgramRecord | null>;
    getProgramByVersion(version: number): Promise<LoyaltyProgramRecord | null>;
    listPrograms(): Promise<readonly LoyaltyProgramRecord[]>;
    getActiveProgram(): Promise<LoyaltyProgramRecord | null>;
    createProgram(input: {
      id?: string;
      version: number;
      earnRules: Record<string, unknown>;
      expiry: Record<string, unknown>;
      active?: boolean;
      at: number;
    }): Promise<LoyaltyProgramRecord>;
    updateProgramActive(input: {
      id: string;
      active: boolean;
      at: number;
    }): Promise<LoyaltyProgramRecord | null>;
    deactivateOtherPrograms(input: { exceptId: string; at: number }): Promise<void>;
    getReward(id: string): Promise<LoyaltyRewardRecord | null>;
    listRewards(programId?: string): Promise<readonly LoyaltyRewardRecord[]>;
    createReward(input: {
      id?: string;
      programId: string;
      cost: number;
      benefit: Record<string, unknown>;
      at: number;
    }): Promise<LoyaltyRewardRecord>;
    ensureAccount(contactId: string, at: number): Promise<void>;
    lockAccount(contactId: string): Promise<LoyaltyAccountRecord | null>;
    listPoints(contactId: string): Promise<readonly LoyaltyPointsRecord[]>;
    getPointsBySourceKey(sourceKey: string): Promise<LoyaltyPointsRecord | null>;
    getPointsById(id: string): Promise<LoyaltyPointsRecord | null>;
    createPoints(input: {
      id?: string;
      contactId: string;
      programId: string;
      change: number;
      kind: LoyaltyPointsKind;
      sourceKey: string;
      expiresAt: number | null;
      reversesId: string | null;
      rewardId: string | null;
      reason: string | null;
      at: number;
    }): Promise<LoyaltyPointsRecord>;
    getConsumedPointsByEarnEntry(contactId: string): Promise<ReadonlyMap<string, number>>;
    createConsumption(input: {
      id?: string;
      redeemEntryId: string;
      earnEntryId: string;
      points: number;
      at: number;
    }): Promise<LoyaltyConsumptionRecord>;
  };
  readonly referrals: {
    getProgramRule(programId: string): Promise<ReferralProgramRuleRecord | null>;
    createProgramRule(input: {
      programId: string;
      referrerPoints: number;
      referredPoints: number;
      holdSeconds: number;
      newCustomerOnly: boolean;
      expiresDays: number;
      at: number;
    }): Promise<ReferralProgramRuleRecord>;
    updateProgramRule(input: {
      programId: string;
      referrerPoints: number;
      referredPoints: number;
      holdSeconds: number;
      newCustomerOnly: boolean;
      expiresDays: number;
      at: number;
    }): Promise<ReferralProgramRuleRecord>;
    createInvite(input: {
      id?: string;
      referrerContactId: string;
      programId: string;
      linkId: string;
      until: number;
      rule: Record<string, unknown>;
      at: number;
    }): Promise<ReferralInviteRecord>;
    getInvite(id: string): Promise<ReferralInviteRecord | null>;
    getInviteByLinkId(linkId: string): Promise<ReferralInviteRecord | null>;
    listInvites(): Promise<readonly ReferralInviteRecord[]>;
    listInvitesByReferrer(contactId: string): Promise<readonly ReferralInviteRecord[]>;
    createAttribution(input: {
      id?: string;
      inviteId: string;
      referrerContactId: string;
      referredContactId: string;
      campaignKey: string;
      state: ReferralAttributionState;
      conflictReason: string | null;
      qualifyingKind: "order" | "payment";
      qualifyingId: string;
      at: number;
    }): Promise<ReferralAttributionRecord>;
    getAttribution(id: string): Promise<ReferralAttributionRecord | null>;
    getAttributionForUpdate(id: string): Promise<ReferralAttributionRecord | null>;
    getAttributionByReferredCampaign(
      referredContactId: string,
      campaignKey: string,
    ): Promise<ReferralAttributionRecord | null>;
    listAttributions(): Promise<readonly ReferralAttributionRecord[]>;
    listAttributionsByReferrer(contactId: string): Promise<readonly ReferralAttributionRecord[]>;
    createReward(input: {
      id?: string;
      attributionId: string;
      side: ReferralRewardSide;
      points: number;
      state: ReferralRewardState;
      pointsEntryId: string | null;
      releaseAt: number | null;
      grantedAt: number | null;
      at: number;
    }): Promise<ReferralRewardRecord>;
    getReward(id: string): Promise<ReferralRewardRecord | null>;
    listRewards(attributionId: string): Promise<readonly ReferralRewardRecord[]>;
    updateRewardGrant(input: {
      id: string;
      state: ReferralRewardState;
      pointsEntryId: string | null;
      grantedAt: number | null;
      at: number;
    }): Promise<ReferralRewardRecord | null>;
  };
  readonly memberships: {
    getPlanVersion(id: string): Promise<MembershipPlanVersionRecord | null>;
    getPlanVersionByKeyVersion(
      key: string,
      version: number,
    ): Promise<MembershipPlanVersionRecord | null>;
    listPlanVersions(): Promise<readonly MembershipPlanVersionRecord[]>;
    createPlanVersion(input: {
      id?: string;
      key: string;
      version: number;
      services: readonly string[];
      units: number;
      period: Record<string, unknown>;
      priceMinor: number;
      currency: string;
      at: number;
    }): Promise<MembershipPlanVersionRecord>;
    getMembership(id: string): Promise<MembershipRecord | null>;
    getMembershipForUpdate(id: string): Promise<MembershipRecord | null>;
    getMembershipByContactPlan(
      contactId: string,
      planVersionId: string,
    ): Promise<MembershipRecord | null>;
    listMemberships(contactId?: string): Promise<readonly MembershipRecord[]>;
    createMembership(input: {
      id?: string;
      contactId: string;
      planVersionId: string;
      providerRef: string | null;
      state: MembershipState;
      paidUntil: number;
      at: number;
    }): Promise<MembershipRecord>;
    updateMembership(input: {
      id: string;
      state?: MembershipState;
      paidUntil?: number;
      providerRef?: string | null;
      at: number;
    }): Promise<MembershipRecord | null>;
    getPeriod(id: string): Promise<MembershipPeriodRecord | null>;
    getPeriodBySourceKey(sourceKey: string): Promise<MembershipPeriodRecord | null>;
    listPeriods(membershipId: string): Promise<readonly MembershipPeriodRecord[]>;
    createPeriod(input: {
      id?: string;
      membershipId: string;
      sourceKey: string;
      starts: number;
      ends: number;
      granted: number;
      at: number;
    }): Promise<MembershipPeriodRecord>;
    getUsage(id: string): Promise<MembershipUsageRecord | null>;
    getUsageForUpdate(id: string): Promise<MembershipUsageRecord | null>;
    getUsageByBooking(bookingId: string): Promise<MembershipUsageRecord | null>;
    getUsageByPeriodBooking(
      periodId: string,
      bookingId: string,
    ): Promise<MembershipUsageRecord | null>;
    listUsagesForPeriod(periodId: string): Promise<readonly MembershipUsageRecord[]>;
    createUsage(input: {
      id?: string;
      periodId: string;
      bookingId: string;
      units: number;
      state: MembershipUsageState;
      at: number;
    }): Promise<MembershipUsageRecord>;
    updateUsageState(input: {
      id: string;
      state: MembershipUsageState;
      at: number;
    }): Promise<MembershipUsageRecord | null>;
  };
  readonly backup: {
    createBackup(input: {
      id?: string;
      snapshotKey: string;
      kind: BackupKind;
      destinationRef: string;
      schemaVersion: string;
      cutoffAt: number;
      state: BackupState;
      manifestRef: string;
      recoveryKeyRef: string;
      at: number;
    }): Promise<BackupRecord>;
    getBackup(id: string): Promise<BackupRecord | null>;
    getBackupBySnapshotKey(snapshotKey: string): Promise<BackupRecord | null>;
    listBackups(): Promise<readonly BackupRecord[]>;
    updateBackup(input: {
      id: string;
      state?: BackupState;
      databaseDigest?: string;
      databaseBytes?: number;
      verifiedAt?: number | null;
      at: number;
    }): Promise<BackupRecord | null>;
    createBackupObject(input: {
      id?: string;
      backupId: string;
      blobKey: string;
      digest: string;
      size: number;
      fileRef: string;
      at: number;
    }): Promise<BackupObjectRecord>;
    listBackupObjects(backupId: string): Promise<readonly BackupObjectRecord[]>;
    createBackupCopy(input: {
      id?: string;
      backupId: string;
      destinationRef: string;
      storageKey: string;
      keyRef: string;
      nonce: string;
      plaintextDigest: string;
      plaintextBytes: number;
      ciphertextDigest: string;
      ciphertextBytes: number;
      archiveVersion: number;
      state: BackupCopyState;
      verifiedAt: number | null;
      at: number;
    }): Promise<BackupCopyRecord>;
    updateBackupCopy(input: {
      id: string;
      state?: BackupCopyState;
      verifiedAt?: number | null;
      prunedAt?: number | null;
      at: number;
    }): Promise<BackupCopyRecord | null>;
    getBackupCopy(id: string): Promise<BackupCopyRecord | null>;
    listBackupCopies(backupId?: string): Promise<readonly BackupCopyRecord[]>;
    getBackupCopyPolicy(): Promise<BackupCopyPolicyRecord | null>;
    upsertBackupCopyPolicy(input: {
      enabled: boolean;
      intervalMinutes: number;
      keep: number;
      scheduleId: string | null;
      at: number;
    }): Promise<BackupCopyPolicyRecord>;
    createRestore(input: {
      id?: string;
      backupId: string;
      targetRef: string;
      targetStorageBucket: string;
      state: RestoreState;
      report: Record<string, unknown>;
      at: number;
    }): Promise<RestoreRecord>;
    getRestore(id: string): Promise<RestoreRecord | null>;
    listRestores(): Promise<readonly RestoreRecord[]>;
    latestVerifiedRestore(): Promise<RestoreRecord | null>;
    updateRestore(input: {
      id: string;
      state?: RestoreState;
      report?: Record<string, unknown>;
      verifiedAt?: number | null;
      cutoverAt?: number | null;
      at: number;
    }): Promise<RestoreRecord | null>;
    getRecoveryGate(): Promise<RecoveryGateRecord | null>;
    setRecoveryIsolation(input: {
      isolated: boolean;
      restoreId: string | null;
      backupId: string | null;
      reason: string;
      at: number;
    }): Promise<RecoveryGateRecord>;
    listReferencedBlobs(): Promise<readonly SnapshotBlobRecord[]>;
    inspectSnapshot(): Promise<SnapshotInspection>;
  };
  readonly developer: {
    listClients(): Promise<readonly DeveloperClientRecord[]>;
    getClient(id: string): Promise<DeveloperClientRecord | null>;
    getClientByName(name: string): Promise<DeveloperClientRecord | null>;
    getClientBySecretHash(secretHash: string): Promise<DeveloperClientRecord | null>;
    createClient(input: {
      name: string;
      scopes: readonly string[];
      secretRef: string;
      secretHash: string;
      at: number;
    }): Promise<DeveloperClientRecord>;
    revokeClient(input: { id: string; at: number }): Promise<DeveloperClientRecord | null>;
    listExtensions(): Promise<readonly ExtensionRecord[]>;
    getExtension(key: string): Promise<ExtensionRecord | null>;
    upsertExtension(input: {
      key: string;
      version: string;
      manifest: Record<string, unknown>;
      trust: "trusted" | "untrusted";
      state: "installed" | "disabled";
      at: number;
    }): Promise<ExtensionRecord>;
    recordTraceRef(input: {
      trace: string;
      eventId: string;
      deliveryKey: string;
      at: number;
    }): Promise<void>;
    listTraceRefs(trace: string): Promise<readonly DeveloperTraceRefRecord[]>;
    getIdempotency(key: string): Promise<DeveloperIdempotencyRecord | null>;
    saveIdempotency(input: {
      key: string;
      action: string;
      actorKey: string;
      requestHash: string;
      statusCode: number;
      response: Record<string, unknown>;
      at: number;
    }): Promise<DeveloperIdempotencyRecord>;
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
