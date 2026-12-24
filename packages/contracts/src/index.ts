import { z } from "zod";

export * from "./billing";
export * from "./documents";
export * from "./gift-cards";
export * from "./loyalty";
export * from "./memberships";
export * from "./orders";
export * from "./payments";
export * from "./quotes";
export * from "./referrals";

export const API_MAJOR = 1 as const;

export const apiVersionResponseSchema = z
  .object({
    apiMajor: z.literal(API_MAJOR),
  })
  .strict();

export type ApiVersionResponse = z.infer<typeof apiVersionResponseSchema>;

export const liveResponseSchema = z
  .object({
    status: z.literal("ok"),
  })
  .strict();

export type LiveResponse = z.infer<typeof liveResponseSchema>;

export const readyResponseSchema = z
  .object({
    status: z.literal("ready"),
  })
  .strict();

export const notReadyResponseSchema = z
  .object({
    status: z.literal("not_ready"),
  })
  .strict();

export type ReadyResponse = z.infer<typeof readyResponseSchema>;

export const apiErrorCodeSchema = z.enum([
  "NOT_FOUND",
  "INTERNAL_ERROR",
  "INVALID_REQUEST",
  "INVALID_CLAIM_PROOF",
  "CLAIM_CONFLICT",
  "CLAIM_FAILED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "ROLE_NOT_FOUND",
  "ROLE_SYSTEM",
  "LAST_OWNER",
  "MODULE_NOT_FOUND",
  "CORE_MODULE",
  "DEPENDENCY_MISSING",
  "DEPENDENCY_VERSION",
  "DEPENDENCY_CYCLE",
  "DEPENDANTS_ACTIVE",
  "MODULE_IN_USE",
  "MODULE_ALREADY_EXISTS",
  "UNDECLARED_CAPABILITY",
  "EXTENSION_NOT_FOUND",
  "IDEMPOTENCY_CONFLICT",
  "DEVELOPER_CLIENT_NOT_FOUND",
  "DEVELOPER_CLIENT_NAME_CONFLICT",
  "EXTENSION_INCOMPATIBLE",
  "TRACE_NOT_FOUND",
  "SITE_SCHEDULE_NOT_FOUND",
  "SITE_SCHEDULE_NOT_CANCELLABLE",
  "SITE_PAGE_PASSWORD_REQUIRED",
  "STALE_GENERATION",
  "ROUTE_CONFLICT",
  "MODULE_DISABLED",
  "JOB_NOT_FOUND",
  "JOB_NOT_RETRYABLE",
  "JOB_NOT_CANCELLABLE",
  "LOCATION_NOT_FOUND",
  "LOCATION_ARCHIVED",
  "LOCALE_NOT_FOUND",
  "LOCALE_DISABLED",
  "FALLBACK_CYCLE",
  "FALLBACK_MISSING",
  "DEFAULT_LOCALE_REQUIRED",
  "REQUIRED_TRANSLATION_MISSING",
  "SOURCE_CONFLICT",
  "PATH_CONFLICT",
  "SUBJECT_NOT_FOUND",
  "ASSET_NOT_FOUND",
  "ASSET_ARCHIVED",
  "FOLDER_NOT_FOUND",
  "FOLDER_CONFLICT",
  "FOLDER_NOT_EMPTY",
  "ASSET_BATCH_NOT_FOUND",
  "ASSET_BATCH_ITEM_NOT_FOUND",
  "MEDIA_BATCH_ITEM_NOT_RETRYABLE",
  "MEDIA_TYPE_MISMATCH",
  "UPLOAD_NOT_FOUND",
  "UPLOAD_INVALID",
  "UPLOAD_EXPIRED",
  "UPLOAD_TOO_LARGE",
  "STORAGE_QUOTA_EXCEEDED",
  "VARIANT_NOT_FOUND",
  "TOKEN_CYCLE",
  "REVISION_NOT_FOUND",
  "BRAND_FONT_NOT_FOUND",
  "BRAND_FONT_CONFLICT",
  "BRAND_FONT_UNAVAILABLE",
  "BRAND_ICON_NOT_FOUND",
  "ASSET_NOT_READY",
  "COLLECTION_NOT_FOUND",
  "CMS_TEMPLATE_NOT_FOUND",
  "CMS_PUBLICATION_NOT_FOUND",
  "CMS_MIGRATION_NOT_FOUND",
  "CMS_MIGRATION_CONFLICT",
  "CMS_MIGRATION_FAILED",
  "CRM_CONTACT_NOT_FOUND",
  "CRM_CHANNEL_CONFLICT",
  "CRM_MERGE_CONFLICT",
  "CRM_REVIEW_NOT_FOUND",
  "CRM_MERGE_NOT_FOUND",
  "CRM_REVIEW_CONFLICT",
  "CRM_STAGE_NOT_FOUND",
  "CRM_STAGE_CONFLICT",
  "CRM_STAGE_IN_USE",
  "CRM_LEAD_NOT_FOUND",
  "CRM_SCORE_RULE_NOT_FOUND",
  "CRM_SCORE_RULE_CONFLICT",
  "CRM_SEGMENT_NOT_FOUND",
  "CRM_SEGMENT_CONFLICT",
  "CRM_IMPORT_CONFLICT",
  "CRM_IMPORT_NOT_FOUND",
  "CRM_BULK_CONFLICT",
  "LINK_NOT_FOUND",
  "LINK_SLUG_CONFLICT",
  "LINK_RESERVED_PATH",
  "LINK_REDIRECT_LOOP",
  "LINK_INVALID_UTM",
  "LINK_DOMAIN_UNVERIFIED",
  "LINK_UTM_PRESET_NOT_FOUND",
  "LINK_UTM_PRESET_CONFLICT",
  "BACKUP_NOT_FOUND",
  "BACKUP_DESTINATION_EXISTS",
  "BACKUP_FAILED",
  "BACKUP_VERIFICATION_FAILED",
  "BACKUP_COPY_FAILED",
  "BACKUP_COPY_NOT_FOUND",
  "RESTORE_NOT_FOUND",
  "RESTORE_NOT_VERIFIED",
  "RESTORE_CHECKLIST_REQUIRED",
  "RESTORE_TARGET_MISMATCH",
  "COLLECTION_EXISTS",
  "SCHEMA_NOT_FOUND",
  "ENTRY_NOT_FOUND",
  "UNIQUE_VALUE_CONFLICT",
  "FIELD_BOUND",
  "FIELD_TYPE_CHANGE_REQUIRES_MIGRATION",
  "DESIGN_NOT_FOUND",
  "REVISION_CONFLICT",
  "SHARED_SECTION_CONFLICT",
  "DESIGN_ISSUES_BLOCK_RELEASE",
  "MENU_NOT_FOUND",
  "MENU_UNRESOLVED_TARGETS",
  "SITE_PAGE_NOT_FOUND",
  "SITE_DIAGNOSTIC_CHECK_NOT_FOUND",
  "SEO_PROVIDER_NOT_FOUND",
  "SEARCH_PROVIDER_UNAVAILABLE",
  "RELEASE_NOT_FOUND",
  "RELEASE_NOT_READY",
  "TEMPLATE_KEY_CONFLICT",
  "TEMPLATE_NOT_FOUND",
  "TEMPLATE_VERSION_NOT_FOUND",
  "TEMPLATE_UNSUPPORTED_VERSION",
  "TEMPLATE_FORBIDDEN_CONTENT",
  "TEMPLATE_INVALID",
  "TEMPLATE_MISSING_DEPENDENCY",
  "TEMPLATE_RUN_CONFLICT",
  "TEMPLATE_APPLY_FAILED",
  "PRESET_NOT_FOUND",
  "PRESET_VERSION_NOT_FOUND",
  "PRESET_MISSING_MODULE",
  "PRESET_RUN_CONFLICT",
  "PRESET_APPLY_FAILED",
  "DOMAIN_UNVERIFIED",
  "SETUP_STEP_REQUIRED",
  "GUIDE_NOT_FOUND",
  "GUIDE_STEP_UNVERIFIED",
  "GUIDE_STEP_OUTDATED",
  "CATALOG_CATEGORY_NOT_FOUND",
  "CATALOG_SERVICE_NOT_FOUND",
  "CATALOG_PACKAGE_CYCLE",
  "CATALOG_OFFERING_NOT_FOUND",
  "COOKIE_CATEGORY_NOT_FOUND",
  "SCRIPT_NOT_FOUND",
  "SCRIPT_NOT_APPROVED",
  "LEGAL_PAGE_NOT_FOUND",
  "DEPARTMENT_NOT_FOUND",
  "DEPARTMENT_NAME_CONFLICT",
  "STALE_ATTEMPT",
  "SCHEDULE_NOT_FOUND",
  "SCHEDULE_EXISTS",
  "UNKNOWN_PURPOSE",
  "STALE_POLICY",
  "UNKNOWN_PROVIDER",
  "INVALID_SIGNATURE",
  "CONNECTION_NOT_FOUND",
  "CONNECTION_DISCONNECTED",
  "CONNECTION_EXPIRED",
  "API_CREDENTIAL_NOT_FOUND",
  "API_CREDENTIAL_REVOKED",
  "SUBSCRIPTION_NOT_FOUND",
  "SUBSCRIPTION_DISABLED",
  "EVENT_NOT_SUBSCRIBED",
  "DELIVERY_NOT_FOUND",
  "DELIVERY_NOT_RETRYABLE",
  "IDENTITY_REQUIRED",
  "SCOPE_NOT_FOUND",
  "FIELD_MASK_NOT_FOUND",
  "SERVICE_IDENTITY_NOT_FOUND",
  "SERVICE_IDENTITY_NAME_CONFLICT",
  "SERVICE_IDENTITY_NOT_ACTIVE",
  "EXPORT_LINK_EXPIRED",
  "EXPORT_NOT_FOUND",
  "PRIVACY_REQUEST_NOT_FOUND",
  "PRIVACY_REQUEST_NOT_PROCESSABLE",
  "PRIVACY_HOLD_NOT_FOUND",
  "PRIVACY_HOLD_CONFLICT",
  "PRIVACY_RETENTION_RULE_NOT_FOUND",
  "BUNDLE_INVALID",
  "BUNDLE_UNSUPPORTED_VERSION",
  "BUNDLE_TARGET_NOT_EMPTY",
  "BUNDLE_MISSING_DEPENDENCY",
  "BUNDLE_EXPORT_FAILED",
  "BUNDLE_STORAGE_FAILED",
  "TASK_NOT_FOUND",
  "TASK_TARGET_NOT_FOUND",
  "TASK_STATE_CONFLICT",
  "TASK_ASSIGNEE_FORBIDDEN",
  "TASK_SOURCE_CONFLICT",
  "RESOURCE_NOT_FOUND",
  "RESOURCE_OFFERING_NOT_FOUND",
  "RESOURCE_ROSTER_INVALID",
  "RESOURCE_USER_CONFLICT",
  "FORM_NOT_FOUND",
  "FORM_VERSION_NOT_FOUND",
  "FORM_VERSION_NOT_PUBLISHED",
  "FORM_KEY_CONFLICT",
  "FORM_VERSION_CONFLICT",
  "FORM_INVALID_VALUES",
  "FORM_IDEMPOTENCY_CONFLICT",
  "FORM_RATE_LIMITED",
  "FORM_ACTION_NOT_FOUND",
  "FORM_ACTION_NOT_RETRYABLE",
  "CALENDAR_SYNC_NOT_FOUND",
  "CALENDAR_SYNC_INVALID",
  "CALENDAR_PROVIDER_FAILED",
  "BOOKING_HOLD_NOT_FOUND",
  "BOOKING_HOLD_EXPIRED",
  "BOOKING_HOLD_RELEASED",
  "BOOKING_PROOF_INVALID",
  "BOOKING_TERMS_MISMATCH",
  "BOOKING_SLOT_UNAVAILABLE",
  "BOOKING_IDEMPOTENCY_CONFLICT",
  "BOOKING_NOT_FOUND",
  "BOOKING_STATE_CONFLICT",
  "BOOKING_SERIES_STALE",
  "BOOKING_SERIES_CONFLICT",
  "BOOKING_SERIES_INCOMPLETE_SET",
  "BOOKING_SERIES_INVALID_RULE",
  "BOOKING_EMBED_INVALID",
  "BOOKING_EMBED_REVOKED",
  "BOOKING_EMBED_ORIGIN_REJECTED",
  "BOOKING_EMBED_SCOPE_VIOLATION",
  "BOOKING_EMBED_NOT_FOUND",
  "ENGAGEMENT_PLACEMENT_NOT_FOUND",
  "ENGAGEMENT_CREATIVE_NOT_FOUND",
  "ENGAGEMENT_INVALID_TRIGGER",
  "ENGAGEMENT_INVALID_AUDIENCE",
  "ENGAGEMENT_INVALID_CAPS",
  "ENGAGEMENT_INVALID_ACTION",
  "ENGAGEMENT_INVALID_SCHEDULE",
  "ENGAGEMENT_INVALID_STATE",
  "ENGAGEMENT_WINDOW_ENDED",
  "ENGAGEMENT_PLACEMENT_NOT_ACTIVE",
  "ENGAGEMENT_DESIGN_REVISION_NOT_FOUND",
  "ENGAGEMENT_ACTION_UNAVAILABLE",
  "ENGAGEMENT_NOT_ELIGIBLE",
  "ENGAGEMENT_EXPOSURE_NOT_FOUND",
  "OFFER_NOT_FOUND",
  "OFFER_CODE_CONFLICT",
  "OFFER_INVALID_RULE",
  "OFFER_NOT_ELIGIBLE",
  "OFFER_LIMIT_REACHED",
  "OFFER_PERSON_LIMIT_REACHED",
  "OFFER_ORDER_CONFLICT",
  "OFFER_RESERVATION_NOT_FOUND",
  "OFFER_RESERVATION_EXPIRED",
  "OFFER_RESERVATION_CONSUMED",
  "OFFER_RESERVATION_RELEASED",
  "OFFER_PRICE_UNAVAILABLE",
  "FUNNEL_NOT_FOUND",
  "FUNNEL_STEP_NOT_FOUND",
  "FUNNEL_INVALID_GRAPH",
  "FUNNEL_FACT_INVALID",
  "EXPERIMENT_NOT_FOUND",
  "EXPERIMENT_INVALID_VARIANTS",
  "EXPERIMENT_INVALID_WEIGHTS",
  "EXPERIMENT_INVALID_WINDOW",
  "EXPERIMENT_INVALID_END",
  "EXPERIMENT_CONTENT_UNPUBLISHED",
  "EXPERIMENT_STATE_CONFLICT",
  "EXPERIMENT_NOT_ASSIGNED",
  "EXPERIMENT_NOT_EXPOSED",
  "EXPERIMENT_CONVERSION_WINDOW_EXPIRED",
  "QUEUE_TICKET_NOT_FOUND",
  "QUEUE_TICKET_NOT_CALLABLE",
  "QUEUE_VERSION_CONFLICT",
  "QUEUE_STATE_CONFLICT",
  "QUEUE_WAIT_ENTRY_CONFLICT",
  "QUEUE_INVITATION_NOT_FOUND",
  "QUEUE_INVITATION_CONFLICT",
  "QUEUE_INVITATION_EXPIRED",
  "QUEUE_CHECKIN_INVALID",
  "QUEUE_CHECKIN_REVOKED",
  "QUEUE_CHECKIN_EXPIRED",
  "QUEUE_CHECKIN_USED",
  "PORTAL_LINK_REQUIRED",
  "PORTAL_LINK_REVOKED",
  "PORTAL_REVERIFICATION_REQUIRED",
  "PORTAL_INVITE_NOT_FOUND",
  "PORTAL_GRANT_INVALID",
  "PORTAL_GRANT_EXPIRED",
  "PORTAL_GRANT_USED",
  "PORTAL_GRANT_REVOKED",
  "PORTAL_EMAIL_MISMATCH",
  "PORTAL_LINK_NOT_FOUND",
  "PORTAL_APPOINTMENT_NOT_FOUND",
  "PORTAL_PROFILE_CORRECTION_NOT_FOUND",
  "PORTAL_PROFILE_CORRECTION_EXPIRED",
  "PORTAL_PROFILE_CORRECTION_USED",
  "PORTAL_PROFILE_TOKEN_INVALID",
  "PORTAL_CHANNEL_CONFLICT",
  "PORTAL_MAIL_FAILED",
  "INSTRUMENT_NOT_FOUND",
  "INSTRUMENT_KEY_CONFLICT",
  "INSTRUMENT_VERSION_CONFLICT",
  "INSTRUMENT_INVALID_RULES",
  "ASSESSMENT_INVALID_VALUES",
  "DOCUMENT_CHECKLIST_NOT_FOUND",
  "DOCUMENT_VERSION_NOT_FOUND",
  "DOCUMENT_ITEM_NOT_FOUND",
  "DOCUMENT_GRANT_NOT_FOUND",
  "DOCUMENT_VERSION_NOT_READY",
  "DOCUMENT_VERSION_ALREADY_REVIEWED",
  "DOCUMENT_VERSION_QUARANTINED",
  "DOCUMENT_SHARE_SUBJECT_INVALID",
  "DOCUMENT_REMINDER_STATE_INVALID",
  "DOCUMENT_REMINDER_SOURCE_CONFLICT",
  "DOCUMENT_REMINDER_NOT_FOUND",
  "DOCUMENT_REMINDER_NO_DEADLINE",
  "DOCUMENT_TYPE_NOT_ALLOWED",
  "INVALID_DOCUMENT",
  "DOCUMENT_TOO_LARGE",
  "DOCUMENT_ITEM_ACCEPTED",
  "DOCUMENT_GRANT_REQUIRED",
  "DOCUMENT_GRANT_REVOKED",
  "DOCUMENT_GRANT_EXPIRED",
  "DOCUMENT_OBJECT_MISSING",
  "DOCUMENT_OBJECT_INVALID",
  "DOCUMENT_SIGNATURE_NOT_FOUND",
  "DOCUMENT_SIGNATURE_REGULATED_UNAVAILABLE",
  "DOCUMENT_SIGNATURE_CONFLICT",
  "DOCUMENT_SIGNATURE_VERSION_MISMATCH",
  "DOCUMENT_SIGNATURE_DIGEST_MISMATCH",
  "DOCUMENT_VERSION_NOT_SIGNABLE",
  "DOCUMENT_STORAGE_FAILED",
  "QUOTE_NOT_FOUND",
  "QUOTE_REVISION_NOT_FOUND",
  "QUOTE_SERVICE_NOT_FOUND",
  "QUOTE_PRICE_REQUIRED",
  "QUOTE_PRICE_MISMATCH",
  "QUOTE_CURRENCY_MISMATCH",
  "QUOTE_REVISION_NOT_DRAFT",
  "QUOTE_EXPIRED",
  "QUOTE_SUPERSEDED",
  "QUOTE_NOT_SENT",
  "QUOTE_ALREADY_DECIDED",
  "QUOTE_AMENDMENT_REQUIRED",
  "QUOTE_FORBIDDEN",
  "QUOTE_EVIDENCE_INVALID",
  "QUOTE_APPROVAL_LINK_INVALID",
  "QUOTE_PDF_STORAGE_FAILED",
  "QUOTE_PDF_INTEGRITY_FAILED",
  "QUOTE_SIGNATURE_EVIDENCE_REQUIRED",
  "QUOTE_EVIDENCE_REQUIRED",
  "QUOTE_TEMPLATE_NAME_CONFLICT",
  "QUOTE_TEMPLATE_NOT_FOUND",
  "ORDER_NOT_FOUND",
  "ORDER_SOURCE_CONFLICT",
  "ORDER_TRANSITION_INVALID",
  "ORDER_REASON_REQUIRED",
  "ORDER_MILESTONE_NOT_FOUND",
  "ORDER_MILESTONE_INCOMPLETE",
  "ORDER_DOCUMENTS_INCOMPLETE",
  "ORDER_CHECKLIST_INVALID",
  "ORDER_FOLLOW_UP_STATE_INVALID",
  "ORDER_FOLLOW_UP_SOURCE_CONFLICT",
  "ORDER_FOLLOW_UP_NOT_FOUND",
  "PAYMENT_NOT_FOUND",
  "PAYMENT_PAYABLE_NOT_FOUND",
  "PAYMENT_PAYABLE_INVALID",
  "PAYMENT_QUOTE_REQUIRED",
  "PAYMENT_AMOUNT_MISMATCH",
  "PAYMENT_CURRENCY_MISMATCH",
  "PAYMENT_PRICING_MISMATCH",
  "PAYMENT_ACCOUNT_UNAVAILABLE",
  "PAYMENT_PROVIDER_EXPIRED",
  "PAYMENT_PROVIDER_UNAVAILABLE",
  "PAYMENT_REFUND_RECONCILIATION_FAILED",
  "PAYMENT_NOT_REFUNDABLE",
  "PAYMENT_DISPUTED",
  "REFUND_EXCEEDS_AVAILABLE",
  "REFUND_REQUEST_CONFLICT",
  "INVOICE_NOT_FOUND",
  "INVOICE_TOTAL_MISMATCH",
  "INVOICE_ALREADY_VOID",
  "INVOICE_NOT_ISSUED",
  "INVOICE_MOVEMENT_NOT_FOUND",
  "INVOICE_MOVEMENT_INVALID",
  "INVOICE_CURRENCY_MISMATCH",
  "INVOICE_MOVEMENT_ALREADY_APPLIED",
  "INVOICE_ALREADY_PAID",
  "INVOICE_CREDIT_EXCEEDS_BALANCE",
  "INVOICE_NOT_VOIDABLE",
  "INVOICE_NO_BALANCE_DUE",
  "INVOICE_REMINDER_STATE_INVALID",
  "INVOICE_REMINDER_SOURCE_CONFLICT",
  "INVOICE_REMINDER_NOT_FOUND",
  "INVOICE_ADJUSTMENT_SOURCE_CONFLICT",
  "INVOICE_ADJUSTMENT_EXCEEDS_BALANCE",
  "INVOICE_REFUND_CREDIT_MISMATCH",
  "INVOICE_REFUND_ALREADY_CREDITED",
  "RECEIPT_NOT_FOUND",
  "CARD_HOLD_CAPTURED",
  "CARD_HOLD_EXPIRED",
  "CARD_HOLD_CLOSED",
  "CARD_HOLD_NOT_FOUND",
  "CARD_ORDER_CONFLICT",
  "CARD_INSUFFICIENT_BALANCE",
  "CARD_FUNDING_NOT_FOUND",
  "CARD_FUNDING_UNAVAILABLE",
  "CARD_FUNDING_INSUFFICIENT",
  "CARD_CURRENCY_MISMATCH",
  "CARD_EXPIRED",
  "CARD_UNAVAILABLE",
  "CARD_SOURCE_CONFLICT",
  "CARD_NOT_FOUND",
  "LOYALTY_ORDER_NOT_FOUND",
  "REFERRAL_REWARD_NOT_RELEASABLE",
  "REFERRAL_ATTRIBUTION_NOT_FOUND",
  "REFERRAL_NOT_QUALIFIED",
  "REFERRAL_INVITE_NOT_FOUND",
  "REFERRAL_PROGRAM_INACTIVE",
  "REFERRAL_PROGRAM_NOT_FOUND",
  "REFERRAL_REFERRER_REQUIRED",
  "MEMBERSHIP_USAGE_BOOKING_CONFLICT",
  "MEMBERSHIP_USAGE_BOOKING_INVALID",
  "MEMBERSHIP_USAGE_BOOKING_NOT_FOUND",
  "MEMBERSHIP_INSUFFICIENT_UNITS",
  "MEMBERSHIP_SERVICE_NOT_INCLUDED",
  "MEMBERSHIP_NO_ACTIVE_PERIOD",
  "MEMBERSHIP_INACTIVE",
  "MEMBERSHIP_CONTACT_MISMATCH",
  "MEMBERSHIP_NOT_FOUND",
  "MEMBERSHIP_PLAN_SERVICE_NOT_FOUND",
  "MEMBERSHIP_PLAN_NOT_FOUND",
  "MEMBERSHIP_PLAN_VERSION_EXISTS",
  "LOYALTY_DEFICIT",
  "LOYALTY_INSUFFICIENT_POINTS",
  "LOYALTY_SOURCE_CONFLICT",
  "LOYALTY_NO_ACTIVE_PROGRAM",
  "LOYALTY_PROGRAM_INACTIVE",
  "LOYALTY_REWARD_NOT_FOUND",
  "LOYALTY_PROGRAM_NOT_FOUND",
  "LOYALTY_PROGRAM_VERSION_EXISTS",
]);

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorResponseSchema = z
  .object({
    code: apiErrorCodeSchema,
    message: z.string().min(1).max(500),
    traceId: z.uuid(),
    retryable: z.boolean(),
  })
  .strict();

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const claimOwnerRequestSchema = z
  .object({
    email: z.email(),
    credential: z.string().min(12).max(128),
    claimProof: z.string().min(1).max(512),
  })
  .strict();

export type ClaimOwnerRequest = z.infer<typeof claimOwnerRequestSchema>;

export const claimOwnerResponseSchema = z
  .object({
    userId: z.string().min(1),
  })
  .strict();

export type ClaimOwnerResponse = z.infer<typeof claimOwnerResponseSchema>;

export const setupStatusResponseSchema = z
  .object({
    claimed: z.boolean(),
    claimInProgress: z.boolean(),
  })
  .strict();

export type SetupStatusResponse = z.infer<typeof setupStatusResponseSchema>;

export const installationResponseSchema = z
  .object({
    installation: z
      .object({
        id: z.string().min(1),
        environmentClass: z.enum(["standalone", "managed", "serverless"]),
        operatingState: z.enum(["installing", "active", "maintenance"]),
        schemaLevel: z.number().int().nonnegative(),
        revision: z.number().int().positive(),
        createdAt: z.number().int().nonnegative(),
        updatedAt: z.number().int().nonnegative(),
      })
      .strict(),
    policyRevision: z.number().int().nonnegative(),
  })
  .strict();

export type InstallationResponse = z.infer<typeof installationResponseSchema>;

export const policyScopeSchema = z.enum([
  "installation",
  "business",
  "location",
  "branch",
  "assigned",
  "self",
]);

export const roleRuleSchema = z
  .object({
    ability: z.string().min(1).max(80),
    scope: policyScopeSchema,
  })
  .strict();

export const roleSummarySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    system: z.boolean(),
    rules: z.array(roleRuleSchema),
  })
  .strict();

export const roleListResponseSchema = z
  .object({
    roles: z.array(roleSummarySchema),
    policyRevision: z.number().int().nonnegative(),
  })
  .strict();

export const rolePreviewResponseSchema = z
  .object({
    roleId: z.string().min(1),
    roleName: z.string().min(1),
    scopeKey: z.string().min(1),
    abilities: z.array(z.string().min(1)),
    policyRevision: z.number().int().nonnegative(),
  })
  .strict();

export const roleUpsertRequestSchema = z
  .object({
    name: z
      .string()
      .min(2)
      .max(40)
      .regex(/^[a-z][a-z0-9_-]*$/),
    rules: z.array(roleRuleSchema).min(1).max(50),
  })
  .strict();

export type RoleUpsertRequest = z.infer<typeof roleUpsertRequestSchema>;

export const roleUpsertResponseSchema = z
  .object({
    role: roleSummarySchema,
    policyRevision: z.number().int().nonnegative(),
    created: z.boolean(),
    changed: z.boolean(),
  })
  .strict();

export type RoleUpsertResponse = z.infer<typeof roleUpsertResponseSchema>;

export const grantChangeRequestSchema = z
  .object({
    userId: z.string().min(1),
    scopeKey: z.string().min(1),
    enabled: z.boolean(),
  })
  .strict();

export const grantChangeResponseSchema = z
  .object({
    policyRevision: z.number().int().nonnegative(),
  })
  .strict();

export const scopeRecordCreateRequestSchema = z
  .object({
    businessKey: z.string().min(1).max(120),
    locationKey: z.string().min(1).max(120).nullable().optional(),
    ownerUserId: z.string().min(1).max(120).nullable().optional(),
    assignedUserId: z.string().min(1).max(120).nullable().optional(),
    title: z.string().min(1).max(200),
    detail: z.string().min(1).max(2000),
  })
  .strict();

export type ScopeRecordCreateRequest = z.infer<typeof scopeRecordCreateRequestSchema>;

export const scopeRecordSchema = z
  .object({
    id: z.string().min(1),
    businessKey: z.string().min(1),
    locationKey: z.string().min(1).nullable(),
    ownerUserId: z.string().min(1).nullable(),
    assignedUserId: z.string().min(1).nullable(),
    title: z.string().min(1),
    detail: z.string().min(1),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export type ScopeRecord = z.infer<typeof scopeRecordSchema>;

export const scopeRecordListResponseSchema = z
  .object({
    items: z.array(scopeRecordSchema),
    total: z.number().int().nonnegative(),
    policyRevision: z.number().int().nonnegative(),
  })
  .strict();

export type ScopeRecordListResponse = z.infer<typeof scopeRecordListResponseSchema>;

export const securityAlertSchema = z
  .object({
    id: z.string().min(1),
    rule: z.string().min(1),
    severity: z.enum(["info", "warning", "critical"]),
    state: z.enum(["open", "acknowledged"]),
    firstAt: z.number().int().nonnegative(),
    lastAt: z.number().int().nonnegative(),
    occurrences: z.number().int().positive(),
    acknowledgedAt: z.number().int().nonnegative().nullable(),
    acknowledgedBy: z.string().min(1).nullable(),
    acknowledgementReason: z.string().min(1).max(500).nullable(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export type SecurityAlert = z.infer<typeof securityAlertSchema>;

export const securityAlertListResponseSchema = z
  .object({
    alerts: z.array(securityAlertSchema),
  })
  .strict();

export type SecurityAlertListResponse = z.infer<typeof securityAlertListResponseSchema>;

export const acknowledgeSecurityAlertRequestSchema = z
  .object({
    reason: z.string().min(1).max(500),
  })
  .strict();

export type AcknowledgeSecurityAlertRequest = z.infer<typeof acknowledgeSecurityAlertRequestSchema>;

export const acknowledgeSecurityAlertResponseSchema = z
  .object({
    alert: securityAlertSchema,
  })
  .strict();

export type AcknowledgeSecurityAlertResponse = z.infer<
  typeof acknowledgeSecurityAlertResponseSchema
>;

export const sessionWarningSchema = z
  .object({
    id: z.string().min(1),
    kind: z.string().min(1),
    message: z.string().min(1),
    alertId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    acknowledgedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();

export type SessionWarning = z.infer<typeof sessionWarningSchema>;

export const sessionWarningListResponseSchema = z
  .object({
    warnings: z.array(sessionWarningSchema),
  })
  .strict();

export type SessionWarningListResponse = z.infer<typeof sessionWarningListResponseSchema>;

export const acknowledgeSessionWarningResponseSchema = z
  .object({
    warning: sessionWarningSchema,
  })
  .strict();

export type AcknowledgeSessionWarningResponse = z.infer<
  typeof acknowledgeSessionWarningResponseSchema
>;

export const authorizeResponseSchema = z
  .object({
    allowed: z.boolean(),
    reason: z.string().min(1),
    policyRevision: z.number().int().nonnegative(),
  })
  .strict();

export const exportRequestSchema = z
  .object({
    scopeKey: z.string().min(1),
  })
  .strict();

export const exportResponseSchema = z
  .object({
    jobId: z.string().min(1),
  })
  .strict();

export const auditItemSchema = z
  .object({
    id: z.string().min(1),
    actorKey: z.string().min(1),
    action: z.string().min(1),
    targetKey: z.string().min(1),
    outcome: z.enum(["success", "denied", "failure"]),
    change: z.record(z.string(), z.unknown()),
    trace: z.string().min(1),
    at: z.number().int().nonnegative(),
  })
  .strict();

export const auditListResponseSchema = z
  .object({
    items: z.array(auditItemSchema),
    next: z.string().min(1).nullable(),
  })
  .strict();

export type AuditItem = z.infer<typeof auditItemSchema>;
export type AuditListResponse = z.infer<typeof auditListResponseSchema>;

export const moduleRequirementSchema = z
  .object({
    key: z.string().min(1),
    version: z.string().min(1),
  })
  .strict();

export const moduleActivationSchema = z
  .object({
    state: z.enum(["inactive", "active", "failed"]),
    config: z.record(z.string(), z.unknown()),
    generation: z.number().int().positive(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const moduleLiveActionSchema = z
  .object({
    action: z.string().min(1),
    nodeId: z.string().min(1).nullable(),
    pageKey: z.string().min(1),
    locale: z
      .string()
      .min(2)
      .max(35)
      .regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/),
    path: z.string().min(1),
    releaseId: z.string().min(1),
  })
  .strict();

export const moduleSummarySchema = z
  .object({
    key: z.string().min(1),
    version: z.string().min(1),
    requires: z.array(moduleRequirementSchema),
    provides: z.record(z.string(), z.unknown()),
    configSchema: z.record(z.string(), z.unknown()),
    activation: moduleActivationSchema,
    dependencies: z.array(z.string()),
    dependants: z.array(z.string()),
    blockedBy: z.array(z.string()),
    liveActions: z.array(moduleLiveActionSchema),
    source: z.enum(["builtin", "third-party"]),
    extensionKey: z.string().min(1).nullable(),
  })
  .strict();

export const moduleListResponseSchema = z
  .object({
    modules: z.array(moduleSummarySchema),
    registeredRoutes: z.array(z.string().min(1)),
    registeredSearch: z.array(z.string().min(1)),
    policyRevision: z.number().int().nonnegative(),
  })
  .strict();

export const moduleTransitionRequestSchema = z
  .object({
    target: z.enum(["active", "inactive"]),
    generation: z.number().int().positive(),
  })
  .strict();

export const moduleTransitionResponseSchema = z
  .object({
    state: z.enum(["inactive", "active", "failed"]),
    generation: z.number().int().positive(),
  })
  .strict();

export type ModuleListResponse = z.infer<typeof moduleListResponseSchema>;
export type ModuleTransitionResponse = z.infer<typeof moduleTransitionResponseSchema>;

export const jobAttemptSchema = z
  .object({
    number: z.number().int().positive(),
    startedAt: z.number().int().nonnegative(),
    endedAt: z.number().int().nonnegative().nullable(),
    result: z.string().min(1),
  })
  .strict();

export const jobSummarySchema = z
  .object({
    id: z.string().min(1),
    kind: z.string().min(1),
    dedupeKey: z.string().min(1),
    dueAt: z.number().int().nonnegative(),
    priority: z.number().int(),
    state: z.enum(["pending", "leased", "completed", "failed", "cancelled"]),
    leaseUntil: z.number().int().nonnegative().nullable(),
    fence: z.number().int().nonnegative(),
    attempt: z.number().int().nonnegative(),
    trace: z.string().min(1),
    timeoutMs: z.number().int().positive().nullable(),
    concurrencyKey: z.string().min(1).nullable(),
    concurrencyLimit: z.number().int().positive().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
    attempts: z.array(jobAttemptSchema),
    retryable: z.boolean(),
    cancellable: z.boolean(),
  })
  .strict();

export const jobListResponseSchema = z
  .object({
    jobs: z.array(jobSummarySchema),
  })
  .strict();

export const jobRetryRequestSchema = z
  .object({
    expectedAttempt: z.number().int().positive(),
  })
  .strict();

export const jobRetryResponseSchema = z
  .object({
    jobId: z.string().min(1),
    state: z.enum(["pending", "leased", "completed", "failed", "cancelled"]),
  })
  .strict();

export type JobListResponse = z.infer<typeof jobListResponseSchema>;
export type JobRetryResponse = z.infer<typeof jobRetryResponseSchema>;

export const jobCancelRequestSchema = z
  .object({
    expectedAttempt: z.number().int().positive().optional(),
  })
  .strict();

export type JobCancelRequest = z.infer<typeof jobCancelRequestSchema>;

export const jobCancelResponseSchema = z
  .object({
    jobId: z.string().min(1),
    state: z.literal("cancelled"),
    previousState: z.enum(["pending", "leased", "completed", "failed", "cancelled"]),
  })
  .strict();

export type JobCancelResponse = z.infer<typeof jobCancelResponseSchema>;

export const scheduleRuleSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("interval"),
      everyMs: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      type: z.literal("daily"),
      hour: z.number().int().min(0).max(23),
      minute: z.number().int().min(0).max(59),
    })
    .strict(),
]);

export type ScheduleRuleContract = z.infer<typeof scheduleRuleSchema>;

export const scheduleCreateRequestSchema = z
  .object({
    name: z
      .string()
      .min(2)
      .max(80)
      .regex(/^[a-z][a-z0-9_-]*$/),
    kind: z
      .string()
      .min(2)
      .max(80)
      .regex(/^[a-z][a-z0-9._-]*$/),
    rule: scheduleRuleSchema,
    zone: z.string().min(1).max(80),
    payload: z.record(z.string(), z.unknown()).optional(),
    priority: z.number().int().min(-1000).max(1000).optional(),
    catchUpPolicy: z.enum(["skip", "run_once"]),
    enabled: z.boolean().optional(),
    timeoutMs: z.number().int().positive().nullable().optional(),
    concurrencyKey: z.string().min(1).max(120).nullable().optional(),
    concurrencyLimit: z.number().int().positive().nullable().optional(),
  })
  .strict();

export type ScheduleCreateRequest = z.infer<typeof scheduleCreateRequestSchema>;

export const scheduleSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: z.string().min(1),
    rule: scheduleRuleSchema,
    zone: z.string().min(1),
    payload: z.record(z.string(), z.unknown()),
    priority: z.number().int(),
    catchUpPolicy: z.enum(["skip", "run_once"]),
    nextAt: z.number().int().nonnegative(),
    enabled: z.boolean(),
    timeoutMs: z.number().int().positive().nullable(),
    concurrencyKey: z.string().min(1).nullable(),
    concurrencyLimit: z.number().int().positive().nullable(),
    lastTickAt: z.number().int().nonnegative().nullable(),
    lastJobId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export type Schedule = z.infer<typeof scheduleSchema>;

export const scheduleListResponseSchema = z
  .object({
    schedules: z.array(scheduleSchema),
  })
  .strict();

export type ScheduleListResponse = z.infer<typeof scheduleListResponseSchema>;

export const scheduleResponseSchema = z
  .object({
    schedule: scheduleSchema,
  })
  .strict();

export type ScheduleResponse = z.infer<typeof scheduleResponseSchema>;

export const scheduleCancelRequestSchema = z.object({}).strict();

export const scheduleCancelResponseSchema = z
  .object({
    schedule: scheduleSchema,
  })
  .strict();

export type ScheduleCancelResponse = z.infer<typeof scheduleCancelResponseSchema>;

export const PRIVACY_CHANNEL_DEFAULTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  analytics: ["web"],
  marketing_email: ["email"],
  appointment_updates: ["sms"],
});

export const privacyPolicySchema = z
  .object({
    purpose: z.string().min(1),
    version: z.number().int().positive(),
    textRef: z.string().min(1),
    channels: z.array(z.string().min(1)),
  })
  .strict();

export const preferenceStateSchema = z
  .object({
    purpose: z.string().min(1),
    channel: z.string().min(1),
    effective: z.enum(["granted", "denied"]),
    at: z.number().int().nonnegative().nullable(),
  })
  .strict();

export const preferencesListResponseSchema = z
  .object({
    policies: z.array(privacyPolicySchema),
    preferences: z.array(preferenceStateSchema),
  })
  .strict();

export const preferenceUpdateRequestSchema = z
  .object({
    channel: z.string().min(1).max(64),
    choice: z.enum(["granted", "denied"]),
    policyVersion: z.number().int().positive(),
  })
  .strict();

export const preferenceUpdateResponseSchema = z
  .object({
    effective: z.enum(["granted", "denied"]),
    at: z.number().int().nonnegative(),
  })
  .strict();

export type PreferencesListResponse = z.infer<typeof preferencesListResponseSchema>;
export type PreferenceUpdateResponse = z.infer<typeof preferenceUpdateResponseSchema>;

export const healthCheckStateSchema = z.enum(["ok", "degraded", "failed", "unknown"]);

export const healthIncidentSchema = z
  .object({
    openedAt: z.number().int().nonnegative(),
    restoredAt: z.number().int().nonnegative().nullable(),
    worst: z.enum(["degraded", "failed"]),
    durationMs: z.number().int().nonnegative().nullable(),
  })
  .strict();

export const healthCheckSchema = z
  .object({
    key: z.string().min(1),
    state: healthCheckStateSchema,
    essential: z.boolean(),
    observedAt: z.number().int().nonnegative().nullable(),
    ageMs: z.number().int().nonnegative().nullable(),
    stale: z.boolean(),
    latencyMs: z.number().int().nonnegative().nullable(),
    detailCode: z.string().min(1),
    repairAction: z.string().min(1).nullable(),
    lastSuccessAt: z.number().int().nonnegative().nullable(),
    oldestDueJob: z
      .object({
        id: z.string().min(1),
        kind: z.string().min(1),
        dueAt: z.number().int().nonnegative(),
        ageMs: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
    incident: healthIncidentSchema.nullable(),
    metrics: z
      .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
      .optional(),
  })
  .strict();

export const healthDetailResponseSchema = z
  .object({
    checks: z.array(healthCheckSchema),
    observedAt: z.number().int().nonnegative(),
  })
  .strict();

export type HealthDetailResponse = z.infer<typeof healthDetailResponseSchema>;
export type HealthCheck = z.infer<typeof healthCheckSchema>;

export const noticeSeveritySchema = z.enum(["info", "warning", "critical"]);
export const noticeItemSchema = z
  .object({
    id: z.string().min(1),
    kind: z.string().min(1),
    sourceKey: z.string().min(1),
    target: z.string().min(1).nullable(),
    accessible: z.boolean(),
    severity: noticeSeveritySchema,
    readAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const noticeListResponseSchema = z
  .object({
    notices: z.array(noticeItemSchema),
    unreadCount: z.number().int().nonnegative(),
  })
  .strict();
export const markNoticeReadRequestSchema = z.object({}).strict();
export const markNoticeReadResponseSchema = z
  .object({
    readAt: z.number().int().nonnegative(),
  })
  .strict();
export type NoticeListResponse = z.infer<typeof noticeListResponseSchema>;

export const connectionStateSchema = z.enum(["configured", "connected", "error", "disconnected"]);
export const connectionCreateRequestSchema = z
  .object({
    kind: z.string().min(1).max(64),
    provider: z.string().min(1).max(64),
    label: z.string().min(1).max(120),
    config: z.record(z.string(), z.unknown()),
    scopes: z.array(z.string().min(1)).optional(),
    secret: z.string().min(1).max(4096).optional(),
    expiresAt: z.number().int().positive().nullable().optional(),
  })
  .strict();
export const connectionRenewRequestSchema = z
  .object({
    config: z.record(z.string(), z.unknown()).optional(),
    secret: z.string().min(1).max(4096).optional(),
    expiresAt: z.number().int().positive().nullable().optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.config !== undefined || value.secret !== undefined || value.expiresAt !== undefined,
    { message: "Provide config, secret or expiresAt." },
  );
export type ConnectionRenewRequest = z.infer<typeof connectionRenewRequestSchema>;
export const connectionSummarySchema = z
  .object({
    id: z.string().min(1),
    kind: z.string().min(1),
    provider: z.string().min(1),
    label: z.string().min(1),
    config: z.record(z.string(), z.unknown()),
    scopes: z.array(z.string()),
    state: connectionStateSchema,
    capabilities: z.array(z.string()),
    checkedAt: z.number().int().nonnegative().nullable(),
    expiresAt: z.number().int().positive().nullable(),
    lastErrorCode: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export const connectionListResponseSchema = z
  .object({ connections: z.array(connectionSummarySchema) })
  .strict();
export const connectionTestResponseSchema = z
  .object({
    capabilities: z.array(z.string()),
    checkedAt: z.number().int().nonnegative(),
    state: connectionStateSchema,
  })
  .strict();
export const connectionDisconnectResponseSchema = z
  .object({ state: z.literal("disconnected") })
  .strict();
export const integrationDeliveryRequestSchema = z
  .object({ eventId: z.string().min(1).max(200) })
  .strict();
export const integrationDeliveryResponseSchema = z.object({ jobId: z.string().min(1) }).strict();
export const inboundResponseSchema = z
  .object({ status: z.enum(["accepted", "duplicate"]) })
  .strict();
export type ConnectionSummary = z.infer<typeof connectionSummarySchema>;
export const apiCredentialScopeSchema = z.enum([
  "connections.read",
  "deliveries.read",
  "subscriptions.read",
  "subscriptions.manage",
  "deliveries.retry",
]);
export type ApiCredentialScope = z.infer<typeof apiCredentialScopeSchema>;

export const apiCredentialCreateRequestSchema = z
  .object({
    name: z.string().min(2).max(80),
    scopes: z.array(apiCredentialScopeSchema).min(1).max(10),
    expiresAt: z.number().int().positive().nullable().optional(),
  })
  .strict();

export type ApiCredentialCreateRequest = z.infer<typeof apiCredentialCreateRequestSchema>;

export const apiCredentialSummarySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    keyPrefix: z.string().min(1),
    scopes: z.array(apiCredentialScopeSchema),
    state: z.enum(["active", "revoked"]),
    expiresAt: z.number().int().positive().nullable(),
    createdAt: z.number().int().nonnegative(),
    rotatedAt: z.number().int().nonnegative().nullable(),
    revokedAt: z.number().int().nonnegative().nullable(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export type ApiCredentialSummary = z.infer<typeof apiCredentialSummarySchema>;

export const apiCredentialListResponseSchema = z
  .object({
    credentials: z.array(apiCredentialSummarySchema),
  })
  .strict();

export type ApiCredentialListResponse = z.infer<typeof apiCredentialListResponseSchema>;

export const apiCredentialResponseSchema = z
  .object({
    credential: apiCredentialSummarySchema,
    token: z.string().min(20),
  })
  .strict();

export type ApiCredentialResponse = z.infer<typeof apiCredentialResponseSchema>;

export const apiCredentialSummaryResponseSchema = z
  .object({
    credential: apiCredentialSummarySchema,
  })
  .strict();

export type ApiCredentialSummaryResponse = z.infer<typeof apiCredentialSummaryResponseSchema>;

export const outboundSubscriptionSchema = z
  .object({
    id: z.string().min(1),
    connectionId: z.string().min(1),
    url: z.string().min(1),
    eventTypes: z.array(z.string().min(1)),
    enabled: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export type OutboundSubscription = z.infer<typeof outboundSubscriptionSchema>;

export const outboundSubscriptionUpsertRequestSchema = z
  .object({
    url: z.string().min(8).max(500),
    eventTypes: z.array(z.string().min(1).max(80)).min(1).max(20),
  })
  .strict();

export type OutboundSubscriptionUpsertRequest = z.infer<
  typeof outboundSubscriptionUpsertRequestSchema
>;

export const outboundSubscriptionResponseSchema = z
  .object({
    subscription: outboundSubscriptionSchema,
    secret: z.string().min(16).optional(),
  })
  .strict();

export type OutboundSubscriptionResponse = z.infer<typeof outboundSubscriptionResponseSchema>;

export const outboundSubscriptionSecretResponseSchema = z
  .object({
    subscription: outboundSubscriptionSchema,
    secret: z.string().min(16),
  })
  .strict();

export const outboundSubscriptionDisableResponseSchema = z
  .object({
    subscription: outboundSubscriptionSchema,
  })
  .strict();

export const outboundDeliveryRequestSchema = z
  .object({
    eventId: z.string().min(1).max(160),
    eventType: z.string().min(1).max(80),
    payload: z.record(z.string(), z.unknown()),
  })
  .strict();

export type OutboundDeliveryRequest = z.infer<typeof outboundDeliveryRequestSchema>;

export const outboundDeliveryEnqueueResponseSchema = z
  .object({ jobId: z.string().min(1) })
  .strict();

export const outboundDeliveryRetryResponseSchema = z
  .object({
    jobId: z.string().min(1),
    state: z.literal("pending"),
  })
  .strict();
export type OutboundDeliveryRetryResponse = z.infer<typeof outboundDeliveryRetryResponseSchema>;

export const outboundDeliveryAttemptSchema = z
  .object({
    attempt: z.number().int().positive(),
    status: z.string().min(1),
    at: z.number().int().nonnegative(),
  })
  .strict();

export const outboundDeliveryDispositionSchema = z
  .object({
    eventId: z.string().min(1),
    disposition: z.enum(["pending", "retrying", "delivered", "exhausted", "blocked"]),
    jobState: z.enum(["pending", "leased", "completed", "failed", "cancelled"]).nullable(),
    attempts: z.array(outboundDeliveryAttemptSchema),
  })
  .strict();

export type OutboundDeliveryDisposition = z.infer<typeof outboundDeliveryDispositionSchema>;

export const diagnosticsSpanSchema = z
  .object({
    kind: z.enum(["request", "job", "provider"]),
    name: z.string().min(1).max(200),
    startedAt: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
    outcome: z.string().min(1).max(80),
    attributes: z.record(z.string(), z.unknown()),
  })
  .strict();

export type DiagnosticsSpan = z.infer<typeof diagnosticsSpanSchema>;

export const diagnosticsTraceSchema = z
  .object({
    trace: z.string().min(1),
    spans: z.array(diagnosticsSpanSchema),
  })
  .strict();

export type DiagnosticsTrace = z.infer<typeof diagnosticsTraceSchema>;

export const diagnosticsExportResponseSchema = z
  .object({
    exportVersion: z.literal(1),
    generatedAt: z.number().int().nonnegative(),
    installation: z
      .object({
        id: z.string().min(1),
        environmentClass: z.enum(["standalone", "managed", "serverless"]),
        operatingState: z.enum(["installing", "active", "maintenance"]),
        schemaLevel: z.number().int().nonnegative(),
        revision: z.number().int().positive(),
      })
      .strict()
      .nullable(),
    summary: z
      .object({
        traceCount: z.number().int().nonnegative(),
        spanCount: z.number().int().nonnegative(),
        requestCount: z.number().int().nonnegative(),
        jobCount: z.number().int().nonnegative(),
        providerCount: z.number().int().nonnegative(),
        failedCount: z.number().int().nonnegative(),
      })
      .strict(),
    traces: z.array(diagnosticsTraceSchema),
  })
  .strict();

export type DiagnosticsExportResponse = z.infer<typeof diagnosticsExportResponseSchema>;

export const businessContactSchema = z
  .object({
    email: z.email().optional(),
    phone: z.string().min(3).max(50).optional(),
    website: z.url().max(300).optional(),
  })
  .strict();

export type BusinessContact = z.infer<typeof businessContactSchema>;

export const locationAddressSchema = z
  .object({
    line1: z.string().min(1).max(200),
    line2: z.string().max(200).optional(),
    city: z.string().min(1).max(120),
    region: z.string().max(120).optional(),
    postalCode: z.string().max(30).optional(),
    country: z.string().max(80).optional(),
    directions: z.string().max(500).optional(),
  })
  .strict();

export type LocationAddress = z.infer<typeof locationAddressSchema>;

export const businessUpdateRequestSchema = z
  .object({
    name: z.string().min(1).max(160),
    locale: z
      .string()
      .min(2)
      .max(35)
      .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/),
    currency: z
      .string()
      .length(3)
      .regex(/^[A-Z]{3}$/),
    contact: businessContactSchema,
  })
  .strict();

export type BusinessUpdateRequest = z.infer<typeof businessUpdateRequestSchema>;

export const businessSchema = z
  .object({
    singleton: z.boolean(),
    name: z.string().min(1),
    locale: z.string().min(2),
    currency: z.string().length(3),
    contact: businessContactSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export type Business = z.infer<typeof businessSchema>;

export const locationCreateRequestSchema = z
  .object({
    name: z.string().min(1).max(160),
    address: locationAddressSchema,
    zone: z.string().min(1).max(80),
    contact: businessContactSchema.optional(),
  })
  .strict();

export type LocationCreateRequest = z.infer<typeof locationCreateRequestSchema>;

export const locationUpdateRequestSchema = z
  .object({
    name: z.string().min(1).max(160).optional(),
    address: locationAddressSchema.optional(),
    contact: businessContactSchema.optional(),
    active: z.boolean().optional(),
  })
  .strict();

export type LocationUpdateRequest = z.infer<typeof locationUpdateRequestSchema>;

export const locationSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    address: locationAddressSchema,
    zone: z.string().min(1),
    contact: businessContactSchema,
    effectiveContact: businessContactSchema,
    active: z.boolean(),
    hoursVersion: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export type Location = z.infer<typeof locationSchema>;

export const businessProfileResponseSchema = z
  .object({
    business: businessSchema.nullable(),
    locations: z.array(locationSchema),
  })
  .strict();

export type BusinessProfileResponse = z.infer<typeof businessProfileResponseSchema>;

export const locationResponseSchema = z
  .object({
    location: locationSchema,
  })
  .strict();

export type LocationResponse = z.infer<typeof locationResponseSchema>;

export const departmentCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    contact: businessContactSchema.optional(),
  })
  .strict();

export type DepartmentCreateRequest = z.infer<typeof departmentCreateRequestSchema>;

export const departmentUpdateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    contact: businessContactSchema.optional(),
  })
  .strict();

export type DepartmentUpdateRequest = z.infer<typeof departmentUpdateRequestSchema>;

export const departmentSchema = z
  .object({
    id: z.string().min(1),
    locationId: z.string().min(1),
    name: z.string().min(1),
    contact: businessContactSchema,
    effectiveContact: businessContactSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export type Department = z.infer<typeof departmentSchema>;

export const departmentResponseSchema = z
  .object({
    department: departmentSchema,
  })
  .strict();

export type DepartmentResponse = z.infer<typeof departmentResponseSchema>;

export const locationDepartmentsResponseSchema = z
  .object({
    location: locationSchema,
    departments: z.array(departmentSchema),
  })
  .strict();

export type LocationDepartmentsResponse = z.infer<typeof locationDepartmentsResponseSchema>;

export const hoursTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const projectedHoursTimeSchema = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/);

export const hoursIntervalSchema = z
  .object({
    start: hoursTimeSchema,
    end: hoursTimeSchema,
  })
  .strict();

export type HoursIntervalContract = z.infer<typeof hoursIntervalSchema>;

export const projectedHoursIntervalSchema = z
  .object({
    start: projectedHoursTimeSchema,
    end: projectedHoursTimeSchema,
  })
  .strict();

export const weekDayHoursSchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    intervals: z.array(hoursIntervalSchema).max(20),
  })
  .strict();

export const exceptionHoursSchema = z
  .object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    intervals: z.array(hoursIntervalSchema).max(20),
  })
  .strict();

export const hoursUpdateRequestSchema = z
  .object({
    week: z.array(weekDayHoursSchema).length(7),
    exceptions: z.array(exceptionHoursSchema).max(366),
    zone: z.string().min(1).max(80),
  })
  .strict();

export type HoursUpdateRequest = z.infer<typeof hoursUpdateRequestSchema>;

export const hoursConflictSchema = z
  .object({
    kind: z.string().min(1),
    reference: z.string().min(1),
  })
  .strict();

export const hoursUpdateResponseSchema = z
  .object({
    version: z.number().int().positive(),
    conflicts: z.array(hoursConflictSchema),
  })
  .strict();

export type HoursUpdateResponse = z.infer<typeof hoursUpdateResponseSchema>;

export const hoursConfigResponseSchema = z
  .object({
    location: locationSchema,
    zone: z.string().min(1),
    version: z.number().int().nonnegative(),
    week: z.array(weekDayHoursSchema),
    exceptions: z.array(exceptionHoursSchema),
  })
  .strict();

export type HoursConfigResponse = z.infer<typeof hoursConfigResponseSchema>;

export const publicBusinessResponseSchema = z
  .object({
    business: z
      .object({
        name: z.string().min(1),
        locale: z.string().min(2),
        currency: z.string().length(3),
        contact: businessContactSchema,
      })
      .strict()
      .nullable(),
    locations: z.array(
      z
        .object({
          id: z.string().min(1),
          name: z.string().min(1),
          address: locationAddressSchema,
          zone: z.string().min(1),
          effectiveContact: businessContactSchema,
          active: z.boolean(),
          departments: z.array(
            z
              .object({
                id: z.string().min(1),
                name: z.string().min(1),
                effectiveContact: businessContactSchema,
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();

export const publicLocationHoursResponseSchema = z
  .object({
    location: z
      .object({
        id: z.string().min(1),
        name: z.string().min(1),
        address: locationAddressSchema,
        zone: z.string().min(1),
        effectiveContact: businessContactSchema,
        active: z.boolean(),
      })
      .strict(),
    version: z.number().int().nonnegative(),
    zone: z.string().min(1),
    configured: z.boolean(),
    days: z.array(
      z
        .object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          weekday: z.number().int().min(0).max(6),
          exceptionApplied: z.boolean(),
          closure: z.boolean(),
          intervals: z.array(projectedHoursIntervalSchema),
        })
        .strict(),
    ),
  })
  .strict();

export type PublicLocationHoursResponse = z.infer<typeof publicLocationHoursResponseSchema>;

export const publicHoursPreviewResponseSchema = z
  .object({
    locationId: z.string().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: hoursTimeSchema,
    zone: z.string().min(1),
    status: z.enum(["open", "closed", "not_configured"]),
    reason: z.enum([
      "within_hours",
      "outside_hours",
      "exception_closure",
      "day_closed",
      "hours_not_configured",
    ]),
    intervals: z.array(projectedHoursIntervalSchema),
    exceptionApplied: z.boolean(),
  })
  .strict();

export type PublicHoursPreviewResponse = z.infer<typeof publicHoursPreviewResponseSchema>;

export const providerProbeRequestSchema = z
  .object({
    connectionId: z.string().min(1).optional(),
  })
  .strict();

export type ProviderProbeRequest = z.infer<typeof providerProbeRequestSchema>;

export const providerProbeResultSchema = z
  .object({
    connectionId: z.string().min(1),
    provider: z.string().min(1),
    key: z.string().min(1),
    state: z.enum(["ok", "failed"]),
    detailCode: z.string().min(1),
    latencyMs: z.number().int().nonnegative(),
    observedAt: z.number().int().nonnegative(),
  })
  .strict();

export type ProviderProbeResult = z.infer<typeof providerProbeResultSchema>;

export const providerProbeResponseSchema = z
  .object({
    probes: z.array(providerProbeResultSchema),
  })
  .strict();

export type ProviderProbeResponse = z.infer<typeof providerProbeResponseSchema>;

export const localeTagSchema = z
  .string()
  .min(2)
  .max(35)
  .regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/);

export const translationSubjectSchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);

export const localeUpdateRequestSchema = z
  .object({
    fallback: localeTagSchema.nullable().optional(),
    enabled: z.boolean().optional(),
    default: z.boolean().optional(),
  })
  .strict();

export type LocaleUpdateRequest = z.infer<typeof localeUpdateRequestSchema>;

export const localeConfigSchema = z
  .object({
    tag: localeTagSchema,
    fallback: localeTagSchema.nullable(),
    enabled: z.boolean(),
    default: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export type LocaleConfig = z.infer<typeof localeConfigSchema>;

export const localeResponseSchema = z
  .object({
    locale: localeConfigSchema,
  })
  .strict();

export type LocaleResponse = z.infer<typeof localeResponseSchema>;

export const localeListResponseSchema = z
  .object({
    locales: z.array(localeConfigSchema),
    defaultLocale: localeTagSchema,
  })
  .strict();

export type LocaleListResponse = z.infer<typeof localeListResponseSchema>;

export const publicLocaleSchema = z
  .object({
    tag: localeTagSchema,
    fallback: localeTagSchema.nullable(),
    default: z.boolean(),
  })
  .strict();

export const publicLocaleListResponseSchema = z
  .object({
    locales: z.array(publicLocaleSchema),
    defaultLocale: localeTagSchema,
  })
  .strict();

export type PublicLocaleListResponse = z.infer<typeof publicLocaleListResponseSchema>;

export const translationSourceUpsertRequestSchema = z
  .object({
    fields: z.record(z.string().min(1).max(80), z.unknown()),
    requiredFields: z.array(z.string().min(1).max(80)).max(50).optional(),
  })
  .strict();

export type TranslationSourceUpsertRequest = z.infer<typeof translationSourceUpsertRequestSchema>;

export const translationSourceSchema = z
  .object({
    subject: translationSubjectSchema,
    version: z.number().int().positive(),
    fields: z.record(z.string(), z.unknown()),
    requiredFields: z.array(z.string().min(1).max(80)),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export type TranslationSource = z.infer<typeof translationSourceSchema>;

export const translationSourceResponseSchema = z
  .object({
    source: translationSourceSchema,
  })
  .strict();

export type TranslationSourceResponse = z.infer<typeof translationSourceResponseSchema>;

export const translationSourceListResponseSchema = z
  .object({
    sources: z.array(translationSourceSchema),
  })
  .strict();

export type TranslationSourceListResponse = z.infer<typeof translationSourceListResponseSchema>;

export const translationStateSchema = z.enum(["draft", "approved", "stale"]);
export type TranslationState = z.infer<typeof translationStateSchema>;

export const translationUpsertRequestSchema = z
  .object({
    sourceVersion: z.number().int().positive(),
    fields: z.record(z.string().min(1).max(80), z.unknown()),
    path: z.string().min(1).max(200).optional(),
  })
  .strict();

export type TranslationUpsertRequest = z.infer<typeof translationUpsertRequestSchema>;

export const translationSaveResponseSchema = z
  .object({
    state: translationStateSchema,
    conflict: z.boolean(),
    currentSourceVersion: z.number().int().positive(),
    path: z.string().min(1).nullable(),
  })
  .strict();

export type TranslationSaveResponse = z.infer<typeof translationSaveResponseSchema>;

export const translationApproveRequestSchema = z
  .object({
    sourceVersion: z.number().int().positive(),
  })
  .strict();

export type TranslationApproveRequest = z.infer<typeof translationApproveRequestSchema>;

export const translationApproveResponseSchema = z
  .object({
    state: z.literal("approved"),
    sourceVersion: z.number().int().positive(),
    fieldCount: z.number().int().nonnegative(),
  })
  .strict();

export type TranslationApproveResponse = z.infer<typeof translationApproveResponseSchema>;

export const translationQueueLocaleSchema = z
  .object({
    locale: localeTagSchema,
    enabled: z.boolean(),
    state: z.enum(["missing", "draft", "approved", "stale"]),
    conflict: z.boolean(),
    sourceVersion: z.number().int().positive().nullable(),
    path: z.string().min(1).nullable(),
    values: z.record(z.string(), z.unknown()),
    counts: z
      .object({
        missing: z.number().int().nonnegative(),
        draft: z.number().int().nonnegative(),
        stale: z.number().int().nonnegative(),
        approved: z.number().int().nonnegative(),
      })
      .strict(),
    staleFields: z.array(z.string()),
    missingRequired: z.array(z.string()),
  })
  .strict();

export const translationQueueSubjectSchema = z
  .object({
    subject: translationSubjectSchema,
    version: z.number().int().positive(),
    requiredFields: z.array(z.string()),
    fields: z.array(
      z
        .object({
          key: z.string().min(1),
          required: z.boolean(),
          value: z.unknown(),
        })
        .strict(),
    ),
    locales: z.array(translationQueueLocaleSchema),
  })
  .strict();

export const translationQueueResponseSchema = z
  .object({
    subjects: z.array(translationQueueSubjectSchema),
  })
  .strict();

export type TranslationQueueResponse = z.infer<typeof translationQueueResponseSchema>;

export const localizationResolveResponseSchema = z
  .object({
    subject: translationSubjectSchema,
    locale: localeTagSchema,
    requestedLocale: localeTagSchema,
    defaultLocale: localeTagSchema,
    path: z.string().min(1).nullable(),
    fields: z.record(z.string(), z.unknown()),
    fallbackFields: z.array(
      z
        .object({
          field: z.string().min(1),
          fromLocale: localeTagSchema,
        })
        .strict(),
    ),
    usedFallback: z.boolean(),
    sourceVersion: z.number().int().positive(),
  })
  .strict();

export type LocalizationResolveResponse = z.infer<typeof localizationResolveResponseSchema>;

export const mediaVisibilitySchema = z.enum(["public", "restricted"]);
export type MediaVisibility = z.infer<typeof mediaVisibilitySchema>;

export const mediaKindSchema = z.enum(["image", "video", "file"]);
export type MediaKindValue = z.infer<typeof mediaKindSchema>;

export const mediaUploadContentTypeSchema = z.enum([
  "image/png",
  "image/jpeg",
  "image/webp",
  "video/mp4",
  "video/webm",
  "application/pdf",
  "text/plain",
  "application/zip",
  "font/woff2",
  "font/woff",
  "font/ttf",
]);
export type MediaUploadContentTypeValue = z.infer<typeof mediaUploadContentTypeSchema>;

export const folderSchema = z
  .object({
    id: z.string().min(1),
    parentId: z.string().min(1).nullable(),
    name: z.string().min(1),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Folder = z.infer<typeof folderSchema>;

export const folderCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    parentId: z.string().min(1).nullable().optional(),
  })
  .strict();
export const folderUpdateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    parentId: z.string().min(1).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide a folder name or parent.",
  });
export const folderResponseSchema = z.object({ folder: folderSchema }).strict();
export const folderListResponseSchema = z.object({ folders: z.array(folderSchema) }).strict();
export const folderDeleteResponseSchema = z.object({ deleted: z.literal(true) }).strict();

export const assetCreateRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    alt: z.string().max(500).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    visibility: mediaVisibilitySchema.optional(),
    kind: mediaKindSchema.optional(),
    folderId: z.string().min(1).nullable().optional(),
  })
  .strict();
export type AssetCreateRequest = z.infer<typeof assetCreateRequestSchema>;

export const assetUpdateRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    alt: z.string().max(500).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    folderId: z.string().min(1).nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one asset field to update.",
  });
export type AssetUpdateRequest = z.infer<typeof assetUpdateRequestSchema>;

export const assetSchema = z
  .object({
    id: z.string().min(1),
    folderId: z.string().min(1).nullable(),
    kind: z.string().min(1),
    title: z.string().min(1),
    alt: z.string(),
    tags: z.array(z.string()),
    visibility: mediaVisibilitySchema,
    state: z.enum(["draft", "processing", "ready", "failed", "archived"]),
    currentVersionId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Asset = z.infer<typeof assetSchema>;

export const assetResponseSchema = z.object({ asset: assetSchema }).strict();
export type AssetResponse = z.infer<typeof assetResponseSchema>;

export const assetListResponseSchema = z.object({ assets: z.array(assetSchema) }).strict();
export type AssetListResponse = z.infer<typeof assetListResponseSchema>;

export const uploadCreateRequestSchema = z
  .object({
    filename: z.string().trim().min(1).max(200),
    contentType: mediaUploadContentTypeSchema,
    size: z.number().int().positive(),
  })
  .strict();
export type UploadCreateRequest = z.infer<typeof uploadCreateRequestSchema>;

export const uploadSchema = z
  .object({
    id: z.string().min(1),
    assetId: z.string().min(1),
    filename: z.string().min(1),
    declaredSize: z.number().int().positive(),
    contentType: mediaUploadContentTypeSchema,
    visibility: mediaVisibilitySchema,
    state: z.enum(["reserved", "quarantined", "finalized", "rejected", "expired"]),
    digest: z.string().min(1).nullable(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    versionId: z.string().min(1).nullable(),
    errorCode: z.string().min(1).nullable(),
    expiresAt: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Upload = z.infer<typeof uploadSchema>;

export const uploadResponseSchema = z.object({ upload: uploadSchema }).strict();
export type UploadResponse = z.infer<typeof uploadResponseSchema>;

export const assetBatchStateSchema = z.enum([
  "reserved",
  "quarantined",
  "finalized",
  "rejected",
  "expired",
  "failed",
]);
export type AssetBatchItemState = z.infer<typeof assetBatchStateSchema>;

export const assetBatchSchema = z
  .object({
    id: z.string().min(1),
    batchKey: z.string().min(1).nullable(),
    folderId: z.string().min(1).nullable(),
    visibility: mediaVisibilitySchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type AssetBatch = z.infer<typeof assetBatchSchema>;

export const assetBatchItemSchema = z
  .object({
    id: z.string().min(1),
    batchId: z.string().min(1),
    itemIndex: z.number().int().nonnegative(),
    assetId: z.string().min(1),
    uploadId: z.string().min(1),
    filename: z.string().min(1),
    contentType: mediaUploadContentTypeSchema,
    declaredSize: z.number().int().positive(),
    state: assetBatchStateSchema,
    errorCode: z.string().min(1).nullable(),
    retryCount: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type AssetBatchItem = z.infer<typeof assetBatchItemSchema>;

export const assetBatchCreateRequestSchema = z
  .object({
    batchKey: z.string().trim().min(1).max(120).optional(),
    folderId: z.string().min(1).nullable().optional(),
    visibility: mediaVisibilitySchema.optional(),
    files: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(160).optional(),
            alt: z.string().max(500).optional(),
            tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
            folderId: z.string().min(1).nullable().optional(),
            filename: z.string().trim().min(1).max(200),
            contentType: mediaUploadContentTypeSchema,
            size: z.number().int().positive(),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();
export type AssetBatchCreateRequest = z.infer<typeof assetBatchCreateRequestSchema>;

export const assetBatchResponseSchema = z
  .object({ batch: assetBatchSchema, items: z.array(assetBatchItemSchema) })
  .strict();
export type AssetBatchResponse = z.infer<typeof assetBatchResponseSchema>;
export const assetBatchListResponseSchema = z
  .object({ batches: z.array(assetBatchSchema) })
  .strict();
export const assetBatchRetryResponseSchema = z
  .object({ item: assetBatchItemSchema, upload: uploadSchema })
  .strict();

export const mediaCropSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().positive().max(1),
    height: z.number().positive().max(1),
  })
  .strict()
  .refine((crop) => crop.x + crop.width <= 1 + 1e-9 && crop.y + crop.height <= 1 + 1e-9, {
    message: "Crop rectangle must stay within image bounds.",
  });
export type MediaCrop = z.infer<typeof mediaCropSchema>;

export const assetVersionProcessingSchema = z
  .object({
    quality: z.number().int().min(1).max(100).optional(),
    responsiveWidths: z.array(z.number().int().min(64).max(4096)).max(4).optional(),
  })
  .strict();
export type AssetVersionProcessing = z.infer<typeof assetVersionProcessingSchema>;

export const assetUsageSchema = z
  .object({
    id: z.string().min(1),
    versionId: z.string().min(1),
    consumer: z.string().min(1).max(300),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type AssetUsage = z.infer<typeof assetUsageSchema>;

export const assetUsageListResponseSchema = z
  .object({
    assetId: z.string().min(1),
    versionId: z.string().min(1).nullable(),
    usages: z.array(assetUsageSchema),
  })
  .strict();
export type AssetUsageListResponse = z.infer<typeof assetUsageListResponseSchema>;

export const variantSchema = z
  .object({
    id: z.string().min(1),
    versionId: z.string().min(1),
    recipe: z.string().min(1),
    blobKey: z.string().min(1),
    digest: z.string().min(1),
    size: z.number().int().nonnegative(),
    contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type Variant = z.infer<typeof variantSchema>;

export const assetVersionSchema = z
  .object({
    id: z.string().min(1),
    assetId: z.string().min(1),
    uploadId: z.string().min(1),
    blobId: z.string().min(1),
    digest: z.string().min(1),
    focus: z.record(z.string(), z.unknown()),
    crop: mediaCropSchema.nullable(),
    processing: assetVersionProcessingSchema,
    contentAvailable: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    variants: z.array(variantSchema),
  })
  .strict();
export type AssetVersion = z.infer<typeof assetVersionSchema>;

export const assetDetailResponseSchema = z
  .object({
    asset: assetSchema,
    versions: z.array(assetVersionSchema),
  })
  .strict();
export type AssetDetailResponse = z.infer<typeof assetDetailResponseSchema>;

export const assetFinalizeRequestSchema = z
  .object({
    uploadId: z.string().min(1),
    alt: z.string().max(500),
    focus: z
      .object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
      })
      .strict()
      .optional(),
    crop: mediaCropSchema.optional(),
    quality: z.number().int().min(1).max(100).optional(),
    responsiveWidths: z
      .array(z.number().int().min(64).max(4096))
      .max(4)
      .refine((widths) => new Set(widths).size === widths.length, {
        message: "responsiveWidths must not contain duplicates.",
      })
      .optional(),
  })
  .strict();
export type AssetFinalizeRequest = z.infer<typeof assetFinalizeRequestSchema>;

export const assetFinalizeResponseSchema = z
  .object({
    versionId: z.string().min(1),
    state: z.enum(["processing", "ready"]),
  })
  .strict();
export type AssetFinalizeResponse = z.infer<typeof assetFinalizeResponseSchema>;

export const publicAssetSchema = z
  .object({
    id: z.string().min(1),
    kind: mediaKindSchema,
    title: z.string().min(1),
    alt: z.string(),
    tags: z.array(z.string()),
    currentVersionId: z.string().min(1),
    contentPath: z.string().min(1),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    variants: z.array(
      z
        .object({
          recipe: z.string().min(1),
          contentPath: z.string().min(1),
          contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
          width: z.number().int().positive().nullable(),
          height: z.number().int().positive().nullable(),
          size: z.number().int().nonnegative(),
        })
        .strict(),
    ),
  })
  .strict();
export const publicAssetListResponseSchema = z
  .object({ assets: z.array(publicAssetSchema) })
  .strict();
export type PublicAssetListResponse = z.infer<typeof publicAssetListResponseSchema>;

export const brandTokenTypeSchema = z.enum(["color", "font", "dimension", "number", "alias"]);
export const brandTokenSchema = z
  .object({
    type: brandTokenTypeSchema,
    value: z.unknown().optional(),
    ref: z.string().min(1).max(120).optional(),
    fallback: z.string().min(1).max(120).optional(),
  })
  .strict();

export const brandRevisionCreateRequestSchema = z
  .object({
    parent: z.string().min(1).nullable().optional(),
    tokens: z.record(z.string().min(1).max(120), brandTokenSchema),
    logo: z.string().min(1).nullable().optional(),
  })
  .strict();
export type BrandRevisionCreateRequest = z.infer<typeof brandRevisionCreateRequestSchema>;

export const brandIssueSchema = z
  .object({
    code: z.string().min(1),
    severity: z.enum(["warning", "error"]),
    token: z.string().min(1),
    relatedToken: z.string().min(1).nullable(),
    source: z.array(z.string().min(1)),
    fallback: z.string().min(1).nullable(),
    ratio: z.number().nonnegative().nullable(),
    message: z.string().min(1),
  })
  .strict();
export type BrandIssue = z.infer<typeof brandIssueSchema>;

export const brandComponentsSchema = z
  .object({
    button: z.object({ background: z.string().min(1), color: z.string().min(1) }).strict(),
    body: z
      .object({
        background: z.string().min(1),
        color: z.string().min(1),
        font: z.string().min(1).nullable(),
      })
      .strict(),
    heading: z
      .object({
        color: z.string().min(1),
        font: z.string().min(1).nullable(),
      })
      .strict(),
  })
  .strict();
export type BrandComponents = z.infer<typeof brandComponentsSchema>;

export const brandRevisionSchema = z
  .object({
    id: z.string().min(1),
    parentId: z.string().min(1).nullable(),
    tokens: z.record(z.string(), brandTokenSchema),
    resolvedTokens: z.record(z.string(), z.unknown()),
    issues: z.array(brandIssueSchema),
    components: brandComponentsSchema,
    logoVersionId: z.string().min(1).nullable(),
    state: z.enum(["draft", "published", "superseded"]),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    publishedAt: z.number().int().nonnegative().nullable(),
    revision: z.number().int().positive(),
  })
  .strict();
export type BrandRevision = z.infer<typeof brandRevisionSchema>;

export const brandRevisionCreateResponseSchema = z
  .object({
    revisionId: z.string().min(1),
    issues: z.array(brandIssueSchema),
  })
  .strict();
export type BrandRevisionCreateResponse = z.infer<typeof brandRevisionCreateResponseSchema>;

export const brandRevisionResponseSchema = z.object({ revision: brandRevisionSchema }).strict();
export type BrandRevisionResponse = z.infer<typeof brandRevisionResponseSchema>;

export const brandRevisionListResponseSchema = z
  .object({
    revisions: z.array(brandRevisionSchema),
    latest: brandRevisionSchema.nullable(),
    published: brandRevisionSchema.nullable(),
  })
  .strict();
export type BrandRevisionListResponse = z.infer<typeof brandRevisionListResponseSchema>;

export const brandLogoPreviewSchema = z
  .object({
    versionId: z.string().min(1),
    assetId: z.string().min(1),
    title: z.string(),
    alt: z.string(),
    recipe: z.string().min(1),
  })
  .strict();
export type BrandLogoPreview = z.infer<typeof brandLogoPreviewSchema>;

export const brandFontFaceSchema = z
  .object({
    id: z.string().min(1),
    family: z.string().min(1),
    weight: z.number().int().positive().max(1000),
    assetVersionId: z.string().min(1),
    assetId: z.string().min(1),
    rightsRef: z.string().max(200),
    reviewed: z.boolean(),
    available: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type BrandFontFace = z.infer<typeof brandFontFaceSchema>;

export const brandFontFaceCreateRequestSchema = z
  .object({
    family: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/),
    weight: z.number().int().positive().max(1000),
    assetVersionId: z.string().min(1),
    rightsRef: z.string().trim().max(200).optional(),
    reviewed: z.boolean().optional(),
  })
  .strict();
export const brandFontFaceUpdateRequestSchema = z
  .object({
    rightsRef: z.string().trim().max(200).optional(),
    reviewed: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide rightsRef or reviewed to update the font.",
  });
export const brandFontFaceResponseSchema = z.object({ font: brandFontFaceSchema }).strict();
export const brandFontFaceListResponseSchema = z
  .object({ fonts: z.array(brandFontFaceSchema) })
  .strict();
export const brandFontFaceDeleteResponseSchema = z.object({ deleted: z.literal(true) }).strict();

export const brandIconSchema = z
  .object({
    key: z.string().min(1),
    assetVersionId: z.string().min(1),
    assetId: z.string().min(1),
    title: z.string(),
    alt: z.string(),
    contentType: z.string().min(1),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type BrandIcon = z.infer<typeof brandIconSchema>;

export const brandIconUpsertRequestSchema = z
  .object({ assetVersionId: z.string().min(1) })
  .strict();
export const brandIconResponseSchema = z.object({ icon: brandIconSchema }).strict();
export const brandIconListResponseSchema = z.object({ icons: z.array(brandIconSchema) }).strict();
export const brandIconDeleteResponseSchema = z.object({ deleted: z.literal(true) }).strict();

export const brandFontPreviewSchema = z
  .object({
    id: z.string().min(1),
    family: z.string().min(1),
    weight: z.number().int().positive(),
    assetVersionId: z.string().min(1),
    assetId: z.string().min(1),
  })
  .strict();
export type BrandFontPreview = z.infer<typeof brandFontPreviewSchema>;

export const brandIconPreviewSchema = z
  .object({
    key: z.string().min(1),
    assetVersionId: z.string().min(1),
    assetId: z.string().min(1),
    title: z.string(),
    alt: z.string(),
  })
  .strict();
export type BrandIconPreview = z.infer<typeof brandIconPreviewSchema>;

export const brandPreviewResponseSchema = z
  .object({
    revision: brandRevisionSchema,
    logo: brandLogoPreviewSchema.nullable(),
    fonts: z.array(brandFontPreviewSchema),
    icons: z.array(brandIconPreviewSchema),
  })
  .strict();
export type BrandPreviewResponse = z.infer<typeof brandPreviewResponseSchema>;

export const cmsFieldTypeSchema = z.enum([
  "text",
  "rich_text",
  "number",
  "boolean",
  "select",
  "media",
  "repeater",
  "relation",
  "computed",
]);
export type CmsFieldType = z.infer<typeof cmsFieldTypeSchema>;

export const cmsSubfieldTypeSchema = z.enum([
  "text",
  "rich_text",
  "number",
  "boolean",
  "select",
  "media",
]);
export type CmsSubfieldType = z.infer<typeof cmsSubfieldTypeSchema>;

const cmsAbilityRefSchema = z
  .string()
  .min(2)
  .max(80)
  .regex(/^[a-z][a-z0-9_.-]*$/);

export const cmsSubfieldInputSchema = z
  .object({
    key: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/),
    label: z.string().min(1).max(120).optional(),
    type: cmsSubfieldTypeSchema,
    required: z.boolean().optional(),
    options: z.array(z.string().min(1).max(120)).min(1).max(50).optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.type === "select" && (!value.options || value.options.length === 0)) {
      context.addIssue({ code: "custom", message: "select subfields require options" });
    }
    if (value.type !== "select" && value.options !== undefined) {
      context.addIssue({ code: "custom", message: "options are only allowed on select subfields" });
    }
    if (value.options && new Set(value.options).size !== value.options.length) {
      context.addIssue({ code: "custom", message: "subfield options must be unique" });
    }
    if (value.type !== "number" && (value.min !== undefined || value.max !== undefined)) {
      context.addIssue({ code: "custom", message: "min/max are only allowed on number subfields" });
    }
    if (value.min !== undefined && value.max !== undefined && value.min > value.max) {
      context.addIssue({ code: "custom", message: "min must not exceed max" });
    }
  });
export type CmsSubfieldInput = z.infer<typeof cmsSubfieldInputSchema>;

export const cmsSubfieldSchema = z
  .object({
    key: z.string().min(1),
    label: z.string().min(1),
    type: cmsSubfieldTypeSchema,
    required: z.boolean(),
    options: z.array(z.string().min(1)).optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
  })
  .strict();
export type CmsSubfield = z.infer<typeof cmsSubfieldSchema>;

function refineCmsFieldShape(
  value: {
    type: CmsFieldType;
    required?: boolean;
    unique?: boolean;
    options?: readonly string[];
    subfields?: readonly unknown[];
    targetCollection?: string;
    multiple?: boolean;
    formula?: string;
    min?: number;
    max?: number;
  },
  context: z.RefinementCtx,
): void {
  if (value.type === "select" && (!value.options || value.options.length === 0)) {
    context.addIssue({ code: "custom", message: "select fields require options" });
  }
  if (value.type !== "select" && value.options !== undefined) {
    context.addIssue({ code: "custom", message: "options are only allowed on select fields" });
  }
  if (value.options && new Set(value.options).size !== value.options.length) {
    context.addIssue({ code: "custom", message: "options must be unique" });
  }
  if (value.type === "repeater" && (!value.subfields || value.subfields.length === 0)) {
    context.addIssue({ code: "custom", message: "repeater fields require subfields" });
  }
  if (value.type !== "repeater" && value.subfields !== undefined) {
    context.addIssue({ code: "custom", message: "subfields are only allowed on repeater fields" });
  }
  if (value.subfields) {
    const keys = new Set<string>();
    for (const raw of value.subfields) {
      const key =
        raw !== null && typeof raw === "object" && !Array.isArray(raw)
          ? (raw as Record<string, unknown>).key
          : undefined;
      if (typeof key === "string") {
        if (keys.has(key.toLowerCase())) {
          context.addIssue({ code: "custom", message: "repeater subfield keys must be unique" });
        }
        keys.add(key.toLowerCase());
      }
    }
  }
  if (value.type === "relation" && !value.targetCollection) {
    context.addIssue({ code: "custom", message: "relation fields require targetCollection" });
  }
  if (value.type !== "relation" && value.targetCollection !== undefined) {
    context.addIssue({
      code: "custom",
      message: "targetCollection is only allowed on relation fields",
    });
  }
  if (value.type !== "relation" && value.multiple !== undefined) {
    context.addIssue({ code: "custom", message: "multiple is only allowed on relation fields" });
  }
  if (value.type === "computed" && (!value.formula || value.formula.trim().length === 0)) {
    context.addIssue({ code: "custom", message: "computed fields require formula" });
  }
  if (value.type !== "computed" && value.formula !== undefined) {
    context.addIssue({ code: "custom", message: "formula is only allowed on computed fields" });
  }
  if (value.type === "computed" && (value.required === true || value.unique === true)) {
    context.addIssue({ code: "custom", message: "computed fields cannot be required or unique" });
  }
  if (
    value.unique === true &&
    (value.type === "rich_text" ||
      value.type === "media" ||
      value.type === "repeater" ||
      value.type === "relation" ||
      value.type === "computed")
  ) {
    context.addIssue({ code: "custom", message: "unique is only allowed on scalar fields" });
  }
  if (value.type !== "number" && (value.min !== undefined || value.max !== undefined)) {
    context.addIssue({ code: "custom", message: "min/max are only allowed on number fields" });
  }
  if (value.min !== undefined && value.max !== undefined && value.min > value.max) {
    context.addIssue({ code: "custom", message: "min must not exceed max" });
  }
}

export const cmsFieldInputSchema = z
  .object({
    id: z.string().min(1).max(120).optional(),
    key: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/),
    label: z.string().min(1).max(120).optional(),
    type: cmsFieldTypeSchema,
    required: z.boolean().optional(),
    unique: z.boolean().optional(),
    options: z.array(z.string().min(1).max(120)).min(1).max(50).optional(),
    subfields: z.array(cmsSubfieldInputSchema).min(1).max(20).optional(),
    targetCollection: z
      .string()
      .min(2)
      .max(64)
      .regex(/^[a-z][a-z0-9_-]*$/)
      .optional(),
    multiple: z.boolean().optional(),
    formula: z.string().min(1).max(200).optional(),
    readAbility: cmsAbilityRefSchema.optional(),
    writeAbility: cmsAbilityRefSchema.optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
  })
  .strict()
  .superRefine(refineCmsFieldShape);
export type CmsFieldInput = z.infer<typeof cmsFieldInputSchema>;

export const cmsFieldSchema = z
  .object({
    id: z.string().min(1),
    key: z.string().min(1),
    label: z.string().min(1),
    type: cmsFieldTypeSchema,
    required: z.boolean(),
    unique: z.boolean(),
    options: z.array(z.string().min(1)).optional(),
    subfields: z.array(cmsSubfieldSchema).optional(),
    targetCollection: z.string().min(1).optional(),
    multiple: z.boolean().optional(),
    formula: z.string().min(1).optional(),
    readAbility: z.string().min(1).optional(),
    writeAbility: z.string().min(1).optional(),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
  })
  .strict()
  .superRefine(refineCmsFieldShape);
export type CmsField = z.infer<typeof cmsFieldSchema>;

export const cmsSchemaSchema = z
  .object({
    id: z.string().min(1),
    collectionKey: z.string().min(1),
    number: z.number().int().positive(),
    fields: z.array(cmsFieldSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type CmsSchema = z.infer<typeof cmsSchemaSchema>;

export const collectionCreateRequestSchema = z
  .object({
    key: z
      .string()
      .min(2)
      .max(64)
      .regex(/^[a-z][a-z0-9_-]*$/),
    preset: z.enum(["blog"]).optional(),
    fields: z.array(cmsFieldInputSchema).min(1).max(100).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.preset !== undefined && value.fields !== undefined) {
      context.addIssue({ code: "custom", message: "provide preset or fields, not both" });
    }
    if (value.preset === undefined && value.fields === undefined) {
      context.addIssue({ code: "custom", message: "provide fields or a preset" });
    }
  });
export type CollectionCreateRequest = z.infer<typeof collectionCreateRequestSchema>;

export const collectionSchema = z
  .object({
    key: z.string().min(1),
    activeSchema: cmsSchemaSchema.nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CmsCollection = z.infer<typeof collectionSchema>;

export const collectionResponseSchema = z.object({ collection: collectionSchema }).strict();
export type CollectionResponse = z.infer<typeof collectionResponseSchema>;

export const collectionListResponseSchema = z
  .object({ collections: z.array(collectionSchema) })
  .strict();
export type CollectionListResponse = z.infer<typeof collectionListResponseSchema>;

export const schemaUpdateRequestSchema = z
  .object({ fields: z.array(cmsFieldInputSchema).min(1).max(100) })
  .strict();
export type SchemaUpdateRequest = z.infer<typeof schemaUpdateRequestSchema>;

export const schemaResponseSchema = z
  .object({
    schema: cmsSchemaSchema,
    changed: z.boolean(),
  })
  .strict();
export type SchemaResponse = z.infer<typeof schemaResponseSchema>;

export const collectionPresetSchema = z
  .object({
    key: z.string().min(1),
    fields: z.array(
      z
        .object({
          key: z.string().min(1),
          label: z.string().min(1),
          type: cmsFieldTypeSchema,
          required: z.boolean(),
          unique: z.boolean(),
        })
        .strict(),
    ),
  })
  .strict();
export const collectionPresetListResponseSchema = z
  .object({ presets: z.array(collectionPresetSchema) })
  .strict();

export const cmsBindingCreateRequestSchema = z
  .object({
    fieldId: z.string().min(1).max(120),
    consumer: z.string().min(1).max(120),
  })
  .strict();
export type CmsBindingCreateRequest = z.infer<typeof cmsBindingCreateRequestSchema>;

export const cmsBindingSchema = z
  .object({
    id: z.string().min(1),
    collectionKey: z.string().min(1),
    fieldId: z.string().min(1),
    consumer: z.string().min(1),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type CmsBinding = z.infer<typeof cmsBindingSchema>;

export const cmsBindingResponseSchema = z.object({ binding: cmsBindingSchema }).strict();
export const cmsBindingListResponseSchema = z
  .object({ bindings: z.array(cmsBindingSchema) })
  .strict();

export const cmsEntryCreateRequestSchema = z
  .object({
    schemaId: z.string().min(1).optional(),
    locale: localeTagSchema.optional(),
    values: z.record(z.string().min(1).max(120), z.unknown()),
  })
  .strict();
export type CmsEntryCreateRequest = z.infer<typeof cmsEntryCreateRequestSchema>;

export const cmsEntryCreateResponseSchema = z
  .object({
    entryId: z.string().min(1),
    revisionId: z.string().min(1),
  })
  .strict();
export type CmsEntryCreateResponse = z.infer<typeof cmsEntryCreateResponseSchema>;

export const cmsEntryRevisionSchema = z
  .object({
    id: z.string().min(1),
    entryId: z.string().min(1),
    schemaId: z.string().min(1),
    locale: localeTagSchema,
    data: z.record(z.string(), z.unknown()),
    fields: z.record(z.string(), z.unknown()),
    status: z.enum(["draft", "published", "superseded"]),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CmsEntryRevision = z.infer<typeof cmsEntryRevisionSchema>;

export const cmsEntrySchema = z
  .object({
    id: z.string().min(1),
    collectionKey: z.string().min(1),
    headRevisionId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export const cmsEntryDetailResponseSchema = z
  .object({
    entry: cmsEntrySchema,
    headRevision: cmsEntryRevisionSchema.nullable(),
    revisions: z.array(cmsEntryRevisionSchema),
  })
  .strict();
export type CmsEntryDetailResponse = z.infer<typeof cmsEntryDetailResponseSchema>;

export const cmsEntrySummarySchema = z
  .object({
    entryId: z.string().min(1),
    revisionId: z.string().min(1),
    schemaId: z.string().min(1),
    locale: localeTagSchema,
    status: z.enum(["draft", "published", "superseded"]),
    fields: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();

export const cmsEntryListResponseSchema = z
  .object({
    entries: z.array(cmsEntrySummarySchema),
    nextCursor: z.string().min(1).nullable(),
  })
  .strict();
export type CmsEntryListResponse = z.infer<typeof cmsEntryListResponseSchema>;

export const cmsSchemaMigrationFailureSchema = z
  .object({
    entryId: z.string().min(1),
    revisionId: z.string().min(1),
    locale: localeTagSchema,
    fieldKey: z.string().min(1),
    message: z.string().min(1),
  })
  .strict();
export type CmsSchemaMigrationFailure = z.infer<typeof cmsSchemaMigrationFailureSchema>;

export const cmsSchemaMigrationChangeSchema = z
  .object({
    fieldId: z.string().min(1),
    fieldKey: z.string().min(1),
    fromType: cmsFieldTypeSchema,
    toType: cmsFieldTypeSchema,
    convertedValues: z.number().int().nonnegative(),
    failedValues: z.number().int().nonnegative(),
  })
  .strict();

export const cmsSchemaMigrationReportSchema = z
  .object({
    collectionKey: z.string().min(1),
    fromSchemaId: z.string().min(1),
    fromSchemaNumber: z.number().int().positive(),
    toSchemaNumber: z.number().int().positive(),
    canPromote: z.boolean(),
    summary: z
      .object({
        fieldsAdded: z.number().int().nonnegative(),
        fieldsRemoved: z.number().int().nonnegative(),
        fieldsRenamed: z.number().int().nonnegative(),
        fieldsTypeChanged: z.number().int().nonnegative(),
        latestRevisions: z.number().int().nonnegative(),
        convertedRevisions: z.number().int().nonnegative(),
        failedRevisions: z.number().int().nonnegative(),
      })
      .strict(),
    changes: z.array(cmsSchemaMigrationChangeSchema),
    failures: z.array(cmsSchemaMigrationFailureSchema),
  })
  .strict();
export type CmsSchemaMigrationReport = z.infer<typeof cmsSchemaMigrationReportSchema>;

export const cmsSchemaMigrationSchema = z
  .object({
    id: z.string().min(1),
    collectionKey: z.string().min(1),
    fromSchemaId: z.string().min(1),
    proposedFields: z.array(cmsFieldSchema),
    report: cmsSchemaMigrationReportSchema,
    state: z.enum(["planned", "promoted", "failed"]),
    promotedSchemaId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CmsSchemaMigration = z.infer<typeof cmsSchemaMigrationSchema>;

export const cmsSchemaMigrationResponseSchema = z
  .object({ migration: cmsSchemaMigrationSchema })
  .strict();
export const cmsSchemaMigrationListResponseSchema = z
  .object({ migrations: z.array(cmsSchemaMigrationSchema) })
  .strict();
export const cmsSchemaMigrationPromoteResponseSchema = z
  .object({ migration: cmsSchemaMigrationSchema, schema: cmsSchemaSchema })
  .strict();

export const cmsTransferFormatSchema = z.enum(["csv", "json"]);
export type CmsTransferFormat = z.infer<typeof cmsTransferFormatSchema>;

export const cmsImportRequestSchema = z
  .object({
    format: cmsTransferFormatSchema,
    data: z.string().min(1).max(1_000_000),
    locale: localeTagSchema.optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();
export type CmsImportRequest = z.infer<typeof cmsImportRequestSchema>;

export const cmsImportIssueSchema = z
  .object({
    fieldKey: z.string().min(1).max(120),
    message: z.string().min(1).max(500),
  })
  .strict();

export const cmsImportRowReportSchema = z
  .object({
    row: z.number().int().positive(),
    action: z.enum(["created", "accepted", "rejected"]),
    entryId: z.string().min(1).nullable(),
    revisionId: z.string().min(1).nullable(),
    locale: localeTagSchema.nullable(),
    issues: z.array(cmsImportIssueSchema),
  })
  .strict();

export const cmsImportReportSchema = z
  .object({
    collectionKey: z.string().min(1),
    format: cmsTransferFormatSchema,
    dryRun: z.boolean(),
    schemaId: z.string().min(1),
    schemaNumber: z.number().int().positive(),
    defaultLocale: localeTagSchema,
    totalRows: z.number().int().nonnegative(),
    acceptedRows: z.number().int().nonnegative(),
    rejectedRows: z.number().int().nonnegative(),
    rows: z.array(cmsImportRowReportSchema),
  })
  .strict();
export type CmsImportReport = z.infer<typeof cmsImportReportSchema>;

export const cmsImportResponseSchema = z.object({ report: cmsImportReportSchema }).strict();
export const cmsExportEntrySchema = z
  .object({
    locale: localeTagSchema,
    status: z.enum(["draft", "published", "superseded"]),
    fields: z.record(z.string(), z.unknown()),
  })
  .strict();
export const cmsExportDocumentSchema = z
  .object({
    format: z.literal("json"),
    collectionKey: z.string().min(1),
    schemaId: z.string().min(1),
    schemaNumber: z.number().int().positive(),
    locale: localeTagSchema.nullable(),
    exportedAt: z.number().int().nonnegative(),
    fields: z.array(cmsFieldSchema),
    entries: z.array(cmsExportEntrySchema),
  })
  .strict();
export type CmsExportDocument = z.infer<typeof cmsExportDocumentSchema>;

export const studioTreeSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    root: z.record(z.string(), z.unknown()),
  })
  .strict();

export const designIssueSchema = z
  .object({
    code: z.string().min(1),
    severity: z.enum(["warning", "error"]),
    nodeId: z.string().min(1).nullable(),
    fieldId: z.string().min(1).nullable(),
    sourceKey: z.string().min(1).nullable(),
    subfield: z.string().min(1).nullable(),
    message: z.string().min(1),
  })
  .strict();
export type DesignIssue = z.infer<typeof designIssueSchema>;

export const studioAffectedPageSchema = z
  .object({
    designId: z.string().min(1),
    pageKey: z.string().min(1),
    locale: localeTagSchema,
    sharedKeys: z.array(z.string().min(1)),
  })
  .strict();
export type StudioAffectedPage = z.infer<typeof studioAffectedPageSchema>;

export const studioSharedSectionSchema = z
  .object({
    key: z.string().min(1),
    content: z.record(z.string(), z.unknown()),
    revision: z.number().int().positive(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type StudioSharedSection = z.infer<typeof studioSharedSectionSchema>;

export const studioSharedSectionListResponseSchema = z
  .object({ sharedSections: z.array(studioSharedSectionSchema) })
  .strict();
export type StudioSharedSectionListResponse = z.infer<typeof studioSharedSectionListResponseSchema>;

export const studioRenderedComponentSchema = z
  .object({
    nodeId: z.string().min(1),
    componentKey: z.string().min(1).max(120),
    extensionKey: z.string().min(1),
    extensionVersion: z.string().min(1),
    props: z.record(z.string(), z.unknown()),
  })
  .strict();
export type StudioRenderedComponent = z.infer<typeof studioRenderedComponentSchema>;

export const studioRenderedScriptSlotSchema = z
  .object({
    nodeId: z.string().min(1),
    slotKey: z.string().min(1).max(60),
    scriptId: z.string().min(1),
    provider: z.string().min(1),
    purpose: z.string().min(1),
    placement: z.enum(["head", "body_start", "body_end"]),
    origin: z.string().min(1),
    digest: z.string().length(64),
    consentCategory: z.string().min(1),
    isolated: z.literal(true),
  })
  .strict();
export type StudioRenderedScriptSlot = z.infer<typeof studioRenderedScriptSlotSchema>;

export const studioRenderModelSchema = z
  .object({
    scopedCss: z.string(),
    components: z.array(studioRenderedComponentSchema),
    scriptSlots: z.array(studioRenderedScriptSlotSchema),
  })
  .strict();
export type StudioRenderModel = z.infer<typeof studioRenderModelSchema>;

export const studioDeveloperComponentSchema = z
  .object({
    key: z.string().min(1).max(120),
    extensionKey: z.string().min(1),
    extensionVersion: z.string().min(1),
  })
  .strict();
export type StudioDeveloperComponent = z.infer<typeof studioDeveloperComponentSchema>;

export const studioDeveloperComponentListResponseSchema = z
  .object({ components: z.array(studioDeveloperComponentSchema) })
  .strict();
export type StudioDeveloperComponentListResponse = z.infer<
  typeof studioDeveloperComponentListResponseSchema
>;

export const designPreviewRequestSchema = z
  .object({ revisionId: z.string().min(1).optional() })
  .strict();
export type DesignPreviewRequest = z.infer<typeof designPreviewRequestSchema>;

export const designCreateRequestSchema = z
  .object({
    pageKey: z
      .string()
      .min(2)
      .max(120)
      .regex(/^[a-z0-9][a-z0-9/_-]*$/),
    locale: localeTagSchema.optional(),
  })
  .strict();
export type DesignCreateRequest = z.infer<typeof designCreateRequestSchema>;

export const designSchema = z
  .object({
    id: z.string().min(1),
    pageKey: z.string().min(1),
    locale: localeTagSchema,
    headRevisionId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Design = z.infer<typeof designSchema>;

export const designResponseSchema = z.object({ design: designSchema }).strict();
export type DesignResponse = z.infer<typeof designResponseSchema>;

export const designListResponseSchema = z.object({ designs: z.array(designSchema) }).strict();
export type DesignListResponse = z.infer<typeof designListResponseSchema>;

export const designRevisionSchema = z
  .object({
    id: z.string().min(1),
    designId: z.string().min(1),
    baseRevisionId: z.string().min(1).nullable(),
    schemaVersion: z.number().int().positive(),
    tree: studioTreeSchema,
    authorUserId: z.string().min(1),
    issues: z.array(designIssueSchema),
    status: z.enum(["draft", "released"]),
    releasedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type DesignRevision = z.infer<typeof designRevisionSchema>;

export const designDetailResponseSchema = z
  .object({
    design: designSchema,
    headRevision: designRevisionSchema.nullable(),
    revisions: z.array(designRevisionSchema),
    affectedPages: z.array(studioAffectedPageSchema),
  })
  .strict();
export type DesignDetailResponse = z.infer<typeof designDetailResponseSchema>;

export const designRevisionCreateRequestSchema = z
  .object({
    base: z.string().min(1).nullable().optional(),
    tree: z.unknown(),
  })
  .strict();
export type DesignRevisionCreateRequest = z.infer<typeof designRevisionCreateRequestSchema>;

export const designRevisionCreateResponseSchema = z
  .object({
    revisionId: z.string().min(1),
    issues: z.array(designIssueSchema),
    affectedPages: z.array(studioAffectedPageSchema),
  })
  .strict();
export type DesignRevisionCreateResponse = z.infer<typeof designRevisionCreateResponseSchema>;

export const designReleaseResponseSchema = z.object({ revision: designRevisionSchema }).strict();
export type DesignReleaseResponse = z.infer<typeof designReleaseResponseSchema>;

export const navigationLayoutSchema = z.enum(["bar", "dropdown", "mega", "drawer"]);
export type NavigationLayout = z.infer<typeof navigationLayoutSchema>;

export const menuCreateRequestSchema = z
  .object({
    key: z
      .string()
      .min(2)
      .max(64)
      .regex(/^[a-z0-9][a-z0-9_-]*$/),
    locale: localeTagSchema.optional(),
  })
  .strict();
export type MenuCreateRequest = z.infer<typeof menuCreateRequestSchema>;

export const menuSchema = z
  .object({
    id: z.string().min(1),
    key: z.string().min(1),
    locale: localeTagSchema,
    headRevisionId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Menu = z.infer<typeof menuSchema>;

export const menuResponseSchema = z.object({ menu: menuSchema }).strict();
export type MenuResponse = z.infer<typeof menuResponseSchema>;

export const menuListResponseSchema = z.object({ menus: z.array(menuSchema) }).strict();
export type MenuListResponse = z.infer<typeof menuListResponseSchema>;

export const menuUnresolvedSchema = z
  .object({
    nodeId: z.string().min(1),
    code: z.enum(["missing_target", "missing_translation"]),
    targetKind: z.enum(["subject", "collection", "external"]),
    targetKey: z.string().min(1),
    message: z.string().min(1),
  })
  .strict();
export type MenuUnresolved = z.infer<typeof menuUnresolvedSchema>;

export const menuTargetSchema = z
  .object({
    nodeId: z.string().min(1),
    subject: z.string().min(1),
    kind: z.enum(["subject", "collection", "external"]),
    destination: z.string().min(1).nullable(),
  })
  .strict();
export type MenuTargetRecordContract = z.infer<typeof menuTargetSchema>;

export const menuTreeSchema = z
  .object({
    items: z.array(z.record(z.string(), z.unknown())),
  })
  .strict();

export const menuRevisionSchema = z
  .object({
    id: z.string().min(1),
    menuId: z.string().min(1),
    baseRevisionId: z.string().min(1).nullable(),
    layout: navigationLayoutSchema,
    tree: menuTreeSchema,
    unresolved: z.array(menuUnresolvedSchema),
    targets: z.array(menuTargetSchema),
    status: z.enum(["draft", "published", "superseded"]),
    publishedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type MenuRevision = z.infer<typeof menuRevisionSchema>;

export const menuDetailResponseSchema = z
  .object({
    menu: menuSchema,
    headRevision: menuRevisionSchema.nullable(),
    revisions: z.array(menuRevisionSchema),
  })
  .strict();
export type MenuDetailResponse = z.infer<typeof menuDetailResponseSchema>;

export const menuRevisionCreateRequestSchema = z
  .object({
    base: z.string().min(1).nullable().optional(),
    tree: z.unknown(),
    layout: navigationLayoutSchema.optional(),
  })
  .strict();
export type MenuRevisionCreateRequest = z.infer<typeof menuRevisionCreateRequestSchema>;

export const menuRevisionCreateResponseSchema = z
  .object({
    revisionId: z.string().min(1),
    unresolved: z.array(menuUnresolvedSchema),
  })
  .strict();
export type MenuRevisionCreateResponse = z.infer<typeof menuRevisionCreateResponseSchema>;

export const menuPublishResponseSchema = z.object({ revision: menuRevisionSchema }).strict();
export type MenuPublishResponse = z.infer<typeof menuPublishResponseSchema>;

export const sitePageAccessSchema = z.enum(["public", "protected", "password"]);
export type SitePageAccess = z.infer<typeof sitePageAccessSchema>;

export const sitePageKeySchema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9][a-z0-9/_-]*$/);

export const sitePageSchema = z
  .object({
    key: z.string().min(1),
    access: sitePageAccessSchema,
    layoutKey: z.string().min(1),
    hasPassword: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type SitePage = z.infer<typeof sitePageSchema>;

export const sitePageUpdateRequestSchema = z
  .object({
    access: sitePageAccessSchema.optional(),
    layoutKey: z.string().min(1).max(120).optional(),
    password: z.string().min(4).max(128).nullable().optional(),
  })
  .strict();

export const sitePageResponseSchema = z.object({ page: sitePageSchema }).strict();
export const sitePageListResponseSchema = z.object({ pages: z.array(sitePageSchema) }).strict();

export const siteManifestAssetSchema = z
  .object({
    assetVersionId: z.string().min(1),
    assetId: z.string().min(1),
    digest: z.string().min(1),
    blobKey: z.string().min(1),
    size: z.number().int().nonnegative(),
    contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    variants: z.array(
      z
        .object({
          recipe: z.string().min(1),
          blobKey: z.string().min(1),
          digest: z.string().min(1),
          size: z.number().int().nonnegative(),
          contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
          width: z.number().int().positive().nullable(),
          height: z.number().int().positive().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type SiteManifestAsset = z.infer<typeof siteManifestAssetSchema>;

export const siteManifestPageSchema = z
  .object({
    pageKey: z.string().min(1),
    locale: localeTagSchema,
    path: z.string().min(1),
    designRevisionId: z.string().min(1),
    access: sitePageAccessSchema,
    layoutKey: z.string().min(1),
    layouts: z.array(z.string().min(1)),
    passwordHash: z.string().min(1).nullable(),
    tree: studioTreeSchema,
    render: studioRenderModelSchema.optional(),
  })
  .strict();
export type SiteManifestPage = z.infer<typeof siteManifestPageSchema>;

export const siteManifestMenuSchema = z
  .object({
    menuKey: z.string().min(1),
    locale: localeTagSchema,
    revisionId: z.string().min(1),
    layout: navigationLayoutSchema,
    tree: menuTreeSchema,
    targets: z.array(
      z
        .object({
          nodeId: z.string().min(1),
          subject: z.string().min(1),
          kind: z.enum(["subject", "collection", "external"]),
          destination: z.string().min(1).nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type SiteManifestMenu = z.infer<typeof siteManifestMenuSchema>;

export const siteManifestRouteSchema = z
  .object({
    locale: localeTagSchema,
    path: z.string().min(1),
    kind: z.enum(["page", "redirect"]),
    targetKey: z.string().min(1),
  })
  .strict();

export const siteManifestDependencySchema = z
  .object({
    sourceKey: z.string().min(1),
    consumer: z.string().min(1),
  })
  .strict();
export type SiteManifestDependency = z.infer<typeof siteManifestDependencySchema>;

export const siteManifestBrandSchema = brandPreviewResponseSchema;
export type SiteManifestBrand = BrandPreviewResponse;

export const siteManifestSchema = z
  .object({
    pages: z.array(siteManifestPageSchema),
    menus: z.array(siteManifestMenuSchema),
    routes: z.array(siteManifestRouteSchema),
    assets: z.array(siteManifestAssetSchema),
    dependencies: z.array(siteManifestDependencySchema),
    brand: siteManifestBrandSchema.nullable(),
  })
  .strict();
export type SiteManifest = z.infer<typeof siteManifestSchema>;

export const siteReleaseStateSchema = z.enum([
  "preparing",
  "ready",
  "active",
  "superseded",
  "failed",
]);
export type SiteReleaseState = z.infer<typeof siteReleaseStateSchema>;

export const siteReleaseSchema = z
  .object({
    id: z.string().min(1),
    baseReleaseId: z.string().min(1).nullable(),
    digest: z.string().min(1),
    state: siteReleaseStateSchema,
    generation: z.number().int().positive().nullable(),
    effectiveAt: z.number().int().nonnegative().nullable(),
    failureCode: z.string().min(1).nullable(),
    failureDetail: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    activatedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type SiteRelease = z.infer<typeof siteReleaseSchema>;

export const siteReleaseCreateRequestSchema = z
  .object({
    baseGeneration: z.number().int().nonnegative(),
    revisionIds: z.array(z.string().min(1)).min(1).max(50),
    effectiveAt: z.number().int().positive().optional(),
    redirects: z
      .array(
        z
          .object({
            locale: localeTagSchema,
            from: z.string().min(1).max(500),
            to: z.string().min(1).max(500),
          })
          .strict(),
      )
      .max(50)
      .optional(),
  })
  .strict();
export type SiteReleaseCreateRequest = z.infer<typeof siteReleaseCreateRequestSchema>;

export const siteReleaseCreateResponseSchema = z
  .object({
    releaseId: z.string().min(1),
    state: siteReleaseStateSchema,
  })
  .strict();
export type SiteReleaseCreateResponse = z.infer<typeof siteReleaseCreateResponseSchema>;

export const siteReleaseDetailResponseSchema = z
  .object({
    release: siteReleaseSchema,
    manifest: siteManifestSchema.nullable(),
  })
  .strict();
export type SiteReleaseDetailResponse = z.infer<typeof siteReleaseDetailResponseSchema>;

export const siteReleaseListResponseSchema = z
  .object({
    releases: z.array(siteReleaseSchema),
    live: z
      .object({
        releaseId: z.string().min(1).nullable(),
        generation: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export type SiteReleaseListResponse = z.infer<typeof siteReleaseListResponseSchema>;

export const siteLiveResponseSchema = z
  .object({
    releaseId: z.string().min(1).nullable(),
    generation: z.number().int().nonnegative(),
    release: siteReleaseSchema.nullable(),
  })
  .strict();
export type SiteLiveResponse = z.infer<typeof siteLiveResponseSchema>;

export const siteActivateRequestSchema = z
  .object({ baseGeneration: z.number().int().nonnegative() })
  .strict();

export const siteActivateResponseSchema = z
  .object({
    releaseId: z.string().min(1),
    state: siteReleaseStateSchema,
    generation: z.number().int().nonnegative(),
  })
  .strict();

export const sitePreviewRequestSchema = z.object({ revisionId: z.string().min(1) }).strict();

export const sitePreviewResponseSchema = z
  .object({
    valid: z.boolean(),
    page: siteManifestPageSchema.nullable(),
    assets: z.array(siteManifestAssetSchema),
    dependencies: z.array(siteManifestDependencySchema),
    failureCode: z.string().min(1).nullable(),
    message: z.string().min(1).nullable(),
  })
  .strict();

export const sitePublicPageResponseSchema = z
  .object({
    generation: z.number().int().nonnegative(),
    releaseId: z.string().min(1),
    locale: localeTagSchema,
    path: z.string().min(1),
    routePattern: z.string().min(1),
    routeParams: z.record(z.string(), z.string()),
    pageKey: z.string().min(1),
    access: sitePageAccessSchema,
    layoutKey: z.string().min(1),
    layouts: z.array(z.string().min(1)),
    tree: studioTreeSchema,
    render: studioRenderModelSchema,
    assets: z.array(siteManifestAssetSchema),
    menus: z.array(siteManifestMenuSchema),
    brand: siteManifestBrandSchema.nullable(),
  })
  .strict();
export type SitePublicPageResponse = z.infer<typeof sitePublicPageResponseSchema>;

export const sitePublicRedirectResponseSchema = z
  .object({
    redirect: z
      .object({
        locale: localeTagSchema,
        from: z.string().min(1),
        targetPath: z.string().min(1),
        canonical: z.literal(true),
      })
      .strict(),
  })
  .strict();
export type SitePublicRedirectResponse = z.infer<typeof sitePublicRedirectResponseSchema>;

export const siteMaintenancePolicySchema = z
  .object({
    revision: z.number().int().positive(),
    maintenance: z.boolean(),
    message: z.string(),
    retryAt: z.number().int().positive().nullable(),
    updatedAt: z.number().int().nonnegative(),
    updatedByUserId: z.string().min(1).nullable(),
  })
  .strict();
export type SiteMaintenancePolicy = z.infer<typeof siteMaintenancePolicySchema>;

export const siteMaintenanceUpdateRequestSchema = z
  .object({
    active: z.boolean(),
    message: z.string().max(500).optional(),
    retryAt: z.number().int().positive().nullable().optional(),
  })
  .strict();

export const siteMaintenanceUpdateResponseSchema = z
  .object({ version: z.number().int().positive() })
  .strict();

export const siteMaintenancePolicyResponseSchema = z
  .object({ policy: siteMaintenancePolicySchema })
  .strict();

export const siteMaintenanceNoticeSchema = z
  .object({
    status: z.literal("maintenance"),
    message: z.string().min(1),
    retryAt: z.number().int().positive().nullable(),
  })
  .strict();

export const siteDiagnosticCategorySchema = z.enum([
  "contrast",
  "alt_text",
  "focus",
  "performance",
]);
export type SiteDiagnosticCategory = z.infer<typeof siteDiagnosticCategorySchema>;

export const siteDiagnosticSeveritySchema = z.enum(["info", "warning", "error"]);
export type SiteDiagnosticSeverity = z.infer<typeof siteDiagnosticSeveritySchema>;

export const siteDiagnosticFindingSchema = z
  .object({
    id: z.string().min(1),
    category: siteDiagnosticCategorySchema,
    rule: z.string().min(1).max(120),
    severity: siteDiagnosticSeveritySchema,
    subject: z.string().min(1).max(300),
    nodeId: z.string().min(1).max(200).nullable(),
    message: z.string().min(1).max(1000),
    detail: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type SiteDiagnosticFinding = z.infer<typeof siteDiagnosticFindingSchema>;

export const siteDiagnosticSummarySchema = z
  .object({
    total: z.number().int().nonnegative(),
    errors: z.number().int().nonnegative(),
    warnings: z.number().int().nonnegative(),
    infos: z.number().int().nonnegative(),
    byCategory: z
      .object({
        contrast: z.number().int().nonnegative(),
        alt_text: z.number().int().nonnegative(),
        focus: z.number().int().nonnegative(),
        performance: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export type SiteDiagnosticSummary = z.infer<typeof siteDiagnosticSummarySchema>;

export const siteDiagnosticRunSchema = z
  .object({
    id: z.string().min(1),
    releaseId: z.string().min(1),
    generation: z.number().int().positive(),
    summary: siteDiagnosticSummarySchema,
    createdByUserId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type SiteDiagnosticRun = z.infer<typeof siteDiagnosticRunSchema>;

export const siteManualCheckStatusSchema = z.enum(["pending", "passed", "failed"]);
export type SiteManualCheckStatus = z.infer<typeof siteManualCheckStatusSchema>;

export const siteManualCheckSchema = z
  .object({
    releaseId: z.string().min(1),
    key: z.string().min(1).max(120),
    label: z.string().min(1).max(200),
    status: siteManualCheckStatusSchema,
    note: z.string().max(500).nullable(),
    updatedAt: z.number().int().nonnegative(),
    updatedByUserId: z.string().min(1).nullable(),
  })
  .strict();
export type SiteManualCheck = z.infer<typeof siteManualCheckSchema>;

export const siteDiagnosticsResponseSchema = z
  .object({
    releaseId: z.string().min(1).nullable(),
    generation: z.number().int().nonnegative(),
    latestRun: siteDiagnosticRunSchema.nullable(),
    findings: z.array(siteDiagnosticFindingSchema),
    manualChecks: z.array(siteManualCheckSchema),
    manualPending: z.number().int().nonnegative(),
    manualFailed: z.number().int().nonnegative(),
    manualPassed: z.number().int().nonnegative(),
    manualComplete: z.boolean(),
  })
  .strict();
export type SiteDiagnosticsResponse = z.infer<typeof siteDiagnosticsResponseSchema>;

export const siteManualCheckUpdateRequestSchema = z
  .object({
    status: siteManualCheckStatusSchema,
    note: z.string().max(500).nullable().optional(),
  })
  .strict();
export type SiteManualCheckUpdateRequest = z.infer<typeof siteManualCheckUpdateRequestSchema>;

export const siteManualCheckResponseSchema = z
  .object({ manualCheck: siteManualCheckSchema })
  .strict();
export type SiteManualCheckResponse = z.infer<typeof siteManualCheckResponseSchema>;

export const sitePublicStatusSchema = z
  .object({
    maintenance: z.boolean(),
    message: z.string(),
    retryAt: z.number().int().positive().nullable(),
    releaseId: z.string().min(1).nullable(),
    generation: z.number().int().nonnegative(),
  })
  .strict();

export const seoIssueSeveritySchema = z.enum(["error", "warning"]);
export type SeoIssueSeverity = z.infer<typeof seoIssueSeveritySchema>;

export const seoIssueSchema = z
  .object({
    code: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9_]+$/),
    severity: seoIssueSeveritySchema,
    field: z.string().min(1).max(80).nullable(),
    message: z.string().min(1).max(500),
  })
  .strict();
export type SeoIssue = z.infer<typeof seoIssueSchema>;

export const seoMetaSourceSchema = z.enum(["override", "inherited", "default"]);
export type SeoMetaSource = z.infer<typeof seoMetaSourceSchema>;

export const seoSubjectSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-z0-9][a-z0-9._:/-]*$/);

export const seoMetaSchema = z
  .object({
    subject: seoSubjectSchema,
    locale: localeTagSchema,
    title: z.string().min(1).max(200),
    description: z.string().max(1000),
    canonical: z.string().min(1).max(500).nullable(),
    socialImageAssetVersionId: z.string().min(1).nullable(),
    indexable: z.boolean(),
    schema: z.record(z.string(), z.unknown()),
    revision: z.number().int().positive(),
    updatedAt: z.number().int().nonnegative(),
    updatedByUserId: z.string().min(1).nullable(),
  })
  .strict();
export type SeoMeta = z.infer<typeof seoMetaSchema>;

export const seoMetaUpdateRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(1000),
    canonical: z.string().trim().min(1).max(500).nullable().optional(),
    socialImageAssetVersionId: z.string().min(1).nullable().optional(),
    indexable: z.boolean(),
    schema: z.record(z.string(), z.unknown()),
  })
  .strict();
export type SeoMetaUpdateRequest = z.infer<typeof seoMetaUpdateRequestSchema>;

export const seoMetaUpdateResponseSchema = z.object({ issues: z.array(seoIssueSchema) }).strict();
export type SeoMetaUpdateResponse = z.infer<typeof seoMetaUpdateResponseSchema>;

export const seoResolvedMetaSchema = z
  .object({
    subject: seoSubjectSchema,
    locale: localeTagSchema,
    title: z.string().min(1).max(200),
    description: z.string().max(1000),
    canonical: z.string().min(1).max(500).nullable(),
    socialImageAssetVersionId: z.string().min(1).nullable(),
    indexable: z.boolean(),
    schema: z.record(z.string(), z.unknown()),
    source: seoMetaSourceSchema,
    inheritedFromLocale: localeTagSchema.nullable(),
    issues: z.array(seoIssueSchema),
  })
  .strict();
export type SeoResolvedMeta = z.infer<typeof seoResolvedMetaSchema>;

export const seoIssueGroupSchema = z
  .object({
    subject: seoSubjectSchema,
    locales: z.array(localeTagSchema),
    issues: z.array(seoIssueSchema),
  })
  .strict();

export const seoMetaOverviewResponseSchema = z
  .object({
    entries: z.array(seoResolvedMetaSchema),
    groups: z.array(seoIssueGroupSchema),
  })
  .strict();
export type SeoMetaOverviewResponse = z.infer<typeof seoMetaOverviewResponseSchema>;

export const seoAlternateSchema = z
  .object({
    locale: localeTagSchema,
    hreflang: z.string().min(2),
    path: z.string().min(1),
    href: z.string().min(1),
  })
  .strict();

export const seoPublicPageSchema = z
  .object({
    releaseId: z.string().min(1),
    generation: z.number().int().nonnegative(),
    pageKey: z.string().min(1),
    subject: seoSubjectSchema,
    locale: localeTagSchema,
    path: z.string().min(1),
    title: z.string().min(1).max(200),
    description: z.string().max(1000),
    canonical: z.string().min(1).max(500),
    alternates: z.array(seoAlternateSchema),
    indexable: z.boolean(),
    schema: z.record(z.string(), z.unknown()),
    source: seoMetaSourceSchema,
    issues: z.array(seoIssueSchema),
  })
  .strict();
export type SeoPublicPage = z.infer<typeof seoPublicPageSchema>;

export const seoScanResultSchema = z.enum([
  "ok",
  "broken_internal",
  "redirected",
  "private",
  "expired",
  "unreachable",
]);
export type SeoScanResult = z.infer<typeof seoScanResultSchema>;

export const seoScanEnqueueRequestSchema = z
  .object({ releaseId: z.string().min(1).optional() })
  .strict();

export const seoScanEnqueueResponseSchema = z
  .object({
    releaseId: z.string().min(1),
    scanId: z.string().min(1),
    jobId: z.string().min(1),
  })
  .strict();

export const seoDiagnosticsEntrySchema = z
  .object({
    url: z.string().min(1),
    result: seoScanResultSchema,
    detail: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();

export const seoDiagnosticsResponseSchema = z
  .object({
    releaseId: z.string().min(1).nullable(),
    generation: z.number().int().nonnegative(),
    latestScanId: z.string().min(1).nullable(),
    latestCheckedAt: z.number().int().nonnegative().nullable(),
    entries: z.array(seoDiagnosticsEntrySchema),
  })
  .strict();
export type SeoDiagnosticsResponse = z.infer<typeof seoDiagnosticsResponseSchema>;

export const seoApprovedOriginsResponseSchema = z
  .object({
    origins: z.array(z.string().min(1).max(300)),
    maxExternalChecks: z.number().int().positive(),
  })
  .strict();
export type SeoApprovedOriginsResponse = z.infer<typeof seoApprovedOriginsResponseSchema>;

export const seoApprovedOriginsUpdateRequestSchema = z
  .object({
    origins: z.array(z.string().min(1).max(300)).max(50),
  })
  .strict();
export type SeoApprovedOriginsUpdateRequest = z.infer<typeof seoApprovedOriginsUpdateRequestSchema>;

export const seoLinkResultSchema = z.enum([
  "ok",
  "redirected",
  "broken_internal",
  "broken_external",
  "unreachable_external",
  "unapproved_external",
  "not_checked",
  "unsafe_target",
]);
export type SeoLinkResult = z.infer<typeof seoLinkResultSchema>;

export const seoLinkFindingSchema = z
  .object({
    sourceUrl: z.string().min(1).max(500),
    sourcePageKey: z.string().min(1).max(200),
    sourceKind: z.enum(["page", "menu"]),
    nodeIds: z.array(z.string().min(1)).min(1),
    linkKind: z.enum(["internal", "external"]),
    target: z.string().min(1).max(2000),
    resolvedPath: z.string().min(1).max(500).nullable(),
    result: seoLinkResultSchema,
    detail: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();
export type SeoLinkFinding = z.infer<typeof seoLinkFindingSchema>;

export const seoReferringPageSchema = z
  .object({
    sourceUrl: z.string().min(1).max(500),
    sourcePageKey: z.string().min(1).max(200),
    sourceKind: z.enum(["page", "menu"]),
    nodeIds: z.array(z.string().min(1)).min(1),
    linkKind: z.enum(["internal", "external"]),
    result: seoLinkResultSchema,
    detail: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();
export type SeoReferringPage = z.infer<typeof seoReferringPageSchema>;

export const seoLinkIssueTargetSchema = z
  .object({
    target: z.string().min(1).max(2000),
    resolvedPath: z.string().min(1).max(500).nullable(),
    result: seoLinkResultSchema,
    detail: z.record(z.string(), z.unknown()).nullable(),
    referringPages: z.array(seoReferringPageSchema),
  })
  .strict();
export type SeoLinkIssueTarget = z.infer<typeof seoLinkIssueTargetSchema>;

export const seoLinksResponseSchema = z
  .object({
    releaseId: z.string().min(1).nullable(),
    generation: z.number().int().nonnegative(),
    latestScanId: z.string().min(1).nullable(),
    latestCheckedAt: z.number().int().nonnegative().nullable(),
    findings: z.array(seoLinkFindingSchema),
    issueTargets: z.array(seoLinkIssueTargetSchema),
    summary: z
      .object({
        totalLinks: z.number().int().nonnegative(),
        ok: z.number().int().nonnegative(),
        redirected: z.number().int().nonnegative(),
        brokenInternal: z.number().int().nonnegative(),
        brokenExternal: z.number().int().nonnegative(),
        unreachableExternal: z.number().int().nonnegative(),
        unapprovedExternal: z.number().int().nonnegative(),
        unsafeTarget: z.number().int().nonnegative(),
        notChecked: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export type SeoLinksResponse = z.infer<typeof seoLinksResponseSchema>;

export const seoPreviewProviderKeySchema = z.enum(["google", "bing", "facebook", "x"]);
export type SeoPreviewProviderKey = z.infer<typeof seoPreviewProviderKeySchema>;

export const seoPreviewProviderKindSchema = z.enum(["search", "social"]);
export type SeoPreviewProviderKind = z.infer<typeof seoPreviewProviderKindSchema>;

export const seoPreviewProviderStateSchema = z.enum(["connected", "revoked"]);
export type SeoPreviewProviderState = z.infer<typeof seoPreviewProviderStateSchema>;

export const seoPreviewProviderSchema = z
  .object({
    key: seoPreviewProviderKeySchema,
    kind: seoPreviewProviderKindSchema,
    label: z.string().min(1).max(120),
    state: seoPreviewProviderStateSchema,
    revision: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type SeoPreviewProvider = z.infer<typeof seoPreviewProviderSchema>;

export const seoPreviewProviderListResponseSchema = z
  .object({
    providers: z.array(seoPreviewProviderSchema),
  })
  .strict();
export type SeoPreviewProviderListResponse = z.infer<typeof seoPreviewProviderListResponseSchema>;

export const seoPreviewProviderUpdateRequestSchema = z
  .object({
    state: seoPreviewProviderStateSchema,
  })
  .strict();
export type SeoPreviewProviderUpdateRequest = z.infer<typeof seoPreviewProviderUpdateRequestSchema>;

export const seoPreviewProviderResponseSchema = z
  .object({
    provider: seoPreviewProviderSchema,
  })
  .strict();
export type SeoPreviewProviderResponse = z.infer<typeof seoPreviewProviderResponseSchema>;

export const seoSocialImagePreviewSchema = z
  .object({
    status: z.enum(["ready", "missing", "invalid", "unavailable", "stale"]),
    assetId: z.string().min(1).nullable(),
    assetVersionId: z.string().min(1).nullable(),
    url: z.string().min(1).max(1000).nullable(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    contentType: z.string().min(1).max(100).nullable(),
    alt: z.string().max(500).nullable(),
    issues: z.array(seoIssueSchema),
  })
  .strict();
export type SeoSocialImagePreview = z.infer<typeof seoSocialImagePreviewSchema>;

export const seoSearchPreviewSchema = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(1000),
    url: z.string().min(1).max(1000),
    displayUrl: z.string().min(1).max(500),
    siteName: z.string().max(200).nullable(),
    truncatedTitle: z.boolean(),
    truncatedDescription: z.boolean(),
  })
  .strict();
export type SeoSearchPreview = z.infer<typeof seoSearchPreviewSchema>;

export const seoSocialCardPreviewSchema = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(1000),
    url: z.string().min(1).max(1000),
    siteName: z.string().max(200).nullable(),
    card: z.enum(["summary", "summary_large_image"]),
    imageUrl: z.string().min(1).max(1000).nullable(),
    imageAlt: z.string().max(500).nullable(),
    truncatedTitle: z.boolean(),
    truncatedDescription: z.boolean(),
  })
  .strict();
export type SeoSocialCardPreview = z.infer<typeof seoSocialCardPreviewSchema>;

export const seoProviderPreviewSchema = z
  .object({
    title: z.string().min(1).max(200),
    description: z.string().max(1000),
    url: z.string().min(1).max(1000),
    imageUrl: z.string().min(1).max(1000).nullable(),
    imageAlt: z.string().max(500).nullable(),
    card: z.enum(["summary", "summary_large_image"]).nullable(),
    richResult: z.boolean(),
    truncatedTitle: z.boolean(),
    truncatedDescription: z.boolean(),
    maxTitle: z.number().int().positive(),
    maxDescription: z.number().int().positive(),
  })
  .strict();
export type SeoProviderPreview = z.infer<typeof seoProviderPreviewSchema>;

export const seoProviderPreviewResultSchema = z
  .object({
    key: seoPreviewProviderKeySchema,
    kind: seoPreviewProviderKindSchema,
    label: z.string().min(1).max(120),
    state: seoPreviewProviderStateSchema,
    revision: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative().nullable(),
    preview: seoProviderPreviewSchema.nullable(),
    reason: z.enum(["provider_revoked"]).nullable(),
  })
  .strict();
export type SeoProviderPreviewResult = z.infer<typeof seoProviderPreviewResultSchema>;

export const seoPreviewsResponseSchema = z
  .object({
    subject: seoSubjectSchema,
    locale: localeTagSchema,
    releaseId: z.string().min(1).nullable(),
    generation: z.number().int().nonnegative(),
    resolved: seoResolvedMetaSchema,
    socialImage: seoSocialImagePreviewSchema,
    local: z
      .object({
        search: seoSearchPreviewSchema,
        social: seoSocialCardPreviewSchema,
      })
      .strict(),
    providers: z.array(seoProviderPreviewResultSchema),
    diagnostics: z
      .object({
        issues: z.array(seoIssueSchema),
      })
      .strict(),
  })
  .strict();
export type SeoPreviewsResponse = z.infer<typeof seoPreviewsResponseSchema>;

export const searchScopeSchema = z.enum(["public", "staff", "portal"]);
export type SearchScope = z.infer<typeof searchScopeSchema>;

export const searchItemSchema = z
  .object({
    subject: z.string().min(1).max(160),
    audience: searchScopeSchema,
    locale: localeTagSchema,
    path: z.string().min(1).max(500),
    title: z.string().min(1).max(300),
    snippet: z.string().max(500),
    matchedTerms: z.array(z.string().min(1).max(80)).max(20),
  })
  .strict();
export type SearchItem = z.infer<typeof searchItemSchema>;

export const searchAlternativeSchema = z
  .object({
    label: z.string().min(1).max(200),
    path: z.string().min(1).max(500),
    kind: z.enum(["page", "destination", "contact", "service", "document"]),
  })
  .strict();

export const searchResponseSchema = z
  .object({
    items: z.array(searchItemSchema),
    next: z.string().min(1).nullable(),
    suggestions: z.array(z.string().min(1).max(200)),
    alternatives: z.array(searchAlternativeSchema),
  })
  .strict();
export type SearchResponse = z.infer<typeof searchResponseSchema>;

export const searchReindexRequestSchema = z
  .object({ audience: z.enum(["public", "staff", "portal", "all"]).optional() })
  .strict();

export const searchReindexResponseSchema = z
  .object({
    jobId: z.string().min(1),
    audience: z.enum(["public", "staff", "portal", "all"]),
    queued: z.literal(true),
  })
  .strict();

export const searchRefreshRequestSchema = z
  .object({
    audience: z.enum(["public", "staff", "portal"]).optional(),
    subject: z.string().min(1).max(160),
    locale: localeTagSchema,
  })
  .strict();

export const searchRefreshResponseSchema = z.object({ jobId: z.string().min(1) }).strict();

export const searchClickRequestSchema = z
  .object({
    termKey: z.string().regex(/^t:[0-9a-f]{16}$/),
    scope: searchScopeSchema,
  })
  .strict();

export const searchClickResponseSchema = z.object({ recorded: z.literal(true) }).strict();

export const templateKeySchema = z
  .string()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9._-]*$/);

export const templateKindSchema = z.enum(["section"]);
export type TemplateKind = z.infer<typeof templateKindSchema>;

export const templateRequiresAssetSchema = z
  .object({
    assetVersionId: z.string().min(1).max(120),
    path: z.string().min(1).max(200).optional(),
  })
  .strict();

export const templateContentSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    node: z.record(z.string(), z.unknown()),
  })
  .strict();

export const templateRequiresSchema = z
  .object({
    schemaVersion: z.number().int().positive(),
    components: z.array(z.string().min(1).max(80)).max(100).optional(),
    collections: z.array(z.string().min(1).max(120)).max(50).optional(),
    assets: z.array(templateRequiresAssetSchema).max(50).optional(),
  })
  .strict();
export type TemplateRequires = z.infer<typeof templateRequiresSchema>;

export const templateCreateRequestSchema = z
  .object({
    key: templateKeySchema,
    kind: templateKindSchema,
    title: z.string().trim().min(1).max(160),
    purpose: z.string().trim().min(1).max(80).optional(),
    industry: z.string().trim().min(1).max(80).optional(),
    rights: z.string().trim().min(1).max(200),
    content: templateContentSchema,
    requires: templateRequiresSchema,
  })
  .strict();
export type TemplateCreateRequest = z.infer<typeof templateCreateRequestSchema>;

export const templateVersionCreateRequestSchema = z
  .object({
    rights: z.string().trim().min(1).max(200),
    content: templateContentSchema,
    requires: templateRequiresSchema,
  })
  .strict();

export const templateVersionSchema = z
  .object({
    id: z.string().min(1),
    templateId: z.string().min(1),
    number: z.number().int().positive(),
    content: templateContentSchema,
    requires: templateRequiresSchema,
    rights: z.string().min(1).max(200),
    createdByUserId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type TemplateVersion = z.infer<typeof templateVersionSchema>;

export const templateSummarySchema = z
  .object({
    id: z.string().min(1),
    key: templateKeySchema,
    kind: templateKindSchema,
    title: z.string().min(1),
    purpose: z.string().min(1),
    industry: z.string().min(1),
    ownerUserId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
    latestVersion: templateVersionSchema.nullable(),
    versionCount: z.number().int().nonnegative(),
  })
  .strict();
export type TemplateSummary = z.infer<typeof templateSummarySchema>;

export const templateCreateResponseSchema = z
  .object({
    template: templateSummarySchema,
    version: templateVersionSchema,
  })
  .strict();
export type TemplateCreateResponse = z.infer<typeof templateCreateResponseSchema>;

export const templateVersionResponseSchema = z.object({ version: templateVersionSchema }).strict();

export const templateListResponseSchema = z
  .object({ templates: z.array(templateSummarySchema) })
  .strict();

export const templateDetailResponseSchema = z
  .object({
    template: templateSummarySchema,
    versions: z.array(templateVersionSchema),
  })
  .strict();

export const templateMissingDependencySchema = z
  .object({
    kind: z.enum(["component", "schema", "asset"]),
    path: z.string().min(1).max(200),
    key: z.string().min(1).max(160),
  })
  .strict();
export type TemplateMissingDependency = z.infer<typeof templateMissingDependencySchema>;

export const templateBrandPreviewSchema = z
  .object({
    revisionId: z.string().min(1).nullable(),
    resolvedTokens: z.record(z.string(), z.unknown()),
    components: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();

export const templatePreviewResponseSchema = z
  .object({
    template: templateSummarySchema,
    version: templateVersionSchema,
    brand: templateBrandPreviewSchema,
    missing: z.array(templateMissingDependencySchema),
    modes: z
      .object({
        copy: z.string().min(1),
        linked: z.string().min(1),
      })
      .strict(),
    valid: z.boolean(),
  })
  .strict();
export type TemplatePreviewResponse = z.infer<typeof templatePreviewResponseSchema>;

export const templateApplyRequestSchema = z
  .object({
    target: z.string().min(1).max(120),
    mode: z.enum(["copy", "linked"]),
    idempotencyKey: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[A-Za-z0-9._:-]+$/)
      .optional(),
  })
  .strict();
export type TemplateApplyRequest = z.infer<typeof templateApplyRequestSchema>;

export const templateApplyReportSchema = z
  .object({
    templateId: z.string().min(1),
    templateKey: z.string().min(1),
    versionId: z.string().min(1),
    versionNumber: z.number().int().positive(),
    target: z.string().min(1),
    mode: z.enum(["copy", "linked"]),
    designId: z.string().min(1),
    revisionId: z.string().min(1),
    draftIds: z.array(z.string().min(1)),
    nodeIds: z.array(z.string().min(1)),
    copiedNodeCount: z.number().int().nonnegative(),
    linkedNodeIds: z.array(z.string().min(1)),
    dependencies: z
      .object({
        components: z.number().int().nonnegative(),
        collections: z.number().int().nonnegative(),
        assets: z.number().int().nonnegative(),
      })
      .strict(),
    runId: z.string().min(1),
  })
  .strict();
export type TemplateApplyReport = z.infer<typeof templateApplyReportSchema>;

export const templateApplyResponseSchema = z
  .object({
    draftIds: z.array(z.string().min(1)),
    report: templateApplyReportSchema,
  })
  .strict();
export type TemplateApplyResponse = z.infer<typeof templateApplyResponseSchema>;

export const presetKeySchema = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9][a-z0-9._-]*$/);

export const presetModuleRequirementsSchema = z
  .object({
    required: z.array(z.string().min(1).max(80)).min(1).max(50),
    setupQuestions: z
      .array(
        z
          .object({
            key: z.string().min(1).max(80),
            question: z.string().min(1).max(300),
          })
          .strict(),
      )
      .max(20)
      .optional(),
  })
  .strict();
export type PresetModuleRequirements = z.infer<typeof presetModuleRequirementsSchema>;

export const presetTemplateDefinitionSchema = z
  .object({
    key: templateKeySchema,
    title: z.string().min(1).max(160),
    purpose: z.string().min(1).max(80),
    industry: z.string().min(1).max(80),
    rights: z.string().min(1).max(200),
    content: templateContentSchema,
    requires: templateRequiresSchema,
  })
  .strict();

export const presetPageDefinitionSchema = z
  .object({
    pageKey: sitePageKeySchema,
    title: z.string().min(1).max(160),
    templateKeys: z.array(templateKeySchema).max(20),
  })
  .strict();

export const presetDefaultCollectionSchema = z
  .object({
    key: z.string().min(1).max(80),
    fields: z.array(cmsFieldInputSchema).min(1).max(50),
  })
  .strict();

export const presetVocabularyValueSchema = z.union([z.string(), z.null()]);

export const presetPathDefinitionSchema = z
  .object({
    key: z.string().min(1).max(80),
    module: z.string().min(1).max(80),
    label: z.string().min(1).max(160),
    path: z
      .string()
      .min(1)
      .max(200)
      .regex(/^\/[A-Za-z0-9._:/-]*$/),
    kind: z.enum(["public", "admin", "portal"]),
  })
  .strict();
export type PresetPathDefinition = z.infer<typeof presetPathDefinitionSchema>;

export const presetDefaultsSchema = z
  .object({
    booking: z
      .object({
        enabled: z.boolean(),
        hidden: z.boolean(),
      })
      .strict(),
    vocabulary: z.record(z.string(), presetVocabularyValueSchema),
    collections: z.array(presetDefaultCollectionSchema).max(20).optional(),
    paths: z.array(z.string().min(1).max(80)).max(40).optional(),
  })
  .strict();

export const presetSchema = z
  .object({
    key: presetKeySchema,
    number: z.number().int().positive(),
    title: z.string().min(1).max(160),
    description: z.string().max(500),
    modules: presetModuleRequirementsSchema,
    vocabulary: z.record(z.string(), presetVocabularyValueSchema),
    templates: z.array(presetTemplateDefinitionSchema),
    pages: z.array(presetPageDefinitionSchema),
    defaults: presetDefaultsSchema,
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type Preset = z.infer<typeof presetSchema>;

export const presetConflictSchema = z
  .object({
    key: z.string().min(1).max(160),
    kind: z.enum(["page", "template", "collection"]),
    label: z.string().min(1).max(160),
    modified: z.boolean().optional(),
    stale: z.boolean().optional(),
  })
  .strict();

export const presetSummarySchema = presetSchema
  .extend({
    conflicts: z.array(presetConflictSchema),
    advertisedPaths: z.array(presetPathDefinitionSchema),
    missingModules: z.array(z.string().min(1).max(80)),
  })
  .strict();
export type PresetSummary = z.infer<typeof presetSummarySchema>;

export const presetConfigurationSummarySchema = presetSummarySchema
  .extend({ materialized: z.boolean() })
  .strict();
export type PresetConfigurationSummary = z.infer<typeof presetConfigurationSummarySchema>;

export const presetListResponseSchema = z
  .object({
    presets: z.array(presetSummarySchema),
    configurations: z.array(presetConfigurationSummarySchema),
    revisions: z.array(presetConfigurationSummarySchema),
  })
  .strict();
export type PresetListResponse = z.infer<typeof presetListResponseSchema>;

export const presetConflictResolutionSchema = z.enum(["keep", "replace", "skip"]);

export const presetApplyRequestSchema = z
  .object({
    version: z.number().int().positive(),
    choices: z
      .object({
        runKey: z
          .string()
          .min(1)
          .max(120)
          .regex(/^[A-Za-z0-9._:-]+$/)
          .optional(),
        conflicts: z.record(z.string().min(1).max(160), presetConflictResolutionSchema).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type PresetApplyRequest = z.infer<typeof presetApplyRequestSchema>;

export const presetApplyPageResultSchema = z
  .object({
    pageKey: sitePageKeySchema,
    designId: z.string().min(1).nullable(),
    status: z.enum(["created", "preserved", "replaced", "skipped"]),
    revisionIds: z.array(z.string().min(1)),
    templateKeys: z.array(templateKeySchema),
  })
  .strict();

export const presetPreservedContentSchema = z
  .object({
    appointments: z
      .object({ count: z.number().int().nonnegative(), unchanged: z.literal(true) })
      .strict(),
    contacts: z
      .object({ count: z.number().int().nonnegative(), unchanged: z.literal(true) })
      .strict(),
    services: z
      .object({ count: z.number().int().nonnegative(), unchanged: z.literal(true) })
      .strict(),
    cmsEntries: z
      .object({ count: z.number().int().nonnegative(), unchanged: z.literal(true) })
      .strict(),
    business: z.object({ present: z.boolean(), unchanged: z.literal(true) }).strict(),
  })
  .strict();
export type PresetPreservedContent = z.infer<typeof presetPreservedContentSchema>;

export const presetApplyDiffSchema = z
  .object({
    presetKey: presetKeySchema,
    version: z.number().int().positive(),
    modules: z
      .object({
        activated: z.array(z.string().min(1)),
        alreadyActive: z.array(z.string().min(1)),
      })
      .strict(),
    collections: z
      .object({
        created: z.array(z.string().min(1)),
        preserved: z.array(z.string().min(1)),
        updated: z.array(z.string().min(1)).optional(),
      })
      .strict(),
    templates: z
      .object({
        created: z.array(z.string().min(1)),
        preserved: z.array(z.string().min(1)),
        replaced: z.array(z.string().min(1)),
        skipped: z.array(z.string().min(1)),
      })
      .strict(),
    pages: z.array(presetApplyPageResultSchema),
    conflicts: z.array(
      z
        .object({
          key: z.string().min(1).max(160),
          kind: z.enum(["page", "template", "collection"]),
          resolution: presetConflictResolutionSchema,
          modified: z.boolean().optional(),
          stale: z.boolean().optional(),
          outcome: z.enum(["preserved", "updated", "skipped"]).optional(),
        })
        .strict(),
    ),
    booking: z
      .object({
        enabled: z.boolean(),
        hidden: z.boolean(),
      })
      .strict(),
    vocabulary: z.record(z.string(), presetVocabularyValueSchema),
    brandPreserved: z
      .object({
        revisionId: z.string().min(1).nullable(),
        logoVersionId: z.string().min(1).nullable(),
      })
      .strict(),
    preserved: presetPreservedContentSchema.optional(),
  })
  .strict();
export type PresetApplyDiff = z.infer<typeof presetApplyDiffSchema>;

export const presetApplyResponseSchema = z
  .object({
    runId: z.string().min(1),
    diff: presetApplyDiffSchema,
  })
  .strict();
export type PresetApplyResponse = z.infer<typeof presetApplyResponseSchema>;

export const setupStepKeySchema = z.enum([
  "identity",
  "preset",
  "profile",
  "brand",
  "pages",
  "services",
  "connections",
  "preview",
  "release",
]);
export type SetupStepKey = z.infer<typeof setupStepKeySchema>;

export const setupStepSchema = z
  .object({
    key: setupStepKeySchema,
    label: z.string().min(1).max(160),
    required: z.boolean(),
    status: z.enum(["complete", "pending", "skipped"]),
    why: z.string().min(1).max(500),
    fix: z.string().min(1).max(500),
    href: z.string().min(1).max(300).nullable(),
  })
  .strict();
export type SetupStep = z.infer<typeof setupStepSchema>;

export const setupIssueSchema = z
  .object({
    step: setupStepKeySchema,
    severity: z.enum(["blocking", "warning"]),
    why: z.string().min(1).max(500),
    fix: z.string().min(1).max(500),
    href: z.string().min(1).max(300).nullable(),
  })
  .strict();

export const setupDomainSchema = z
  .object({
    hostname: z.string().min(4).max(253),
    verifiedAt: z.number().int().positive(),
  })
  .strict();

export const setupProviderStateSchema = z.enum([
  "configured",
  "connected",
  "error",
  "disconnected",
  "expired",
]);
export type SetupProviderState = z.infer<typeof setupProviderStateSchema>;

export const setupProviderSchema = z
  .object({
    connectionId: z.string().min(1),
    kind: z.string().min(1),
    provider: z.string().min(1),
    label: z.string().min(1),
    required: z.boolean(),
    state: setupProviderStateSchema,
    expiresAt: z.number().int().positive().nullable(),
    checkedAt: z.number().int().nonnegative().nullable(),
    lastErrorCode: z.string().min(1).nullable(),
    recovery: z.string().min(1).max(500).nullable(),
    href: z.string().min(1).max(300).nullable(),
  })
  .strict();
export type SetupProvider = z.infer<typeof setupProviderSchema>;

export const setupOverviewResponseSchema = z
  .object({
    setup: z
      .object({
        presetKey: z.string().min(1).nullable(),
        presetNumber: z.number().int().positive().nullable(),
        step: z.string().min(1),
        version: z.number().int().positive(),
        completed: z.boolean(),
        reopened: z.boolean(),
        completedAt: z.number().int().positive().nullable(),
      })
      .strict(),
    steps: z.array(setupStepSchema),
    next: setupStepSchema.nullable(),
    blocking: z.array(setupIssueSchema),
    warnings: z.array(setupIssueSchema),
    domains: z.array(setupDomainSchema),
    providers: z.array(setupProviderSchema),
    siteAddress: z.string().min(1).max(500),
    live: z
      .object({
        active: z.boolean(),
        releaseId: z.string().min(1).nullable(),
        generation: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export type SetupOverviewResponse = z.infer<typeof setupOverviewResponseSchema>;

export const setupCheckRequestSchema = z
  .object({
    target: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9][a-z0-9._:-]*$/),
  })
  .strict();

export const setupCheckResponseSchema = z
  .object({
    blocking: z.array(setupIssueSchema),
    warnings: z.array(setupIssueSchema),
    next: setupStepSchema.nullable(),
  })
  .strict();
export type SetupCheckResponse = z.infer<typeof setupCheckResponseSchema>;

export const setupSkipRequestSchema = z.object({ step: setupStepKeySchema }).strict();

export const setupDomainChallengeRequestSchema = z
  .object({ hostname: z.string().min(4).max(253) })
  .strict();

export const setupDomainChallengeSchema = z
  .object({
    hostname: z.string().min(4).max(253),
    recordName: z.string().min(1).max(300),
    recordValue: z.string().min(1).max(200),
  })
  .strict();

export const setupDomainVerifyRequestSchema = z
  .object({
    hostname: z.string().min(4).max(253),
    recordValue: z.string().min(1).max(200),
  })
  .strict();

export const setupDomainVerifyResponseSchema = z
  .object({
    domain: setupDomainSchema,
    address: z.string().min(1).max(500),
  })
  .strict();

export const setupDomainsResponseSchema = z
  .object({
    domains: z.array(setupDomainSchema),
    siteAddress: z.string().min(1).max(500),
  })
  .strict();

export const helpArticleActionSchema = z
  .object({
    label: z.string().min(1).max(160),
    href: z.string().min(1).max(300),
  })
  .strict();
export type HelpArticleAction = z.infer<typeof helpArticleActionSchema>;

export const helpArticleSchema = z
  .object({
    key: z.string().min(1).max(120),
    locale: localeTagSchema,
    releaseRange: z.string().min(1).max(60),
    surface: z.string().min(1).max(80),
    errorCode: z.string().min(1).max(120).nullable(),
    title: z.string().min(1).max(200),
    body: z.string().min(1).max(5000),
    source: z.enum(["library", "local-fallback"]),
    missingTranslation: z.boolean(),
    fallbackLocale: localeTagSchema.nullable(),
    actions: z.array(helpArticleActionSchema),
  })
  .strict();
export type HelpArticle = z.infer<typeof helpArticleSchema>;

export const helpGuideVerifySchema = z.enum([
  "acknowledge",
  "setup_preview_passed",
  "live_release_active",
  "booking_confirmed",
  "backup_verified_restore",
]);

export const helpGuideStepSchema = z
  .object({
    id: z.string().min(1).max(120),
    title: z.string().min(1).max(200),
    instruction: z.string().min(1).max(1000),
    verify: helpGuideVerifySchema,
    action: helpArticleActionSchema.nullable(),
  })
  .strict();
export type HelpGuideStep = z.infer<typeof helpGuideStepSchema>;

export const helpGuideProgressSchema = z
  .object({
    step: z.string().min(1).max(120),
    completed: z.boolean(),
  })
  .strict();

export const helpGuideSchema = z
  .object({
    key: z.string().min(1).max(120),
    version: z.number().int().positive(),
    releaseRange: z.string().min(1).max(80),
    title: z.string().min(1).max(200),
    requires: z
      .object({
        modules: z.array(z.string().min(1).max(80)),
        abilities: z.array(z.string().min(1).max(80)),
      })
      .strict(),
    steps: z.array(helpGuideStepSchema),
    progress: helpGuideProgressSchema,
  })
  .strict();
export type HelpGuide = z.infer<typeof helpGuideSchema>;

export const helpRouteAuditSourceSchema = z
  .object({
    source: z.enum(["article", "guide"]),
    key: z.string().min(1).max(120),
    locale: localeTagSchema.nullable(),
    stepId: z.string().min(1).max(120).nullable(),
  })
  .strict();
export type HelpRouteAuditSource = z.infer<typeof helpRouteAuditSourceSchema>;

export const helpRouteAuditStatusSchema = z.enum(["ok", "route_not_found", "navigation_missing"]);
export type HelpRouteAuditStatus = z.infer<typeof helpRouteAuditStatusSchema>;

export const helpRouteAuditEntrySchema = z
  .object({
    href: z.string().min(1).max(300),
    kind: z.enum(["admin", "public"]),
    status: helpRouteAuditStatusSchema,
    sources: z.array(helpRouteAuditSourceSchema),
    requiredModules: z.array(z.string().min(1).max(80)),
    requiredAbilities: z.array(z.string().min(1).max(80)),
  })
  .strict();
export type HelpRouteAuditEntry = z.infer<typeof helpRouteAuditEntrySchema>;

export const helpResponseSchema = z
  .object({
    context: z.string().min(1).max(120),
    locale: localeTagSchema,
    requestedLocale: localeTagSchema,
    missingTranslation: z.boolean(),
    articles: z.array(helpArticleSchema),
    guides: z.array(helpGuideSchema),
    routeAudit: z.array(helpRouteAuditEntrySchema),
  })
  .strict();
export type HelpResponse = z.infer<typeof helpResponseSchema>;

export const helpProgressRequestSchema = z
  .object({
    guideKey: z.string().min(1).max(120),
    step: z.string().min(1).max(120),
    action: z.enum(["advance", "skip", "reset"]),
  })
  .strict();
export type HelpProgressRequest = z.infer<typeof helpProgressRequestSchema>;

export const helpProgressResponseSchema = z
  .object({
    guideKey: z.string().min(1).max(120),
    step: z.string().min(1).max(120),
    completed: z.boolean(),
    nextStep: helpGuideStepSchema.nullable(),
  })
  .strict();

export const catalogKindSchema = z.enum(["menu_item", "service", "package"]);
export type CatalogKind = z.infer<typeof catalogKindSchema>;

export const catalogPricingSchema = z.enum(["fixed", "starting", "free", "quote"]);
export type CatalogPricing = z.infer<typeof catalogPricingSchema>;

export const catalogCurrencySchema = z
  .string()
  .length(3)
  .regex(/^[A-Z]{3}$/);

export const catalogCategorySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).max(120),
    parentId: z.string().min(1).nullable(),
    position: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CatalogCategory = z.infer<typeof catalogCategorySchema>;

export const catalogCategoryCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    parentId: z.string().min(1).nullable().optional(),
    position: z.number().int().nonnegative().optional(),
  })
  .strict();

export const catalogCategoryUpdateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    parentId: z.string().min(1).nullable().optional(),
    position: z.number().int().nonnegative().optional(),
  })
  .strict();

export const catalogCategoryResponseSchema = z.object({ category: catalogCategorySchema }).strict();

export const catalogCategoryListResponseSchema = z
  .object({ categories: z.array(catalogCategorySchema) })
  .strict();

export const catalogServiceSchema = z
  .object({
    id: z.string().min(1),
    categoryId: z.string().min(1),
    title: z.string().min(1).max(160),
    kind: catalogKindSchema,
    pricing: catalogPricingSchema,
    durationMin: z.number().int().positive().nullable(),
    beforeMin: z.number().int().nonnegative(),
    afterMin: z.number().int().nonnegative(),
    bookable: z.boolean(),
    active: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CatalogService = z.infer<typeof catalogServiceSchema>;

export const catalogServiceCreateRequestSchema = z
  .object({
    categoryId: z.string().min(1),
    title: z.string().trim().min(1).max(160),
    kind: catalogKindSchema,
    pricing: catalogPricingSchema,
    durationMin: z.number().int().positive().nullable().optional(),
    beforeMin: z.number().int().nonnegative().optional(),
    afterMin: z.number().int().nonnegative().optional(),
    bookable: z.boolean(),
    active: z.boolean().optional(),
  })
  .strict();

export const catalogServiceUpdateRequestSchema = z
  .object({
    categoryId: z.string().min(1).optional(),
    title: z.string().trim().min(1).max(160).optional(),
    kind: catalogKindSchema.optional(),
    pricing: catalogPricingSchema.optional(),
    durationMin: z.number().int().positive().nullable().optional(),
    beforeMin: z.number().int().nonnegative().optional(),
    afterMin: z.number().int().nonnegative().optional(),
    bookable: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const catalogOfferingSchema = z
  .object({
    serviceId: z.string().min(1),
    locationId: z.string().min(1),
    amount: z.number().int().nonnegative().nullable(),
    currency: catalogCurrencySchema,
    visible: z.boolean(),
    version: z.number().int().positive(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type CatalogOffering = z.infer<typeof catalogOfferingSchema>;

export const catalogOfferingUpsertRequestSchema = z
  .object({
    amount: z.number().int().nonnegative().nullable().optional(),
    currency: catalogCurrencySchema,
    visible: z.boolean(),
  })
  .strict();

export const catalogOfferingUpsertResponseSchema = z
  .object({ version: z.number().int().positive() })
  .strict();

export const catalogOfferingHistoryEntrySchema = z
  .object({
    serviceId: z.string().min(1),
    locationId: z.string().min(1),
    version: z.number().int().positive(),
    amount: z.number().int().nonnegative().nullable(),
    currency: catalogCurrencySchema,
    visible: z.boolean(),
    recordedAt: z.number().int().nonnegative(),
  })
  .strict();

export const catalogOfferingHistoryResponseSchema = z
  .object({ entries: z.array(catalogOfferingHistoryEntrySchema) })
  .strict();

export const catalogOfferingSnapshotResponseSchema = z
  .object({ snapshot: catalogOfferingHistoryEntrySchema })
  .strict();

export const catalogPackageLineSchema = z
  .object({
    packageServiceId: z.string().min(1),
    itemServiceId: z.string().min(1),
    units: z.number().int().positive(),
  })
  .strict();

export const catalogPackageLineCreateRequestSchema = z
  .object({
    itemServiceId: z.string().min(1),
    units: z.number().int().positive().optional(),
  })
  .strict();

export const catalogServiceDetailResponseSchema = z
  .object({
    service: catalogServiceSchema,
    offerings: z.array(catalogOfferingSchema),
    packageLines: z.array(catalogPackageLineSchema),
    extras: z.array(
      z
        .object({
          id: z.string().min(1),
          serviceId: z.string().min(1),
          name: z.string().min(1),
          price: z.number().int().nonnegative(),
          minutes: z.number().int().positive(),
          limit: z.number().int().positive(),
        })
        .strict(),
    ),
  })
  .strict();

export const catalogServiceListResponseSchema = z
  .object({
    services: z.array(
      z
        .object({
          service: catalogServiceSchema,
          offerings: z.array(catalogOfferingSchema),
          missingLocations: z.array(z.string().min(1)),
        })
        .strict(),
    ),
  })
  .strict();

export const catalogPackageLineResponseSchema = z
  .object({ line: catalogPackageLineSchema })
  .strict();

export const catalogPublicPriceSchema = z
  .object({
    pricing: catalogPricingSchema,
    amount: z.number().int().nonnegative().nullable(),
    currency: catalogCurrencySchema.nullable(),
    offeringVersion: z.number().int().positive().nullable(),
    display: z.string().min(1).max(80),
  })
  .strict();

export const catalogPublicExtraSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    price: z.number().int().nonnegative(),
    minutes: z.number().int().positive(),
    limit: z.number().int().positive(),
  })
  .strict();
export type CatalogPublicExtra = z.infer<typeof catalogPublicExtraSchema>;

export const catalogPublicItemSchema = z
  .object({
    serviceId: z.string().min(1),
    title: z.string().min(1),
    kind: catalogKindSchema,
    pricing: catalogPricingSchema,
    bookable: z.boolean(),
    durationMin: z.number().int().positive().nullable(),
    price: catalogPublicPriceSchema,
    extras: z.array(catalogPublicExtraSchema),
    bookingAction: z.null(),
  })
  .strict();

export const catalogPublicCategorySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    position: z.number().int().nonnegative(),
    items: z.array(catalogPublicItemSchema),
  })
  .strict();

export const catalogPublicResponseSchema = z
  .object({
    locationId: z.string().min(1),
    locationName: z.string().min(1),
    locale: localeTagSchema,
    generatedAt: z.number().int().nonnegative(),
    categories: z.array(catalogPublicCategorySchema),
    uncategorized: z.array(catalogPublicItemSchema),
    missingLocations: z.array(z.string().min(1)),
  })
  .strict();

export const catalogServiceResponseSchema = z.object({ service: catalogServiceSchema }).strict();

export const catalogExtraCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    price: z.number().int().nonnegative(),
    minutes: z.number().int().positive(),
    limit: z.number().int().positive(),
  })
  .strict();

export const catalogExtraResponseSchema = z
  .object({
    extra: z
      .object({
        id: z.string().min(1),
        serviceId: z.string().min(1),
        name: z.string().min(1),
        price: z.number().int().nonnegative(),
        minutes: z.number().int().positive(),
        limit: z.number().int().positive(),
      })
      .strict(),
  })
  .strict();

export const catalogAvailabilityExtraSelectionSchema = z
  .object({
    extraId: z.string().min(1),
    quantity: z.number().int().positive().max(100),
  })
  .strict();

export const catalogAvailabilityRequestSchema = z
  .object({
    locationId: z.string().min(1),
    serviceId: z.string().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    extras: z.array(catalogAvailabilityExtraSelectionSchema).max(20).optional(),
    stepMin: z.number().int().min(5).max(120).optional(),
  })
  .strict();
export type CatalogAvailabilityRequest = z.infer<typeof catalogAvailabilityRequestSchema>;

export const catalogAvailabilitySlotSchema = z
  .object({
    start: z.string().min(1),
    end: z.string().min(1),
    startMinute: z.number().int().nonnegative(),
    endMinute: z.number().int().positive(),
  })
  .strict();

export const catalogAvailabilityExtraSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    minutes: z.number().int().positive(),
    unitPrice: z.number().int().nonnegative(),
    quantity: z.number().int().positive(),
    totalMinutes: z.number().int().positive(),
    totalPrice: z.number().int().nonnegative(),
  })
  .strict();

export const catalogAvailabilityResponseSchema = z
  .object({
    locationId: z.string().min(1),
    serviceId: z.string().min(1),
    title: z.string().min(1),
    date: z.string().min(1),
    zone: z.string().min(1),
    hoursConfigured: z.boolean(),
    exceptionApplied: z.boolean(),
    closure: z.boolean(),
    stepMin: z.number().int().positive(),
    durationMin: z.number().int().positive(),
    beforeMin: z.number().int().nonnegative(),
    afterMin: z.number().int().nonnegative(),
    extraMinutes: z.number().int().nonnegative(),
    totalDurationMin: z.number().int().positive(),
    basePrice: catalogPublicPriceSchema,
    extras: z.array(catalogAvailabilityExtraSchema),
    totalAmount: z.number().int().nonnegative().nullable(),
    totalDisplay: z.string().min(1),
    slots: z.array(catalogAvailabilitySlotSchema),
  })
  .strict();
export type CatalogAvailabilityResponse = z.infer<typeof catalogAvailabilityResponseSchema>;

export type CatalogPackageLine = z.infer<typeof catalogPackageLineSchema>;
export type CatalogPublicItem = z.infer<typeof catalogPublicItemSchema>;
export type CatalogPublicCategory = z.infer<typeof catalogPublicCategorySchema>;
export type CatalogPublicResponse = z.infer<typeof catalogPublicResponseSchema>;

export const localizedDirectionSchema = z.enum(["ltr", "rtl"]);

export const localizationFormatResponseSchema = z
  .object({
    locale: localeTagSchema,
    direction: localizedDirectionSchema,
    money: z
      .object({
        minorAmount: z.number().int(),
        currency: catalogCurrencySchema,
        formatted: z.string().min(1).max(120),
      })
      .strict(),
    number: z
      .object({
        value: z.number().refine((value) => Number.isFinite(value), "must be finite"),
        formatted: z.string().min(1).max(120),
      })
      .strict(),
    instant: z
      .object({
        epochMs: z.number().int().nonnegative(),
        isoUtc: z.string().min(1).max(80),
        visitor: z.string().min(1).max(160),
        branch: z.string().min(1).max(160),
        visitorZone: z.string().min(1).max(80),
        branchZone: z.string().min(1).max(80),
      })
      .strict(),
    longTextSample: z.string().min(1).max(500),
  })
  .strict();
export type LocalizationFormatResponse = z.infer<typeof localizationFormatResponseSchema>;

export const localizedLinkSchema = z
  .object({
    locale: localeTagSchema,
    path: z.string().min(1).max(500),
    direction: localizedDirectionSchema,
  })
  .strict();

export const localizationLinksResponseSchema = z
  .object({
    subject: translationSubjectSchema,
    locale: localeTagSchema,
    revisionId: z.string().min(1).nullable(),
    generation: z.number().int().nonnegative(),
    links: z.array(localizedLinkSchema),
  })
  .strict();
export type LocalizationLinksResponse = z.infer<typeof localizationLinksResponseSchema>;

export const siteCookieCategorySchema = z
  .object({
    key: z.string().min(1).max(80),
    name: z.string().min(1).max(120),
    description: z.string().min(1).max(500),
    required: z.boolean(),
    defaultEnabled: z.boolean(),
    purpose: z.string().min(1).max(80).nullable(),
    channel: z.string().min(1).max(80).nullable(),
    version: z.number().int().positive(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type SiteCookieCategory = z.infer<typeof siteCookieCategorySchema>;

export const siteCookieCategoryListResponseSchema = z
  .object({ categories: z.array(siteCookieCategorySchema) })
  .strict();

export const siteScriptPlacementSchema = z.enum(["head", "body_start", "body_end"]);
export type SiteScriptPlacement = z.infer<typeof siteScriptPlacementSchema>;

export const siteScriptSchema = z
  .object({
    id: z.string().min(1),
    provider: z.string().min(1).max(120),
    purpose: z.string().min(1).max(300),
    placement: siteScriptPlacementSchema,
    origin: z.string().min(1).max(300),
    consentCategory: z.string().min(1).max(80),
    digest: z.string().length(64),
    approved: z.boolean(),
    approvedByUserId: z.string().min(1).nullable(),
    enabled: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type SiteScript = z.infer<typeof siteScriptSchema>;

export const siteScriptCreateRequestSchema = z
  .object({
    provider: z.string().trim().min(1).max(120),
    purpose: z.string().trim().min(1).max(300),
    placement: siteScriptPlacementSchema,
    origin: z.string().trim().min(1).max(300),
    consentCategory: z.string().min(1).max(80),
  })
  .strict();

export const siteScriptApprovalRequestSchema = z.object({ approved: z.boolean() }).strict();

export const siteScriptUpdateRequestSchema = z.object({ enabled: z.boolean() }).strict();

export const siteScriptResponseSchema = z.object({ script: siteScriptSchema }).strict();
export const siteScriptListResponseSchema = z
  .object({ scripts: z.array(siteScriptSchema) })
  .strict();

export const siteLegalPageKindSchema = z.enum(["privacy", "terms", "cookies", "accessibility"]);
export type SiteLegalPageKind = z.infer<typeof siteLegalPageKindSchema>;

export const siteLegalPageSchema = z
  .object({
    id: z.string().min(1),
    kind: siteLegalPageKindSchema,
    locale: localeTagSchema,
    pageKey: sitePageKeySchema,
    title: z.string().min(1).max(200),
    body: z.string().min(1).max(20000),
    version: z.number().int().positive(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type SiteLegalPage = z.infer<typeof siteLegalPageSchema>;

export const siteLegalPageCreateRequestSchema = z
  .object({
    kind: siteLegalPageKindSchema,
    locale: localeTagSchema.optional(),
    pageKey: sitePageKeySchema,
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(20000),
  })
  .strict();

export const siteLegalPageResponseSchema = z.object({ page: siteLegalPageSchema }).strict();
export const siteLegalPageListResponseSchema = z
  .object({ pages: z.array(siteLegalPageSchema) })
  .strict();

export const publicSiteLegalPageResponseSchema = z.object({ page: siteLegalPageSchema }).strict();

export const publicSiteScriptSchema = z
  .object({
    id: z.string().min(1),
    provider: z.string().min(1),
    purpose: z.string().min(1),
    placement: siteScriptPlacementSchema,
    origin: z.string().min(1),
    digest: z.string().length(64),
    consentCategory: z.string().min(1),
  })
  .strict();

export const publicSiteScriptConsentSchema = z
  .object({
    category: z.string().min(1),
    purpose: z.string().min(1).nullable(),
    effective: z.enum(["granted", "denied"]),
  })
  .strict();

export const publicSiteScriptsResponseSchema = z
  .object({
    privileged: z.boolean(),
    scripts: z.array(publicSiteScriptSchema),
    consent: z.array(publicSiteScriptConsentSchema),
  })
  .strict();

export const developerClientScopeSchema = z.enum([
  "developer.inspect",
  "integrations.manage",
  "connections.read",
  "deliveries.read",
  "subscriptions.read",
  "subscriptions.manage",
  "deliveries.retry",
]);
export type DeveloperClientScope = z.infer<typeof developerClientScopeSchema>;

export const developerClientCreateRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    scopes: z.array(developerClientScopeSchema).min(1).max(8),
  })
  .strict();
export type DeveloperClientCreateRequest = z.infer<typeof developerClientCreateRequestSchema>;

export const developerClientSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    scopes: z.array(developerClientScopeSchema),
    secretRef: z.string().min(1),
    revokedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type DeveloperClient = z.infer<typeof developerClientSchema>;

export const developerClientResponseSchema = z
  .object({
    client: developerClientSchema,
    secret: z.string().min(1),
  })
  .strict();
export type DeveloperClientResponse = z.infer<typeof developerClientResponseSchema>;

export const developerClientSummaryResponseSchema = z
  .object({ client: developerClientSchema })
  .strict();

export const developerClientListResponseSchema = z
  .object({ clients: z.array(developerClientSchema) })
  .strict();
export type DeveloperClientListResponse = z.infer<typeof developerClientListResponseSchema>;

export const extensionTrustSchema = z.enum(["trusted", "untrusted"]);
export type ExtensionTrust = z.infer<typeof extensionTrustSchema>;

export const sdkRegistrationKindSchema = z.enum([
  "component",
  "route",
  "adminPage",
  "widget",
  "action",
  "provider",
  "permission",
  "subscriber",
]);
export type SdkRegistrationKind = z.infer<typeof sdkRegistrationKindSchema>;

export const sdkIdentifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9][a-z0-9_.:-]*$/);
export const sdkRoutePathSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^\/[a-z0-9][a-z0-9/_:.-]*$/);
const sdkDescriptionSchema = z.string().trim().min(1).max(300);

export const sdkComponentContractSchema = z
  .object({
    kind: z.literal("component"),
    key: sdkIdentifierSchema,
    description: sdkDescriptionSchema.optional(),
  })
  .strict();
export const sdkRouteContractSchema = z
  .object({
    kind: z.literal("route"),
    path: sdkRoutePathSchema,
    description: sdkDescriptionSchema.optional(),
  })
  .strict();
export const sdkAdminPageContractSchema = z
  .object({
    kind: z.literal("adminPage"),
    path: sdkRoutePathSchema,
    title: z.string().trim().min(1).max(160),
    description: sdkDescriptionSchema.optional(),
  })
  .strict();
export const sdkWidgetContractSchema = z
  .object({
    kind: z.literal("widget"),
    key: sdkIdentifierSchema,
    description: sdkDescriptionSchema.optional(),
  })
  .strict();
export const sdkActionContractSchema = z
  .object({
    kind: z.literal("action"),
    key: sdkIdentifierSchema,
    description: sdkDescriptionSchema.optional(),
  })
  .strict();
export const sdkProviderContractSchema = z
  .object({
    kind: z.literal("provider"),
    key: sdkIdentifierSchema,
    capability: z.string().trim().min(1).max(120).optional(),
    description: sdkDescriptionSchema.optional(),
  })
  .strict();
export const sdkPermissionContractSchema = z
  .object({
    kind: z.literal("permission"),
    key: sdkIdentifierSchema,
    description: sdkDescriptionSchema.optional(),
  })
  .strict();
export const sdkSubscriberContractSchema = z
  .object({
    kind: z.literal("subscriber"),
    key: sdkIdentifierSchema,
    event: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9][a-z0-9_.:*:-]*$/),
    description: sdkDescriptionSchema.optional(),
  })
  .strict();

export const extensionManifestSchema = z
  .object({
    apiMajor: z.number().int().min(1).max(999),
    key: z
      .string()
      .min(2)
      .max(64)
      .regex(/^[a-z0-9][a-z0-9_-]*$/),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    displayName: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).optional(),
    scopes: z.array(z.string().trim().min(1).max(80)).max(20),
    permissions: z.array(z.string().trim().min(1).max(80)).max(30),
    routes: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
    jobs: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    actions: z
      .array(
        z
          .string()
          .trim()
          .regex(/^[a-z0-9][a-z0-9_.:-]*$/),
      )
      .max(20)
      .optional(),
    searchRegistrations: z
      .array(
        z
          .string()
          .trim()
          .regex(/^[a-z0-9][a-z0-9_.:-]*$/),
      )
      .max(20)
      .optional(),
    components: z.array(sdkIdentifierSchema).max(50).optional(),
    adminPages: z.array(sdkRoutePathSchema).max(20).optional(),
    widgets: z.array(sdkIdentifierSchema).max(50).optional(),
    providers: z.array(sdkIdentifierSchema).max(20).optional(),
    subscribers: z.array(sdkIdentifierSchema).max(50).optional(),
  })
  .strict();
export type ExtensionManifest = z.infer<typeof extensionManifestSchema>;

export const extensionCandidateSchema = z
  .object({
    manifest: extensionManifestSchema,
    trust: extensionTrustSchema,
  })
  .strict();
export type ExtensionCandidate = z.infer<typeof extensionCandidateSchema>;

export const extensionSchema = z
  .object({
    key: z.string().min(1),
    version: z.string().min(1),
    manifest: extensionManifestSchema,
    trust: extensionTrustSchema,
    state: z.enum(["installed", "disabled"]),
    installedAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Extension = z.infer<typeof extensionSchema>;

export const extensionResponseSchema = z.object({ extension: extensionSchema }).strict();
export type ExtensionResponse = z.infer<typeof extensionResponseSchema>;

export const extensionListResponseSchema = z
  .object({ extensions: z.array(extensionSchema) })
  .strict();
export type ExtensionListResponse = z.infer<typeof extensionListResponseSchema>;

export const extensionIssueSchema = z
  .object({
    code: z.string().min(1),
    field: z.string().min(1).nullable(),
    message: z.string().min(1).max(500),
  })
  .strict();
export type ExtensionIssue = z.infer<typeof extensionIssueSchema>;

export const extensionPreviewRequestSchema = extensionCandidateSchema;
export type ExtensionPreviewRequest = z.infer<typeof extensionPreviewRequestSchema>;

export const extensionPreviewResponseSchema = z
  .object({
    compatible: z.boolean(),
    issues: z.array(extensionIssueSchema),
    requiredScopes: z.array(z.string().min(1)),
    requiredPermissions: z.array(z.string().min(1)),
    changes: z
      .object({
        currentVersion: z.string().min(1).nullable(),
        nextVersion: z.string().min(1),
        replaces: z.boolean(),
        declarative: z.boolean(),
        routeCount: z.number().int().nonnegative(),
        jobCount: z.number().int().nonnegative(),
        componentCount: z.number().int().nonnegative(),
        adminPageCount: z.number().int().nonnegative(),
        widgetCount: z.number().int().nonnegative(),
        actionCount: z.number().int().nonnegative(),
        providerCount: z.number().int().nonnegative(),
        permissionCount: z.number().int().nonnegative(),
        subscriberCount: z.number().int().nonnegative(),
        registrationCount: z.number().int().nonnegative(),
      })
      .strict(),
    pendingJobs: z.number().int().nonnegative(),
  })
  .strict();
export type ExtensionPreviewResponse = z.infer<typeof extensionPreviewResponseSchema>;

export const sdkContractEntrySchema = z
  .object({
    schema: z.record(z.string(), z.unknown()),
    example: z.record(z.string(), z.unknown()),
  })
  .strict();
export const sdkContractsSchema = z
  .object({
    component: sdkContractEntrySchema,
    route: sdkContractEntrySchema,
    adminPage: sdkContractEntrySchema,
    widget: sdkContractEntrySchema,
    action: sdkContractEntrySchema,
    provider: sdkContractEntrySchema,
    permission: sdkContractEntrySchema,
    subscriber: sdkContractEntrySchema,
  })
  .strict();
export const sdkInstalledDeclarationsSchema = z
  .object({
    components: z.array(sdkIdentifierSchema),
    routes: z.array(z.string()),
    adminPages: z.array(sdkRoutePathSchema),
    widgets: z.array(sdkIdentifierSchema),
    actions: z.array(sdkIdentifierSchema),
    providers: z.array(sdkIdentifierSchema),
    permissions: z.array(z.string()),
    subscribers: z.array(sdkIdentifierSchema),
  })
  .strict();
export const sdkInstalledExtensionSchema = z
  .object({
    extensionKey: z.string().min(1),
    version: z.string().min(1),
    trust: extensionTrustSchema,
    state: z.enum(["installed", "disabled"]),
    declarations: sdkInstalledDeclarationsSchema,
  })
  .strict();
export const developerSdkResponseSchema = z
  .object({
    contractVersion: z.string().min(1),
    apiMajor: z.number().int().positive(),
    kinds: z.array(sdkRegistrationKindSchema),
    contracts: sdkContractsSchema,
    installed: z.array(sdkInstalledExtensionSchema),
    rules: z
      .object({
        trustedRequiredForRegistrations: z.literal(true),
        undeclaredRegistrationsRejected: z.literal(true),
        partialInstallRollback: z.literal(true),
      })
      .strict(),
  })
  .strict();
export type DeveloperSdkResponse = z.infer<typeof developerSdkResponseSchema>;

export const developerOperationGrantSchema = z
  .object({
    kind: z.enum(["ability", "apiScope"]),
    key: z.string().min(1),
  })
  .strict();
export type DeveloperOperationGrant = z.infer<typeof developerOperationGrantSchema>;

export const developerOperationSchema = z
  .object({
    id: z.string().min(1),
    method: z.string().min(1),
    path: z.string().min(1),
    summary: z.string().min(1).max(300),
    mutation: z.boolean(),
    requiresIntent: z.boolean(),
    requiresIdempotency: z.boolean(),
    grant: developerOperationGrantSchema,
    requestSchema: z.record(z.string(), z.unknown()),
    responseSchema: z.record(z.string(), z.unknown()),
    examples: z
      .object({
        request: z.unknown(),
        response: z.unknown(),
        markedAsExample: z.literal(true),
      })
      .strict(),
  })
  .strict();
export type DeveloperOperation = z.infer<typeof developerOperationSchema>;

export const developerOperationsResponseSchema = z
  .object({
    contractVersion: z.string().min(1),
    apiMajor: z.number().int().positive(),
    operations: z.array(developerOperationSchema),
  })
  .strict();
export type DeveloperOperationsResponse = z.infer<typeof developerOperationsResponseSchema>;

export const developerTraceOperationSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(["request", "job", "provider", "audit"]),
    name: z.string().min(1),
    method: z.string().nullable(),
    path: z.string().nullable(),
    action: z.string().nullable(),
    outcome: z.string().min(1),
    statusCode: z.number().int().nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    at: z.number().int().nonnegative(),
    correlationId: z.string().min(1),
    change: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();
export type DeveloperTraceOperation = z.infer<typeof developerTraceOperationSchema>;

export const developerTraceEventSchema = z
  .object({
    id: z.string().min(1),
    eventType: z.string().min(1),
    aggregateType: z.string().min(1),
    aggregateId: z.string().min(1),
    eventVersion: z.number().int().positive(),
    streamSequence: z.number().int().nonnegative(),
    occurredAt: z.number().int().nonnegative(),
    trace: z.string().min(1),
    payload: z.record(z.string(), z.unknown()),
  })
  .strict();
export type DeveloperTraceEvent = z.infer<typeof developerTraceEventSchema>;

export const developerTraceDeliverySchema = z
  .object({
    eventId: z.string().min(1),
    connectionId: z.string().min(1),
    deliveryKey: z.string().min(1),
    disposition: z.enum(["pending", "retrying", "delivered", "exhausted", "blocked"]),
    jobState: z.enum(["pending", "leased", "completed", "failed", "cancelled"]).nullable(),
    attempts: z.array(outboundDeliveryAttemptSchema),
  })
  .strict();
export type DeveloperTraceDelivery = z.infer<typeof developerTraceDeliverySchema>;

export const developerTraceResponseSchema = z
  .object({
    trace: z.string().min(1),
    operations: z.array(developerTraceOperationSchema),
    events: z.array(developerTraceEventSchema),
    deliveries: z.array(developerTraceDeliverySchema),
  })
  .strict();
export type DeveloperTraceResponse = z.infer<typeof developerTraceResponseSchema>;

export const siteScheduleActionSchema = z.enum(["publish", "unpublish", "expire"]);
export type SiteScheduleAction = z.infer<typeof siteScheduleActionSchema>;

export const siteScheduleScopeSchema = z.enum(["page", "site"]);
export type SiteScheduleScope = z.infer<typeof siteScheduleScopeSchema>;

export const siteScheduleStateSchema = z.enum([
  "scheduled",
  "applied",
  "cancelled",
  "missed",
  "failed",
]);
export type SiteScheduleState = z.infer<typeof siteScheduleStateSchema>;

export const siteScheduleSchema = z
  .object({
    id: z.string().min(1),
    action: siteScheduleActionSchema,
    scope: siteScheduleScopeSchema,
    pageKey: sitePageKeySchema.nullable(),
    locale: localeTagSchema.nullable(),
    releaseId: z.string().min(1).nullable(),
    baseGeneration: z.number().int().nonnegative(),
    baseReleaseId: z.string().min(1).nullable(),
    scheduledAt: z.number().int().nonnegative(),
    state: siteScheduleStateSchema,
    failureCode: z.string().min(1).nullable(),
    failureDetail: z.record(z.string(), z.unknown()).nullable(),
    appliedGeneration: z.number().int().positive().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type SiteSchedule = z.infer<typeof siteScheduleSchema>;

export const siteScheduleCreateRequestSchema = z
  .object({
    action: siteScheduleActionSchema,
    scope: siteScheduleScopeSchema,
    pageKey: sitePageKeySchema.optional(),
    locale: localeTagSchema.optional(),
    revisionIds: z.array(z.string().min(1)).min(1).max(50).optional(),
    baseGeneration: z.number().int().nonnegative(),
    scheduledAt: z.number().int().positive(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.scope === "site") {
      if (value.pageKey !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["pageKey"],
          message: "Site scope cannot set pageKey.",
        });
      }
      if (value.locale !== undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["locale"],
          message: "Site scope cannot set locale.",
        });
      }
    }
    if (value.scope === "page" && value.pageKey === undefined) {
      ctx.addIssue({ code: "custom", path: ["pageKey"], message: "Page scope requires pageKey." });
    }
    if (value.action === "publish" && value.revisionIds === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["revisionIds"],
        message: "Publishing schedules require revisionIds.",
      });
    }
    if (value.action !== "publish" && value.revisionIds !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["revisionIds"],
        message: "Unpublish and expire schedules cannot set revisionIds.",
      });
    }
  });
export type SiteScheduleCreateRequest = z.infer<typeof siteScheduleCreateRequestSchema>;

export const siteScheduleResponseSchema = z.object({ schedule: siteScheduleSchema }).strict();
export type SiteScheduleResponse = z.infer<typeof siteScheduleResponseSchema>;

export const siteScheduleListResponseSchema = z
  .object({ schedules: z.array(siteScheduleSchema) })
  .strict();
export type SiteScheduleListResponse = z.infer<typeof siteScheduleListResponseSchema>;

export const siteErrorStatusSchema = z.union([
  z.literal(401),
  z.literal(403),
  z.literal(404),
  z.literal(500),
]);
export type SiteErrorStatus = z.infer<typeof siteErrorStatusSchema>;

export const siteErrorSchema = z
  .object({
    status: siteErrorStatusSchema,
    title: z.string().min(1).max(200),
    message: z.string().min(1).max(1000),
    layoutKey: z.string().min(1).max(120),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type SiteError = z.infer<typeof siteErrorSchema>;

export const siteErrorUpdateRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    message: z.string().trim().min(1).max(1000),
    layoutKey: z.string().min(1).max(120).optional(),
  })
  .strict();
export type SiteErrorUpdateRequest = z.infer<typeof siteErrorUpdateRequestSchema>;

export const siteErrorResponseSchema = z.object({ error: siteErrorSchema }).strict();
export const siteErrorListResponseSchema = z.object({ errors: z.array(siteErrorSchema) }).strict();

export const publicSiteErrorResponseSchema = z
  .object({
    status: siteErrorStatusSchema,
    title: z.string().min(1),
    message: z.string().min(1),
    layoutKey: z.string().min(1),
    layouts: z.array(z.string().min(1)),
    configured: z.boolean(),
  })
  .strict();
export type PublicSiteErrorResponse = z.infer<typeof publicSiteErrorResponseSchema>;

export const siteRefreshRequestSchema = z
  .object({
    sources: z.array(z.string().trim().min(1).max(200)).min(1).max(20),
    reason: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type SiteRefreshRequest = z.infer<typeof siteRefreshRequestSchema>;

export const siteRefreshResponseSchema = z
  .object({
    releaseId: z.string().min(1),
    generation: z.number().int().nonnegative(),
    sourceKeys: z.array(z.string().min(1)),
    dependents: z.number().int().nonnegative(),
    affectedPages: z.array(
      z
        .object({
          pageKey: z.string().min(1),
          locale: localeTagSchema,
          path: z.string().min(1),
          subject: z.string().min(1),
        })
        .strict(),
    ),
    searchJobIds: z.array(z.string().min(1)),
    seoScanId: z.string().min(1),
    seoJobId: z.string().min(1),
  })
  .strict();
export type SiteRefreshResponse = z.infer<typeof siteRefreshResponseSchema>;

export const thirdPartyCapabilityKindSchema = z.enum([
  "route",
  "action",
  "search",
  "job",
  "component",
  "admin_page",
  "widget",
  "provider",
  "subscriber",
  "permission",
]);
export type ThirdPartyCapabilityKind = z.infer<typeof thirdPartyCapabilityKindSchema>;

export const thirdPartyCapabilitySchema = z
  .object({
    kind: thirdPartyCapabilityKindSchema,
    key: z.string().min(1),
  })
  .strict();
export type ThirdPartyCapability = z.infer<typeof thirdPartyCapabilitySchema>;

export const thirdPartyModuleProvidesSchema = z
  .object({
    routes: z
      .array(z.string().regex(/^\/[a-z0-9][a-z0-9/_:.-]*$/))
      .max(50)
      .optional(),
    actions: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9_.:-]*$/))
      .max(50)
      .optional(),
    searchRegistrations: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9_.:-]*$/))
      .max(50)
      .optional(),
    jobs: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9_.:-]*$/))
      .max(50)
      .optional(),
    components: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9_.:-]*$/))
      .max(50)
      .optional(),
    adminPages: z
      .array(z.string().regex(/^\/[a-z0-9][a-z0-9/_:.-]*$/))
      .max(50)
      .optional(),
    widgets: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9_.:-]*$/))
      .max(50)
      .optional(),
    providers: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9_.:-]*$/))
      .max(50)
      .optional(),
    subscribers: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9_.:-]*$/))
      .max(50)
      .optional(),
    permissions: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  })
  .strict();
export type ThirdPartyModuleProvides = z.infer<typeof thirdPartyModuleProvidesSchema>;

export const thirdPartyModuleManifestSchema = z
  .object({
    key: z
      .string()
      .min(2)
      .max(64)
      .regex(/^[a-z0-9][a-z0-9_-]*$/),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    requires: z.array(moduleRequirementSchema).max(30),
    provides: thirdPartyModuleProvidesSchema,
    configSchema: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type ThirdPartyModuleManifest = z.infer<typeof thirdPartyModuleManifestSchema>;

export const thirdPartyModuleRegistrationRequestSchema = z
  .object({
    extensionKey: z
      .string()
      .min(2)
      .max(64)
      .regex(/^[a-z0-9][a-z0-9_-]*$/),
    manifest: thirdPartyModuleManifestSchema,
  })
  .strict();
export type ThirdPartyModuleRegistrationRequest = z.infer<
  typeof thirdPartyModuleRegistrationRequestSchema
>;

export const thirdPartyModuleIssueSchema = z
  .object({
    code: z.string().min(1),
    kind: thirdPartyCapabilityKindSchema.nullable(),
    key: z.string().nullable(),
    field: z.string().nullable(),
    message: z.string().min(1).max(500),
  })
  .strict();
export type ThirdPartyModuleIssue = z.infer<typeof thirdPartyModuleIssueSchema>;

export const thirdPartyModuleValidationResponseSchema = z
  .object({
    valid: z.boolean(),
    extensionKey: z.string().min(1),
    issues: z.array(thirdPartyModuleIssueSchema),
    capabilities: z.array(thirdPartyCapabilitySchema),
  })
  .strict();
export type ThirdPartyModuleValidationResponse = z.infer<
  typeof thirdPartyModuleValidationResponseSchema
>;

export const thirdPartyModuleResponseSchema = z
  .object({
    module: z
      .object({
        key: z.string().min(1),
        version: z.string().min(1),
        state: z.enum(["inactive", "active", "failed"]),
        generation: z.number().int().positive(),
        requires: z.array(moduleRequirementSchema),
        provides: thirdPartyModuleProvidesSchema,
        capabilities: z.array(thirdPartyCapabilitySchema),
      })
      .strict(),
  })
  .strict();
export type ThirdPartyModuleResponse = z.infer<typeof thirdPartyModuleResponseSchema>;

export const cmsPublicationStateSchema = z.enum(["published", "expired", "removed"]);
export type CmsPublicationState = z.infer<typeof cmsPublicationStateSchema>;

export const cmsPublicationBindingSchema = z
  .object({
    nodeId: z.string().min(1),
    prop: z.string().min(1),
    fieldId: z.string().min(1),
    sourceKey: z.string().min(1),
  })
  .strict();
export type CmsPublicationBinding = z.infer<typeof cmsPublicationBindingSchema>;

export const cmsPublicationSchema = z
  .object({
    id: z.string().min(1),
    collectionKey: z.string().min(1),
    entryId: z.string().min(1),
    revisionId: z.string().min(1),
    locale: localeTagSchema,
    templatePageKey: z.string().min(1),
    pageKey: z.string().min(1),
    slug: z.string().min(1),
    path: z.string().min(1),
    state: cmsPublicationStateSchema,
    expiresAt: z.number().int().nonnegative().nullable(),
    publishedAt: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CmsPublication = z.infer<typeof cmsPublicationSchema>;

export const cmsEntryPublishRequestSchema = z
  .object({
    pageKey: sitePageKeySchema,
    locale: localeTagSchema.optional(),
    revisionId: z.string().min(1).optional(),
    slugFieldId: z.string().min(1).optional(),
    expiresAt: z.number().int().positive().optional(),
  })
  .strict();
export type CmsEntryPublishRequest = z.infer<typeof cmsEntryPublishRequestSchema>;

export const cmsEntryPublishResponseSchema = z
  .object({
    publication: cmsPublicationSchema,
    bindings: z.array(cmsPublicationBindingSchema),
    releaseId: z.string().min(1),
    generation: z.number().int().positive(),
    scheduleId: z.string().min(1).nullable(),
  })
  .strict();
export type CmsEntryPublishResponse = z.infer<typeof cmsEntryPublishResponseSchema>;

export const cmsEntryUnpublishRequestSchema = z.object({ locale: localeTagSchema }).strict();
export type CmsEntryUnpublishRequest = z.infer<typeof cmsEntryUnpublishRequestSchema>;

export const cmsEntryUnpublishResponseSchema = z
  .object({
    publication: cmsPublicationSchema,
    bindingsRemoved: z.number().int().nonnegative(),
    releaseId: z.string().min(1),
    generation: z.number().int().positive(),
  })
  .strict();
export type CmsEntryUnpublishResponse = z.infer<typeof cmsEntryUnpublishResponseSchema>;

export const cmsPublicationListResponseSchema = z
  .object({ publications: z.array(cmsPublicationSchema) })
  .strict();
export type CmsPublicationListResponse = z.infer<typeof cmsPublicationListResponseSchema>;

export const crmChannelKindSchema = z.enum(["email", "phone", "subject"]);
export type CrmChannelKind = z.infer<typeof crmChannelKindSchema>;

export const crmContactStateSchema = z.enum(["active", "candidate", "merged"]);
export type CrmContactState = z.infer<typeof crmContactStateSchema>;

export const crmChannelSchema = z
  .object({
    id: z.string().min(1),
    contactId: z.string().min(1),
    kind: crmChannelKindSchema,
    normalized: z.string().min(1),
    verifiedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type CrmChannel = z.infer<typeof crmChannelSchema>;

export const crmChannelInputSchema = z
  .object({
    kind: crmChannelKindSchema,
    value: z.string().trim().min(1).max(300),
    verified: z.boolean().optional(),
  })
  .strict();
export type CrmChannelInput = z.infer<typeof crmChannelInputSchema>;

export const crmTagSchema = z
  .object({
    id: z.string().min(1),
    contactId: z.string().min(1),
    label: z.string().min(1).max(40),
    normalized: z.string().min(1).max(40),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type CrmTag = z.infer<typeof crmTagSchema>;

export const crmContactSchema = z
  .object({
    id: z.string().min(1),
    display: z.string().min(1).max(200),
    ownerUserId: z.string().min(1).nullable(),
    state: crmContactStateSchema,
    mergedIntoId: z.string().min(1).nullable(),
    fields: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CrmContact = z.infer<typeof crmContactSchema>;

export const crmStageSchema = z
  .object({
    id: z.string().min(1),
    pipeline: z.string().min(1),
    label: z.string().min(1),
    position: z.number().int().positive(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CrmStage = z.infer<typeof crmStageSchema>;

export const crmLeadSchema = z
  .object({
    id: z.string().min(1),
    contactId: z.string().min(1),
    stageId: z.string().min(1),
    source: z.string().min(1).max(120),
    score: z.number().int().nonnegative(),
    assignedUserId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CrmLead = z.infer<typeof crmLeadSchema>;

export const crmActivitySchema = z
  .object({
    id: z.string().min(1),
    contactId: z.string().min(1),
    sourceKey: z.string().min(1),
    kind: z.string().min(1),
    at: z.number().int().nonnegative(),
    summary: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type CrmActivity = z.infer<typeof crmActivitySchema>;

export const crmNoteSchema = z
  .object({
    id: z.string().min(1),
    contactId: z.string().min(1),
    authorUserId: z.string().min(1),
    visibility: z.enum(["team", "private"]),
    body: z.string().min(1),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CrmNote = z.infer<typeof crmNoteSchema>;

export const crmReviewSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(["duplicate_candidate", "ambiguous_channel"]),
    status: z.enum(["open", "resolved", "dismissed"]),
    candidateContactIds: z.array(z.string().min(1)),
    newContactId: z.string().min(1).nullable(),
    sourceKey: z.string().min(1).nullable(),
    detail: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    resolvedAt: z.number().int().nonnegative().nullable(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CrmReview = z.infer<typeof crmReviewSchema>;

export const crmMergeSchema = z
  .object({
    id: z.string().min(1),
    canonicalContactId: z.string().min(1),
    sourceContactId: z.string().min(1),
    choices: z.record(z.string(), z.unknown()),
    mapping: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
    reversedAt: z.number().int().nonnegative().nullable(),
    revision: z.number().int().positive(),
  })
  .strict();

export const crmContactCreateRequestSchema = z
  .object({
    display: z.string().trim().min(1).max(200),
    ownerUserId: z.string().min(1).nullable().optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
    channels: z.array(crmChannelInputSchema).max(20).optional(),
    source: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type CrmContactCreateRequest = z.infer<typeof crmContactCreateRequestSchema>;

export const crmContactResponseSchema = z
  .object({
    contact: crmContactSchema,
    channels: z.array(crmChannelSchema),
    leads: z.array(crmLeadSchema),
  })
  .strict();
export type CrmContactResponse = z.infer<typeof crmContactResponseSchema>;

export const crmContactDetailResponseSchema = z
  .object({
    contact: crmContactSchema,
    channels: z.array(crmChannelSchema),
    tags: z.array(crmTagSchema),
    leads: z.array(crmLeadSchema),
    activities: z.array(crmActivitySchema),
    notes: z.array(crmNoteSchema),
  })
  .strict();
export type CrmContactDetailResponse = z.infer<typeof crmContactDetailResponseSchema>;

export const crmContactListResponseSchema = z
  .object({
    contacts: z.array(
      z
        .object({
          contact: crmContactSchema,
          channels: z.array(crmChannelSchema),
          tags: z.array(crmTagSchema),
        })
        .strict(),
    ),
  })
  .strict();
export type CrmContactListResponse = z.infer<typeof crmContactListResponseSchema>;

export const crmIntakeRequestSchema = z
  .object({
    display: z.string().trim().min(1).max(200).optional(),
    verifiedSubject: z.string().trim().min(1).max(200).optional(),
    channels: z.array(crmChannelInputSchema).max(20).optional(),
    source: z.string().trim().min(1).max(80).optional(),
    activity: z
      .object({
        sourceKey: z.string().trim().min(1).max(200),
        kind: z.string().trim().min(1).max(80).optional(),
        at: z.number().int().nonnegative().optional(),
        summary: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.display === undefined &&
      value.verifiedSubject === undefined &&
      (value.channels === undefined || value.channels.length === 0)
    ) {
      context.addIssue({
        code: "custom",
        path: ["channels"],
        message: "Provide display, verifiedSubject or channels.",
      });
    }
  });
export type CrmIntakeRequest = z.infer<typeof crmIntakeRequestSchema>;

export const crmIntakeResponseSchema = z
  .object({
    resolution: z.enum(["verified", "created", "candidate", "replayed"]),
    replayed: z.boolean(),
    contact: crmContactSchema,
    channels: z.array(crmChannelSchema),
    activity: crmActivitySchema,
    leads: z.array(crmLeadSchema),
    reviewId: z.string().min(1).nullable(),
    candidateCount: z.number().int().nonnegative(),
  })
  .strict();
export type CrmIntakeResponse = z.infer<typeof crmIntakeResponseSchema>;

export const crmPublicChannelInputSchema = z
  .object({
    kind: z.enum(["email", "phone"]),
    value: z.string().trim().min(1).max(300),
  })
  .strict();
export type CrmPublicChannelInput = z.infer<typeof crmPublicChannelInputSchema>;

export const crmPublicEnquiryRequestSchema = z
  .object({
    display: z.string().trim().min(1).max(200).optional(),
    channels: z.array(crmPublicChannelInputSchema).max(20).optional(),
    source: z.string().trim().min(1).max(80).optional(),
    activity: z
      .object({
        sourceKey: z.string().trim().min(1).max(200),
        kind: z.string().trim().min(1).max(80).optional(),
        summary: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.display === undefined &&
      (value.channels === undefined || value.channels.length === 0)
    ) {
      context.addIssue({
        code: "custom",
        path: ["channels"],
        message: "Provide display or channels.",
      });
    }
  });
export type CrmPublicEnquiryRequest = z.infer<typeof crmPublicEnquiryRequestSchema>;

export const crmPublicEnquiryResponseSchema = z
  .object({
    status: z.enum(["recorded", "candidate"]),
    replayed: z.boolean(),
    reviewQueued: z.boolean(),
  })
  .strict();
export type CrmPublicEnquiryResponse = z.infer<typeof crmPublicEnquiryResponseSchema>;

export const crmNoteCreateRequestSchema = z
  .object({
    body: z.string().trim().min(1).max(5000),
    visibility: z.enum(["team", "private"]),
  })
  .strict();
export type CrmNoteCreateRequest = z.infer<typeof crmNoteCreateRequestSchema>;

export const crmNoteResponseSchema = z.object({ note: crmNoteSchema }).strict();
export type CrmNoteResponse = z.infer<typeof crmNoteResponseSchema>;

export const crmReviewResolveRequestSchema = z
  .object({ status: z.enum(["resolved", "dismissed"]) })
  .strict();
export const crmReviewResponseSchema = z.object({ review: crmReviewSchema }).strict();
export const crmReviewListResponseSchema = z.object({ reviews: z.array(crmReviewSchema) }).strict();

export const crmMergeRequestSchema = z
  .object({
    sourceId: z.string().min(1),
    sourceVersion: z.number().int().positive(),
    choices: z.record(z.string(), z.unknown()),
  })
  .strict();
export type CrmMergeRequest = z.infer<typeof crmMergeRequestSchema>;

export const crmMergeResponseSchema = z
  .object({
    mergeId: z.string().min(1),
    canonicalId: z.string().min(1),
    sourceId: z.string().min(1),
    canonical: crmContactSchema,
    source: crmContactSchema,
    moved: z
      .object({
        channels: z.number().int().nonnegative(),
        activities: z.number().int().nonnegative(),
        leads: z.number().int().nonnegative(),
        notes: z.number().int().nonnegative(),
      })
      .strict(),
    consentAdjusted: z.number().int().nonnegative(),
    mapping: z.record(z.string(), z.unknown()),
  })
  .strict();
export type CrmMergeResponse = z.infer<typeof crmMergeResponseSchema>;

export const crmMergeReverseResponseSchema = z
  .object({
    mergeId: z.string().min(1),
    canonical: crmContactSchema,
    source: crmContactSchema,
    restored: z
      .object({
        channels: z.number().int().nonnegative(),
        activities: z.number().int().nonnegative(),
        leads: z.number().int().nonnegative(),
        notes: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export const crmPipelineResponseSchema = z
  .object({
    stages: z.array(
      z
        .object({
          stage: crmStageSchema,
          leads: z.array(crmLeadSchema),
        })
        .strict(),
    ),
  })
  .strict();

export const shortLinkStatusSchema = z.enum(["active", "disabled", "expired"]);
export type ShortLinkStatus = z.infer<typeof shortLinkStatusSchema>;

export const shortLinkSchema = z
  .object({
    id: z.string().min(1),
    slug: z.string().min(1),
    domain: z.string().min(1).max(253).nullable(),
    target: z.string().min(1),
    utm: z.record(z.string(), z.string()),
    expiresAt: z.number().int().positive().nullable(),
    enabled: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type ShortLink = z.infer<typeof shortLinkSchema>;

export const shortLinkQrSchema = z
  .object({
    id: z.string().min(1),
    linkId: z.string().min(1),
    format: z.enum(["svg"]),
    version: z.number().int().positive(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type ShortLinkQr = z.infer<typeof shortLinkQrSchema>;

export const shortLinkTouchSchema = z
  .object({
    id: z.string().min(1),
    linkId: z.string().min(1),
    visitKey: z.string().min(1),
    occurredAt: z.number().int().nonnegative(),
    sourceKey: z.string().min(1),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type ShortLinkTouch = z.infer<typeof shortLinkTouchSchema>;

export const shortLinkCreateRequestSchema = z
  .object({
    slug: z.string().trim().min(1).max(64),
    domain: z.string().trim().min(1).max(253).nullable().optional(),
    target: z.string().trim().min(1).max(300),
    utm: z.record(z.string(), z.string()).optional(),
    utmPresetId: z.string().min(1).max(120).optional(),
    expiresAt: z.number().int().positive().nullable().optional(),
  })
  .strict();
export type ShortLinkCreateRequest = z.infer<typeof shortLinkCreateRequestSchema>;

export const shortLinkCreateResponseSchema = z
  .object({
    linkId: z.string().min(1),
    url: z.string().min(1),
    link: shortLinkSchema,
    qr: shortLinkQrSchema,
  })
  .strict();
export type ShortLinkCreateResponse = z.infer<typeof shortLinkCreateResponseSchema>;

export const shortLinkUpdateRequestSchema = z
  .object({
    domain: z.string().trim().min(1).max(253).nullable().optional(),
    target: z.string().trim().min(1).max(300).optional(),
    utm: z.record(z.string(), z.string()).optional(),
    utmPresetId: z.string().min(1).max(120).optional(),
    expiresAt: z.number().int().positive().nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update.",
  });
export type ShortLinkUpdateRequest = z.infer<typeof shortLinkUpdateRequestSchema>;

export const shortLinkViewSchema = z
  .object({
    link: shortLinkSchema,
    qr: shortLinkQrSchema,
    url: z.string().min(1),
    path: z.string().min(1),
    destination: z.string().min(1),
    finalUrl: z.string().min(1),
    status: shortLinkStatusSchema,
    plainText: z.string().min(1),
    printWarning: z.string().nullable(),
    touchCount: z.number().int().nonnegative(),
  })
  .strict();
export type ShortLinkView = z.infer<typeof shortLinkViewSchema>;

export const shortLinkListResponseSchema = z
  .object({ links: z.array(shortLinkViewSchema) })
  .strict();
export type ShortLinkListResponse = z.infer<typeof shortLinkListResponseSchema>;

export const shortLinkResponseSchema = z.object({ link: shortLinkViewSchema }).strict();
export type ShortLinkResponse = z.infer<typeof shortLinkResponseSchema>;

export const shortLinkUpdateResponseSchema = z
  .object({
    link: shortLinkViewSchema,
    changed: z.array(z.string().min(1)),
    warning: z.string().min(1).nullable(),
  })
  .strict();
export type ShortLinkUpdateResponse = z.infer<typeof shortLinkUpdateResponseSchema>;

export const shortLinkQrResponseSchema = z
  .object({
    qr: shortLinkQrSchema,
    payload: z.string().min(1),
    svg: z.string().min(1),
  })
  .strict();
export type ShortLinkQrResponse = z.infer<typeof shortLinkQrResponseSchema>;

export const shortLinkScanTestResponseSchema = z
  .object({
    linkId: z.string().min(1),
    status: shortLinkStatusSchema,
    path: z.string().min(1),
    destination: z.string().min(1),
    qrPayload: z.string().min(1),
    redirectable: z.boolean(),
    message: z.string().min(1),
  })
  .strict();
export type ShortLinkScanTestResponse = z.infer<typeof shortLinkScanTestResponseSchema>;

export const shortLinkQrExportFormatSchema = z.enum(["svg", "png"]);
export type ShortLinkQrExportFormat = z.infer<typeof shortLinkQrExportFormatSchema>;

export const shortLinkUtmPresetSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    utm: z.record(z.string(), z.string()),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type ShortLinkUtmPreset = z.infer<typeof shortLinkUtmPresetSchema>;

export const shortLinkUtmPresetCreateRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    utm: z.record(z.string(), z.string()),
  })
  .strict();
export type ShortLinkUtmPresetCreateRequest = z.infer<typeof shortLinkUtmPresetCreateRequestSchema>;

export const shortLinkUtmPresetUpdateRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    utm: z.record(z.string(), z.string()).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide a label or campaign parameters to update the preset.",
  });
export type ShortLinkUtmPresetUpdateRequest = z.infer<typeof shortLinkUtmPresetUpdateRequestSchema>;

export const shortLinkUtmPresetResponseSchema = z
  .object({ preset: shortLinkUtmPresetSchema })
  .strict();
export const shortLinkUtmPresetListResponseSchema = z
  .object({ presets: z.array(shortLinkUtmPresetSchema) })
  .strict();
export const shortLinkUtmPresetDeleteResponseSchema = z
  .object({ deleted: z.literal(true) })
  .strict();
export const shortLinkDomainListResponseSchema = z
  .object({ domains: z.array(z.string().min(1)) })
  .strict();

export const backupKindSchema = z.enum(["disaster"]);
export type BackupKind = z.infer<typeof backupKindSchema>;

export const backupStateSchema = z.enum(["preparing", "captured", "verified", "failed"]);
export type BackupState = z.infer<typeof backupStateSchema>;

export const backupSchema = z
  .object({
    id: z.string().min(1),
    snapshotKey: z.string().min(1),
    kind: backupKindSchema,
    destinationRef: z.string().min(1),
    schemaVersion: z.string().min(1),
    cutoffAt: z.number().int().nonnegative(),
    state: backupStateSchema,
    manifestRef: z.string().min(1),
    recoveryKeyRef: z.string().min(1),
    databaseDigest: z.string().min(1).nullable(),
    databaseBytes: z.number().int().nonnegative().nullable(),
    verifiedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Backup = z.infer<typeof backupSchema>;

export const backupObjectSchema = z
  .object({
    id: z.string().min(1),
    backupId: z.string().min(1),
    blobKey: z.string().min(1),
    digest: z.string().min(1),
    size: z.number().int().nonnegative(),
    fileRef: z.string().min(1),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type BackupObject = z.infer<typeof backupObjectSchema>;

export const restoresStateSchema = z.enum(["verifying", "verified", "cutover", "failed"]);
export type RestoresState = z.infer<typeof restoresStateSchema>;

export const restoreSchema = z
  .object({
    id: z.string().min(1),
    backupId: z.string().min(1),
    targetRef: z.string().min(1),
    targetStorageBucket: z.string().min(1),
    state: restoresStateSchema,
    report: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    verifiedAt: z.number().int().nonnegative().nullable(),
    cutoverAt: z.number().int().nonnegative().nullable(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Restore = z.infer<typeof restoreSchema>;

export const backupCreateRequestSchema = z
  .object({
    destinationRef: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/),
    kind: backupKindSchema,
  })
  .strict();
export type BackupCreateRequest = z.infer<typeof backupCreateRequestSchema>;

export const backupCreateResponseSchema = z
  .object({
    backupId: z.string().min(1),
    state: backupStateSchema,
  })
  .strict();
export type BackupCreateResponse = z.infer<typeof backupCreateResponseSchema>;

export const backupDetailResponseSchema = z
  .object({
    backup: backupSchema,
    objects: z.array(backupObjectSchema),
  })
  .strict();
export type BackupDetailResponse = z.infer<typeof backupDetailResponseSchema>;

export const backupListResponseSchema = z
  .object({
    backups: z.array(backupSchema),
    latestVerifiedRestore: restoreSchema.nullable(),
  })
  .strict();
export type BackupListResponse = z.infer<typeof backupListResponseSchema>;

export const restoreCreateRequestSchema = z
  .object({
    targetRef: z
      .string()
      .trim()
      .min(1)
      .max(63)
      .regex(/^[a-z0-9][a-z0-9_-]{0,62}$/),
    targetStorageBucket: z
      .string()
      .trim()
      .min(3)
      .max(63)
      .regex(/^[a-z0-9][a-z0-9.-]{1,62}$/),
  })
  .strict();
export type RestoreCreateRequest = z.infer<typeof restoreCreateRequestSchema>;

export const restoreResponseSchema = z.object({ restore: restoreSchema }).strict();
export type RestoreResponse = z.infer<typeof restoreResponseSchema>;

export const restoreListResponseSchema = z.object({ restores: z.array(restoreSchema) }).strict();

export const backupCopyStateSchema = z.enum(["stored", "verified", "pruned"]);
export type BackupCopyState = z.infer<typeof backupCopyStateSchema>;

export const backupCopySchema = z
  .object({
    id: z.string().min(1),
    backupId: z.string().min(1),
    destinationRef: z.string().min(1),
    storageKey: z.string().min(1),
    keyRef: z.string().min(1),
    nonce: z.string().min(1),
    plaintextDigest: z.string().min(1),
    plaintextBytes: z.number().int().nonnegative(),
    ciphertextDigest: z.string().min(1),
    ciphertextBytes: z.number().int().nonnegative(),
    archiveVersion: z.number().int().positive(),
    state: backupCopyStateSchema,
    verifiedAt: z.number().int().nonnegative().nullable(),
    prunedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type BackupCopy = z.infer<typeof backupCopySchema>;

export const backupCopyResponseSchema = z.object({ copy: backupCopySchema }).strict();
export const backupCopyListResponseSchema = z
  .object({ copies: z.array(backupCopySchema) })
  .strict();
export const backupCopyVerifyResponseSchema = z
  .object({ valid: z.literal(true), copy: backupCopySchema })
  .strict();
export const backupCopyCreateRequestSchema = z.object({}).strict();

export const backupOffsitePolicySchema = z
  .object({
    enabled: z.boolean(),
    intervalMinutes: z.number().int().min(1).max(10080),
    keep: z.number().int().min(1).max(100),
    scheduleId: z.string().min(1).nullable(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const backupOffsitePolicyResponseSchema = z
  .object({ policy: backupOffsitePolicySchema })
  .strict();
export const backupOffsitePolicyUpdateRequestSchema = z
  .object({
    enabled: z.boolean(),
    intervalMinutes: z.number().int().min(1).max(10080).optional(),
    keep: z.number().int().min(1).max(100).optional(),
  })
  .strict();
export type RestoreListResponse = z.infer<typeof restoreListResponseSchema>;

export const restoreCutoverRequestSchema = z
  .object({
    confirmTarget: z.string().min(1).max(80),
    deletionsReconciled: z.boolean(),
    externalEffectsReconciled: z.boolean(),
    permissionsReconciled: z.boolean(),
  })
  .strict();
export type RestoreCutoverRequest = z.infer<typeof restoreCutoverRequestSchema>;

export const crmStageCreateRequestSchema = z
  .object({
    pipeline: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z][a-z0-9_-]*$/)
      .optional(),
    label: z.string().trim().min(1).max(80),
    position: z.number().int().positive().optional(),
  })
  .strict();
export type CrmStageCreateRequest = z.infer<typeof crmStageCreateRequestSchema>;

export const crmStageUpdateRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    position: z.number().int().positive().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide label or position to update the stage.",
  });
export const crmStageResponseSchema = z.object({ stage: crmStageSchema }).strict();
export const crmStageListResponseSchema = z.object({ stages: z.array(crmStageSchema) }).strict();
export const crmStageDeleteResponseSchema = z.object({ deleted: z.literal(true) }).strict();

export const crmLeadStageRequestSchema = z.object({ stageId: z.string().min(1) }).strict();
export const crmLeadAssignRequestSchema = z
  .object({ assignedUserId: z.string().min(1).nullable() })
  .strict();
export const crmLeadResponseSchema = z.object({ lead: crmLeadSchema }).strict();

export const crmScoreRuleMetricSchema = z.enum([
  "activity_count",
  "channel_count",
  "source",
  "activity_kind",
]);
export const crmScoreRuleComparatorSchema = z.enum(["gte", "eq", "contains"]);

export const crmScoreRuleSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    metric: crmScoreRuleMetricSchema,
    comparator: crmScoreRuleComparatorSchema,
    value: z.string().min(1),
    points: z.number().int().nonnegative(),
    enabled: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CrmScoreRule = z.infer<typeof crmScoreRuleSchema>;

export const crmScoreRuleCreateRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    metric: crmScoreRuleMetricSchema,
    comparator: crmScoreRuleComparatorSchema,
    value: z.string().trim().min(1).max(120),
    points: z.number().int().min(0).max(1000),
    enabled: z.boolean().optional(),
  })
  .strict();
export const crmScoreRuleUpdateRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    metric: crmScoreRuleMetricSchema.optional(),
    comparator: crmScoreRuleComparatorSchema.optional(),
    value: z.string().trim().min(1).max(120).optional(),
    points: z.number().int().min(0).max(1000).optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one scoring rule field to update.",
  });

export const crmScoreRuleResponseSchema = z
  .object({
    rule: crmScoreRuleSchema,
    rescoredLeadCount: z.number().int().nonnegative(),
  })
  .strict();
export const crmScoreRuleListResponseSchema = z
  .object({ rules: z.array(crmScoreRuleSchema) })
  .strict();
export const crmScoreRuleDeleteResponseSchema = z
  .object({
    deleted: z.literal(true),
    rescoredLeadCount: z.number().int().nonnegative(),
  })
  .strict();

export const crmSegmentRulesSchema = z
  .object({
    stageId: z.string().min(1).optional(),
    pipeline: z.string().trim().min(1).max(80).optional(),
    minScore: z.number().int().nonnegative().optional(),
    maxScore: z.number().int().nonnegative().optional(),
    source: z.string().trim().min(1).max(120).optional(),
    channelKind: crmChannelKindSchema.optional(),
    activityKind: z.string().trim().min(1).max(80).optional(),
    assignedUserId: z.string().min(1).max(120).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Segment rules need at least one condition.",
  })
  .refine(
    (value) =>
      value.minScore === undefined ||
      value.maxScore === undefined ||
      value.minScore <= value.maxScore,
    { message: "minScore must be less than or equal to maxScore." },
  );
export type CrmSegmentRules = z.infer<typeof crmSegmentRulesSchema>;

export const crmSegmentSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    rules: crmSegmentRulesSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type CrmSegment = z.infer<typeof crmSegmentSchema>;

export const crmSegmentCreateRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    rules: crmSegmentRulesSchema,
  })
  .strict();
export const crmSegmentUpdateRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    rules: crmSegmentRulesSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide label or rules to update the segment.",
  });
export const crmSegmentResponseSchema = z.object({ segment: crmSegmentSchema }).strict();
export const crmSegmentListResponseSchema = z
  .object({
    segments: z.array(
      z
        .object({
          segment: crmSegmentSchema,
          memberCount: z.number().int().nonnegative(),
        })
        .strict(),
    ),
  })
  .strict();
export const crmSegmentMemberSchema = z
  .object({
    contact: crmContactSchema,
    channels: z.array(crmChannelSchema),
    leads: z.array(crmLeadSchema),
  })
  .strict();
export const crmSegmentMembersResponseSchema = z
  .object({
    segment: crmSegmentSchema,
    members: z.array(crmSegmentMemberSchema),
    count: z.number().int().nonnegative(),
  })
  .strict();
export const crmSegmentDeleteResponseSchema = z.object({ deleted: z.literal(true) }).strict();

// M16.C contact tags, custom fields, import/export and bulk changes
const crmIdempotencyKeySchema = z
  .string()
  .trim()
  .min(4)
  .max(120)
  .regex(/^[A-Za-z0-9._:-]+$/);

export const crmTagCreateRequestSchema = z.object({ label: z.string().max(100) }).strict();
export type CrmTagCreateRequest = z.infer<typeof crmTagCreateRequestSchema>;
export const crmTagCreateResponseSchema = z
  .object({ tag: crmTagSchema, created: z.boolean() })
  .strict();
export const crmTagDeleteResponseSchema = z.object({ removed: z.boolean() }).strict();
export const crmTagListResponseSchema = z.object({ tags: z.array(crmTagSchema) }).strict();
export const crmTagSummarySchema = z
  .object({
    label: z.string().min(1).max(40),
    normalized: z.string().min(1).max(40),
    contactCount: z.number().int().nonnegative(),
  })
  .strict();
export type CrmTagSummary = z.infer<typeof crmTagSummarySchema>;
export const crmTagSummaryListResponseSchema = z
  .object({ tags: z.array(crmTagSummarySchema) })
  .strict();

export const crmContactFieldsUpdateRequestSchema = z
  .object({ fields: z.record(z.string(), z.unknown()) })
  .strict();
export type CrmContactFieldsUpdateRequest = z.infer<typeof crmContactFieldsUpdateRequestSchema>;
export const crmContactFieldsUpdateResponseSchema = z
  .object({
    contactId: z.string().min(1),
    changedFieldCount: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export const crmImportChannelSchema = z
  .object({
    kind: crmChannelKindSchema,
    value: z.string().max(400),
    verified: z.boolean().optional(),
  })
  .strict();
export const crmImportRowSchema = z
  .object({
    rowKey: z.string().trim().min(1).max(80).optional(),
    contactId: z.string().trim().min(1).max(120).optional(),
    display: z.string().max(200).optional(),
    channels: z.array(crmImportChannelSchema).max(20).optional(),
    tags: z.array(z.string().max(100)).max(30).optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type CrmImportRow = z.infer<typeof crmImportRowSchema>;

export const crmImportRequestSchema = z
  .object({
    idempotencyKey: crmIdempotencyKeySchema,
    rows: z.array(crmImportRowSchema).min(1).max(200),
  })
  .strict();
export type CrmImportRequest = z.infer<typeof crmImportRequestSchema>;

export const crmImportOutcomeKindSchema = z.enum([
  "created",
  "updated",
  "candidate",
  "skipped",
  "error",
]);
export type CrmImportOutcomeKind = z.infer<typeof crmImportOutcomeKindSchema>;

export const crmImportRowOutcomeSchema = z
  .object({
    rowNumber: z.number().int().positive(),
    rowKey: z.string().min(1),
    outcome: crmImportOutcomeKindSchema,
    reason: z.string().min(1).max(80).nullable(),
    contactId: z.string().min(1).nullable(),
    reviewId: z.string().min(1).nullable(),
    channelsAdded: z.number().int().nonnegative(),
    tagsAdded: z.number().int().nonnegative(),
    fieldsChanged: z.number().int().nonnegative(),
  })
  .strict();
export type CrmImportRowOutcome = z.infer<typeof crmImportRowOutcomeSchema>;

export const crmImportResponseSchema = z
  .object({
    runId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    replayed: z.boolean(),
    totalRows: z.number().int().nonnegative(),
    created: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    candidates: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    errors: z.number().int().nonnegative(),
    rows: z.array(crmImportRowOutcomeSchema),
  })
  .strict();
export type CrmImportResponse = z.infer<typeof crmImportResponseSchema>;

export const crmImportRunSchema = z
  .object({
    runId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    totalRows: z.number().int().nonnegative(),
    created: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    candidates: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    errors: z.number().int().nonnegative(),
    rows: z.array(crmImportRowOutcomeSchema),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const crmImportRunResponseSchema = z.object({ run: crmImportRunSchema }).strict();

export const crmBulkChangesSchema = z
  .object({
    addTags: z.array(z.string().max(100)).max(30).optional(),
    removeTags: z.array(z.string().max(100)).max(30).optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type CrmBulkChanges = z.infer<typeof crmBulkChangesSchema>;

export const crmBulkTargetIdsSchema = z
  .array(z.string().trim().min(1).max(120))
  .min(1)
  .max(200)
  .refine((ids) => new Set(ids).size === ids.length, {
    message: "Target ids must be unique.",
  });

export const crmBulkPreviewRequestSchema = z
  .object({ targetIds: crmBulkTargetIdsSchema, changes: crmBulkChangesSchema })
  .strict();
export type CrmBulkPreviewRequest = z.infer<typeof crmBulkPreviewRequestSchema>;

export const crmBulkPreviewOutcomeSchema = z
  .object({
    targetId: z.string().min(1),
    outcome: z.enum(["would_update", "would_skip"]),
    reason: z.string().min(1).max(80).nullable(),
    tagsAdded: z.number().int().nonnegative(),
    tagsRemoved: z.number().int().nonnegative(),
    fieldsChanged: z.number().int().nonnegative(),
  })
  .strict();
export const crmBulkPreviewResponseSchema = z
  .object({
    wouldUpdate: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    outcomes: z.array(crmBulkPreviewOutcomeSchema),
  })
  .strict();
export type CrmBulkPreviewResponse = z.infer<typeof crmBulkPreviewResponseSchema>;

export const crmBulkApplyRequestSchema = z
  .object({
    idempotencyKey: crmIdempotencyKeySchema,
    targetIds: crmBulkTargetIdsSchema,
    changes: crmBulkChangesSchema,
  })
  .strict();
export type CrmBulkApplyRequest = z.infer<typeof crmBulkApplyRequestSchema>;

export const crmBulkOutcomeSchema = z
  .object({
    targetId: z.string().min(1),
    outcome: z.enum(["updated", "skipped"]),
    reason: z.string().min(1).max(80).nullable(),
    contactId: z.string().min(1).nullable(),
    revision: z.number().int().positive().nullable(),
    tagsAdded: z.number().int().nonnegative(),
    tagsRemoved: z.number().int().nonnegative(),
    fieldsChanged: z.number().int().nonnegative(),
  })
  .strict();
export type CrmBulkOutcome = z.infer<typeof crmBulkOutcomeSchema>;

export const crmBulkApplyResponseSchema = z
  .object({
    runId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    replayed: z.boolean(),
    updated: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    tagsAdded: z.number().int().nonnegative(),
    tagsRemoved: z.number().int().nonnegative(),
    fieldsChanged: z.number().int().nonnegative(),
    outcomes: z.array(crmBulkOutcomeSchema),
  })
  .strict();
export type CrmBulkApplyResponse = z.infer<typeof crmBulkApplyResponseSchema>;

export const crmExportRowSchema = z
  .object({
    contactId: z.string().min(1),
    display: z.string(),
    state: crmContactStateSchema,
    ownerUserId: z.string().min(1).nullable(),
    tags: z.array(z.string().min(1)),
    channels: z.array(
      z
        .object({
          kind: crmChannelKindSchema,
          value: z.string().min(1),
          verified: z.boolean(),
        })
        .strict(),
    ),
    fields: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const crmExportResponseSchema = z
  .object({
    format: z.literal("crm.contacts"),
    version: z.literal(1),
    generatedAt: z.number().int().nonnegative(),
    scope: z.enum(["installation", "assigned"]),
    rowCount: z.number().int().nonnegative(),
    maskedFields: z.array(z.string()),
    rows: z.array(crmExportRowSchema),
  })
  .strict();
export type CrmExportResponse = z.infer<typeof crmExportResponseSchema>;

// M51.C field masks and scoped service identities
export const fieldMaskModeSchema = z.enum(["omit", "redact"]);
export type FieldMaskMode = z.infer<typeof fieldMaskModeSchema>;

export const fieldMaskSchema = z
  .object({
    resourceType: z.string().min(1).max(40),
    fieldKey: z.string().min(1).max(80),
    requiredAbility: z.string().min(1).max(80),
    mode: fieldMaskModeSchema,
    masked: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type FieldMask = z.infer<typeof fieldMaskSchema>;

export const fieldMaskListResponseSchema = z.object({ masks: z.array(fieldMaskSchema) }).strict();
export type FieldMaskListResponse = z.infer<typeof fieldMaskListResponseSchema>;

export const fieldMaskUpsertRequestSchema = z
  .object({
    masked: z.boolean(),
    requiredAbility: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z][a-z0-9_.-]*$/)
      .optional(),
    mode: fieldMaskModeSchema.optional(),
  })
  .strict()
  .refine((value) => (value.masked ? typeof value.requiredAbility === "string" : true), {
    message: "requiredAbility is required when masked is true.",
  });
export type FieldMaskUpsertRequest = z.infer<typeof fieldMaskUpsertRequestSchema>;

export const fieldMaskResponseSchema = z.object({ mask: fieldMaskSchema }).strict();
export type FieldMaskResponse = z.infer<typeof fieldMaskResponseSchema>;

export const serviceIdentityCreateRequestSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    abilities: z.array(z.string().min(1).max(80)).min(1).max(50),
    scopeKey: z.string().trim().min(1).max(120),
    expiresAt: z.number().int().positive().nullable().optional(),
  })
  .strict();
export type ServiceIdentityCreateRequest = z.infer<typeof serviceIdentityCreateRequestSchema>;

export const serviceIdentitySummarySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    keyPrefix: z.string().min(1),
    abilities: z.array(z.string().min(1)),
    scopeKey: z.string().min(1),
    state: z.enum(["active", "revoked"]),
    expiresAt: z.number().int().positive().nullable(),
    createdAt: z.number().int().nonnegative(),
    rotatedAt: z.number().int().nonnegative().nullable(),
    revokedAt: z.number().int().nonnegative().nullable(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type ServiceIdentitySummary = z.infer<typeof serviceIdentitySummarySchema>;

export const serviceIdentityListResponseSchema = z
  .object({ identities: z.array(serviceIdentitySummarySchema) })
  .strict();
export type ServiceIdentityListResponse = z.infer<typeof serviceIdentityListResponseSchema>;

export const serviceIdentityResponseSchema = z
  .object({
    identity: serviceIdentitySummarySchema,
    token: z.string().min(20).max(300).optional(),
  })
  .strict();
export type ServiceIdentityResponse = z.infer<typeof serviceIdentityResponseSchema>;

export const serviceIdentityWhoamiResponseSchema = z
  .object({
    identity: serviceIdentitySummarySchema,
    policyRevision: z.number().int().nonnegative(),
  })
  .strict();
export type ServiceIdentityWhoamiResponse = z.infer<typeof serviceIdentityWhoamiResponseSchema>;

export const serviceCheckResponseSchema = z
  .object({
    allowed: z.boolean(),
    reason: z.string().min(1),
    policyRevision: z.number().int().nonnegative(),
  })
  .strict();
export type ServiceCheckResponse = z.infer<typeof serviceCheckResponseSchema>;

// M52.B verified privacy requests, scoped exports and private expiring links
export const privacyRequestKindSchema = z.enum(["export", "erasure"]);
export type PrivacyRequestKind = z.infer<typeof privacyRequestKindSchema>;

export const privacyRequestCreateRequestSchema = z
  .object({
    kind: privacyRequestKindSchema,
    scopeKey: z.string().trim().min(1).max(120).optional(),
    expiresInMs: z.number().int().min(10).max(86_400_000).optional(),
  })
  .strict();
export type PrivacyRequestCreateRequest = z.infer<typeof privacyRequestCreateRequestSchema>;

export const privacyRequestSchema = z
  .object({
    id: z.string().min(1),
    subject: z.string().min(1),
    kind: privacyRequestKindSchema,
    state: z.string().min(1),
    due: z.number().int().nonnegative(),
    holdReason: z.string().min(1).nullable(),
    verifiedVia: z.string().min(1),
    verifiedAt: z.number().int().nonnegative().nullable(),
    requestedAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type PrivacyRequest = z.infer<typeof privacyRequestSchema>;

export const privacyExportContributorSchema = z
  .object({
    key: z.string().min(1),
    count: z.number().int().nonnegative(),
  })
  .strict();

export const privacyExportSummarySchema = z
  .object({
    id: z.string().min(1),
    requestId: z.string().min(1),
    scopeKey: z.string().min(1),
    contributors: z.array(privacyExportContributorSchema),
    digest: z.string().min(1),
    expiresAt: z.number().int().nonnegative(),
    url: z.string().min(1),
  })
  .strict();
export type PrivacyExportSummary = z.infer<typeof privacyExportSummarySchema>;

export const privacyRequestResponseSchema = z
  .object({
    request: privacyRequestSchema,
    export: privacyExportSummarySchema.optional(),
  })
  .strict();
export type PrivacyRequestResponse = z.infer<typeof privacyRequestResponseSchema>;

export const privacyRequestListResponseSchema = z
  .object({ requests: z.array(privacyRequestSchema) })
  .strict();
export type PrivacyRequestListResponse = z.infer<typeof privacyRequestListResponseSchema>;

export const privacyExportDocumentSchema = z
  .object({
    exportVersion: z.literal(1),
    requestId: z.string().min(1),
    subject: z.string().min(1),
    scopeKey: z.string().min(1),
    compiledAt: z.number().int().nonnegative(),
    policyRevision: z.number().int().nonnegative(),
    contributors: z.array(privacyExportContributorSchema),
    data: z.record(z.string(), z.unknown()),
    maskedFields: z.array(z.string()),
  })
  .strict();
export type PrivacyExportDocument = z.infer<typeof privacyExportDocumentSchema>;

export const privacyErasureActionResultSchema = z
  .object({
    dataClass: z.string().min(1),
    action: z.enum(["erased", "anonymized", "retained", "replayed"]),
    affected: z.number().int().nonnegative(),
    holdReason: z.string().min(1).nullable(),
  })
  .strict();

export const privacyRequestProcessResponseSchema = z
  .object({
    request: privacyRequestSchema,
    results: z.array(privacyErasureActionResultSchema),
    partial: z.boolean(),
  })
  .strict();
export type PrivacyRequestProcessResponse = z.infer<typeof privacyRequestProcessResponseSchema>;

export const privacyHoldCreateRequestSchema = z
  .object({
    subject: z.string().trim().min(1).max(200),
    dataClass: z
      .string()
      .trim()
      .min(2)
      .max(40)
      .regex(/^[a-z][a-z0-9_]*$/),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export type PrivacyHoldCreateRequest = z.infer<typeof privacyHoldCreateRequestSchema>;

export const privacyHoldSchema = z
  .object({
    id: z.string().min(1),
    subject: z.string().min(1),
    dataClass: z.string().min(1),
    reason: z.string().min(1),
    state: z.enum(["active", "released"]),
    createdByUserId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    releasedByUserId: z.string().min(1).nullable(),
    releasedAt: z.number().int().nonnegative().nullable(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type PrivacyHold = z.infer<typeof privacyHoldSchema>;

export const privacyHoldResponseSchema = z.object({ hold: privacyHoldSchema }).strict();
export type PrivacyHoldResponse = z.infer<typeof privacyHoldResponseSchema>;

export const privacyHoldListResponseSchema = z
  .object({ holds: z.array(privacyHoldSchema) })
  .strict();
export type PrivacyHoldListResponse = z.infer<typeof privacyHoldListResponseSchema>;

export const privacyHoldReleaseRequestSchema = z
  .object({ reason: z.string().trim().min(1).max(300).optional() })
  .strict();
export type PrivacyHoldReleaseRequest = z.infer<typeof privacyHoldReleaseRequestSchema>;

export const privacyRetentionRuleSchema = z
  .object({
    dataClass: z.string().min(1),
    retentionDays: z.number().int().min(0).max(3650),
    action: z.enum(["delete", "anonymize"]),
    enabled: z.boolean(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type PrivacyRetentionRule = z.infer<typeof privacyRetentionRuleSchema>;

export const privacyRetentionRuleListResponseSchema = z
  .object({ rules: z.array(privacyRetentionRuleSchema) })
  .strict();

export const privacyRetentionRuleResponseSchema = z
  .object({ rule: privacyRetentionRuleSchema })
  .strict();

export const privacyRetentionRuleUpsertRequestSchema = z
  .object({
    retentionDays: z.number().int().min(0).max(3650),
    action: z.enum(["delete", "anonymize"]),
    enabled: z.boolean().optional(),
  })
  .strict();
export type PrivacyRetentionRuleUpsertRequest = z.infer<
  typeof privacyRetentionRuleUpsertRequestSchema
>;

export const privacyRetentionRunResponseSchema = z
  .object({
    at: z.number().int().nonnegative(),
    totalAffected: z.number().int().nonnegative(),
    rules: z.array(
      z
        .object({
          dataClass: z.string().min(1),
          action: z.enum(["delete", "anonymize"]),
          affected: z.number().int().nonnegative(),
          skippedHeld: z.number().int().nonnegative(),
        })
        .strict(),
    ),
  })
  .strict();
export type PrivacyRetentionRunResponse = z.infer<typeof privacyRetentionRunResponseSchema>;

// M45.B portable website/component bundles
export const formFieldTypeSchema = z.enum([
  "short_text",
  "long_text",
  "email",
  "phone",
  "select",
  "checkbox",
]);
export type FormFieldType = z.infer<typeof formFieldTypeSchema>;

export const formOptionSchema = z
  .object({
    value: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(160),
  })
  .strict();
export type FormOption = z.infer<typeof formOptionSchema>;

export const formFieldSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9_.-]*$/),
    key: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9_.-]*$/),
    label: z.string().trim().min(1).max(160),
    type: formFieldTypeSchema,
    required: z.boolean().optional(),
    options: z.array(formOptionSchema).max(50).optional(),
    placeholder: z.string().trim().max(120).optional(),
    helpText: z.string().trim().max(300).optional(),
    stepId: z.string().trim().min(1).max(80),
  })
  .strict();
export type FormField = z.infer<typeof formFieldSchema>;

export const formStepSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9_.-]*$/),
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(500).optional(),
  })
  .strict();
export type FormStep = z.infer<typeof formStepSchema>;

export const formConditionSchema = z
  .object({
    fieldId: z.string().trim().min(1).max(80),
    operator: z.enum(["equals", "not_equals", "is_answered", "not_answered", "includes"]),
    value: z.string().max(500).optional(),
  })
  .strict();
export type FormCondition = z.infer<typeof formConditionSchema>;

export const formActionKindSchema = z.enum(["contact_intake", "consent_record", "notification"]);
export type FormActionKind = z.infer<typeof formActionKindSchema>;

export const formActionSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9_.-]*$/),
    kind: formActionKindSchema,
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type FormAction = z.infer<typeof formActionSchema>;

export const formKeySchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[a-z][a-z0-9_-]*$/);

export const formDefinitionSchema = z
  .object({
    fields: z.array(formFieldSchema).min(1).max(100),
    steps: z.array(formStepSchema).min(1).max(20),
    conditions: z.record(z.string(), formConditionSchema).optional(),
    actions: z.array(formActionSchema).max(20).optional(),
  })
  .strict();
export type FormDefinitionInput = z.infer<typeof formDefinitionSchema>;

export const formCreateRequestSchema = z
  .object({
    key: formKeySchema,
    fields: z.array(formFieldSchema).min(1).max(100),
    steps: z.array(formStepSchema).min(1).max(20),
    conditions: z.record(z.string(), formConditionSchema).optional(),
    actions: z.array(formActionSchema).max(20).optional(),
  })
  .strict();
export type FormCreateRequest = z.infer<typeof formCreateRequestSchema>;

export const formVersionCreateRequestSchema = z
  .object({
    fields: z.array(formFieldSchema).min(1).max(100),
    steps: z.array(formStepSchema).min(1).max(20),
    conditions: z.record(z.string(), formConditionSchema).optional(),
    actions: z.array(formActionSchema).max(20).optional(),
  })
  .strict();
export type FormVersionCreateRequest = z.infer<typeof formVersionCreateRequestSchema>;

export const formSchema = z
  .object({
    id: z.string().min(1),
    key: formKeySchema,
    liveVersionId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Form = z.infer<typeof formSchema>;

export const formVersionSchema = z
  .object({
    id: z.string().min(1),
    formId: z.string().min(1),
    number: z.number().int().positive(),
    fields: z.array(formFieldSchema),
    steps: z.array(formStepSchema),
    conditions: z.record(z.string(), formConditionSchema),
    actions: z.array(formActionSchema),
    createdAt: z.number().int().nonnegative(),
    publishedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type FormVersion = z.infer<typeof formVersionSchema>;

export const formResponseSchema = z.object({ form: formSchema }).strict();
export const formListResponseSchema = z.object({ forms: z.array(formSchema) }).strict();
export const formDetailResponseSchema = z
  .object({ form: formSchema, versions: z.array(formVersionSchema) })
  .strict();
export const formCreateResponseSchema = z
  .object({ form: formSchema, version: formVersionSchema })
  .strict();
export const formVersionResponseSchema = z.object({ version: formVersionSchema }).strict();
export const formPublishResponseSchema = z
  .object({ form: formSchema, version: formVersionSchema })
  .strict();

export const interactiveInstrumentKindSchema = z.enum([
  "screening",
  "calculator",
  "quiz",
  "survey",
  "eligibility",
]);
export type InteractiveInstrumentKind = z.infer<typeof interactiveInstrumentKindSchema>;
export const interactiveUnitSchema = z.enum([
  "scalar",
  "score",
  "currency_minor",
  "duration_min",
  "length_cm",
  "weight_kg",
]);
export type InteractiveUnit = z.infer<typeof interactiveUnitSchema>;
export const interactiveRoundingSchema = z.enum(["half_up", "half_even", "down"]);
export type InteractiveRoundingMode = z.infer<typeof interactiveRoundingSchema>;
export type InteractiveExpression =
  | { op: "input"; key: string }
  | { op: "const"; value: number; unit?: InteractiveUnit }
  | { op: "add" | "sub" | "mul" | "div"; left: InteractiveExpression; right: InteractiveExpression }
  | { op: "sum" | "mean"; inputs: string[] }
  | { op: "neg"; value: InteractiveExpression }
  | { op: "clamp"; value: InteractiveExpression; min: number; max: number };
export const interactiveExpressionSchema: z.ZodType<InteractiveExpression> = z.lazy(() =>
  z.union([
    z.object({ op: z.literal("input"), key: z.string().min(1).max(80) }).strict(),
    z
      .object({
        op: z.literal("const"),
        value: z.number().finite(),
        unit: interactiveUnitSchema.optional(),
      })
      .strict(),
    z
      .object({
        op: z.enum(["add", "sub", "mul", "div"]),
        left: interactiveExpressionSchema,
        right: interactiveExpressionSchema,
      })
      .strict(),
    z
      .object({
        op: z.enum(["sum", "mean"]),
        inputs: z.array(z.string().min(1).max(80)).min(1).max(50),
      })
      .strict(),
    z.object({ op: z.literal("neg"), value: interactiveExpressionSchema }).strict(),
    z
      .object({
        op: z.literal("clamp"),
        value: interactiveExpressionSchema,
        min: z.number().finite(),
        max: z.number().finite(),
      })
      .strict(),
  ]),
);
export const interactiveInputSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9_.-]*$/),
    fieldKey: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9_.-]*$/),
    type: z.enum(["number", "integer", "boolean", "choice"]),
    unit: interactiveUnitSchema,
    required: z.boolean().optional(),
    trueValue: z.number().finite().optional(),
    falseValue: z.number().finite().optional(),
    choiceValues: z.record(z.string(), z.number().finite()).optional(),
  })
  .strict();
export type InteractiveInput = z.infer<typeof interactiveInputSchema>;
export const interactiveReasonDefinitionSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[a-z0-9][a-z0-9_.-]*$/),
    label: z.string().trim().min(1).max(160),
    expression: interactiveExpressionSchema,
    skipWhenUnanswered: z.boolean().optional(),
  })
  .strict();
export const interactiveRulesSchema = z
  .object({
    precision: z.number().int().min(0).max(6),
    rounding: interactiveRoundingSchema,
    scoreUnit: interactiveUnitSchema,
    inputs: z.array(interactiveInputSchema).min(1).max(50),
    score: interactiveExpressionSchema,
    reasons: z.array(interactiveReasonDefinitionSchema).max(20).optional(),
  })
  .strict();
export type InteractiveRules = z.infer<typeof interactiveRulesSchema>;
export const interactiveBandSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[a-z0-9][a-z0-9_.-]*$/),
    label: z.string().trim().min(1).max(160),
    summary: z.string().trim().min(1).max(500),
    min: z.number().finite().nullable().optional(),
    max: z.number().finite().nullable().optional(),
    minInclusive: z.boolean().optional(),
    maxInclusive: z.boolean().optional(),
    nextStep: z.string().trim().min(1).max(300).optional(),
    routeToHuman: z.boolean().optional(),
  })
  .strict();
export const interactiveOutputsSchema = z
  .object({
    bands: z.array(interactiveBandSchema).min(1).max(20),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(10).optional(),
    nextStep: z.string().trim().min(1).max(300).optional(),
    indicative: z.boolean().optional(),
    saveOnSubmission: z.boolean().optional(),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    survey: z
      .object({
        satisfaction: z
          .object({
            key: z
              .string()
              .trim()
              .min(1)
              .max(60)
              .regex(/^[a-z0-9][a-z0-9_.-]*$/),
            label: z.string().trim().min(1).max(160).optional(),
            scaleMin: z.number().int().min(0).max(100),
            scaleMax: z.number().int().min(1).max(100),
          })
          .strict()
          .optional(),
        recommendation: z
          .object({
            key: z
              .string()
              .trim()
              .min(1)
              .max(60)
              .regex(/^[a-z0-9][a-z0-9_.-]*$/),
            label: z.string().trim().min(1).max(160).optional(),
            scaleMin: z.number().int().min(0).max(100),
            scaleMax: z.number().int().min(1).max(100),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    m16SummaryFields: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(80)
          .regex(
            /^(band|score|indicative|routeToHuman|nextStep|currency|precision|rounding|reason\.[a-z0-9][a-z0-9_.-]*)$/,
          ),
      )
      .max(20)
      .optional(),
  })
  .strict();
export type InteractiveOutputs = z.infer<typeof interactiveOutputsSchema>;
export const instrumentCreateRequestSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .regex(/^[a-z][a-z0-9_-]*$/),
    name: z.string().trim().min(1).max(160),
    kind: interactiveInstrumentKindSchema,
    formVersionId: z.string().min(1).max(120),
    rules: interactiveRulesSchema,
    outputs: interactiveOutputsSchema,
    scale: z.number().int().min(1).max(1000).optional(),
  })
  .strict();
export type InstrumentCreateRequest = z.infer<typeof instrumentCreateRequestSchema>;
export const instrumentVersionCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    kind: interactiveInstrumentKindSchema,
    formVersionId: z.string().min(1).max(120),
    rules: interactiveRulesSchema,
    outputs: interactiveOutputsSchema,
    scale: z.number().int().min(1).max(1000).optional(),
  })
  .strict();
export type InstrumentVersionCreateRequest = z.infer<typeof instrumentVersionCreateRequestSchema>;
export const instrumentSchema = z
  .object({
    id: z.string().min(1),
    key: z.string().min(1),
    version: z.number().int().positive(),
    name: z.string().min(1),
    kind: interactiveInstrumentKindSchema,
    formVersionId: z.string().min(1),
    rules: interactiveRulesSchema,
    outputs: interactiveOutputsSchema,
    scale: z.number().int().positive().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Instrument = z.infer<typeof instrumentSchema>;
export const instrumentResponseSchema = z.object({ instrument: instrumentSchema }).strict();
export const instrumentListResponseSchema = z
  .object({ instruments: z.array(instrumentSchema) })
  .strict();
export const interactiveEvaluateRequestSchema = z
  .object({
    version: z.number().int().positive(),
    answers: z.record(z.string(), z.unknown()),
  })
  .strict();
export const assessmentReasonSchema = z
  .object({
    key: z.string().min(1),
    label: z.string().min(1),
    value: z.number(),
    formatted: z.string().min(1),
    unit: interactiveUnitSchema,
  })
  .strict();
export const interactiveEvaluationResponseSchema = z
  .object({
    instrumentKey: z.string().min(1),
    instrumentVersion: z.number().int().positive(),
    band: z
      .object({ key: z.string().min(1), label: z.string().min(1), summary: z.string().min(1) })
      .strict(),
    score: z.number().nullable(),
    scoreFormatted: z.string().nullable(),
    scoreUnit: interactiveUnitSchema,
    currency: z.string().length(3).nullable(),
    precision: z.number().int().min(0).max(6),
    rounding: interactiveRoundingSchema,
    scoreDisplay: z.string().min(1).nullable(),
    scale: z.number().int().positive().nullable(),
    reasons: z.array(assessmentReasonSchema),
    assumptions: z.array(z.string()),
    nextStep: z.string().min(1),
    indicative: z.boolean(),
    routeToHuman: z.boolean(),
  })
  .strict();
export type InteractiveEvaluationResponse = z.infer<typeof interactiveEvaluationResponseSchema>;
export const assessmentResultSchema = z
  .object({
    id: z.string().min(1),
    instrumentId: z.string().min(1),
    instrumentKey: z.string().min(1),
    instrumentVersion: z.number().int().positive(),
    submissionId: z.string().min(1).nullable(),
    bandKey: z.string().min(1),
    bandLabel: z.string().min(1),
    bandSummary: z.string().min(1),
    score: z.number().nullable(),
    scoreFormatted: z.string().nullable(),
    currency: z.string().length(3).nullable(),
    precision: z.number().int().min(0).max(6).nullable(),
    rounding: interactiveRoundingSchema.nullable(),
    scoreDisplay: z.string().min(1).nullable(),
    reasons: z.array(assessmentReasonSchema),
    assumptions: z.array(z.string()),
    nextStep: z.string().min(1),
    indicative: z.boolean(),
    routeToHuman: z.boolean(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type AssessmentResult = z.infer<typeof assessmentResultSchema>;
export const assessmentResultResponseSchema = z.object({ result: assessmentResultSchema }).strict();
export const assessmentResultListResponseSchema = z
  .object({ results: z.array(assessmentResultSchema) })
  .strict();
export const interactiveReportItemSchema = z
  .object({
    key: z.string().min(1),
    label: z.string().min(1),
    validCount: z.number().int().nonnegative(),
    sum: z.number().nullable(),
    average: z.number().nullable(),
    min: z.number().nullable(),
    max: z.number().nullable(),
    unit: interactiveUnitSchema,
  })
  .strict();
export const instrumentReportResponseSchema = z
  .object({
    instrumentId: z.string().min(1),
    instrumentKey: z.string().min(1),
    instrumentVersion: z.number().int().positive(),
    kind: interactiveInstrumentKindSchema,
    responseCount: z.number().int().nonnegative(),
    items: z.array(interactiveReportItemSchema),
    satisfaction: z
      .object({
        key: z.string().min(1),
        label: z.string().min(1),
        validCount: z.number().int().nonnegative(),
        average: z.number().nullable(),
        percentage: z.number().nullable(),
        scaleMin: z.number().int(),
        scaleMax: z.number().int(),
      })
      .strict()
      .nullable(),
    recommendation: z
      .object({
        key: z.string().min(1),
        label: z.string().min(1),
        validCount: z.number().int().nonnegative(),
        average: z.number().nullable(),
        nps: z.number().nullable(),
        promoters: z.number().int().nonnegative(),
        passives: z.number().int().nonnegative(),
        detractors: z.number().int().nonnegative(),
        scaleMin: z.number().int(),
        scaleMax: z.number().int(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export const publicFormInstrumentSchema = z
  .object({
    id: z.string().min(1),
    key: z.string().min(1),
    version: z.number().int().positive(),
    name: z.string().min(1),
    kind: interactiveInstrumentKindSchema,
    scale: z.number().int().positive().nullable(),
    saveOnSubmission: z.boolean(),
  })
  .strict();

export const publicFormSchema = z
  .object({
    key: formKeySchema,
    versionId: z.string().min(1),
    versionNumber: z.number().int().positive(),
    fields: z.array(formFieldSchema),
    steps: z.array(formStepSchema),
    conditions: z.record(z.string(), formConditionSchema),
    instrument: publicFormInstrumentSchema.optional(),
  })
  .strict();
export const publicFormResponseSchema = z.object({ form: publicFormSchema }).strict();

export const formAnswerValueSchema = z.union([
  z.string().max(4000),
  z.number(),
  z.boolean(),
  z.array(z.string().max(500)).max(50),
  z.null(),
]);
export const formConsentChoiceSchema = z
  .object({
    purpose: z.string().trim().min(1).max(80),
    channel: z.string().trim().min(1).max(40),
    granted: z.boolean(),
  })
  .strict();
export const formSourceSchema = z
  .object({
    pageUrl: z.string().trim().max(500).optional(),
    referrer: z.string().trim().max(500).optional(),
    locale: z.string().trim().max(35).optional(),
    submissionKey: z.string().trim().min(8).max(120).optional(),
    correlation: z.string().trim().min(8).max(120).optional(),
    trap: z.string().max(200).optional(),
  })
  .strict();
export const formSubmissionRequestSchema = z
  .object({
    versionId: z.string().min(1).max(120),
    answers: z.record(z.string(), formAnswerValueSchema),
    consents: z.array(formConsentChoiceSchema).max(20).optional(),
    source: formSourceSchema.optional(),
  })
  .strict();
export type FormSubmissionRequest = z.infer<typeof formSubmissionRequestSchema>;

export const formSubmissionReceiptSchema = z
  .object({
    submissionId: z.string().min(1).nullable(),
    status: z.enum(["received", "duplicate", "ignored"]),
    versionId: z.string().min(1).nullable(),
    assessment: assessmentResultSchema.optional(),
  })
  .strict();

export const formSubmissionSchema = z
  .object({
    id: z.string().min(1),
    formId: z.string().min(1),
    versionId: z.string().min(1),
    subjectKey: z.string().min(1),
    answers: z.record(z.string(), z.unknown()),
    attribution: z.record(z.string(), z.unknown()),
    identityStatus: z.string().min(1),
    contactId: z.string().min(1).nullable(),
    reviewId: z.string().min(1).nullable(),
    activityId: z.string().min(1).nullable(),
    status: z.enum(["received", "processed", "failed"]),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type FormSubmission = z.infer<typeof formSubmissionSchema>;

export const formSubmissionActionSchema = z
  .object({
    id: z.string().min(1),
    submissionId: z.string().min(1),
    actionKey: z.string().min(1),
    actionKind: formActionKindSchema,
    outcome: z.enum(["completed", "queued", "failed", "skipped"]),
    detail: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();

export const formSubmissionListResponseSchema = z
  .object({ submissions: z.array(formSubmissionSchema) })
  .strict();
export const formSubmissionDetailResponseSchema = z
  .object({
    submission: formSubmissionSchema,
    actions: z.array(formSubmissionActionSchema),
  })
  .strict();
export const formSubmissionActionResponseSchema = z
  .object({ action: formSubmissionActionSchema })
  .strict();

export const resourceKindSchema = z.enum(["staff", "room", "chair", "equipment"]);
export type ResourceKind = z.infer<typeof resourceKindSchema>;

export const staffProfileSchema = z
  .object({
    resourceId: z.string().min(1),
    userId: z.string().min(1).nullable(),
    publicBio: z.string().max(500).nullable(),
    publicVisible: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type StaffProfile = z.infer<typeof staffProfileSchema>;

export const resourceSchema = z
  .object({
    id: z.string().min(1),
    kind: resourceKindSchema,
    name: z.string().min(1).max(160),
    capacity: z.number().int().positive().max(1000),
    locationId: z.string().min(1),
    enabled: z.boolean(),
    rosterZone: z.string().min(1).max(80).nullable(),
    rosterVersion: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
    staff: staffProfileSchema.nullable(),
  })
  .strict();
export type ResourceView = z.infer<typeof resourceSchema>;

export const resourceListResponseSchema = z.object({ resources: z.array(resourceSchema) }).strict();
export type ResourceListResponse = z.infer<typeof resourceListResponseSchema>;

export const staffProfileInputSchema = z
  .object({
    userId: z.string().min(1).max(120).nullable().optional(),
    publicBio: z.string().max(500).nullable().optional(),
    publicVisible: z.boolean().optional(),
  })
  .strict();

export const resourceCreateRequestSchema = z
  .object({
    kind: resourceKindSchema,
    name: z.string().trim().min(1).max(160),
    capacity: z.number().int().positive().max(1000).optional(),
    locationId: z.string().min(1).max(120),
    enabled: z.boolean().optional(),
    staff: staffProfileInputSchema.optional(),
  })
  .strict();
export type ResourceCreateRequest = z.infer<typeof resourceCreateRequestSchema>;

export const resourceUpdateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    capacity: z.number().int().positive().max(1000).optional(),
    enabled: z.boolean().optional(),
    staff: staffProfileInputSchema.optional(),
  })
  .strict();
export type ResourceUpdateRequest = z.infer<typeof resourceUpdateRequestSchema>;

export const resourceResponseSchema = z.object({ resource: resourceSchema }).strict();
export type ResourceResponse = z.infer<typeof resourceResponseSchema>;

export const resourceQualificationSchema = z
  .object({
    resourceId: z.string().min(1),
    serviceId: z.string().min(1),
    locationId: z.string().min(1),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const resourceQualificationCreateRequestSchema = z
  .object({ serviceId: z.string().min(1).max(120) })
  .strict();
export const resourceQualificationResponseSchema = z
  .object({ qualification: resourceQualificationSchema })
  .strict();
export const resourceQualificationDeleteResponseSchema = z
  .object({ deleted: z.literal(true) })
  .strict();
export const resourceDetailResponseSchema = z
  .object({
    resource: resourceSchema,
    qualifications: z.array(resourceQualificationSchema),
  })
  .strict();

export const offeringRequirementSchema = z
  .object({
    kind: resourceKindSchema,
    units: z.number().int().positive().max(1000),
  })
  .strict();
export const offeringRequirementsResponseSchema = z
  .object({ requirements: z.array(offeringRequirementSchema) })
  .strict();
export const offeringRequirementsReplaceRequestSchema = z
  .object({
    requirements: z.array(offeringRequirementSchema).max(20),
  })
  .strict();

export const shiftBreakSchema = z
  .object({
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  })
  .strict();
export const shiftRuleSchema = z
  .object({
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    effectiveTo: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    breaks: z.array(shiftBreakSchema).max(10).optional(),
  })
  .strict();
export type ShiftRuleInput = z.infer<typeof shiftRuleSchema>;

export const resourceBlockInputSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(200),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
  })
  .strict();
export const resourceBlockSchema = z
  .object({
    id: z.string().min(1),
    resourceId: z.string().min(1),
    sourceKey: z.string().min(1),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const resourceRosterRequestSchema = z
  .object({
    zone: z.string().min(1).max(80),
    rules: z.array(shiftRuleSchema).max(50),
    blocks: z.array(resourceBlockInputSchema).max(200).optional(),
  })
  .strict();
export type ResourceRosterRequest = z.infer<typeof resourceRosterRequestSchema>;

export const rosterConflictSchema = z
  .object({
    sourceKey: z.string().min(1),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
  })
  .strict();
export const resourceRosterResponseSchema = z
  .object({
    version: z.number().int().positive(),
    conflicts: z.array(rosterConflictSchema),
  })
  .strict();

export const resourceIntervalSchema = z
  .object({
    date: z.string().min(1),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    startLocal: z.string().min(1),
    endLocal: z.string().min(1),
  })
  .strict();
export const resourceScheduleResponseSchema = z
  .object({
    resourceId: z.string().min(1),
    zone: z.string().min(1),
    from: z.string().min(1),
    to: z.string().min(1),
    hoursConfigured: z.boolean(),
    intervals: z.array(resourceIntervalSchema),
    blocks: z.array(
      resourceBlockSchema.omit({ id: true, resourceId: true, createdAt: true, updatedAt: true }),
    ),
    conflicts: z.array(rosterConflictSchema),
  })
  .strict();

export const calendarProviderSchema = z.enum(["google", "outlook"]);
export const calendarSyncSchema = z
  .object({
    id: z.string().min(1),
    resourceId: z.string().min(1),
    connectionId: z.string().min(1),
    provider: calendarProviderSchema,
    calendarId: z.string().min(1).max(200),
    lastSyncAt: z.number().int().nonnegative().nullable(),
    lastErrorCode: z.string().min(1).max(120).nullable(),
    state: z.enum(["active", "stale"]),
    stale: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const calendarSyncListResponseSchema = z
  .object({ calendars: z.array(calendarSyncSchema) })
  .strict();
export const calendarSyncResponseSchema = z.object({ calendar: calendarSyncSchema }).strict();
export const calendarSyncConnectRequestSchema = z
  .object({
    connectionId: z.string().min(1).max(120),
    provider: calendarProviderSchema,
    calendarId: z.string().trim().min(1).max(200),
  })
  .strict();
export const calendarSyncResultSchema = z
  .object({
    calendar: calendarSyncSchema,
    blocks: z
      .object({
        upserted: z.number().int().nonnegative(),
        removed: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export const calendarSyncDeleteResponseSchema = z
  .object({ deleted: z.literal(true), removedBlocks: z.number().int().nonnegative() })
  .strict();

export const queueTicketStateSchema = z.enum([
  "waiting",
  "called",
  "serving",
  "completed",
  "skipped",
  "left",
]);
export type QueueTicketState = z.infer<typeof queueTicketStateSchema>;
export const queueTicketSchema = z
  .object({
    id: z.string().min(1),
    locationId: z.string().min(1),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    number: z.number().int().positive(),
    bookingId: z.string().min(1).nullable(),
    contactId: z.string().min(1).nullable(),
    urgency: z.number().int().min(0).max(10),
    state: queueTicketStateSchema,
    arrivedAt: z.number().int().nonnegative(),
    calledAt: z.number().int().nonnegative().nullable(),
    completedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const queueTicketCreateRequestSchema = z
  .object({
    bookingId: z.string().min(1).max(120).optional(),
    contactId: z.string().min(1).max(120).optional(),
    contact: z
      .object({
        display: z.string().trim().min(1).max(200).optional(),
        email: z.string().trim().min(1).max(300).optional(),
        phone: z.string().trim().min(1).max(80).optional(),
      })
      .strict()
      .optional(),
    urgency: z.number().int().min(0).max(10).optional(),
  })
  .strict();
export const queueTicketCreateResponseSchema = z
  .object({ ticket: queueTicketSchema, version: z.number().int().nonnegative() })
  .strict();
export const queueWaitStateSchema = z.enum([
  "waiting",
  "invited",
  "accepted",
  "declined",
  "expired",
  "left",
]);
export const queueWaitEntrySchema = z
  .object({
    id: z.string().min(1),
    locationId: z.string().min(1),
    serviceId: z.string().min(1),
    contactId: z.string().min(1),
    window: z
      .object({
        start: z.number().int().nonnegative(),
        end: z.number().int().nonnegative(),
      })
      .strict(),
    joinedAt: z.number().int().nonnegative(),
    state: queueWaitStateSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const queueInvitationStateSchema = z.enum(["offered", "accepted", "declined", "expired"]);
export const queueInvitationSchema = z
  .object({
    id: z.string().min(1),
    entryId: z.string().min(1),
    locationId: z.string().min(1),
    serviceId: z.string().min(1),
    holdId: z.string().min(1),
    ownerKey: z.string().min(1),
    untilAt: z.number().int().nonnegative(),
    state: queueInvitationStateSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const queueSnapshotResponseSchema = z
  .object({
    locationId: z.string().min(1),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    version: z.number().int().nonnegative(),
    tickets: z.array(queueTicketSchema),
    waitlist: z.array(queueWaitEntrySchema),
    invitations: z.array(queueInvitationSchema),
  })
  .strict();
export const queueCallNextRequestSchema = z
  .object({ queueVersion: z.number().int().nonnegative() })
  .strict();
export const queueCallNextResponseSchema = z
  .object({
    ticketId: z.string().min(1).nullable(),
    number: z.number().int().positive().nullable(),
    version: z.number().int().nonnegative(),
  })
  .strict();
export const queueTicketStateRequestSchema = z
  .object({
    state: z.enum(["called", "serving", "completed", "skipped", "left"]),
    queueVersion: z.number().int().nonnegative(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export const queueTicketStateResponseSchema = z
  .object({ ticket: queueTicketSchema, version: z.number().int().nonnegative() })
  .strict();
export const queueWaitEntryCreateRequestSchema = z
  .object({
    locationId: z.string().min(1).max(120),
    serviceId: z.string().min(1).max(120),
    contact: z
      .object({
        display: z.string().trim().min(1).max(200).optional(),
        email: z.string().trim().min(1).max(300).optional(),
        phone: z.string().trim().min(1).max(80).optional(),
      })
      .strict(),
    window: z
      .object({
        start: z.number().int().nonnegative(),
        end: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export const queueWaitEntryCreateResponseSchema = z
  .object({ entry: queueWaitEntrySchema, version: z.number().int().nonnegative() })
  .strict();
export const queueVacancyRequestSchema = z
  .object({
    serviceId: z.string().min(1).max(120),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
  })
  .strict();
export const queueVacancyResponseSchema = z
  .object({
    invitation: queueInvitationSchema.nullable(),
    expired: z.number().int().nonnegative(),
    version: z.number().int().nonnegative(),
  })
  .strict();
export const queueInvitationAcceptRequestSchema = z
  .object({
    contactProof: z.string().min(1).max(200),
    termsVersion: z.number().int().positive(),
  })
  .strict();
export const queueInvitationDeclineRequestSchema = z
  .object({ contactProof: z.string().min(1).max(200) })
  .strict();
export const queueInvitationResponseSchema = z
  .object({ invitation: queueInvitationSchema })
  .strict();
export const queuePublicDisplayResponseSchema = z
  .object({
    locationId: z.string().min(1),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    tickets: z.array(
      z.object({ number: z.number().int().positive(), state: queueTicketStateSchema }).strict(),
    ),
  })
  .strict();
export const queueCheckinLinkCreateRequestSchema = z
  .object({ expiresInMinutes: z.number().int().min(1).max(1440).optional() })
  .strict();
export const queueCheckinLinkCreateResponseSchema = z
  .object({
    grantId: z.string().min(1),
    bookingId: z.string().min(1),
    actionToken: z.string().min(16).max(256),
    expiresAt: z.number().int().positive(),
  })
  .strict();
export const queueSelfCheckinRequestSchema = z
  .object({ actionToken: z.string().min(16).max(256) })
  .strict();
export const queueRecallRequestSchema = z
  .object({
    queueVersion: z.number().int().nonnegative(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export const queueBranchDisplayResponseSchema = z
  .object({
    locations: z.array(
      z
        .object({
          locationId: z.string().min(1),
          locationName: z.string().min(1),
          day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          tickets: z.array(
            z
              .object({ number: z.number().int().positive(), state: queueTicketStateSchema })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();

export const bookingHoldStateSchema = z.enum(["active", "converted", "expired", "released"]);
export const bookingStatusSchema = z.enum(["confirmed", "cancelled", "completed", "no_show"]);
export const bookingAllocationStatusSchema = z.enum(["active", "converted", "released"]);
export const bookingContactSchema = z
  .object({
    display: z.string().trim().min(1).max(200).optional(),
    email: z.string().trim().min(1).max(300).optional(),
    phone: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export const bookingTermsSchema = z
  .object({
    termsVersion: z.number().int().positive(),
    serviceId: z.string().min(1),
    locationId: z.string().min(1),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    occupiedFrom: z.number().int().nonnegative(),
    occupiedTo: z.number().int().nonnegative(),
    durationMinutes: z.number().int().positive(),
    beforeMinutes: z.number().int().nonnegative(),
    afterMinutes: z.number().int().nonnegative(),
    zone: z.string().min(1),
    expiresAt: z.number().int().nonnegative(),
    seats: z.number().int().min(1).max(50),
    fee: z
      .object({
        pricing: z.enum(["fixed", "starting", "free", "quote"]),
        amount: z.number().int().nonnegative().nullable(),
        currency: z.string().length(3),
      })
      .strict(),
    policy: z
      .object({
        cancellation: z.string().min(1),
        reschedule: z.string().min(1),
        lateFeeMinor: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export const bookingAllocationViewSchema = z
  .object({
    resourceId: z.string().min(1),
    resourceName: z.string().min(1),
    resourceKind: resourceKindSchema,
    units: z.number().int().positive(),
    fromUtc: z.number().int().nonnegative(),
    toUtc: z.number().int().nonnegative(),
    status: bookingAllocationStatusSchema,
  })
  .strict();
export const bookingHoldSchema = z
  .object({
    id: z.string().min(1),
    serviceId: z.string().min(1),
    locationId: z.string().min(1),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    occupiedFrom: z.number().int().nonnegative(),
    occupiedTo: z.number().int().nonnegative(),
    zone: z.string().min(1),
    expiresAt: z.number().int().nonnegative(),
    seats: z.number().int().min(1).max(50),
    state: bookingHoldStateSchema,
    terms: bookingTermsSchema,
    allocations: z.array(bookingAllocationViewSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const bookingHoldCreateRequestSchema = z
  .object({
    locationId: z.string().min(1).max(120),
    serviceId: z.string().min(1).max(120),
    start: z.number().int().nonnegative(),
    seats: z.number().int().min(1).max(50).optional(),
    embedKey: z.string().min(16).max(256).optional(),
    contact: bookingContactSchema,
  })
  .strict();
export const bookingHoldCreateResponseSchema = z
  .object({ hold: bookingHoldSchema, ownerKey: z.string().min(1) })
  .strict();
export const bookingConfirmRequestSchema = z
  .object({
    contactProof: z.string().min(1).max(200),
    termsVersion: z.number().int().positive(),
    correlation: z.string().trim().min(8).max(120).optional(),
  })
  .strict();
export const bookingConfirmResponseSchema = z
  .object({
    bookingId: z.string().min(1),
    status: bookingStatusSchema,
    version: z.number().int().positive(),
  })
  .strict();
export const queueInvitationAcceptResponseSchema = z
  .object({
    invitation: queueInvitationSchema,
    bookingId: z.string().min(1),
    status: bookingStatusSchema,
    version: z.number().int().positive(),
  })
  .strict();
export const bookingHistorySchema = z
  .object({
    id: z.string().min(1),
    bookingId: z.string().min(1),
    seq: z.number().int().positive(),
    action: z.string().min(1),
    actorKey: z.string().min(1),
    detail: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const bookingSchema = z
  .object({
    id: z.string().min(1),
    holdId: z.string().min(1),
    contactId: z.string().min(1),
    serviceId: z.string().min(1),
    locationId: z.string().min(1),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    occupiedFrom: z.number().int().nonnegative(),
    occupiedTo: z.number().int().nonnegative(),
    zone: z.string().min(1),
    seats: z.number().int().min(1).max(50),
    seriesId: z.string().min(1).nullable(),
    status: bookingStatusSchema,
    policy: bookingTermsSchema,
    identityStatus: z.string().min(1),
    reviewId: z.string().min(1).nullable(),
    activityId: z.string().min(1).nullable(),
    allocations: z.array(bookingAllocationViewSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    cancelledAt: z.number().int().nonnegative().nullable(),
    completedAt: z.number().int().nonnegative().nullable(),
    revision: z.number().int().positive(),
  })
  .strict();
export const bookingResponseSchema = z.object({ booking: bookingSchema }).strict();
export const bookingDetailResponseSchema = z
  .object({ booking: bookingSchema, history: z.array(bookingHistorySchema) })
  .strict();
export const bookingListResponseSchema = z.object({ bookings: z.array(bookingSchema) }).strict();
export const bookingCancelRequestSchema = z
  .object({ reason: z.string().trim().max(500).optional() })
  .strict();
export const bookingMoveRequestSchema = z
  .object({
    start: z.number().int().nonnegative(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export const bookingStatusRequestSchema = z
  .object({
    status: z.enum(["completed", "no_show"]),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export const bookingRecurrenceFrequencySchema = z.enum(["daily", "weekly", "monthly"]);
export const bookingRecurrenceRuleSchema = z
  .object({
    frequency: bookingRecurrenceFrequencySchema,
    interval: z.number().int().min(1).max(52),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
    anchorDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    count: z.number().int().min(1).max(100).optional(),
    untilDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
  .strict();
export type BookingRecurrenceRule = z.infer<typeof bookingRecurrenceRuleSchema>;
export const recurringBookingPreviewRequestSchema = z
  .object({
    serviceId: z.string().min(1).max(120),
    locationId: z.string().min(1).max(120),
    seats: z.number().int().min(1).max(50).optional(),
    rule: bookingRecurrenceRuleSchema,
  })
  .strict();
export const recurringBookingOccurrenceSchema = z
  .object({
    key: z.string().min(1),
    localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    offsetMinutes: z.number().int().min(-840).max(840),
    offsetLabel: z.string().regex(/^[+-]\d{2}:\d{2}$/),
    ambiguous: z.boolean(),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    occupiedFrom: z.number().int().nonnegative(),
    occupiedTo: z.number().int().nonnegative(),
    status: z.enum(["available", "conflict"]),
    reason: z.string().min(1).nullable(),
  })
  .strict();
export const recurringBookingSkippedSchema = z
  .object({
    localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    reason: z.literal("nonexistent_local_time"),
  })
  .strict();
export const recurringBookingPreviewResponseSchema = z
  .object({
    serviceId: z.string().min(1),
    locationId: z.string().min(1),
    zone: z.string().min(1),
    seats: z.number().int().min(1).max(50),
    rule: bookingRecurrenceRuleSchema,
    previewDigest: z.string().min(16),
    occurrences: z.array(recurringBookingOccurrenceSchema),
    skipped: z.array(recurringBookingSkippedSchema),
    availableCount: z.number().int().nonnegative(),
    conflictCount: z.number().int().nonnegative(),
  })
  .strict();
export const recurringBookingCommitRequestSchema = z
  .object({
    serviceId: z.string().min(1).max(120),
    locationId: z.string().min(1).max(120),
    seats: z.number().int().min(1).max(50).optional(),
    rule: bookingRecurrenceRuleSchema,
    previewDigest: z.string().min(16).max(200),
    selectedKeys: z.array(z.string().min(1).max(160)).min(1).max(100),
    contact: bookingContactSchema,
  })
  .strict();
export const bookingSeriesSchema = z
  .object({
    id: z.string().min(1),
    rule: z.record(z.string(), z.unknown()),
    zone: z.string().min(1),
    until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const recurringBookingCommitResponseSchema = z
  .object({
    series: bookingSeriesSchema,
    bookingIds: z.array(z.string().min(1)),
    bookings: z.array(bookingSchema),
  })
  .strict();
export const bookingEmbedSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    origin: z.string().min(1),
    locationId: z.string().min(1).nullable(),
    serviceId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revokedAt: z.number().int().nonnegative().nullable(),
    revision: z.number().int().positive(),
  })
  .strict();
export const bookingEmbedCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    origin: z.string().trim().min(8).max(300),
    locationId: z.string().min(1).max(120).optional(),
    serviceId: z.string().min(1).max(120).optional(),
  })
  .strict();
export const bookingEmbedCreateResponseSchema = z
  .object({ embed: bookingEmbedSchema, embedKey: z.string().min(16).max(256) })
  .strict();
export const bookingEmbedListResponseSchema = z
  .object({ embeds: z.array(bookingEmbedSchema) })
  .strict();
export const bookingEmbedRevokeResponseSchema = z.object({ embed: bookingEmbedSchema }).strict();

export const portalLinkSchema = z
  .object({
    id: z.string().min(1),
    userId: z.string().min(1),
    contactId: z.string().min(1),
    verifiedAt: z.number().int().nonnegative(),
    revokedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const portalInviteCreateRequestSchema = z
  .object({
    contactId: z.string().min(1).max(120),
    expiresInMinutes: z.number().int().min(1).max(1440).optional(),
  })
  .strict();
export const portalInviteCreateResponseSchema = z
  .object({
    grantId: z.string().min(1),
    contactId: z.string().min(1),
    actionToken: z.string().min(16).max(256),
    expiresAt: z.number().int().positive(),
  })
  .strict();
export const portalInviteRevokeResponseSchema = z
  .object({
    grantId: z.string().min(1),
    revokedAt: z.number().int().nonnegative(),
  })
  .strict();
export const portalLinkClaimRequestSchema = z
  .object({ actionToken: z.string().min(16).max(256) })
  .strict();
export const portalLinkClaimResponseSchema = z
  .object({ link: portalLinkSchema, grantId: z.string().min(1) })
  .strict();
export const portalLinkRevokeResponseSchema = z.object({ link: portalLinkSchema }).strict();
export const portalProfileCorrectionStateSchema = z.enum([
  "pending",
  "applied",
  "expired",
  "cancelled",
]);
export const portalProfileCorrectionSchema = z
  .object({
    id: z.string().min(1),
    linkId: z.string().min(1),
    contactId: z.string().min(1),
    state: portalProfileCorrectionStateSchema,
    fields: z.array(z.string().min(1)),
    expiresAt: z.number().int().nonnegative(),
    verifiedAt: z.number().int().nonnegative().nullable(),
    appliedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export const portalProfileSchema = z
  .object({
    linkId: z.string().min(1),
    contactId: z.string().min(1),
    display: z.string().min(1),
    email: z.string().min(1).nullable(),
    phone: z.string().min(1).nullable(),
    pendingCorrection: portalProfileCorrectionSchema.nullable(),
  })
  .strict();
export const portalProfileResponseSchema = z.object({ profile: portalProfileSchema }).strict();
export const portalProfileCorrectionRequestSchema = z
  .object({
    display: z.string().trim().min(1).max(200).optional(),
    email: z.string().trim().min(3).max(300).optional(),
    phone: z.string().trim().min(3).max(80).optional(),
  })
  .strict();
export const portalProfileCorrectionRequestResponseSchema = z
  .object({
    correction: portalProfileCorrectionSchema,
    sentTo: z.string().min(1),
  })
  .strict();
export const portalProfileCorrectionVerifyRequestSchema = z
  .object({ token: z.string().min(16).max(256) })
  .strict();
export const portalProfileCorrectionVerifyResponseSchema = z
  .object({
    correction: portalProfileCorrectionSchema,
    profile: portalProfileSchema,
  })
  .strict();
export const portalAvailabilitySlotSchema = z
  .object({
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    occupiedFrom: z.number().int().nonnegative(),
    occupiedTo: z.number().int().nonnegative(),
  })
  .strict();
export const portalAppointmentSchema = z
  .object({
    id: z.string().min(1),
    serviceId: z.string().min(1),
    serviceTitle: z.string().min(1),
    locationId: z.string().min(1),
    locationName: z.string().min(1),
    zone: z.string().min(1),
    seats: z.number().int().min(1).max(50),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    occupiedFrom: z.number().int().nonnegative(),
    occupiedTo: z.number().int().nonnegative(),
    status: bookingStatusSchema,
    policy: bookingTermsSchema,
    allocations: z.array(bookingAllocationViewSchema),
    upcoming: z.boolean(),
    canMove: z.boolean(),
    canCancel: z.boolean(),
    cancellationConsequences: z.string().min(1),
    history: z.array(bookingHistorySchema),
    revision: z.number().int().positive(),
  })
  .strict();
export const portalAppointmentListResponseSchema = z
  .object({
    items: z.array(portalAppointmentSchema),
    next: z.string().min(1).nullable(),
  })
  .strict();
export const portalAppointmentResponseSchema = z
  .object({ appointment: portalAppointmentSchema })
  .strict();
export const portalMoveAvailabilityResponseSchema = z
  .object({
    appointmentId: z.string().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    zone: z.string().min(1),
    stepMin: z.number().int().min(5).max(120),
    totalDurationMin: z.number().int().positive(),
    slots: z.array(portalAvailabilitySlotSchema),
  })
  .strict();

export const resourceAllocationRequestSchema = z
  .object({
    locationId: z.string().min(1).max(120),
    serviceId: z.string().min(1).max(120),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
  })
  .strict();
export const resourceAllocationEntrySchema = z
  .object({
    kind: resourceKindSchema,
    units: z.number().int().positive(),
    resource: z
      .object({
        id: z.string().min(1),
        name: z.string().min(1),
        kind: resourceKindSchema,
        capacity: z.number().int().positive(),
      })
      .strict(),
  })
  .strict();
export const resourceAllocationResponseSchema = z
  .object({
    allocated: z.boolean(),
    start: z.number().int().nonnegative(),
    end: z.number().int().nonnegative(),
    durationMinutes: z.number().int().positive(),
    requirements: z.array(offeringRequirementSchema),
    allocations: z.array(resourceAllocationEntrySchema),
    missingKinds: z.array(resourceKindSchema),
  })
  .strict();

export const publicStaffItemSchema = z
  .object({
    resourceId: z.string().min(1),
    name: z.string().min(1),
    publicBio: z.string().nullable(),
    locationId: z.string().min(1),
    locationName: z.string().min(1),
  })
  .strict();
export const publicStaffResponseSchema = z
  .object({ staff: z.array(publicStaffItemSchema) })
  .strict();

export const taskStateSchema = z.enum(["open", "in_progress", "done", "cancelled"]);
export type TaskState = z.infer<typeof taskStateSchema>;

export const taskRecurrenceFrequencySchema = z.enum(["daily", "weekly", "monthly"]);
export type TaskRecurrenceFrequency = z.infer<typeof taskRecurrenceFrequencySchema>;
export const taskRecurrenceSchema = z
  .object({
    frequency: taskRecurrenceFrequencySchema,
    interval: z.number().int().min(1).max(365).optional(),
    until: z.number().int().nonnegative().nullable().optional(),
  })
  .strict();
export type TaskRecurrenceInput = z.infer<typeof taskRecurrenceSchema>;

export const taskRecordSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1).max(200),
    assigneeUserId: z.string().min(1),
    target: z.string().min(1).max(120),
    dueAt: z.number().int().nonnegative().nullable(),
    priority: z.number().int().min(1).max(5),
    state: taskStateSchema,
    sourceKey: z.string().min(1).max(200),
    reminderGeneration: z.number().int().positive(),
    recurrenceFrequency: taskRecurrenceFrequencySchema.nullable(),
    recurrenceInterval: z.number().int().positive().max(365),
    recurrenceUntil: z.number().int().nonnegative().nullable(),
    escalationMinutes: z.number().int().nonnegative().max(100000).nullable(),
    parentTaskId: z.string().min(1).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type TaskRecord = z.infer<typeof taskRecordSchema>;

export const taskViewSchema = taskRecordSchema.extend({ overdue: z.boolean() }).strict();
export type TaskView = z.infer<typeof taskViewSchema>;

export const taskChangeSchema = z
  .object({
    id: z.string().min(1),
    taskId: z.string().min(1),
    seq: z.number().int().positive(),
    actorUserId: z.string().min(1),
    kind: z.string().min(1).max(80),
    reason: z.string().max(500),
    change: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type TaskChange = z.infer<typeof taskChangeSchema>;

export const taskCreateRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    assigneeUserId: z.string().min(1).max(120),
    target: z.string().min(1).max(120),
    dueAt: z.number().int().nonnegative().nullable().optional(),
    priority: z.number().int().min(1).max(5).optional(),
    sourceKey: z.string().trim().min(1).max(200),
    reason: z.string().trim().min(1).max(500).optional(),
    recurrence: taskRecurrenceSchema.optional(),
    escalationMinutes: z.number().int().nonnegative().max(100000).nullable().optional(),
  })
  .strict();
export type TaskCreateRequest = z.infer<typeof taskCreateRequestSchema>;

export const taskResponseSchema = z.object({ task: taskViewSchema }).strict();
export type TaskResponse = z.infer<typeof taskResponseSchema>;

export const taskDetailResponseSchema = z
  .object({ task: taskViewSchema, changes: z.array(taskChangeSchema) })
  .strict();
export type TaskDetailResponse = z.infer<typeof taskDetailResponseSchema>;

export const taskListResponseSchema = z
  .object({ tasks: z.array(taskViewSchema), now: z.number().int().nonnegative() })
  .strict();
export type TaskListResponse = z.infer<typeof taskListResponseSchema>;

export const taskAssignmentRequestSchema = z
  .object({
    userId: z.string().min(1).max(120),
    dueAt: z.number().int().nonnegative().nullable().optional(),
    escalationMinutes: z.number().int().nonnegative().max(100000).nullable().optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();
export type TaskAssignmentRequest = z.infer<typeof taskAssignmentRequestSchema>;

export const taskAssignmentResponseSchema = z
  .object({ version: z.number().int().positive(), task: taskViewSchema })
  .strict();
export type TaskAssignmentResponse = z.infer<typeof taskAssignmentResponseSchema>;

export const taskStateRequestSchema = z
  .object({
    state: taskStateSchema,
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();
export type TaskStateRequest = z.infer<typeof taskStateRequestSchema>;

export const taskStateResponseSchema = z
  .object({ version: z.number().int().positive(), task: taskViewSchema })
  .strict();
export type TaskStateResponse = z.infer<typeof taskStateResponseSchema>;

export const bundleKindSchema = z.enum(["website", "components"]);
export type BundleKind = z.infer<typeof bundleKindSchema>;

export const bundleDocumentSchema = z
  .object({
    format: z.literal("sbp.bundle"),
    version: z.literal(1),
    kind: bundleKindSchema,
    exportedAt: z.number().int().nonnegative(),
    content: z.record(z.string(), z.unknown()),
  })
  .strict();
export type BundleDocument = z.infer<typeof bundleDocumentSchema>;

export const bundleExportRequestSchema = z.object({ kind: bundleKindSchema }).strict();
export type BundleExportRequest = z.infer<typeof bundleExportRequestSchema>;

export const bundleExportResponseSchema = z.object({ bundle: bundleDocumentSchema }).strict();
export type BundleExportResponse = z.infer<typeof bundleExportResponseSchema>;

export const bundleImportRequestSchema = z.object({ bundle: bundleDocumentSchema }).strict();
export type BundleImportRequest = z.infer<typeof bundleImportRequestSchema>;

export const bundleImportCountsSchema = z
  .object({
    assets: z.number().int().nonnegative(),
    assetVersions: z.number().int().nonnegative(),
    blobs: z.number().int().nonnegative(),
    variants: z.number().int().nonnegative(),
    templates: z.number().int().nonnegative(),
    templateVersions: z.number().int().nonnegative(),
    collections: z.number().int().nonnegative(),
    entries: z.number().int().nonnegative(),
    entryRevisions: z.number().int().nonnegative(),
    designs: z.number().int().nonnegative(),
    designRevisions: z.number().int().nonnegative(),
    menus: z.number().int().nonnegative(),
    menuRevisions: z.number().int().nonnegative(),
    fonts: z.number().int().nonnegative(),
    icons: z.number().int().nonnegative(),
    translationSources: z.number().int().nonnegative(),
    translations: z.number().int().nonnegative(),
    localPaths: z.number().int().nonnegative(),
  })
  .strict();
export type BundleImportCounts = z.infer<typeof bundleImportCountsSchema>;

export const bundleImportReportSchema = z
  .object({
    kind: bundleKindSchema,
    counts: bundleImportCountsSchema,
    mapped: z
      .object({
        templateIds: z.array(z.string().min(1)),
        templateVersionIds: z.array(z.string().min(1)),
        collectionKeys: z.array(z.string().min(1)),
        entryIds: z.array(z.string().min(1)),
        assetIds: z.array(z.string().min(1)),
        assetVersionIds: z.array(z.string().min(1)),
        designIds: z.array(z.string().min(1)),
        designRevisionIds: z.array(z.string().min(1)),
        menuIds: z.array(z.string().min(1)),
        menuRevisionIds: z.array(z.string().min(1)),
        brandRevisionId: z.string().min(1).nullable(),
        siteReleaseId: z.string().min(1).nullable(),
      })
      .strict(),
  })
  .strict();
export type BundleImportReport = z.infer<typeof bundleImportReportSchema>;

export const bundleImportResponseSchema = z.object({ report: bundleImportReportSchema }).strict();
export type BundleImportResponse = z.infer<typeof bundleImportResponseSchema>;

export const engagementPlacementKindSchema = z.enum([
  "banner",
  "inline",
  "modal",
  "fullscreen",
  "slide_in",
  "sidebar",
  "floating",
  "sticky_mobile",
]);
export type EngagementPlacementKind = z.infer<typeof engagementPlacementKindSchema>;
export const engagementPlacementStateSchema = z.enum(["draft", "active", "paused", "archived"]);
export const engagementCreativeStateSchema = z.enum([
  "draft",
  "scheduled",
  "active",
  "paused",
  "expired",
  "archived",
]);
export const engagementDeviceSchema = z.enum(["mobile", "tablet", "desktop"]);
export const engagementPlacementSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: engagementPlacementKindSchema,
    slot: z.string().min(1),
    priority: z.number().int().min(0).max(1000),
    groupKey: z.string().min(1),
    state: engagementPlacementStateSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type EngagementPlacement = z.infer<typeof engagementPlacementSchema>;
export const engagementContentSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(600),
    ctaLabel: z.string().trim().min(1).max(40).optional(),
  })
  .strict();
export type EngagementContent = z.infer<typeof engagementContentSchema>;
export const engagementTriggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("immediate") }).strict(),
  z.object({ type: z.literal("load") }).strict(),
  z.object({ type: z.literal("delay"), delayMs: z.number().int().min(0).max(3_600_000) }).strict(),
  z.object({ type: z.literal("scroll"), percent: z.number().int().min(1).max(100) }).strict(),
  z
    .object({ type: z.literal("inactivity"), idleMs: z.number().int().min(1000).max(3_600_000) })
    .strict(),
  z.object({ type: z.literal("click"), selector: z.string().trim().min(1).max(160) }).strict(),
  z.object({ type: z.literal("exit") }).strict(),
]);
export type EngagementTrigger = z.infer<typeof engagementTriggerSchema>;
const engagementUtmKeySchema = z.string().regex(/^utm_[a-z0-9_]{1,40}$/);
export const engagementAudienceSchema = z
  .object({
    pages: z.array(z.string().trim().min(1).max(160)).max(20).optional(),
    devices: z.array(engagementDeviceSchema).max(3).optional(),
    referrers: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
    utm: z
      .record(engagementUtmKeySchema, z.array(z.string().trim().min(1).max(160)).min(1).max(20))
      .optional(),
    requireConsent: z.boolean().optional(),
  })
  .strict();
export type EngagementAudience = z.infer<typeof engagementAudienceSchema>;
export const engagementCapsSchema = z
  .object({
    maxShown: z.number().int().min(1).max(1000).default(1),
    window: z.enum(["session", "day", "week"]).default("day"),
    scope: z.enum(["session", "visitor"]).default("session"),
    cooldownMinutes: z.number().int().min(0).max(525_600).default(0),
    dismissMinutes: z.number().int().min(0).max(525_600).default(1440),
  })
  .strict();
export type EngagementCaps = z.infer<typeof engagementCapsSchema>;
export const engagementActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("form"), formKey: formKeySchema }).strict(),
  z
    .object({
      type: z.literal("booking"),
      locationId: z.string().min(1).max(120).optional(),
      serviceId: z.string().min(1).max(120).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("link"),
      slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/),
    })
    .strict(),
  z
    .object({
      type: z.literal("phone"),
      phone: z
        .string()
        .trim()
        .regex(/^[+0-9().\-\s]{3,40}$/),
    })
    .strict(),
  z.object({ type: z.literal("dismiss") }).strict(),
  z.object({ type: z.literal("offer"), offerId: z.string().min(1).max(120) }).strict(),
]);
export type EngagementAction = z.infer<typeof engagementActionSchema>;
export const engagementScheduleSchema = z
  .object({
    start: z.string().min(1),
    end: z.string().min(1),
    zone: z.string().min(1),
    startAt: z.number().int().nonnegative(),
    endAt: z.number().int().nonnegative(),
  })
  .strict();
export const engagementCreativeSchema = z
  .object({
    id: z.string().min(1),
    placementId: z.string().min(1),
    designRevisionId: z.string().min(1).nullable(),
    name: z.string().min(1),
    content: engagementContentSchema,
    trigger: engagementTriggerSchema,
    audience: engagementAudienceSchema,
    schedule: engagementScheduleSchema.nullable(),
    caps: engagementCapsSchema,
    action: engagementActionSchema,
    state: engagementCreativeStateSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type EngagementCreative = z.infer<typeof engagementCreativeSchema>;
export const engagementPlacementDetailSchema = engagementPlacementSchema
  .extend({ creatives: z.array(engagementCreativeSchema) })
  .strict();
export const engagementPlacementListResponseSchema = z
  .object({ placements: z.array(engagementPlacementDetailSchema) })
  .strict();
export const engagementPlacementCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    kind: engagementPlacementKindSchema,
    slot: z.string().trim().min(1).max(80),
    priority: z.number().int().min(0).max(1000).optional(),
    groupKey: z.string().trim().min(1).max(80),
  })
  .strict();
export const engagementPlacementUpdateRequestSchema = engagementPlacementCreateRequestSchema;
export const engagementPlacementStateRequestSchema = z
  .object({ action: z.enum(["activate", "pause", "archive"]) })
  .strict();
export const engagementPlacementResponseSchema = z
  .object({ placement: engagementPlacementSchema })
  .strict();
export const engagementCreativeCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    designRevisionId: z.string().min(1).max(120).optional(),
    content: engagementContentSchema,
    trigger: engagementTriggerSchema,
    audience: engagementAudienceSchema,
    caps: engagementCapsSchema,
    action: engagementActionSchema,
  })
  .strict();
export const engagementCreativeUpdateRequestSchema = engagementCreativeCreateRequestSchema;
export const engagementCreativeResponseSchema = z
  .object({ creative: engagementCreativeSchema })
  .strict();
export const engagementCreativeScheduleRequestSchema = z
  .object({
    creativeId: z.string().min(1).max(120),
    window: z.object({ start: z.string().min(1).max(40), end: z.string().min(1).max(40) }).strict(),
    zone: z.string().min(1).max(100),
  })
  .strict();
export const engagementCreativeScheduleResponseSchema = z
  .object({ creative: engagementCreativeSchema, state: engagementCreativeStateSchema })
  .strict();
export const engagementCreativeStateRequestSchema = z
  .object({ action: z.enum(["activate", "pause", "expire", "archive"]) })
  .strict();
export const engagementExposureSummarySchema = z
  .object({
    window: z.string().min(1),
    shown: z.number().int().nonnegative(),
    lastShownAt: z.number().int().nonnegative().nullable(),
    dismissedAt: z.number().int().nonnegative().nullable(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export const engagementCreativeDetailResponseSchema = z
  .object({
    creative: engagementCreativeSchema,
    placement: engagementPlacementSchema,
    exposures: z.array(engagementExposureSummarySchema),
    totals: z
      .object({
        exposureRows: z.number().int().nonnegative(),
        shown: z.number().int().nonnegative(),
        dismissed: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export const engagementContextSchema = z
  .object({
    pageKey: z.string().trim().min(1).max(120),
    path: z.string().trim().min(1).max(500).optional(),
    device: engagementDeviceSchema.default("desktop"),
    referrer: z.string().trim().min(1).max(500).optional(),
    utm: z.record(z.string().min(1).max(80), z.string().trim().max(160)).optional(),
    consent: z.boolean().optional(),
  })
  .strict();
export const engagementPreviewRequestSchema = z
  .object({ context: engagementContextSchema })
  .strict();
export const engagementPreviewResponseSchema = z
  .object({
    preview: z
      .object({
        creativeId: z.string().min(1),
        placementId: z.string().min(1),
        name: z.string().min(1),
        kind: engagementPlacementKindSchema,
        content: engagementContentSchema,
        trigger: engagementTriggerSchema,
        action: engagementActionSchema,
        actionUrl: z.string().min(1).nullable(),
        wouldShow: z.boolean(),
        reasons: z.array(z.string().min(1)),
      })
      .strict(),
  })
  .strict();
export const engagementCandidateSchema = z
  .object({
    creativeId: z.string().min(1),
    placementId: z.string().min(1),
    name: z.string().min(1),
    kind: engagementPlacementKindSchema,
    slot: z.string().min(1),
    priority: z.number().int().min(0),
    groupKey: z.string().min(1),
    content: engagementContentSchema,
    trigger: engagementTriggerSchema,
    action: engagementActionSchema,
    actionUrl: z.string().min(1).nullable(),
    schedule: engagementScheduleSchema,
    caps: engagementCapsSchema,
    persistentRulesSkipped: z.boolean(),
  })
  .strict();
export const engagementSkipSchema = z
  .object({
    creativeId: z.string().min(1),
    placementId: z.string().min(1),
    reason: z.string().min(1),
  })
  .strict();
export const engagementCandidatesResponseSchema = z
  .object({
    winner: engagementCandidateSchema.nullable(),
    winners: z.array(engagementCandidateSchema),
    skipped: z.array(engagementSkipSchema),
  })
  .strict();
export const engagementDisplayRequestSchema = engagementContextSchema
  .extend({ visible: z.boolean() })
  .strict();
export const engagementDisplayResponseSchema = z
  .object({
    counted: z.boolean(),
    reason: z.string().min(1).nullable(),
    creativeId: z.string().min(1),
    exposureId: z.string().min(1).nullable(),
    shown: z.number().int().nonnegative().nullable(),
    replayed: z.boolean(),
  })
  .strict();
export const engagementDismissRequestSchema = engagementContextSchema;
export const engagementDismissResponseSchema = z
  .object({
    creativeId: z.string().min(1),
    dismissedAt: z.number().int().nonnegative(),
    dismissMinutes: z.number().int().nonnegative(),
  })
  .strict();

export type EngagementPlacementListResponse = z.infer<typeof engagementPlacementListResponseSchema>;
export type EngagementPlacementResponse = z.infer<typeof engagementPlacementResponseSchema>;
export type EngagementCreativeResponse = z.infer<typeof engagementCreativeResponseSchema>;
export type EngagementCreativeScheduleResponse = z.infer<
  typeof engagementCreativeScheduleResponseSchema
>;
export type EngagementCreativeDetailResponse = z.infer<
  typeof engagementCreativeDetailResponseSchema
>;
export type EngagementPreviewResponse = z.infer<typeof engagementPreviewResponseSchema>;
export type EngagementCandidatesResponse = z.infer<typeof engagementCandidatesResponseSchema>;
export type EngagementDisplayResponse = z.infer<typeof engagementDisplayResponseSchema>;
export type EngagementDismissResponse = z.infer<typeof engagementDismissResponseSchema>;

export const offerKindSchema = z.enum(["percent", "fixed"]);
export type OfferKind = z.infer<typeof offerKindSchema>;
export const offerStateSchema = z.enum(["scheduled", "active", "expired", "archived"]);
export type OfferState = z.infer<typeof offerStateSchema>;
export const offerRuleSchema = z
  .object({
    services: z.array(z.string().min(1).max(120)).max(100).default([]),
    minSubtotal: z.number().int().min(0).max(1_000_000_000).default(0),
    minQuantity: z.number().int().min(1).max(10_000).default(1),
    reservationMinutes: z.number().int().min(1).max(120).default(15),
  })
  .strict();
export type OfferRule = z.infer<typeof offerRuleSchema>;
const offerRuleInputSchema = z
  .object({
    services: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
    minSubtotal: z.number().int().min(0).max(1_000_000_000).optional(),
    minQuantity: z.number().int().min(1).max(10_000).optional(),
    reservationMinutes: z.number().int().min(1).max(120).optional(),
  })
  .strict();
export const offerSchema = z
  .object({
    id: z.string().min(1),
    code: z.string().min(3).max(40),
    kind: offerKindSchema,
    amount: z.number().int().positive(),
    currency: z.string().length(3).nullable(),
    rule: offerRuleSchema,
    starts: z.number().int().nonnegative(),
    ends: z.number().int().nonnegative(),
    totalLimit: z.number().int().positive().nullable(),
    personLimit: z.number().int().positive().nullable(),
    archivedAt: z.number().int().nonnegative().nullable(),
    state: offerStateSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Offer = z.infer<typeof offerSchema>;
export const offerUsageSchema = z
  .object({
    activeReservations: z.number().int().nonnegative(),
    consumedRedemptions: z.number().int().nonnegative(),
    remainingTotal: z.number().int().nonnegative().nullable(),
  })
  .strict();
export const offerViewSchema = offerSchema.extend({ usage: offerUsageSchema }).strict();
export type OfferView = z.infer<typeof offerViewSchema>;
export const offerCreateRequestSchema = z
  .object({
    code: z.string().trim().min(3).max(40),
    kind: offerKindSchema,
    amount: z.number().int().positive().max(1_000_000_000),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{3}$/)
      .optional(),
    rule: offerRuleInputSchema.optional(),
    starts: z.number().int().nonnegative(),
    ends: z.number().int().nonnegative(),
    totalLimit: z.number().int().positive().max(1_000_000_000).optional(),
    personLimit: z.number().int().positive().max(1_000_000_000).optional(),
  })
  .strict();
export const offerResponseSchema = z.object({ offer: offerViewSchema }).strict();
export type OfferResponse = z.infer<typeof offerResponseSchema>;
export const offerListResponseSchema = z.object({ offers: z.array(offerViewSchema) }).strict();
export type OfferListResponse = z.infer<typeof offerListResponseSchema>;
export const offerRedemptionStateSchema = z.enum(["reserved", "consumed", "released", "expired"]);
export type OfferRedemptionState = z.infer<typeof offerRedemptionStateSchema>;
export const offerRedemptionSchema = z
  .object({
    id: z.string().min(1),
    offerId: z.string().min(1),
    orderKey: z.string().min(1),
    pricingVersion: z.string().min(1),
    subtotal: z.number().int().nonnegative(),
    discount: z.number().int().nonnegative(),
    currency: z.string().length(3),
    state: offerRedemptionStateSchema,
    until: z.number().int().nonnegative(),
    consumedAt: z.number().int().nonnegative().nullable(),
    releasedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type OfferRedemption = z.infer<typeof offerRedemptionSchema>;
export const offerDetailResponseSchema = z
  .object({ offer: offerViewSchema, redemptions: z.array(offerRedemptionSchema) })
  .strict();
export type OfferDetailResponse = z.infer<typeof offerDetailResponseSchema>;
export const offerBasketItemSchema = z
  .object({
    serviceId: z.string().min(1).max(120),
    locationId: z.string().min(1).max(120),
    quantity: z.number().int().min(1).max(100),
  })
  .strict();
export const offerQuoteRequestSchema = z
  .object({
    items: z.array(offerBasketItemSchema).min(1).max(50),
    code: z.string().trim().min(3).max(40).optional(),
  })
  .strict();
export const offerQuoteOptionSchema = z
  .object({
    offerId: z.string().min(1),
    code: z.string().min(1),
    kind: offerKindSchema,
    amount: z.number().int().positive(),
    discount: z.number().int().nonnegative(),
    currency: z.string().length(3),
    subtotal: z.number().int().nonnegative(),
    eligibleSubtotal: z.number().int().nonnegative(),
    eligibleQuantity: z.number().int().nonnegative(),
    starts: z.number().int().nonnegative(),
    ends: z.number().int().nonnegative(),
  })
  .strict();
export const offerQuoteResponseSchema = z
  .object({
    basket: z
      .object({
        lines: z.array(
          z
            .object({
              serviceId: z.string().min(1),
              locationId: z.string().min(1),
              quantity: z.number().int().positive(),
              unitAmount: z.number().int().nonnegative(),
              lineTotal: z.number().int().nonnegative(),
            })
            .strict(),
        ),
        subtotal: z.number().int().nonnegative(),
        currency: z.string().length(3),
      })
      .strict(),
    best: offerQuoteOptionSchema.nullable(),
    eligible: z.array(offerQuoteOptionSchema),
    exclusions: z.array(
      z
        .object({
          offerId: z.string().min(1),
          code: z.string().min(1),
          reason: z.string().min(1),
        })
        .strict(),
    ),
  })
  .strict();
export type OfferQuoteResponse = z.infer<typeof offerQuoteResponseSchema>;
export const offerReserveRequestSchema = z
  .object({
    orderKey: z.string().trim().min(8).max(120),
    pricingVersion: z.string().trim().min(1).max(120),
    customerKey: z.string().trim().min(1).max(160).optional(),
    items: z.array(offerBasketItemSchema).min(1).max(50),
  })
  .strict();
export const offerReservationResponseSchema = z
  .object({
    reservationId: z.string().min(1),
    offerId: z.string().min(1),
    discount: z.number().int().nonnegative(),
    until: z.number().int().nonnegative(),
    state: offerRedemptionStateSchema,
    currency: z.string().length(3),
    orderKey: z.string().min(1),
    pricingVersion: z.string().min(1),
    subtotal: z.number().int().nonnegative(),
    replayed: z.boolean(),
  })
  .strict();
export type OfferReservationResponse = z.infer<typeof offerReservationResponseSchema>;
export const offerConsumeRequestSchema = z
  .object({
    orderKey: z.string().trim().min(8).max(120),
    pricingVersion: z.string().trim().min(1).max(120).optional(),
  })
  .strict();
export const offerConsumeResponseSchema = z
  .object({
    redemptionId: z.string().min(1),
    offerId: z.string().min(1),
    orderKey: z.string().min(1),
    discount: z.number().int().nonnegative(),
    currency: z.string().length(3),
    state: z.literal("consumed"),
    consumedAt: z.number().int().nonnegative(),
    replayed: z.boolean(),
  })
  .strict();
export const offerReleaseRequestSchema = z
  .object({ orderKey: z.string().trim().min(8).max(120) })
  .strict();
export const offerReleaseResponseSchema = z
  .object({
    redemptionId: z.string().min(1),
    offerId: z.string().min(1),
    orderKey: z.string().min(1),
    state: offerRedemptionStateSchema,
    releasedAt: z.number().int().nonnegative().nullable(),
    replayed: z.boolean(),
  })
  .strict();
export const publicOfferRuleSchema = z
  .object({
    services: z.array(z.string().min(1)).max(100),
    minSubtotal: z.number().int().nonnegative(),
    minQuantity: z.number().int().positive(),
  })
  .strict();
export const publicOfferSchema = z
  .object({
    id: z.string().min(1),
    code: z.string().min(1),
    kind: offerKindSchema,
    amount: z.number().int().positive(),
    currency: z.string().length(3).nullable(),
    rule: publicOfferRuleSchema,
    starts: z.number().int().nonnegative(),
    ends: z.number().int().nonnegative(),
  })
  .strict();
export const publicOfferListResponseSchema = z
  .object({ offers: z.array(publicOfferSchema) })
  .strict();

export const funnelStepKindSchema = z.enum(["page", "form_submission", "booking", "confirmation"]);
export type FunnelStepKind = z.infer<typeof funnelStepKindSchema>;
export const funnelJourneyStateSchema = z.enum(["active", "completed", "abandoned"]);
export type FunnelJourneyState = z.infer<typeof funnelJourneyStateSchema>;
export const funnelStepSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z][a-z0-9_-]*$/),
    label: z.string().trim().min(1).max(160),
    kind: funnelStepKindSchema,
    source: z.string().trim().min(1).max(200),
    optional: z.boolean().optional(),
    next: z.array(z.string().min(1).max(80)).max(30).optional(),
  })
  .strict();
export type FunnelStep = z.infer<typeof funnelStepSchema>;
export const funnelVersionCreateRequestSchema = z
  .object({
    steps: z.array(funnelStepSchema).min(2).max(30),
    goal: z.string().trim().min(1).max(80),
    inactivityMin: z.number().int().min(1).max(10_080),
  })
  .strict();
export type FunnelVersionCreateRequest = z.infer<typeof funnelVersionCreateRequestSchema>;
export const funnelVersionSchema = z
  .object({
    id: z.string().min(1),
    key: z.string().min(1),
    version: z.number().int().positive(),
    steps: z.array(funnelStepSchema),
    goal: z.string().min(1),
    inactivityMin: z.number().int().positive(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type FunnelVersion = z.infer<typeof funnelVersionSchema>;
export const funnelVersionResponseSchema = z.object({ version: funnelVersionSchema }).strict();
export type FunnelVersionResponse = z.infer<typeof funnelVersionResponseSchema>;
export const funnelListResponseSchema = z
  .object({
    funnels: z.array(
      z
        .object({
          key: z.string().min(1),
          versions: z.array(funnelVersionSchema),
        })
        .strict(),
    ),
  })
  .strict();
export type FunnelListResponse = z.infer<typeof funnelListResponseSchema>;
export const funnelJourneySchema = z
  .object({
    id: z.string().min(1),
    versionId: z.string().min(1),
    correlation: z.string().min(1),
    state: funnelJourneyStateSchema,
    lastAt: z.number().int().nonnegative(),
    completedAt: z.number().int().nonnegative().nullable(),
    abandonedAt: z.number().int().nonnegative().nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type FunnelJourney = z.infer<typeof funnelJourneySchema>;
export const funnelFactSchema = z
  .object({
    id: z.string().min(1),
    stepKey: z.string().min(1),
    sourceKey: z.string().min(1),
    kind: z.string().min(1),
    entityId: z.string().min(1),
    occurredAt: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export const funnelFactRequestSchema = z
  .object({
    correlation: z.string().trim().min(8).max(120),
    stepKey: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z][a-z0-9_-]*$/),
    sourceKey: z.string().trim().min(1).max(200),
    path: z.string().trim().min(1).max(500).optional(),
    submissionId: z.string().min(1).max(120).optional(),
    bookingId: z.string().min(1).max(120).optional(),
  })
  .strict();
export type FunnelFactRequest = z.infer<typeof funnelFactRequestSchema>;
export const funnelFactResponseSchema = z
  .object({
    journey: funnelJourneySchema,
    fact: funnelFactSchema,
    state: funnelJourneyStateSchema,
    completed: z.boolean(),
    replayed: z.boolean(),
  })
  .strict();
export type FunnelFactResponse = z.infer<typeof funnelFactResponseSchema>;
export const funnelReportStepSchema = z
  .object({
    stepKey: z.string().min(1),
    label: z.string().min(1),
    kind: funnelStepKindSchema,
    source: z.string().min(1),
    optional: z.boolean(),
    reached: z.number().int().nonnegative(),
    dropOff: z.number().int().nonnegative(),
    conversionBps: z.number().int().min(0).max(10_000).nullable(),
  })
  .strict();
export const funnelReportResponseSchema = z
  .object({
    key: z.string().min(1),
    versionId: z.string().min(1),
    version: z.number().int().positive(),
    window: z
      .object({ from: z.number().int().nonnegative(), to: z.number().int().nonnegative() })
      .strict(),
    denominator: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    abandoned: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    completionBps: z.number().int().min(0).max(10_000).nullable(),
    steps: z.array(funnelReportStepSchema),
    privacy: z
      .object({
        journeys: z.number().int().nonnegative(),
        correlatedJourneys: z.number().int().nonnegative(),
        pageFacts: z.number().int().nonnegative(),
        verifiedEntityFacts: z.number().int().nonnegative(),
        totalFacts: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export type FunnelReportResponse = z.infer<typeof funnelReportResponseSchema>;

export const experimentKindSchema = z.enum(["page", "headline", "form", "offer"]);
export type ExperimentKind = z.infer<typeof experimentKindSchema>;
export const experimentStateSchema = z.enum(["draft", "running", "ended"]);
export type ExperimentState = z.infer<typeof experimentStateSchema>;
export const experimentGoalSchema = z.enum([
  "form_submission",
  "booking_confirmed",
  "offer_redeemed",
  "funnel_completed",
]);
export type ExperimentGoal = z.infer<typeof experimentGoalSchema>;
export const experimentVariantContentSchema = z
  .object({
    title: z.string().trim().min(1).max(160),
    body: z.string().trim().max(600).optional(),
    ctaLabel: z.string().trim().min(1).max(40).optional(),
  })
  .strict();
export const experimentVariantSchema = z
  .object({
    key: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[a-z][a-z0-9_-]*$/),
    label: z.string().trim().min(1).max(160),
    content: experimentVariantContentSchema,
    formId: z.string().min(1).max(120).optional(),
    offerId: z.string().min(1).max(120).optional(),
    creativeId: z.string().min(1).max(120).optional(),
    designRevisionId: z.string().min(1).max(120).optional(),
  })
  .strict();
export type ExperimentVariant = z.infer<typeof experimentVariantSchema>;
export const experimentWeightSchema = z
  .object({
    key: z.string().min(1).max(80),
    weightBps: z.number().int().min(0).max(10_000),
  })
  .strict();
export type ExperimentWeight = z.infer<typeof experimentWeightSchema>;
export const experimentSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    target: z.string().min(1),
    kind: experimentKindSchema,
    exclusionGroup: z.string().min(1),
    variants: z.array(experimentVariantSchema),
    controlKey: z.string().min(1),
    weights: z.array(experimentWeightSchema).nullable(),
    goal: experimentGoalSchema.nullable(),
    state: experimentStateSchema,
    startAt: z.number().int().nonnegative().nullable(),
    endAt: z.number().int().nonnegative().nullable(),
    conversionWindowMs: z.number().int().positive().nullable(),
    outcome: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .strict();
export type Experiment = z.infer<typeof experimentSchema>;
export const experimentResponseSchema = z.object({ experiment: experimentSchema }).strict();
export type ExperimentResponse = z.infer<typeof experimentResponseSchema>;
export const experimentListResponseSchema = z
  .object({ experiments: z.array(experimentSchema) })
  .strict();
export type ExperimentListResponse = z.infer<typeof experimentListResponseSchema>;
export const experimentCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    target: z.string().trim().min(1).max(200),
    kind: experimentKindSchema,
    exclusionGroup: z.string().trim().min(2).max(80),
    variants: z.array(experimentVariantSchema).min(2).max(10),
    controlKey: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type ExperimentCreateRequest = z.infer<typeof experimentCreateRequestSchema>;
export const experimentStartRequestSchema = z
  .object({
    weights: z.array(experimentWeightSchema).min(2).max(10),
    goal: experimentGoalSchema,
    window: z
      .object({
        start: z.number().int().nonnegative(),
        end: z.number().int().nonnegative(),
      })
      .strict(),
    conversionWindowMs: z.number().int().min(1000).max(7_776_000_000).optional(),
  })
  .strict();
export type ExperimentStartRequest = z.infer<typeof experimentStartRequestSchema>;
export const experimentEndRequestSchema = z
  .object({
    decision: z.enum(["restore_control", "release_variant"]),
    variantKey: z.string().min(1).max(80).optional(),
  })
  .strict();
export const experimentPreviewRequestSchema = z
  .object({ device: z.enum(["mobile", "desktop"]).default("desktop") })
  .strict();
export type ExperimentPreviewRequest = z.infer<typeof experimentPreviewRequestSchema>;
export const experimentPreviewVariantSchema = experimentVariantSchema
  .extend({ weightBps: z.number().int().min(0).max(10_000).nullable() })
  .strict();
export const experimentPreviewResponseSchema = z
  .object({
    experimentId: z.string().min(1),
    name: z.string().min(1),
    target: z.string().min(1),
    kind: experimentKindSchema,
    exclusionGroup: z.string().min(1),
    controlKey: z.string().min(1),
    state: experimentStateSchema,
    device: z.enum(["mobile", "desktop"]),
    weightsFrozen: z.boolean(),
    variants: z.array(experimentPreviewVariantSchema),
  })
  .strict();
export type ExperimentPreviewResponse = z.infer<typeof experimentPreviewResponseSchema>;
export const experimentResolveResponseSchema = z
  .object({
    experimentId: z.string().min(1),
    target: z.string().min(1),
    variantKey: z.string().min(1),
    variant: experimentVariantSchema,
    assignmentId: z.string().min(1).nullable(),
    assigned: z.boolean(),
    measured: z.boolean(),
    exposed: z.boolean(),
    reason: z.string().min(1).nullable(),
  })
  .strict();
export type ExperimentResolveResponse = z.infer<typeof experimentResolveResponseSchema>;
export const experimentExposeResponseSchema = z
  .object({
    counted: z.boolean(),
    reason: z.string().min(1).nullable(),
    experimentId: z.string().min(1),
    assignmentId: z.string().min(1).nullable(),
    variant: z.string().min(1).nullable(),
    exposedAt: z.number().int().nonnegative().nullable(),
    replayed: z.boolean(),
  })
  .strict();
export type ExperimentExposeResponse = z.infer<typeof experimentExposeResponseSchema>;
export const experimentConversionRequestSchema = z
  .object({ factKey: z.string().trim().min(1).max(160) })
  .strict();
export const experimentConversionResponseSchema = z
  .object({
    counted: z.boolean(),
    reason: z.string().min(1).nullable(),
    experimentId: z.string().min(1),
    assignmentId: z.string().min(1).nullable(),
    conversionId: z.string().min(1).nullable(),
    goal: experimentGoalSchema.nullable(),
    factKey: z.string().min(1).nullable(),
    occurredAt: z.number().int().nonnegative().nullable(),
    replayed: z.boolean(),
  })
  .strict();
export type ExperimentConversionResponse = z.infer<typeof experimentConversionResponseSchema>;
export const experimentReportVariantSchema = z
  .object({
    key: z.string().min(1),
    label: z.string().min(1),
    weightBps: z.number().int().min(0).max(10_000),
    assigned: z.number().int().nonnegative(),
    exposed: z.number().int().nonnegative(),
    converted: z.number().int().nonnegative(),
    exposureRateBps: z.number().int().min(0).max(10_000).nullable(),
    conversionRateBps: z.number().int().min(0).max(10_000).nullable(),
    insufficientData: z.boolean(),
  })
  .strict();
export const experimentReportResponseSchema = z
  .object({
    experimentId: z.string().min(1),
    name: z.string().min(1),
    state: experimentStateSchema,
    goal: experimentGoalSchema.nullable(),
    exclusionGroup: z.string().min(1),
    minSample: z.number().int().positive(),
    weightsFrozen: z.boolean(),
    window: z
      .object({
        start: z.number().int().nonnegative().nullable(),
        end: z.number().int().nonnegative().nullable(),
        conversionWindowMs: z.number().int().positive().nullable(),
      })
      .strict(),
    totals: z
      .object({
        assigned: z.number().int().nonnegative(),
        exposed: z.number().int().nonnegative(),
        converted: z.number().int().nonnegative(),
      })
      .strict(),
    variants: z.array(experimentReportVariantSchema),
  })
  .strict();
export type ExperimentReportResponse = z.infer<typeof experimentReportResponseSchema>;
