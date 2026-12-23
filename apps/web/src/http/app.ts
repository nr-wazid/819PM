import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { ClaimError } from "@sbp/auth";
import type { BusinessContact } from "@sbp/contracts";
import {
  acknowledgeSecurityAlertRequestSchema,
  acknowledgeSecurityAlertResponseSchema,
  acknowledgeSessionWarningResponseSchema,
  apiCredentialCreateRequestSchema,
  apiCredentialListResponseSchema,
  apiCredentialResponseSchema,
  apiCredentialSummaryResponseSchema,
  apiErrorCodeSchema,
  apiErrorResponseSchema,
  apiVersionResponseSchema,
  assetBatchCreateRequestSchema,
  assetBatchItemSchema,
  assetBatchListResponseSchema,
  assetBatchResponseSchema,
  assetBatchRetryResponseSchema,
  assetBatchSchema,
  assetCreateRequestSchema,
  assetDetailResponseSchema,
  assetFinalizeRequestSchema,
  assetFinalizeResponseSchema,
  assetListResponseSchema,
  assetResponseSchema,
  assetSchema,
  assetUpdateRequestSchema,
  auditListResponseSchema,
  authorizeResponseSchema,
  backupCreateRequestSchema,
  backupCreateResponseSchema,
  backupDetailResponseSchema,
  backupListResponseSchema,
  brandIssueSchema,
  brandPreviewResponseSchema,
  brandRevisionCreateRequestSchema,
  brandRevisionCreateResponseSchema,
  brandRevisionListResponseSchema,
  brandRevisionResponseSchema,
  brandRevisionSchema,
  businessProfileResponseSchema,
  businessSchema,
  businessUpdateRequestSchema,
  type CrmIntakeRequest,
  type CrmSegmentRules,
  catalogCategoryCreateRequestSchema,
  catalogCategoryListResponseSchema,
  catalogCategoryResponseSchema,
  catalogCategoryUpdateRequestSchema,
  catalogExtraCreateRequestSchema,
  catalogExtraResponseSchema,
  catalogOfferingHistoryResponseSchema,
  catalogOfferingSnapshotResponseSchema,
  catalogOfferingUpsertRequestSchema,
  catalogOfferingUpsertResponseSchema,
  catalogPackageLineCreateRequestSchema,
  catalogPackageLineResponseSchema,
  catalogPublicResponseSchema,
  catalogServiceCreateRequestSchema,
  catalogServiceDetailResponseSchema,
  catalogServiceListResponseSchema,
  catalogServiceResponseSchema,
  catalogServiceUpdateRequestSchema,
  claimOwnerRequestSchema,
  claimOwnerResponseSchema,
  cmsBindingCreateRequestSchema,
  cmsBindingListResponseSchema,
  cmsBindingResponseSchema,
  cmsEntryCreateRequestSchema,
  cmsEntryCreateResponseSchema,
  cmsEntryDetailResponseSchema,
  cmsEntryListResponseSchema,
  cmsEntryPublishRequestSchema,
  cmsEntryPublishResponseSchema,
  cmsEntryUnpublishRequestSchema,
  cmsEntryUnpublishResponseSchema,
  cmsPublicationListResponseSchema,
  cmsPublicationSchema,
  cmsSchemaSchema,
  collectionCreateRequestSchema,
  collectionListResponseSchema,
  collectionPresetListResponseSchema,
  collectionResponseSchema,
  collectionSchema,
  connectionCreateRequestSchema,
  connectionDisconnectResponseSchema,
  connectionListResponseSchema,
  connectionSummarySchema,
  connectionTestResponseSchema,
  crmContactDetailResponseSchema,
  crmContactListResponseSchema,
  crmIntakeRequestSchema,
  crmIntakeResponseSchema,
  crmLeadAssignRequestSchema,
  crmLeadResponseSchema,
  crmLeadStageRequestSchema,
  crmMergeRequestSchema,
  crmMergeResponseSchema,
  crmMergeReverseResponseSchema,
  crmNoteCreateRequestSchema,
  crmNoteResponseSchema,
  crmPipelineResponseSchema,
  crmPublicEnquiryRequestSchema,
  crmPublicEnquiryResponseSchema,
  crmReviewListResponseSchema,
  crmReviewResolveRequestSchema,
  crmReviewResponseSchema,
  crmScoreRuleCreateRequestSchema,
  crmScoreRuleDeleteResponseSchema,
  crmScoreRuleListResponseSchema,
  crmScoreRuleResponseSchema,
  crmScoreRuleUpdateRequestSchema,
  crmSegmentCreateRequestSchema,
  crmSegmentDeleteResponseSchema,
  crmSegmentListResponseSchema,
  crmSegmentMembersResponseSchema,
  crmSegmentResponseSchema,
  crmSegmentRulesSchema,
  crmSegmentUpdateRequestSchema,
  crmStageCreateRequestSchema,
  crmStageDeleteResponseSchema,
  crmStageListResponseSchema,
  crmStageResponseSchema,
  crmStageUpdateRequestSchema,
  departmentCreateRequestSchema,
  departmentResponseSchema,
  departmentSchema,
  departmentUpdateRequestSchema,
  designCreateRequestSchema,
  designDetailResponseSchema,
  designIssueSchema,
  designListResponseSchema,
  designReleaseResponseSchema,
  designResponseSchema,
  designRevisionCreateRequestSchema,
  designRevisionCreateResponseSchema,
  designRevisionSchema,
  designSchema,
  developerClientCreateRequestSchema,
  developerClientListResponseSchema,
  developerClientResponseSchema,
  developerClientSummaryResponseSchema,
  developerOperationsResponseSchema,
  developerTraceResponseSchema,
  diagnosticsExportResponseSchema,
  exportRequestSchema,
  exportResponseSchema,
  extensionCandidateSchema,
  extensionListResponseSchema,
  extensionPreviewRequestSchema,
  extensionResponseSchema,
  folderCreateRequestSchema,
  folderDeleteResponseSchema,
  folderListResponseSchema,
  folderResponseSchema,
  folderSchema,
  folderUpdateRequestSchema,
  grantChangeRequestSchema,
  grantChangeResponseSchema,
  type HealthCheck,
  healthDetailResponseSchema,
  helpProgressRequestSchema,
  helpProgressResponseSchema,
  helpResponseSchema,
  hoursConfigResponseSchema,
  hoursUpdateRequestSchema,
  hoursUpdateResponseSchema,
  inboundResponseSchema,
  installationResponseSchema,
  integrationDeliveryRequestSchema,
  integrationDeliveryResponseSchema,
  jobCancelRequestSchema,
  jobCancelResponseSchema,
  jobListResponseSchema,
  jobRetryRequestSchema,
  jobRetryResponseSchema,
  localeListResponseSchema,
  localeResponseSchema,
  localeTagSchema,
  localeUpdateRequestSchema,
  localizationFormatResponseSchema,
  localizationLinksResponseSchema,
  localizationResolveResponseSchema,
  locationCreateRequestSchema,
  locationDepartmentsResponseSchema,
  locationResponseSchema,
  locationSchema,
  locationUpdateRequestSchema,
  markNoticeReadRequestSchema,
  markNoticeReadResponseSchema,
  menuCreateRequestSchema,
  menuDetailResponseSchema,
  menuListResponseSchema,
  menuPublishResponseSchema,
  menuResponseSchema,
  menuRevisionCreateRequestSchema,
  menuRevisionCreateResponseSchema,
  menuRevisionSchema,
  menuSchema,
  menuUnresolvedSchema,
  moduleListResponseSchema,
  moduleTransitionRequestSchema,
  moduleTransitionResponseSchema,
  noticeListResponseSchema,
  outboundDeliveryDispositionSchema,
  outboundDeliveryEnqueueResponseSchema,
  outboundDeliveryRequestSchema,
  outboundDeliveryRetryResponseSchema,
  outboundSubscriptionDisableResponseSchema,
  outboundSubscriptionResponseSchema,
  outboundSubscriptionSecretResponseSchema,
  outboundSubscriptionUpsertRequestSchema,
  PRIVACY_CHANNEL_DEFAULTS,
  preferencesListResponseSchema,
  preferenceUpdateRequestSchema,
  preferenceUpdateResponseSchema,
  presetApplyRequestSchema,
  presetApplyResponseSchema,
  presetKeySchema,
  presetListResponseSchema,
  providerProbeRequestSchema,
  providerProbeResponseSchema,
  publicAssetListResponseSchema,
  publicBusinessResponseSchema,
  publicHoursPreviewResponseSchema,
  publicLocaleListResponseSchema,
  publicLocationHoursResponseSchema,
  publicSiteErrorResponseSchema,
  publicSiteLegalPageResponseSchema,
  publicSiteScriptsResponseSchema,
  restoreCreateRequestSchema,
  restoreCutoverRequestSchema,
  restoreListResponseSchema,
  restoreResponseSchema,
  roleListResponseSchema,
  rolePreviewResponseSchema,
  roleUpsertRequestSchema,
  roleUpsertResponseSchema,
  type SiteManifest,
  scheduleCancelResponseSchema,
  scheduleCreateRequestSchema,
  scheduleListResponseSchema,
  scheduleResponseSchema,
  scheduleSchema,
  schemaResponseSchema,
  schemaUpdateRequestSchema,
  scopeRecordCreateRequestSchema,
  scopeRecordListResponseSchema,
  scopeRecordSchema,
  searchClickRequestSchema,
  searchClickResponseSchema,
  searchRefreshRequestSchema,
  searchRefreshResponseSchema,
  searchReindexRequestSchema,
  searchReindexResponseSchema,
  searchResponseSchema,
  searchScopeSchema,
  securityAlertListResponseSchema,
  securityAlertSchema,
  seoDiagnosticsResponseSchema,
  seoMetaOverviewResponseSchema,
  seoMetaUpdateRequestSchema,
  seoMetaUpdateResponseSchema,
  seoPublicPageSchema,
  seoScanEnqueueRequestSchema,
  seoScanEnqueueResponseSchema,
  seoSubjectSchema,
  sessionWarningListResponseSchema,
  sessionWarningSchema,
  setupCheckRequestSchema,
  setupCheckResponseSchema,
  setupDomainChallengeRequestSchema,
  setupDomainChallengeSchema,
  setupDomainsResponseSchema,
  setupDomainVerifyRequestSchema,
  setupDomainVerifyResponseSchema,
  setupOverviewResponseSchema,
  setupSkipRequestSchema,
  setupStatusResponseSchema,
  shortLinkCreateRequestSchema,
  shortLinkCreateResponseSchema,
  shortLinkDomainListResponseSchema,
  shortLinkListResponseSchema,
  shortLinkQrExportFormatSchema,
  shortLinkQrResponseSchema,
  shortLinkResponseSchema,
  shortLinkScanTestResponseSchema,
  shortLinkUpdateRequestSchema,
  shortLinkUpdateResponseSchema,
  shortLinkUtmPresetCreateRequestSchema,
  shortLinkUtmPresetDeleteResponseSchema,
  shortLinkUtmPresetListResponseSchema,
  shortLinkUtmPresetResponseSchema,
  shortLinkUtmPresetUpdateRequestSchema,
  siteActivateRequestSchema,
  siteActivateResponseSchema,
  siteCookieCategoryListResponseSchema,
  siteErrorListResponseSchema,
  siteErrorResponseSchema,
  siteErrorUpdateRequestSchema,
  siteLegalPageCreateRequestSchema,
  siteLegalPageKindSchema,
  siteLegalPageListResponseSchema,
  siteLegalPageResponseSchema,
  siteLiveResponseSchema,
  siteMaintenanceNoticeSchema,
  siteMaintenancePolicyResponseSchema,
  siteMaintenanceUpdateRequestSchema,
  siteMaintenanceUpdateResponseSchema,
  siteManifestSchema,
  sitePageKeySchema,
  sitePageListResponseSchema,
  sitePageResponseSchema,
  sitePageUpdateRequestSchema,
  sitePreviewRequestSchema,
  sitePreviewResponseSchema,
  sitePublicPageResponseSchema,
  sitePublicRedirectResponseSchema,
  sitePublicStatusSchema,
  siteRefreshRequestSchema,
  siteRefreshResponseSchema,
  siteReleaseCreateRequestSchema,
  siteReleaseCreateResponseSchema,
  siteReleaseDetailResponseSchema,
  siteReleaseListResponseSchema,
  siteReleaseSchema,
  siteScheduleCreateRequestSchema,
  siteScheduleListResponseSchema,
  siteScheduleResponseSchema,
  siteScheduleSchema,
  siteScriptApprovalRequestSchema,
  siteScriptCreateRequestSchema,
  siteScriptListResponseSchema,
  siteScriptPlacementSchema,
  siteScriptResponseSchema,
  siteScriptUpdateRequestSchema,
  templateApplyRequestSchema,
  templateApplyResponseSchema,
  templateCreateRequestSchema,
  templateCreateResponseSchema,
  templateDetailResponseSchema,
  templateListResponseSchema,
  templatePreviewResponseSchema,
  templateVersionCreateRequestSchema,
  templateVersionResponseSchema,
  thirdPartyModuleManifestSchema,
  thirdPartyModuleRegistrationRequestSchema,
  thirdPartyModuleResponseSchema,
  thirdPartyModuleValidationResponseSchema,
  translationApproveRequestSchema,
  translationApproveResponseSchema,
  translationQueueResponseSchema,
  translationSaveResponseSchema,
  translationSourceListResponseSchema,
  translationSourceResponseSchema,
  translationSourceUpsertRequestSchema,
  translationSubjectSchema,
  translationUpsertRequestSchema,
  uploadCreateRequestSchema,
  uploadResponseSchema,
  uploadSchema,
  variantSchema,
} from "@sbp/contracts";
import {
  adaptMenuTree,
  adaptStudioTree,
  buildShortLinkDestination,
  buildShortLinkPath,
  CMS_COLLECTION_PRESETS,
  type CmsFieldDefinition,
  createObjectStorage,
  detectImageContentType,
  formatLocalizedDateTime,
  formatLocalizedMoney,
  formatLocalizedNumber,
  hashSitePassword,
  inspectMediaUpload,
  isDynamicSitePath,
  isReservedSitePath,
  isValidTimeZone,
  localCalendarNow,
  localeDirection,
  localizedLongTextSample,
  MEDIA_THUMBNAIL_RECIPE,
  type MediaUploadContentType,
  matchesCmsFilter,
  matchSiteRoutePattern,
  mediaKindForContentType,
  moduleActionMatches,
  moduleProvidedActions,
  newId,
  nextScheduleOccurrence,
  normalizeDomainHostname,
  normalizeLocalPath,
  normalizeShortLinkSlug,
  normalizeSitePath,
  parseCalendarDate,
  parseCmsFilter,
  parseHoursTime,
  previewBusinessHours,
  projectHoursRange,
  resolveContact,
  resolveLocalizedFields,
  resolveSiteLayoutChain,
  type ScheduleRule,
  sha256HexBytes,
  shortLinkStatus,
  substituteSiteRouteParams,
  validateBusinessHours,
  validateMenuTree,
  validateShortLinkTarget,
  validateShortLinkUtm,
  validateStudioTree,
  verifySitePassword,
} from "@sbp/core";
import {
  type ApiCredentialRecord,
  type AssetBatchItemRecord,
  type AssetBatchRecord,
  type AssetRecord,
  type AssetVersionRecord,
  type BrandIssueRecord,
  type BrandRevisionRecord,
  type BusinessRecord,
  type CmsBindingRecord,
  type CmsCollectionRecord,
  type CmsEntryRecord,
  type CmsEntryRevisionRecord,
  type CmsPublicationRecord,
  type CmsSchemaFieldRecord,
  type CmsSchemaRecord,
  type ConnectionRecord,
  type DepartmentRecord,
  type DesignIssueRecord,
  type DesignRecord,
  type DesignRevisionRecord,
  type DeveloperClientRecord,
  type FolderRecord,
  type LocaleConfigRecord,
  type LocationRecord,
  type MenuRecord,
  type MenuRevisionRecord,
  type MenuTargetEntityRecord,
  type OutboundSubscriptionRecord,
  type ScheduleRecord,
  type ScopeRecord,
  type SecurityAlertRecord,
  type SessionWarningRecord,
  type SitePageRecord,
  type SiteReleaseRecord,
  type SiteScheduleRecord,
  schemaLevelFor,
  type TimingSpanRecord,
  type TranslationRecord,
  type TranslationSourceRecord,
  type UnitOfWorkContext,
  type UploadRecord,
  type VariantRecord,
} from "@sbp/database";
import {
  evaluatePolicy,
  evaluateResourceAccess,
  NOTICE_KIND_ABILITIES,
  OWNER_BOOTSTRAP_SCOPE_KEY,
  type PolicyResourceContext,
} from "@sbp/permissions";
import { Hono } from "hono";
import { BackupFailure, performBackup, performCutover, performRestore } from "../backup";
import {
  buildAdminServiceDetail,
  buildPublicCatalog,
  catalogCategoryToContract,
  catalogOfferingToContract,
  catalogPackageLineToContract,
  catalogServiceToContract,
  detectPackageCycle,
  validateOfferingPrice,
  validateServiceSchedule,
} from "../catalog";
import {
  buildCmsManifestWithPage,
  cancelPendingCmsExpirationSchedules,
  collectCmsTemplateBindings,
  concreteCmsPage,
  loadCmsTemplate,
  projectCmsTemplateTree,
  publishCmsSiteManifest,
  removeCmsPageFromManifest,
} from "../cms-publication";
import {
  evaluateCrmSegment,
  mergeCrmContacts,
  processCrmIntake,
  recalculateAllLeadScores,
  recalculateLeadScoresForContact,
  resolveCanonicalContact,
  resolveCrmAccess,
  reverseCrmMerge,
} from "../crm";
import {
  DEVELOPER_INTENTS,
  developerClientScopesAreUnique,
  developerOperationsFor,
  developerOperationsResponse,
  evaluateExtensionCandidate,
  extensionListToResponse,
  extensionToResponse,
  redactTraceRecord,
  validateExtensionModuleManifest,
} from "../developer";
import { advanceHelpProgress, resolveHelp } from "../help";
import { decryptSecret, encryptSecret, getProviderAdapter } from "../integrations";
import {
  renderShortLinkQr,
  renderShortLinkQrPng,
  shortLinkQrPayload,
  shortLinkViewFor,
} from "../links";
import { resolvePublishedLanguageLinks } from "../localization-links";
import { applyPresetToConfig, listPresetSummaries, presetToContract } from "../presets";
import { resolvePrivacySubject } from "../privacy-subject";
import type { AppRuntime } from "../runtime";
import { decodeSearchCursor, runAuthorizedSearch, searchDayKey, searchTermKey } from "../search";
import {
  buildPublicSeoPage,
  buildRobotsTxt,
  buildSeoOverview,
  buildSitemapXml,
  loadSeoContext,
  resolveSeoEntry,
} from "../seo";
import {
  buildSetupOverview,
  createDomainChallenge,
  evaluateSetupCompletion,
  normalizeSetupHostname,
  runSetupCheck,
  siteAddressFromDomains,
  skipSetupStep,
  verifyDomainChallenge,
} from "../setup";
import {
  computeScriptDigest,
  cookieCategoryToContract,
  normalizeScriptOrigin,
  publicSiteScript,
  siteLegalPageToContract,
  siteScriptToContract,
} from "../site-admin";
import { buildSiteCandidate } from "../site-build";
import { activatePreparedSiteRelease } from "../site-publish";
import { buildSiteRemovalManifest, validateScheduledPagePublish } from "../site-schedule";
import {
  applyTemplateInstantiation,
  buildTemplatePreview,
  templateSummaryFromRecord,
  validateTemplatePayload,
  versionToContract,
} from "../templates";

export const API_BASE_PATH = "/api/v1";
export const TRACE_HEADER = "x-trace-id";

export interface ApiDependencies {
  readonly getRuntime: () => Promise<AppRuntime>;
}

function errorBody(code: string, message: string, retryable: boolean) {
  const parsed = apiErrorCodeSchema.safeParse(code);
  const safeCode = parsed.success ? parsed.data : "INTERNAL_ERROR";
  const traceId = randomUUID();
  const body = apiErrorResponseSchema.parse({
    code: safeCode,
    message,
    traceId,
    retryable,
  });
  return { traceId, body };
}

function backupFailureBody(error: BackupFailure): {
  status: number;
  code: string;
  message: string;
} {
  if (error.code === "backup_not_found") {
    return { status: 404, code: "BACKUP_NOT_FOUND", message: "That backup does not exist." };
  }
  if (error.code === "restore_not_found") {
    return { status: 404, code: "RESTORE_NOT_FOUND", message: "That restore does not exist." };
  }
  if (error.code === "backup_destination_exists") {
    return {
      status: 409,
      code: "BACKUP_DESTINATION_EXISTS",
      message: "That backup destination already exists.",
    };
  }
  if (error.code === "restore_not_verified") {
    return {
      status: 409,
      code: "RESTORE_NOT_VERIFIED",
      message: "That restore is not verified and cannot cut over.",
    };
  }
  if (error.code === "restore_checklist_required") {
    return {
      status: 400,
      code: "RESTORE_CHECKLIST_REQUIRED",
      message: "Reconcile deletions, external effects and permissions before cutover.",
    };
  }
  if (error.code === "restore_target_mismatch") {
    return {
      status: 409,
      code: "RESTORE_TARGET_MISMATCH",
      message: "Cutover must explicitly name the verified restore target.",
    };
  }
  if (
    error.code === "backup_invalid_destination" ||
    error.code === "restore_invalid_target" ||
    error.code === "restore_invalid_bucket"
  ) {
    return { status: 400, code: "INVALID_REQUEST", message: "Check the target reference." };
  }
  if (
    error.code.startsWith("restore_") ||
    error.code.startsWith("backup_verification") ||
    error.code.startsWith("backup_object_") ||
    error.code.startsWith("backup_database_") ||
    error.code.startsWith("backup_manifest_") ||
    error.code === "recovery_key_unavailable"
  ) {
    return {
      status: 409,
      code: "BACKUP_VERIFICATION_FAILED",
      message: `The backup could not be verified (${error.code}). Live data was not changed.`,
    };
  }
  return {
    status: 500,
    code: "BACKUP_FAILED",
    message: `The backup or restore could not be completed (${error.code}).`,
  };
}

function scopeRecordContext(record: ScopeRecord): PolicyResourceContext {
  return {
    resourceType: "scope_record",
    resourceId: record.id,
    businessKey: record.businessKey,
    ...(record.locationKey ? { locationKey: record.locationKey } : {}),
    ...(record.ownerUserId ? { ownerUserId: record.ownerUserId } : {}),
    ...(record.assignedUserId ? { assignedUserId: record.assignedUserId } : {}),
  };
}

function scopeRecordBody(record: ScopeRecord) {
  return scopeRecordSchema.parse({
    id: record.id,
    businessKey: record.businessKey,
    locationKey: record.locationKey,
    ownerUserId: record.ownerUserId,
    assignedUserId: record.assignedUserId,
    title: record.title,
    detail: record.detail,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function scheduleBody(schedule: ScheduleRecord) {
  return scheduleSchema.parse({
    id: schedule.id,
    name: schedule.name,
    kind: schedule.kind,
    rule: schedule.rule,
    zone: schedule.zone,
    payload: schedule.payload,
    priority: schedule.priority,
    catchUpPolicy: schedule.catchUpPolicy,
    nextAt: schedule.nextAt,
    enabled: schedule.enabled,
    timeoutMs: schedule.timeoutMs,
    concurrencyKey: schedule.concurrencyKey,
    concurrencyLimit: schedule.concurrencyLimit,
    lastTickAt: schedule.lastTickAt,
    lastJobId: schedule.lastJobId,
    createdAt: schedule.createdAt,
    updatedAt: schedule.updatedAt,
    revision: schedule.revision,
  });
}

function projectLocalDate(nowMs: number, zone: string): string {
  return localCalendarNow(nowMs, zone).date;
}

function businessBody(record: BusinessRecord) {
  return businessSchema.parse({
    singleton: record.singleton,
    name: record.name,
    locale: record.locale,
    currency: record.currency,
    contact: record.contact,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function contactChannels(value: Record<string, unknown> | null | undefined): BusinessContact {
  return (value ?? {}) as BusinessContact;
}

function locationBody(record: LocationRecord, businessContact?: Record<string, unknown> | null) {
  return locationSchema.parse({
    id: record.id,
    name: record.name,
    address: record.address,
    zone: record.zone,
    contact: record.contact,
    effectiveContact: resolveContact(
      contactChannels(businessContact),
      contactChannels(record.contact),
    ),
    active: record.active,
    hoursVersion: record.hoursVersion,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function departmentBody(
  record: DepartmentRecord,
  businessContact: Record<string, unknown> | null,
  locationContact: Record<string, unknown>,
) {
  return departmentSchema.parse({
    id: record.id,
    locationId: record.locationId,
    name: record.name,
    contact: record.contact,
    effectiveContact: resolveContact(
      contactChannels(businessContact),
      contactChannels(locationContact),
      contactChannels(record.contact),
    ),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function publicLocationBody(
  record: LocationRecord,
  businessContact?: Record<string, unknown> | null,
) {
  return {
    id: record.id,
    name: record.name,
    address: record.address,
    zone: record.zone,
    effectiveContact: resolveContact(
      contactChannels(businessContact),
      contactChannels(record.contact),
    ),
    active: record.active,
  };
}

function brandIssueBody(issue: BrandIssueRecord) {
  return brandIssueSchema.parse({
    code: issue.code,
    severity: issue.severity,
    token: issue.token,
    relatedToken: issue.relatedToken,
    source: [...issue.source],
    fallback: issue.fallback,
    ratio: issue.ratio,
    message: issue.message,
  });
}

function brandRevisionBody(record: BrandRevisionRecord) {
  return brandRevisionSchema.parse({
    id: record.id,
    parentId: record.parentId,
    tokens: record.tokens,
    resolvedTokens: record.resolvedTokens,
    issues: record.issues.map(brandIssueBody),
    components: record.components,
    logoVersionId: record.logoVersionId,
    state: record.state,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    publishedAt: record.publishedAt,
    revision: record.revision,
  });
}

function cmsSchemaBody(record: CmsSchemaRecord) {
  return cmsSchemaSchema.parse({
    id: record.id,
    collectionKey: record.collectionKey,
    number: record.number,
    fields: record.fields.map((field) => ({
      id: field.id,
      key: field.key,
      label: field.label,
      type: field.type,
      required: field.required,
      unique: field.unique,
      ...(field.options ? { options: [...field.options] } : {}),
    })),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });
}

function cmsCollectionBody(collection: CmsCollectionRecord, activeSchema: CmsSchemaRecord | null) {
  return collectionSchema.parse({
    key: collection.key,
    activeSchema: activeSchema ? cmsSchemaBody(activeSchema) : null,
    createdAt: collection.createdAt,
    updatedAt: collection.updatedAt,
    revision: collection.revision,
  });
}

function cmsBindingBody(record: CmsBindingRecord) {
  return {
    id: record.id,
    collectionKey: record.collectionKey,
    fieldId: record.fieldId,
    consumer: record.consumer,
    createdAt: record.createdAt,
  };
}

function cmsPublicationBody(record: CmsPublicationRecord) {
  return cmsPublicationSchema.parse({
    id: record.id,
    collectionKey: record.collectionKey,
    entryId: record.entryId,
    revisionId: record.revisionId,
    locale: record.locale,
    templatePageKey: record.templatePageKey,
    pageKey: record.pageKey,
    slug: record.slug,
    path: record.path,
    state: record.state,
    expiresAt: record.expiresAt,
    publishedAt: record.publishedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function cmsEntryBody(record: CmsEntryRecord) {
  return {
    id: record.id,
    collectionKey: record.collectionKey,
    headRevisionId: record.headRevisionId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

function cmsRevisionFields(
  data: Readonly<Record<string, unknown>>,
  fieldsById: ReadonlyMap<string, CmsSchemaFieldRecord>,
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [fieldId, value] of Object.entries(data)) {
    const field = fieldsById.get(fieldId);
    fields[field?.key ?? fieldId] = value;
  }
  return fields;
}

function cmsRevisionBody(
  record: CmsEntryRevisionRecord,
  fieldsById: ReadonlyMap<string, CmsSchemaFieldRecord>,
) {
  return {
    id: record.id,
    entryId: record.entryId,
    schemaId: record.schemaId,
    locale: record.locale,
    data: { ...record.data },
    fields: cmsRevisionFields(record.data, fieldsById),
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

function cmsFieldInputProblem(
  fields: readonly { readonly key: string; readonly id?: string }[],
): string | null {
  const keys = new Set<string>();
  const ids = new Set<string>();
  for (const field of fields) {
    if (keys.has(field.key)) return `Duplicate field key ${field.key}.`;
    keys.add(field.key);
    if (field.id) {
      if (ids.has(field.id)) return `Duplicate field id ${field.id}.`;
      ids.add(field.id);
    }
  }
  return null;
}

function isUniqueDatabaseError(error: unknown): boolean {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  if (candidate?.code === "23505") return true;
  const message = error instanceof Error ? error.message : String(error);
  return /unique constraint failed|duplicate key/i.test(message);
}

function toCoreCmsField(field: CmsSchemaFieldRecord): CmsFieldDefinition {
  return {
    id: field.id,
    key: field.key,
    label: field.label,
    type: field.type,
    required: field.required,
    unique: field.unique,
    ...(field.options ? { options: field.options } : {}),
  };
}

function designIssueBody(issue: DesignIssueRecord) {
  return designIssueSchema.parse({
    code: issue.code,
    severity: issue.severity,
    nodeId: issue.nodeId,
    fieldId: issue.fieldId,
    sourceKey: issue.sourceKey,
    message: issue.message,
  });
}

function designBody(record: DesignRecord) {
  return designSchema.parse({
    id: record.id,
    pageKey: record.pageKey,
    locale: record.locale,
    headRevisionId: record.headRevisionId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function designRevisionBody(record: DesignRevisionRecord) {
  return designRevisionSchema.parse({
    id: record.id,
    designId: record.designId,
    baseRevisionId: record.baseRevisionId,
    schemaVersion: record.schemaVersion,
    tree: record.tree,
    authorUserId: record.authorUserId,
    issues: record.issues.map(designIssueBody),
    status: record.status,
    releasedAt: record.releasedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function menuBody(record: MenuRecord) {
  return menuSchema.parse({
    id: record.id,
    key: record.key,
    locale: record.locale,
    headRevisionId: record.headRevisionId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function menuUnresolvedBody(item: MenuRevisionRecord["unresolved"][number]) {
  return menuUnresolvedSchema.parse({
    nodeId: item.nodeId,
    code: item.code,
    targetKind: item.targetKind,
    targetKey: item.targetKey,
    message: item.message,
  });
}

function menuRevisionBody(record: MenuRevisionRecord, targets: readonly MenuTargetEntityRecord[]) {
  return menuRevisionSchema.parse({
    id: record.id,
    menuId: record.menuId,
    baseRevisionId: record.baseRevisionId,
    layout: record.layout,
    tree: record.tree,
    unresolved: record.unresolved.map(menuUnresolvedBody),
    targets: targets.map((target) => ({
      nodeId: target.nodeId,
      subject: target.subject,
      kind: target.kind,
      destination: target.destination,
    })),
    status: record.status,
    publishedAt: record.publishedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function sitePageBody(record: SitePageRecord) {
  return {
    key: record.key,
    access: record.access,
    layoutKey: record.layoutKey,
    hasPassword: record.passwordHash !== null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

function siteReleaseBody(record: SiteReleaseRecord) {
  return siteReleaseSchema.parse({
    id: record.id,
    baseReleaseId: record.baseReleaseId,
    digest: record.digest,
    state: record.state,
    generation: record.generation,
    effectiveAt: record.effectiveAt,
    failureCode: record.failureCode,
    failureDetail: record.failureDetail,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    activatedAt: record.activatedAt,
  });
}

function siteScheduleBody(record: SiteScheduleRecord) {
  return siteScheduleSchema.parse({
    id: record.id,
    action: record.action,
    scope: record.scope,
    pageKey: record.pageKey,
    locale: record.locale,
    releaseId: record.releaseId,
    baseGeneration: record.baseGeneration,
    baseReleaseId: record.baseReleaseId,
    scheduledAt: record.scheduledAt,
    state: record.state,
    failureCode: record.failureCode,
    failureDetail: record.failureDetail,
    appliedGeneration: record.appliedGeneration,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function mediaStorage(config: {
  storageEndpoint: string;
  storageRegion: string;
  storageAccessKeyId: string;
  storageSecretAccessKey: string;
  storageBucket: string;
}) {
  return createObjectStorage({
    endpoint: config.storageEndpoint,
    region: config.storageRegion,
    accessKeyId: config.storageAccessKeyId,
    secretAccessKey: config.storageSecretAccessKey,
    bucket: config.storageBucket,
  });
}

function assetBody(record: AssetRecord) {
  return assetSchema.parse({
    id: record.id,
    folderId: record.folderId,
    kind: record.kind,
    title: record.title,
    alt: record.alt,
    tags: [...record.tags],
    visibility: record.visibility,
    state: record.state,
    currentVersionId: record.currentVersionId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function normalizeMediaTags(tags: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const raw of tags ?? []) {
    const tag = raw.trim().toLowerCase();
    if (tag.length === 0 || seen.has(tag)) continue;
    seen.add(tag);
    output.push(tag);
  }
  return output;
}

function folderBody(record: FolderRecord) {
  return folderSchema.parse({
    id: record.id,
    parentId: record.parentId,
    name: record.name,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function batchBody(record: AssetBatchRecord) {
  return assetBatchSchema.parse({
    id: record.id,
    batchKey: record.batchKey,
    folderId: record.folderId,
    visibility: record.visibility,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function batchItemBody(record: AssetBatchItemRecord) {
  return assetBatchItemSchema.parse({
    id: record.id,
    batchId: record.batchId,
    itemIndex: record.itemIndex,
    assetId: record.assetId,
    uploadId: record.uploadId,
    filename: record.filename,
    contentType: record.contentType,
    declaredSize: record.declaredSize,
    state: record.state,
    errorCode: record.errorCode,
    retryCount: record.retryCount,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function uploadBody(record: UploadRecord) {
  return uploadSchema.parse({
    id: record.id,
    assetId: record.assetId,
    filename: record.filename,
    declaredSize: record.declaredSize,
    contentType: record.contentType,
    visibility: record.visibility,
    state: record.state,
    digest: record.digest,
    width: record.width,
    height: record.height,
    versionId: record.versionId,
    errorCode: record.errorCode,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  });
}

function variantBody(record: VariantRecord) {
  return variantSchema.parse({
    id: record.id,
    versionId: record.versionId,
    recipe: record.recipe,
    blobKey: record.blobKey,
    digest: record.digest,
    size: record.size,
    contentType: record.contentType,
    width: record.width,
    height: record.height,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });
}

function assetVersionBody(record: AssetVersionRecord, variants: readonly VariantRecord[]) {
  return {
    id: record.id,
    assetId: record.assetId,
    uploadId: record.uploadId,
    blobId: record.blobId,
    digest: record.digest,
    focus: record.focus,
    crop: record.crop,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    variants: variants.map(variantBody),
  };
}

function localeBody(record: LocaleConfigRecord) {
  return {
    tag: record.tag,
    fallback: record.fallback,
    enabled: record.enabled,
    default: record.isDefault,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

function translationSourceBody(record: TranslationSourceRecord) {
  return {
    subject: record.subject,
    version: record.version,
    fields: record.fields,
    requiredFields: [...record.requiredFields],
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    revision: record.revision,
  };
}

function hasUsableLocalizedValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  return true;
}

function buildTranslationQueue(
  locales: readonly LocaleConfigRecord[],
  sources: readonly TranslationSourceRecord[],
  translations: readonly TranslationRecord[],
  paths: ReadonlyMap<string, string>,
) {
  const defaultLocale = locales.find((locale) => locale.isDefault)?.tag ?? locales[0]?.tag ?? "en";
  return {
    subjects: sources.map((source) => {
      const fieldKeys = Object.keys(source.fields);
      const required = new Set(source.requiredFields);
      const rowsForSubject = translations.filter(
        (translation) => translation.subject === source.subject,
      );
      return {
        subject: source.subject,
        version: source.version,
        requiredFields: [...source.requiredFields],
        fields: fieldKeys.map((key) => ({
          key,
          required: required.has(key),
          value: source.fields[key],
        })),
        locales: locales.map((locale) => {
          const rows = rowsForSubject.filter((translation) => translation.locale === locale.tag);
          const localizedPath = paths.get(`${source.subject}:${locale.tag}`) ?? null;
          if (locale.tag === defaultLocale) {
            return {
              locale: locale.tag,
              enabled: locale.enabled,
              state: "approved",
              conflict: false,
              sourceVersion: source.version,
              path: localizedPath,
              values: { ...source.fields },
              counts: {
                missing: 0,
                draft: 0,
                stale: 0,
                approved: fieldKeys.length,
              },
              staleFields: [],
              missingRequired: [],
            };
          }
          const byField = new Map(rows.map((row) => [row.fieldKey, row]));
          const counts = { missing: 0, draft: 0, stale: 0, approved: 0 };
          const staleFields: string[] = [];
          const missingRequired: string[] = [];
          const values: Record<string, unknown> = {};
          for (const row of rows) values[row.fieldKey] = row.value;
          for (const key of fieldKeys) {
            const row = byField.get(key);
            if (!row || !hasUsableLocalizedValue(row.value)) {
              counts.missing += 1;
              if (required.has(key)) missingRequired.push(key);
              continue;
            }
            if (row.sourceVersion !== source.version || row.state === "stale") {
              counts.stale += 1;
              staleFields.push(key);
              if (required.has(key)) missingRequired.push(key);
            } else if (row.state === "draft") {
              counts.draft += 1;
            } else {
              counts.approved += 1;
            }
          }
          const state =
            counts.stale > 0
              ? "stale"
              : counts.draft > 0
                ? "draft"
                : counts.approved > 0 && missingRequired.length === 0
                  ? "approved"
                  : "missing";
          return {
            locale: locale.tag,
            enabled: locale.enabled,
            state,
            conflict: staleFields.length > 0,
            sourceVersion: rows[0]?.sourceVersion ?? null,
            path: localizedPath,
            values,
            counts,
            staleFields,
            missingRequired,
          };
        }),
      };
    }),
  };
}

const SESSION_WARNING_MESSAGES: Record<string, string> = {
  sign_in_throttled:
    "Sign-in was temporarily locked after repeated failed attempts. If this was not you, reset your password.",
};

function sessionWarningMessage(kind: string): string {
  return SESSION_WARNING_MESSAGES[kind] ?? "A security warning needs your attention.";
}

function securityAlertBody(alert: SecurityAlertRecord) {
  return securityAlertSchema.parse({
    id: alert.id,
    rule: alert.rule,
    severity: alert.severity,
    state: alert.state,
    firstAt: alert.firstAt,
    lastAt: alert.lastAt,
    occurrences: alert.occurrences,
    acknowledgedAt: alert.acknowledgedAt,
    acknowledgedBy: alert.acknowledgedBy,
    acknowledgementReason: alert.acknowledgementReason,
    updatedAt: alert.updatedAt,
    revision: alert.revision,
  });
}

function sessionWarningBody(warning: SessionWarningRecord) {
  return sessionWarningSchema.parse({
    id: warning.id,
    kind: warning.kind,
    message: sessionWarningMessage(warning.kind),
    alertId: warning.alertId,
    createdAt: warning.createdAt,
    acknowledgedAt: warning.acknowledgedAt,
  });
}

function hashApiToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function generateApiToken(): { token: string; tokenHash: string; keyPrefix: string } {
  const token = `sbp_${randomBytes(24).toString("base64url")}`;
  return { token, tokenHash: hashApiToken(token), keyPrefix: token.slice(0, 12) };
}

function generateSubscriptionSecret(): string {
  return `whsec_${randomBytes(32).toString("base64url")}`;
}

function validateWebhookUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username.length > 0 || url.password.length > 0) return null;
    if (url.href.length > 500) return null;
    return url.href;
  } catch {
    return null;
  }
}

function normalizeEventTypes(input: readonly string[]): string[] | null {
  const result: string[] = [];
  for (const raw of input) {
    const value = raw.trim();
    if (value !== "*" && !/^[a-z][a-z0-9_.-]{1,79}$/.test(value)) return null;
    if (!result.includes(value)) result.push(value);
  }
  return result.length > 0 ? result : null;
}

function apiCredentialSummary(credential: ApiCredentialRecord) {
  return apiCredentialListResponseSchema.parse({
    credentials: [
      {
        id: credential.id,
        name: credential.name,
        keyPrefix: credential.keyPrefix,
        scopes: [...credential.scopes],
        state: credential.state,
        expiresAt: credential.expiresAt,
        createdAt: credential.createdAt,
        rotatedAt: credential.rotatedAt,
        revokedAt: credential.revokedAt,
        updatedAt: credential.updatedAt,
        revision: credential.revision,
      },
    ],
  }).credentials[0]!;
}

function outboundSubscriptionSummary(subscription: OutboundSubscriptionRecord) {
  return outboundSubscriptionDisableResponseSchema.parse({
    subscription: {
      id: subscription.id,
      connectionId: subscription.connectionId,
      url: subscription.url,
      eventTypes: [...subscription.eventTypes],
      enabled: subscription.enabled,
      createdAt: subscription.createdAt,
      updatedAt: subscription.updatedAt,
      revision: subscription.revision,
    },
  }).subscription;
}

async function resolveApiCredential(
  runtime: AppRuntime,
  headers: Headers,
): Promise<ApiCredentialRecord | null> {
  const authorization = headers.get("authorization");
  const apiKey = headers.get("x-api-key");
  let token: string | null = null;
  if (authorization && authorization.toLowerCase().startsWith("bearer ")) {
    token = authorization.slice(7).trim();
  } else if (apiKey) {
    token = apiKey.trim();
  }
  if (!token || token.length < 20 || token.length > 300) return null;
  const tokenHash = hashApiToken(token);
  return runtime.database.transaction(async (tx) =>
    tx.integrations.authenticateCredential({ tokenHash, now: runtime.clock.nowMs() }),
  );
}

async function outboundDeliveryDisposition(
  tx: UnitOfWorkContext,
  connectionId: string,
  eventId: string,
) {
  const deliveries = await tx.integrations.listDeliveries(connectionId, eventId);
  const job = await tx.jobs.getByDedupeKey(`integration-webhook:${connectionId}:${eventId}`);
  if (deliveries.length === 0 && !job) return null;
  const latest = deliveries[deliveries.length - 1];
  let disposition: "pending" | "retrying" | "delivered" | "exhausted" | "blocked" = "pending";
  if (latest) {
    if (latest.status === "delivered") disposition = "delivered";
    else if (latest.status === "exhausted") {
      disposition = job?.state === "pending" || job?.state === "leased" ? "retrying" : "exhausted";
    } else if (latest.status === "blocked") disposition = "blocked";
    else if (latest.status === "failed") {
      disposition = job?.state === "pending" || job?.state === "leased" ? "retrying" : "exhausted";
    }
  } else if (job?.state === "failed") {
    disposition = "exhausted";
  }
  return outboundDeliveryDispositionSchema.parse({
    eventId,
    disposition,
    jobState: job?.state ?? null,
    attempts: deliveries.map((delivery) => ({
      attempt: delivery.attempt,
      status: delivery.status,
      at: delivery.at,
    })),
  });
}

type ApiCredentialAccess =
  | { readonly ok: true; readonly credential: ApiCredentialRecord }
  | {
      readonly ok: false;
      readonly status: 401 | 403;
      readonly code: "UNAUTHENTICATED" | "FORBIDDEN";
      readonly message: string;
    };

async function requireApiCredentialScope(
  runtime: AppRuntime,
  headers: Headers,
  scope:
    | "connections.read"
    | "deliveries.read"
    | "subscriptions.read"
    | "subscriptions.manage"
    | "deliveries.retry",
): Promise<ApiCredentialAccess> {
  const credential = await resolveApiCredential(runtime, headers);
  if (!credential) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHENTICATED",
      message: "A valid API credential is required.",
    };
  }
  if (!credential.scopes.includes(scope)) {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN",
      message: `The API credential lacks the ${scope} scope.`,
    };
  }
  return { ok: true, credential };
}

type OutboundRetryOutcome =
  | { readonly kind: "missing_connection" }
  | { readonly kind: "delivery_not_found" }
  | { readonly kind: "not_retryable"; readonly jobState: string }
  | { readonly kind: "stale_attempt" }
  | { readonly kind: "ok"; readonly jobId: string };

async function retryFailedOutboundDelivery(
  tx: UnitOfWorkContext,
  input: {
    readonly connectionId: string;
    readonly eventId: string;
    readonly actorKey: string;
    readonly traceId: string;
    readonly at: number;
  },
): Promise<OutboundRetryOutcome> {
  const connection = await tx.integrations.getConnection(input.connectionId);
  if (!connection) return { kind: "missing_connection" };
  let job = await tx.jobs.getByDedupeKey(
    `integration-webhook:${input.connectionId}:${input.eventId}`,
  );
  if (!job) {
    job = await tx.jobs.getByDedupeKey(
      `integration-delivery:${input.connectionId}:${input.eventId}`,
    );
  }
  if (!job) return { kind: "delivery_not_found" };
  if (job.state !== "failed") return { kind: "not_retryable", jobState: job.state };
  const retried = await tx.jobs.retry({
    jobId: job.id,
    expectedAttempt: job.attempt,
    at: input.at,
  });
  if (retried.status === "not_found") return { kind: "delivery_not_found" };
  if (retried.status === "not_retryable") {
    return { kind: "not_retryable", jobState: job.state };
  }
  if (retried.status === "stale_attempt") return { kind: "stale_attempt" };
  await tx.audit.append({
    actorKey: input.actorKey,
    action: "integration.delivery_retry_requested",
    targetKey: `connection:${input.connectionId}`,
    outcome: "success",
    change: {
      connectionId: input.connectionId,
      eventId: input.eventId,
      jobId: job.id,
      jobKind: job.kind,
      previousAttempt: job.attempt,
      previousState: "failed",
      state: "pending",
      mode: "explicit",
    },
    trace: input.traceId,
    at: input.at,
  });
  return { kind: "ok", jobId: job.id };
}

function hashDeveloperSecret(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function developerClientBody(client: DeveloperClientRecord) {
  return {
    id: client.id,
    name: client.name,
    scopes: [...client.scopes],
    secretRef: client.secretRef,
    revokedAt: client.revokedAt,
    createdAt: client.createdAt,
    updatedAt: client.updatedAt,
    revision: client.revision,
  };
}

async function resolveDeveloperClient(
  runtime: AppRuntime,
  headers: Headers,
): Promise<DeveloperClientRecord | null> {
  const authorization = headers.get("authorization");
  const key = headers.get("x-developer-key");
  let token: string | null = null;
  if (authorization && authorization.toLowerCase().startsWith("bearer ")) {
    token = authorization.slice(7).trim();
  } else if (key) {
    token = key.trim();
  }
  if (!token || token.length < 20 || token.length > 300) return null;
  const secretHash = hashDeveloperSecret(token);
  return runtime.database.transaction(async (tx) => {
    const client = await tx.developer.getClientBySecretHash(secretHash);
    if (!client || client.revokedAt !== null) return null;
    return client;
  });
}

type DeveloperAccess =
  | { readonly kind: "session"; readonly userId: string }
  | { readonly kind: "client"; readonly client: DeveloperClientRecord }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "forbidden" };

async function resolveDeveloperAccess(
  runtime: AppRuntime,
  headers: Headers,
): Promise<DeveloperAccess> {
  const session = await runtime.auth.api.getSession({ headers });
  if (session) return { kind: "session", userId: session.user.id };
  const hasCredential =
    headers.get("authorization") !== null || headers.get("x-developer-key") !== null;
  if (!hasCredential) return { kind: "unauthenticated" };
  const client = await resolveDeveloperClient(runtime, headers);
  if (!client) return { kind: "unauthenticated" };
  if (!client.scopes.includes("developer.inspect")) return { kind: "forbidden" };
  return { kind: "client", client };
}

function requireDeveloperMutationHeaders(
  c: { req: { header: (name: string) => string | undefined } },
  expectedIntent: string,
):
  | { readonly ok: true; readonly key: string }
  | {
      readonly ok: false;
      readonly traceId: string;
      readonly body: ReturnType<typeof errorBody>["body"];
    } {
  const intent = c.req.header("x-sbp-intent")?.trim();
  const key = c.req.header("idempotency-key")?.trim();
  if (intent !== expectedIntent) {
    const failure = errorBody(
      "INVALID_REQUEST",
      `Provide x-sbp-intent: ${expectedIntent} for this explicit mutation.`,
      false,
    );
    return { ok: false, ...failure };
  }
  if (!key || key.length < 8 || key.length > 120) {
    const failure = errorBody(
      "INVALID_REQUEST",
      "Provide an Idempotency-Key header between 8 and 120 characters.",
      false,
    );
    return { ok: false, ...failure };
  }
  return { ok: true, key };
}

function requestHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function requestTraceId(c: unknown): string {
  const get = (c as { get?: (key: string) => unknown }).get;
  const value = typeof get === "function" ? get.call(c, "requestTraceId") : undefined;
  return typeof value === "string" && value.length > 0 ? value : randomUUID();
}

const DIAGNOSTIC_ATTRIBUTE_ALLOWLIST: Record<string, ReadonlySet<string>> = {
  request: new Set(["method", "statusCode"]),
  job: new Set(["jobId", "attempt", "mode"]),
  provider: new Set(["provider", "eventType", "attempt"]),
};

const DIAGNOSTIC_UNSAFE_STRING =
  /@|[a-z][a-z0-9+.-]*:\/\/|\b(?:\d{1,3}\.){3}\d{1,3}\b|password|secret|token|bearer|authorization|api[_-]?key/i;

function safeDiagnosticString(value: string, allowPathSlash = false): string {
  if (value.length === 0 || value.length > 160) return "[omitted]";
  if (DIAGNOSTIC_UNSAFE_STRING.test(value)) return "[omitted]";
  const pattern = allowPathSlash ? /^[A-Za-z0-9._:/-]+$/ : /^[A-Za-z0-9._:-]+$/;
  return pattern.test(value) ? value : "[omitted]";
}

function sanitizeDiagnosticAttributes(
  kind: TimingSpanRecord["kind"],
  attributes: Record<string, unknown>,
): Record<string, unknown> {
  const allowed = DIAGNOSTIC_ATTRIBUTE_ALLOWLIST[kind] ?? new Set<string>();
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (!allowed.has(key)) continue;
    if (typeof value === "string") {
      result[key] =
        key === "jobId"
          ? value.length <= 80 && /^[A-Za-z0-9._:-]+$/.test(value)
            ? value
            : "[omitted]"
          : safeDiagnosticString(value);
    } else if (typeof value === "number" && Number.isFinite(value)) {
      result[key] = value;
    } else if (typeof value === "boolean" || value === null) {
      result[key] = value;
    } else {
      result[key] = "[omitted]";
    }
  }
  return result;
}

const DIAGNOSTIC_KIND_ORDER: Record<TimingSpanRecord["kind"], number> = {
  request: 0,
  job: 1,
  provider: 2,
};

function buildDiagnosticsExport(
  spans: readonly TimingSpanRecord[],
  installation: Awaited<ReturnType<UnitOfWorkContext["installations"]["getSingleton"]>>,
  generatedAt: number,
) {
  const traces = new Map<string, TimingSpanRecord[]>();
  for (const span of spans) {
    const trace = safeDiagnosticString(span.trace);
    const list = traces.get(trace) ?? [];
    list.push(span);
    traces.set(trace, list);
  }
  const traceItems = [...traces.entries()].map(([trace, traceSpans]) => ({
    trace,
    spans: [...traceSpans]
      .sort(
        (left, right) =>
          left.startedAt - right.startedAt ||
          DIAGNOSTIC_KIND_ORDER[left.kind] - DIAGNOSTIC_KIND_ORDER[right.kind] ||
          left.name.localeCompare(right.name),
      )
      .map((span) => ({
        kind: span.kind,
        name: safeDiagnosticString(span.name, true),
        startedAt: span.startedAt,
        durationMs: span.durationMs,
        outcome: safeDiagnosticString(span.outcome),
        attributes: sanitizeDiagnosticAttributes(span.kind, span.attributes),
      })),
  }));
  const counts = { request: 0, job: 0, provider: 0 };
  let failedCount = 0;
  for (const span of spans) {
    counts[span.kind] += 1;
    if (span.outcome !== "success") failedCount += 1;
  }
  return diagnosticsExportResponseSchema.parse({
    exportVersion: 1,
    generatedAt,
    installation: installation
      ? {
          id: installation.id,
          environmentClass: installation.environmentClass,
          operatingState: installation.operatingState,
          schemaLevel: installation.schemaLevel,
          revision: installation.revision,
        }
      : null,
    summary: {
      traceCount: traceItems.length,
      spanCount: spans.length,
      requestCount: counts.request,
      jobCount: counts.job,
      providerCount: counts.provider,
      failedCount,
    },
    traces: traceItems,
  });
}

type BackupManifestState =
  | { readonly kind: "missing" }
  | { readonly kind: "invalid" }
  | {
      readonly kind: "ok";
      readonly verifiedAt: number;
      readonly backupId: string | null;
      readonly schemaVersion: string | null;
    };

async function readBackupManifest(path: string): Promise<BackupManifestState> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { kind: "missing" }
      : { kind: "invalid" };
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const verifiedAt = parsed.verifiedAt;
    if (
      typeof verifiedAt !== "number" ||
      !Number.isSafeInteger(verifiedAt) ||
      verifiedAt <= 0 ||
      verifiedAt > Date.now() + 24 * 60 * 60 * 1000
    ) {
      return { kind: "invalid" };
    }
    return {
      kind: "ok",
      verifiedAt,
      backupId: typeof parsed.backupId === "string" ? parsed.backupId.slice(0, 120) : null,
      schemaVersion:
        typeof parsed.schemaVersion === "string" ? parsed.schemaVersion.slice(0, 40) : null,
    };
  } catch {
    return { kind: "invalid" };
  }
}

function validateCrmScoreRuleConfig(
  metric: string,
  comparator: string,
  value: string,
): string | null {
  if (metric === "activity_count" || metric === "channel_count") {
    if (comparator === "contains") return "Count metrics support only gte or eq comparators.";
    if (!/^\d{1,7}$/.test(value.trim())) {
      return "Count metric values must be non-negative integers.";
    }
    return null;
  }
  if (metric === "source" || metric === "activity_kind") {
    if (comparator === "gte") return "Text metrics support only eq or contains comparators.";
    if (value.trim().length === 0) return "Text metric values must not be empty.";
    return null;
  }
  return "Unknown scoring metric.";
}

export function createApiApp(deps?: Partial<ApiDependencies>) {
  const app = new Hono().basePath(API_BASE_PATH);

  app.use("*", async (c, next) => {
    c.header("cache-control", "no-store");
    const incomingTrace = c.req.header(TRACE_HEADER);
    const traceId =
      incomingTrace && /^[A-Za-z0-9._:-]{1,120}$/.test(incomingTrace)
        ? incomingTrace
        : randomUUID();
    (c as unknown as { set: (key: string, value: string) => void }).set("requestTraceId", traceId);
    const startedAt = Date.now();
    const startedPerf = performance.now();
    await next();
    if (!c.res.headers.get(TRACE_HEADER)) c.header(TRACE_HEADER, traceId);
    const durationMs = Math.max(0, Math.round(performance.now() - startedPerf));
    if (deps?.getRuntime) {
      try {
        const runtime = await deps.getRuntime();
        await runtime.database.transaction(async (tx) => {
          await tx.telemetry.recordSpan({
            trace: traceId,
            kind: "request",
            name: `${c.req.method} ${c.req.path}`,
            startedAt,
            durationMs,
            outcome: c.res.status < 500 ? "success" : "failure",
            attributes: { method: c.req.method, statusCode: c.res.status },
          });
        });
      } catch {
        // Diagnostics must never break the request path.
      }
    }
  });

  app.get("/version", (c) => {
    const body = apiVersionResponseSchema.parse({ apiMajor: 1 });
    return c.json(body, 200);
  });

  app.get("/setup/status", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const claim = await runtime.database.transaction(async (tx) => tx.installClaims.get());
      const body = setupStatusResponseSchema.parse({
        claimed: claim?.claimedBy !== null && claim !== null,
        claimInProgress: claim !== null && claim.claimedBy === null && claim.pendingEmail !== null,
      });
      return c.json(body, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/setup/claim", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = claimOwnerRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check the email, credential and setup proof.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.claimOwner({ ...parsed.data, traceId: randomUUID() });
      const body = claimOwnerResponseSchema.parse({ userId: result.userId });
      c.header(TRACE_HEADER, result.traceId);
      return c.json(body, 201);
    } catch (error) {
      if (error instanceof ClaimError) {
        const parsedCode = apiErrorCodeSchema.safeParse(error.code);
        const { traceId, body } = errorBody(
          parsedCode.success ? parsedCode.data : "INTERNAL_ERROR",
          error.message,
          error.retryable,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, error.status as 400 | 401 | 403 | 409 | 500);
      }
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/installation", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "installation.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) {
          return { allowed: false as const };
        }
        const installation = await tx.installations.getSingleton();
        return { allowed: true as const, installation, policyRevision: snapshot.revision };
      });
      if (!result.allowed) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to this installation.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (!result.installation) {
        const { traceId, body } = errorBody("NOT_FOUND", "No installation exists.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const body = installationResponseSchema.parse({
        installation: {
          id: result.installation.id,
          environmentClass: result.installation.environmentClass,
          operatingState: result.installation.operatingState,
          schemaLevel: result.installation.schemaLevel,
          revision: result.installation.revision,
          createdAt: result.installation.createdAt,
          updatedAt: result.installation.updatedAt,
        },
        policyRevision: result.policyRevision,
      });
      return c.json(body, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/roles", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "roles.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return { snapshot };
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage roles.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const roles = result.snapshot.roles.map((role) => ({
        id: role.id,
        name: role.name,
        system: role.system,
        rules: result.snapshot.rules
          .filter((rule) => rule.roleId === role.id)
          .map((rule) => ({ ability: rule.ability, scope: rule.scope })),
      }));
      return c.json(
        roleListResponseSchema.parse({ roles, policyRevision: result.snapshot.revision }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/roles", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = roleUpsertRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check role name and rules (ability and allowed scope).",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const outcome = await runtime.database.transaction(async (tx) => {
        const result = await tx.policy.upsertRole({
          actorUserId: session.user.id,
          roleName: parsed.data.name,
          rules: parsed.data.rules,
          at,
        });
        if (result.status !== "ok") return result;
        if (result.changed) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "policy.role.upsert",
            targetKey: `role:${result.roleId}`,
            outcome: "success",
            change: {
              roleId: result.roleId,
              roleName: result.roleName,
              created: result.created,
              ruleCount: result.rules.length,
              scopes: [...new Set(result.rules.map((rule) => rule.scope))],
              policyRevision: result.policyRevision,
            },
            trace: traceId,
            at,
          });
          await tx.outbox.append({
            aggregateType: "policy",
            aggregateId: result.roleId,
            streamSequence: result.policyRevision,
            eventType: "policy.changed",
            eventVersion: 1,
            occurredAt: at,
            trace: traceId,
            payload: { roleId: result.roleId, revision: result.policyRevision },
            availableAt: at,
          });
        }
        return result;
      });
      if (outcome.status === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage roles.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (outcome.status === "system_role") {
        const { traceId: errorTrace, body } = errorBody(
          "ROLE_SYSTEM",
          "System roles cannot be changed.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (outcome.status === "invalid_role") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Check role name and rules (ability and allowed scope).",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        roleUpsertResponseSchema.parse({
          role: {
            id: outcome.roleId,
            name: outcome.roleName,
            system: false,
            rules: outcome.rules.map((rule) => ({ ability: rule.ability, scope: rule.scope })),
          },
          policyRevision: outcome.policyRevision,
          created: outcome.created,
          changed: outcome.changed,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/roles/:roleId/preview", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const scopeKey = c.req.query("scopeKey");
    if (!scopeKey || scopeKey.trim().length === 0) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "scopeKey is required.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "roles.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { status: "forbidden" as const };
        const role = snapshot.roles.find(
          (candidate) =>
            candidate.id === c.req.param("roleId") || candidate.name === c.req.param("roleId"),
        );
        if (!role) return { status: "missing" as const };
        const abilities = snapshot.rules
          .filter((rule) => rule.roleId === role.id)
          .map((rule) => rule.ability)
          .sort();
        return { status: "ok" as const, role, abilities, revision: snapshot.revision };
      });
      if (result.status === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage roles.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.status === "missing") {
        const { traceId, body } = errorBody("ROLE_NOT_FOUND", "That role does not exist.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        rolePreviewResponseSchema.parse({
          roleId: result.role.id,
          roleName: result.role.name,
          scopeKey,
          abilities: result.abilities,
          policyRevision: result.revision,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/roles/:roleId/grants", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = grantChangeRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check userId, scopeKey and enabled.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = randomUUID();
      const at = runtime.clock.nowMs();
      const outcome = await runtime.database.transaction(async (tx) => {
        const result = await tx.policy.applyGrantChange({
          actorUserId: session.user.id,
          roleRef: c.req.param("roleId"),
          targetUserId: parsed.data.userId,
          scopeKey: parsed.data.scopeKey,
          enabled: parsed.data.enabled,
          at,
        });
        if (result.status !== "ok") return result;
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "policy.grant.change",
          targetKey: `user:${parsed.data.userId}`,
          outcome: "success",
          change: {
            roleId: result.roleId,
            userId: parsed.data.userId,
            scopeKey: parsed.data.scopeKey,
            enabled: parsed.data.enabled,
            changed: result.changed,
            policyRevision: result.policyRevision,
          },
          trace: traceId,
          at,
        });
        if (result.changed) {
          await tx.outbox.append({
            aggregateType: "policy",
            aggregateId: result.roleId,
            streamSequence: result.policyRevision,
            eventType: "policy.changed",
            eventVersion: 1,
            occurredAt: at,
            trace: traceId,
            payload: { roleId: result.roleId, revision: result.policyRevision },
            availableAt: at,
          });
        }
        return result;
      });
      if (outcome.status === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage roles.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (outcome.status === "role_not_found") {
        const { traceId: errorTrace, body } = errorBody(
          "ROLE_NOT_FOUND",
          "That role does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (outcome.status === "last_owner") {
        const { traceId: errorTrace, body } = errorBody(
          "LAST_OWNER",
          "At least one owner grant must remain.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        grantChangeResponseSchema.parse({ policyRevision: outcome.policyRevision }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/policy/authorize", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const ability = c.req.query("ability");
    const scopeKey = c.req.query("scopeKey");
    if (!ability || !scopeKey) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "ability and scopeKey are required.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const businessKey = c.req.query("businessKey");
      const resourceId = c.req.query("resourceId");
      const resourceMode =
        businessKey !== undefined ||
        resourceId !== undefined ||
        c.req.query("resourceType") !== undefined ||
        c.req.query("locationKey") !== undefined ||
        c.req.query("ownerUserId") !== undefined ||
        c.req.query("assignedUserId") !== undefined;
      if (resourceMode && (!businessKey || !resourceId)) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "businessKey and resourceId are required for resource scope checks.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      const resource: PolicyResourceContext | undefined =
        resourceMode && businessKey && resourceId
          ? {
              resourceType: c.req.query("resourceType") ?? "resource",
              resourceId,
              businessKey,
              ...(c.req.query("locationKey")
                ? { locationKey: c.req.query("locationKey") as string }
                : {}),
              ...(c.req.query("ownerUserId")
                ? { ownerUserId: c.req.query("ownerUserId") as string }
                : {}),
              ...(c.req.query("assignedUserId")
                ? { assignedUserId: c.req.query("assignedUserId") as string }
                : {}),
            }
          : undefined;
      const decision = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return resource
          ? evaluateResourceAccess(snapshot, {
              userId: session.user.id,
              ability,
              resource,
            })
          : evaluatePolicy(snapshot, { userId: session.user.id, ability, scopeKey });
      });
      return c.json(
        authorizeResponseSchema.parse({
          allowed: decision.allowed,
          reason: decision.reason,
          policyRevision: decision.policyRevision,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/security/alerts", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const state = c.req.query("state");
    const severity = c.req.query("severity");
    const rule = c.req.query("rule");
    if (
      (state !== undefined && state !== "open" && state !== "acknowledged") ||
      (severity !== undefined &&
        severity !== "info" &&
        severity !== "warning" &&
        severity !== "critical") ||
      (rule !== undefined && (rule.length === 0 || rule.length > 120))
    ) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Check alert filters.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "security.review",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        const alerts = await tx.security.listAlerts({
          ...(state ? { state } : {}),
          ...(severity ? { severity } : {}),
          ...(rule ? { rule } : {}),
        });
        return alerts;
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to review security alerts.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        securityAlertListResponseSchema.parse({ alerts: result.map(securityAlertBody) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/security/alerts/:id/acknowledge", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = acknowledgeSecurityAlertRequestSchema.safeParse(payload);
    if (!parsed.success || parsed.data.reason.trim().length === 0) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "A reason of at most 500 characters is required.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const reason = parsed.data.reason.trim();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "security.review",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { status: "forbidden" as const };
        const alert = await tx.security.acknowledgeAlert({
          alertId: c.req.param("id"),
          actorUserId: session.user.id,
          reason,
          at,
        });
        if (!alert) return { status: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "security.alert.acknowledged",
          targetKey: `alert:${alert.id}`,
          outcome: "success",
          change: {
            alertId: alert.id,
            rule: alert.rule,
            severity: alert.severity,
            occurrences: alert.occurrences,
            hasReason: true,
            reasonLength: reason.length,
          },
          trace: traceId,
          at,
        });
        return { status: "ok" as const, alert };
      });
      if (result.status === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to review security alerts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.status === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "NOT_FOUND",
          "That alert does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        acknowledgeSecurityAlertResponseSchema.parse({
          alert: securityAlertBody(result.alert),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/security/session-warnings", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const warnings = await runtime.database.transaction(async (tx) =>
        tx.security.listSessionWarnings(session.user.id),
      );
      return c.json(
        sessionWarningListResponseSchema.parse({
          warnings: warnings.map(sessionWarningBody),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/security/session-warnings/:id/acknowledge", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const warningId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const warning = await runtime.database.transaction(async (tx) =>
        tx.security.acknowledgeSessionWarning({
          warningId,
          userId: session.user.id,
          at,
        }),
      );
      if (!warning) {
        const { traceId, body } = errorBody("NOT_FOUND", "That warning does not exist.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        acknowledgeSessionWarningResponseSchema.parse({
          warning: sessionWarningBody(warning),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/scope-records", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = scopeRecordCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check businessKey, optional location or user IDs, title and detail.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "installation.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { status: "forbidden" as const };
        const ownerUserId = parsed.data.ownerUserId ?? null;
        const assignedUserId = parsed.data.assignedUserId ?? null;
        if (ownerUserId && !(await tx.scopeRecords.userExists(ownerUserId))) {
          return { status: "bad_user" as const };
        }
        if (assignedUserId && !(await tx.scopeRecords.userExists(assignedUserId))) {
          return { status: "bad_user" as const };
        }
        const record = await tx.scopeRecords.create({
          businessKey: parsed.data.businessKey,
          locationKey: parsed.data.locationKey ?? null,
          ownerUserId,
          assignedUserId,
          title: parsed.data.title,
          detail: parsed.data.detail,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "scope.record.created",
          targetKey: `scope_record:${record.id}`,
          outcome: "success",
          change: {
            recordId: record.id,
            businessKey: record.businessKey,
            locationKey: record.locationKey,
            ownerUserId: record.ownerUserId,
            assignedUserId: record.assignedUserId,
          },
          trace: traceId,
          at,
        });
        return { status: "ok" as const, record };
      });
      if (result.status === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to create scope records.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.status === "bad_user") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "ownerUserId and assignedUserId must reference existing users.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(scopeRecordBody(result.record), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/scope-records", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const records = await tx.scopeRecords.list();
        const items = records.filter(
          (record) =>
            evaluateResourceAccess(snapshot, {
              userId: session.user.id,
              ability: "records.read",
              resource: scopeRecordContext(record),
            }).allowed,
        );
        return {
          items: items.map(scopeRecordBody),
          total: items.length,
          policyRevision: snapshot.revision,
        };
      });
      return c.json(scopeRecordListResponseSchema.parse(result), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/scope-records/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const record = await tx.scopeRecords.get(id);
        if (!record) return { status: "missing" as const };
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluateResourceAccess(snapshot, {
          userId: session.user.id,
          ability: "records.read",
          resource: scopeRecordContext(record),
        });
        if (!decision.allowed) return { status: "missing" as const };
        return { status: "ok" as const, record };
      });
      if (result.status === "missing") {
        const { traceId, body } = errorBody("NOT_FOUND", "That record does not exist.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(scopeRecordBody(result.record), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/portal/records", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const records = await tx.scopeRecords.listOwnedBy(session.user.id);
        const items = records.filter(
          (record) =>
            evaluateResourceAccess(snapshot, {
              userId: session.user.id,
              ability: "portal.self",
              resource: scopeRecordContext(record),
            }).allowed,
        );
        return {
          items: items.map(scopeRecordBody),
          total: items.length,
          policyRevision: snapshot.revision,
        };
      });
      return c.json(scopeRecordListResponseSchema.parse(result), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/portal/records/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const record = await tx.scopeRecords.get(id);
        if (!record) return { status: "missing" as const };
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluateResourceAccess(snapshot, {
          userId: session.user.id,
          ability: "portal.self",
          resource: scopeRecordContext(record),
        });
        if (!decision.allowed) return { status: "missing" as const };
        return { status: "ok" as const, record };
      });
      if (result.status === "missing") {
        const { traceId, body } = errorBody("NOT_FOUND", "That record does not exist.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(scopeRecordBody(result.record), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/exports", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = exportRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "scopeKey is required.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const now = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const activation = await tx.modules.getActivation("exports");
        if (!activation || activation.state !== "active") return { status: "disabled" as const };
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "data.export",
          scopeKey: parsed.data.scopeKey,
        });
        if (!decision.allowed) return { status: "forbidden" as const };
        const enqueued = await tx.jobs.enqueue({
          kind: "export",
          dedupeKey: `export:${session.user.id}:${parsed.data.scopeKey}:${traceId}`,
          dueAt: now,
          priority: 0,
          payload: { userId: session.user.id, scopeKey: parsed.data.scopeKey },
          trace: traceId,
          now,
          requiredModule: "exports",
        });
        return { status: "enqueued" as const, job: enqueued.job };
      });
      if (result.status === "disabled") {
        const { traceId: errorTrace, body } = errorBody(
          "MODULE_DISABLED",
          "The exports module is not active.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.status === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to export this scope.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      return c.json(exportResponseSchema.parse({ jobId: result.job.id }), 202);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/audit", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const outcomeParam = c.req.query("outcome");
      if (outcomeParam !== undefined && !["success", "denied", "failure"].includes(outcomeParam)) {
        const { traceId, body } = errorBody("INVALID_REQUEST", "Invalid outcome filter.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      const limitParam = c.req.query("limit");
      let limit = 25;
      if (limitParam !== undefined) {
        if (!/^[1-9]\d{0,2}$/.test(limitParam) || Number(limitParam) > 100) {
          const { traceId, body } = errorBody(
            "INVALID_REQUEST",
            "limit must be between 1 and 100.",
            false,
          );
          c.header(TRACE_HEADER, traceId);
          return c.json(body, 400);
        }
        limit = Number(limitParam);
      }
      const parseTime = (value: string | undefined, name: string): number | undefined => {
        if (value === undefined) return undefined;
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
          throw new Error(`Invalid ${name}`);
        }
        return Number(value);
      };
      let from: number | undefined;
      let to: number | undefined;
      let cursor: { at: number; id: string } | undefined;
      try {
        from = parseTime(c.req.query("from"), "from");
        to = parseTime(c.req.query("to"), "to");
        const cursorParam = c.req.query("cursor");
        if (cursorParam !== undefined) {
          const parsed = JSON.parse(Buffer.from(cursorParam, "base64url").toString("utf8")) as {
            at?: unknown;
            id?: unknown;
          };
          if (
            typeof parsed.at !== "number" ||
            !Number.isSafeInteger(parsed.at) ||
            parsed.at < 0 ||
            typeof parsed.id !== "string" ||
            parsed.id.length === 0
          ) {
            throw new Error("Invalid cursor");
          }
          cursor = { at: parsed.at, id: parsed.id };
        }
      } catch {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "Invalid audit filter or cursor.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "security.review",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.audit.query({
          ...(c.req.query("target") ? { target: c.req.query("target") } : {}),
          ...(c.req.query("actor") ? { actor: c.req.query("actor") } : {}),
          ...(c.req.query("action") ? { action: c.req.query("action") } : {}),
          ...(outcomeParam ? { outcome: outcomeParam as "success" | "denied" | "failure" } : {}),
          ...(c.req.query("trace") ? { trace: c.req.query("trace") } : {}),
          ...(from !== undefined ? { from } : {}),
          ...(to !== undefined ? { to } : {}),
          limit,
          ...(cursor ? { cursor } : {}),
        });
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to review security records.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const next = result.next
        ? Buffer.from(JSON.stringify(result.next), "utf8").toString("base64url")
        : null;
      return c.json(
        auditListResponseSchema.parse({
          items: result.items.map((item) => ({
            id: item.id,
            actorKey: item.actorKey,
            action: item.action,
            targetKey: item.targetKey,
            outcome: item.outcome,
            change: item.change,
            trace: item.trace,
            at: item.at,
          })),
          next,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/modules", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "modules.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        const records = await tx.modules.list();
        const routes = await tx.modules.registeredRoutes();
        const registeredSearch = await tx.modules.registeredSearch();
        const liveActions = await tx.site.listLivePublishedActions();
        return {
          records,
          routes,
          registeredSearch,
          liveActions,
          policyRevision: snapshot.revision,
        };
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage modules.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const byKey = new Map(result.records.map((record) => [record.key, record]));
      const requiresTransitively = (startKey: string, targetKey: string): boolean => {
        const seen = new Set<string>();
        const walk = (current: string): boolean => {
          if (current === targetKey) return true;
          if (seen.has(current)) return false;
          seen.add(current);
          const mod = byKey.get(current);
          return mod ? mod.requires.some((req) => walk(req.key)) : false;
        };
        return walk(startKey);
      };
      const modules = result.records.map((record) => {
        const dependants = result.records
          .filter(
            (candidate) =>
              candidate.key !== record.key && requiresTransitively(candidate.key, record.key),
          )
          .map((candidate) => candidate.key)
          .sort();
        const blockedBy = dependants.filter(
          (depKey) => byKey.get(depKey)?.activation.state === "active",
        );
        const providedActions = moduleProvidedActions(record.provides);
        const liveActions = result.liveActions.filter((entry) =>
          providedActions.some((actionKey) =>
            moduleActionMatches(record.key, actionKey, entry.action),
          ),
        );
        return {
          key: record.key,
          version: record.version,
          requires: record.requires.map((req) => ({ key: req.key, version: req.version })),
          provides: record.provides,
          configSchema: record.configSchema,
          activation: {
            state: record.activation.state,
            config: record.activation.config,
            generation: record.activation.generation,
            updatedAt: record.activation.updatedAt,
          },
          dependencies: record.requires.map((req) => req.key),
          dependants,
          blockedBy,
          liveActions,
          source: record.source,
          extensionKey: record.extensionKey,
        };
      });
      return c.json(
        moduleListResponseSchema.parse({
          modules,
          registeredRoutes: result.routes,
          registeredSearch: result.registeredSearch,
          policyRevision: result.policyRevision,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/modules/third-party/validate", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = thirdPartyModuleRegistrationRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide extensionKey and a third-party module manifest with declared capabilities.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "modules.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const extension = await tx.developer.getExtension(parsed.data.extensionKey);
        const validation = validateExtensionModuleManifest(extension, parsed.data.manifest);
        return { kind: "ok" as const, validation };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage modules.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        thirdPartyModuleValidationResponseSchema.parse({
          valid: result.validation.valid,
          extensionKey: parsed.data.extensionKey,
          issues: result.validation.issues,
          capabilities: result.validation.capabilities,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/modules/third-party", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = thirdPartyModuleRegistrationRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide extensionKey and a third-party module manifest with declared capabilities.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "modules.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const extension = await tx.developer.getExtension(parsed.data.extensionKey);
        const validation = validateExtensionModuleManifest(extension, parsed.data.manifest);
        if (!validation.valid) {
          return { kind: "invalid" as const, validation };
        }
        const existing = await tx.modules.list();
        if (existing.some((record) => record.key === parsed.data.manifest.key)) {
          return { kind: "exists" as const };
        }
        const saved = await tx.modules.registerManifest({
          key: parsed.data.manifest.key,
          version: parsed.data.manifest.version,
          requires: parsed.data.manifest.requires,
          provides: parsed.data.manifest.provides,
          configSchema: parsed.data.manifest.configSchema ?? {},
          extensionKey: parsed.data.extensionKey,
          at,
        });
        if (!saved) return { kind: "exists" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "module.manifest_registered",
          targetKey: `module:${saved.key}`,
          outcome: "success",
          change: {
            key: saved.key,
            version: saved.version,
            extensionKey: parsed.data.extensionKey,
            requiresCount: parsed.data.manifest.requires.length,
            capabilityCount: validation.capabilities.length,
          },
          trace: traceId,
          at,
        });
        await tx.outbox.append({
          aggregateType: "module",
          aggregateId: saved.key,
          streamSequence: 1,
          eventType: "module.manifest_registered",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: {
            key: saved.key,
            version: saved.version,
            extensionKey: parsed.data.extensionKey,
            capabilityCount: validation.capabilities.length,
          },
          availableAt: at,
        });
        return {
          kind: "ok" as const,
          response: {
            module: {
              key: saved.key,
              version: saved.version,
              state: saved.activation.state,
              generation: saved.activation.generation,
              requires: parsed.data.manifest.requires,
              provides: parsed.data.manifest.provides,
              capabilities: validation.capabilities,
            },
          },
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage modules.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "exists") {
        const { traceId: errorTrace, body } = errorBody(
          "MODULE_ALREADY_EXISTS",
          "A module with that key already exists.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "invalid") {
        const issues = result.validation.issues;
        const code = issues.some((issue) => issue.code === "extension_missing")
          ? "EXTENSION_NOT_FOUND"
          : issues.some((issue) => issue.code === "undeclared_capability")
            ? "UNDECLARED_CAPABILITY"
            : "EXTENSION_INCOMPATIBLE";
        const message = issues
          .map((issue) => issue.message)
          .join("; ")
          .slice(0, 500);
        const { traceId: errorTrace, body } = errorBody(code, message, false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, code === "EXTENSION_NOT_FOUND" ? 404 : 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(thirdPartyModuleResponseSchema.parse(result.response), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/modules/:key/transition", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = moduleTransitionRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Check target and generation.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const runtime = await deps.getRuntime();
    const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) {
      const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 401);
    }
    const key = c.req.param("key");
    const at = runtime.clock.nowMs();
    const traceId = randomUUID();
    try {
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "modules.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const livePublishedActions = await tx.site.listLivePublishedActions();
        const outcome = await tx.modules.applyTransition({
          key,
          target: parsed.data.target,
          expectedGeneration: parsed.data.generation,
          at,
          livePublishedActions,
          validateModule: async (record) => {
            if (record.source !== "third-party") return { ok: true as const };
            const extensionKey = record.extensionKey ?? record.key;
            const extension = await tx.developer.getExtension(extensionKey);
            const manifestParsed = thirdPartyModuleManifestSchema.safeParse({
              key: record.key,
              version: record.version,
              requires: record.requires.map((req) => ({ key: req.key, version: req.version })),
              provides: record.provides,
              ...(Object.keys(record.configSchema).length > 0
                ? { configSchema: record.configSchema }
                : {}),
            });
            if (!manifestParsed.success) {
              return {
                ok: false as const,
                code: "UNDECLARED_CAPABILITY",
                message: "Third-party module manifest failed M60 validation.",
                issues: [],
              };
            }
            const validation = validateExtensionModuleManifest(extension, manifestParsed.data);
            if (validation.valid) return { ok: true as const };
            const undeclared = validation.issues.filter(
              (issue) => issue.code === "undeclared_capability",
            );
            const code = !extension
              ? "EXTENSION_NOT_FOUND"
              : undeclared.length > 0
                ? "UNDECLARED_CAPABILITY"
                : "EXTENSION_INCOMPATIBLE";
            return {
              ok: false as const,
              code,
              message: validation.issues
                .map((issue) => issue.message)
                .join("; ")
                .slice(0, 500),
              issues: validation.issues.map((issue) => ({ ...issue })),
            };
          },
        });
        if (outcome.status !== "ok") return { kind: "outcome" as const, outcome };
        for (const changed of outcome.changed) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "module.transition",
            targetKey: `module:${changed.key}`,
            outcome: "success",
            change: {
              key: changed.key,
              target: parsed.data.target,
              state: changed.state,
              generation: changed.generation,
              primary: changed.key === key,
            },
            trace: traceId,
            at,
          });
          await tx.outbox.append({
            aggregateType: "module",
            aggregateId: changed.key,
            streamSequence: changed.generation,
            eventType: "module.changed",
            eventVersion: 1,
            occurredAt: at,
            trace: traceId,
            payload: { key: changed.key, generation: changed.generation, state: changed.state },
            availableAt: at,
          });
        }
        return { kind: "ok" as const, state: outcome.state, generation: outcome.generation };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage modules.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "outcome") {
        const outcome = result.outcome;
        const respond = (code: string, message: string, status: 400 | 404 | 409) => {
          const { traceId: errorTrace, body } = errorBody(code, message, false);
          c.header(TRACE_HEADER, errorTrace);
          return c.json(body, status);
        };
        if (outcome.status === "not_found")
          return respond("MODULE_NOT_FOUND", "That module does not exist.", 404);
        if (outcome.status === "stale_generation")
          return respond(
            "STALE_GENERATION",
            "The module changed; refresh and review before retrying.",
            409,
          );
        if (outcome.status === "core_module")
          return respond("CORE_MODULE", "The core module cannot be disabled.", 409);
        if (outcome.status === "dependency_missing")
          return respond(
            "DEPENDENCY_MISSING",
            `Missing required module: ${outcome.dependency}.`,
            409,
          );
        if (outcome.status === "dependency_version")
          return respond(
            "DEPENDENCY_VERSION",
            `Incompatible version for ${outcome.dependency}: requires ${outcome.requiredVersion}, found ${outcome.actualVersion}.`,
            409,
          );
        if (outcome.status === "dependency_cycle")
          return respond("DEPENDENCY_CYCLE", `Dependency cycle: ${outcome.path}`, 409);
        if (outcome.status === "dependants_active")
          return respond(
            "DEPENDANTS_ACTIVE",
            `Active dependants prevent disabling ${key}: ${outcome.blockers.join(", ")}.`,
            409,
          );
        if (outcome.status === "live_actions") {
          const listed = outcome.actions
            .slice(0, 3)
            .map((entry) => `${entry.action} on ${entry.pageKey} (${entry.path})`)
            .join(", ");
          const extra = outcome.actions.length > 3 ? ` and ${outcome.actions.length - 3} more` : "";
          return respond(
            "MODULE_IN_USE",
            `Published actions prevent disabling ${key}: ${listed}${extra}.`.slice(0, 500),
            409,
          );
        }
        if (outcome.status === "validation_failed") {
          return respond(
            outcome.code,
            outcome.message,
            outcome.code === "EXTENSION_NOT_FOUND" ? 404 : 409,
          );
        }
        if (outcome.status === "route_conflict")
          return respond(
            "ROUTE_CONFLICT",
            `Route ${outcome.route} is already registered by ${outcome.module}.`,
            409,
          );
        return respond("INVALID_REQUEST", outcome.message, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        moduleTransitionResponseSchema.parse({
          state: result.state,
          generation: result.generation,
        }),
        200,
      );
    } catch {
      try {
        await runtime.database.transaction(async (tx) => {
          await tx.modules.recordFailure({
            key,
            at: runtime.clock.nowMs(),
            detail: {
              target: parsed.data.target,
              expectedGeneration: parsed.data.generation,
              code: "TRANSITION_FAILED",
            },
          });
        });
      } catch {
        // best effort
      }
      const { traceId: errorTrace, body } = errorBody(
        "INTERNAL_ERROR",
        "The module transition failed. Previous state was kept.",
        false,
      );
      c.header(TRACE_HEADER, errorTrace);
      return c.json(body, 500);
    }
  });

  app.get("/jobs", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const stateParam = c.req.query("state");
    if (
      stateParam !== undefined &&
      !["pending", "leased", "completed", "failed", "cancelled"].includes(stateParam)
    ) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Invalid job state filter.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const jobs = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "jobs.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.jobs.list(
          stateParam
            ? { state: stateParam as "pending" | "leased" | "completed" | "failed" | "cancelled" }
            : {},
        );
      });
      if (!jobs) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect jobs.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        jobListResponseSchema.parse({
          jobs: jobs.map((job) => ({
            id: job.id,
            kind: job.kind,
            dedupeKey: job.dedupeKey,
            dueAt: job.dueAt,
            priority: job.priority,
            state: job.state,
            leaseUntil: job.leaseUntil,
            fence: job.fence,
            attempt: job.attempt,
            trace: job.trace,
            timeoutMs: job.timeoutMs,
            concurrencyKey: job.concurrencyKey,
            concurrencyLimit: job.concurrencyLimit,
            createdAt: job.createdAt,
            updatedAt: job.updatedAt,
            revision: job.revision,
            attempts: job.attempts.map((attempt) => ({
              number: attempt.number,
              startedAt: attempt.startedAt,
              endedAt: attempt.endedAt,
              result: attempt.result,
            })),
            retryable: job.state === "failed",
            cancellable:
              job.state === "pending" || job.state === "leased" || job.state === "failed",
          })),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/jobs/:id/retry", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = jobRetryRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "expectedAttempt must be a positive integer.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const jobId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "jobs.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await tx.jobs.retry({
          jobId,
          expectedAttempt: parsed.data.expectedAttempt,
          at,
        });
        if (outcome.status !== "ok") return { kind: "outcome" as const, outcome };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "job.retry",
          targetKey: `job:${jobId}`,
          outcome: "success",
          change: {
            jobId,
            expectedAttempt: parsed.data.expectedAttempt,
            state: "pending",
            effect: "same_job",
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, jobId: outcome.jobId, state: outcome.state };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate jobs.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "outcome") {
        if (result.outcome.status === "not_found") {
          const { traceId: errorTrace, body } = errorBody(
            "JOB_NOT_FOUND",
            "That job does not exist.",
            false,
          );
          c.header(TRACE_HEADER, errorTrace);
          return c.json(body, 404);
        }
        if (result.outcome.status === "not_retryable") {
          const { traceId: errorTrace, body } = errorBody(
            "JOB_NOT_RETRYABLE",
            "Only permanently failed jobs can be retried.",
            false,
          );
          c.header(TRACE_HEADER, errorTrace);
          return c.json(body, 409);
        }
        const { traceId: errorTrace, body } = errorBody(
          "STALE_ATTEMPT",
          "The job changed; refresh before retrying.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        jobRetryResponseSchema.parse({ jobId: result.jobId, state: result.state }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/jobs/:id/cancel", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown = {};
    try {
      const text = await c.req.text();
      if (text.trim().length > 0) payload = JSON.parse(text);
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = jobCancelRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "expectedAttempt must be a positive integer when provided.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const jobId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "jobs.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await tx.jobs.cancel({
          jobId,
          ...(parsed.data.expectedAttempt !== undefined
            ? { expectedAttempt: parsed.data.expectedAttempt }
            : {}),
          at,
        });
        if (outcome.status !== "ok") return { kind: "outcome" as const, outcome };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "job.cancelled",
          targetKey: `job:${jobId}`,
          outcome: "success",
          change: {
            jobId,
            previousState: outcome.previousState,
            ...(parsed.data.expectedAttempt !== undefined
              ? { expectedAttempt: parsed.data.expectedAttempt }
              : {}),
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          jobId: outcome.jobId,
          previousState: outcome.previousState,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate jobs.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "outcome") {
        if (result.outcome.status === "not_found") {
          const { traceId: errorTrace, body } = errorBody(
            "JOB_NOT_FOUND",
            "That job does not exist.",
            false,
          );
          c.header(TRACE_HEADER, errorTrace);
          return c.json(body, 404);
        }
        if (result.outcome.status === "not_cancellable") {
          const { traceId: errorTrace, body } = errorBody(
            "JOB_NOT_CANCELLABLE",
            "That job can no longer be cancelled.",
            false,
          );
          c.header(TRACE_HEADER, errorTrace);
          return c.json(body, 409);
        }
        const { traceId: errorTrace, body } = errorBody(
          "STALE_ATTEMPT",
          "The job changed; refresh before cancelling.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        jobCancelResponseSchema.parse({
          jobId: result.jobId,
          state: "cancelled",
          previousState: result.previousState,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/schedules", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const schedules = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "jobs.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.schedules.list();
      });
      if (!schedules) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect schedules.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        scheduleListResponseSchema.parse({ schedules: schedules.map(scheduleBody) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/schedules", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = scheduleCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check schedule name, kind, rule, time zone and limits.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (!isValidTimeZone(parsed.data.zone)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Choose a valid IANA time zone.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const concurrencyKey = parsed.data.concurrencyKey ?? null;
    const concurrencyLimit = parsed.data.concurrencyLimit ?? null;
    if ((concurrencyKey === null) !== (concurrencyLimit === null)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "concurrencyKey and concurrencyLimit must be provided together.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const rule = parsed.data.rule as ScheduleRule;
      let nextAt: number;
      try {
        nextAt = nextScheduleOccurrence(rule, parsed.data.zone, at);
      } catch {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "The schedule rule could not be evaluated.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "jobs.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const schedule = await tx.schedules.create({
          name: parsed.data.name,
          kind: parsed.data.kind,
          rule,
          zone: parsed.data.zone,
          payload: parsed.data.payload ?? {},
          priority: parsed.data.priority ?? 0,
          catchUpPolicy: parsed.data.catchUpPolicy,
          nextAt,
          enabled: parsed.data.enabled ?? true,
          timeoutMs: parsed.data.timeoutMs ?? null,
          concurrencyKey,
          concurrencyLimit,
          at,
        });
        if (!schedule) return { kind: "exists" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "schedule.created",
          targetKey: `schedule:${schedule.id}`,
          outcome: "success",
          change: {
            scheduleId: schedule.id,
            name: schedule.name,
            kind: schedule.kind,
            ruleType: schedule.rule.type,
            zone: schedule.zone,
            catchUpPolicy: schedule.catchUpPolicy,
            nextAt: schedule.nextAt,
            enabled: schedule.enabled,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, schedule };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate schedules.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "exists") {
        const { traceId: errorTrace, body } = errorBody(
          "SCHEDULE_EXISTS",
          "A schedule with that name already exists.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(scheduleResponseSchema.parse({ schedule: scheduleBody(result.schedule) }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/schedules/:id/cancel", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const scheduleId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "jobs.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const cancelled = await tx.schedules.cancel(scheduleId, at);
        if (!cancelled) return { kind: "missing" as const };
        if (cancelled.changed) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "schedule.cancelled",
            targetKey: `schedule:${scheduleId}`,
            outcome: "success",
            change: {
              scheduleId,
              kind: cancelled.schedule.kind,
              nextAt: cancelled.schedule.nextAt,
              enabled: false,
            },
            trace: traceId,
            at,
          });
        }
        return { kind: "ok" as const, schedule: cancelled.schedule };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate schedules.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SCHEDULE_NOT_FOUND",
          "That schedule does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        scheduleCancelResponseSchema.parse({ schedule: scheduleBody(result.schedule) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/preferences", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const resolved = await resolvePrivacySubject(runtime, c.req.raw.headers);
      const result = await runtime.database.transaction(async (tx) => {
        const policies = await tx.privacy.listPolicies();
        const preferences = [];
        for (const policy of policies) {
          const channels = PRIVACY_CHANNEL_DEFAULTS[policy.purpose] ?? ["web"];
          for (const channel of channels) {
            const decision = await tx.privacy.getDecision({
              subject: resolved.subject,
              purpose: policy.purpose,
              channel,
            });
            preferences.push({
              purpose: policy.purpose,
              channel,
              effective: decision.effective,
              at: decision.at,
            });
          }
        }
        return {
          policies: policies.map((policy) => ({
            purpose: policy.purpose,
            version: policy.version,
            textRef: policy.textRef,
            channels: [...(PRIVACY_CHANNEL_DEFAULTS[policy.purpose] ?? ["web"])],
          })),
          preferences,
        };
      });
      if (resolved.setCookie) c.header("set-cookie", resolved.setCookie, { append: true });
      return c.json(preferencesListResponseSchema.parse(result), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/preferences/:purpose", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = preferenceUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check channel, choice and policyVersion.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const resolved = await resolvePrivacySubject(runtime, c.req.raw.headers);
      const traceId = randomUUID();
      const at = runtime.clock.nowMs();
      const purpose = c.req.param("purpose");
      const outcome = await runtime.database.transaction(async (tx) => {
        const result = await tx.privacy.setPreference({
          subject: resolved.subject,
          purpose,
          channel: parsed.data.channel,
          choice: parsed.data.choice,
          policyVersion: parsed.data.policyVersion,
          source: resolved.source,
          at,
        });
        if (result.status !== "ok") return result;
        await tx.audit.append({
          actorKey: resolved.subject,
          action: "consent.changed",
          targetKey: `subject:${resolved.subject}`,
          outcome: "success",
          change: {
            decisionId: result.decisionId,
            purpose,
            channel: parsed.data.channel,
            choice: parsed.data.choice,
            policyVersion: result.policyVersion,
            source: resolved.source,
          },
          trace: traceId,
          at,
        });
        await tx.outbox.append({
          aggregateType: "consent",
          aggregateId: result.decisionId,
          streamSequence: 1,
          eventType: "consent.changed",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: { decisionId: result.decisionId, purpose },
          availableAt: at,
        });
        return result;
      });
      if (resolved.setCookie) c.header("set-cookie", resolved.setCookie, { append: true });
      if (outcome.status === "unknown_purpose") {
        const { traceId: errorTrace, body } = errorBody(
          "UNKNOWN_PURPOSE",
          "That privacy purpose is not defined.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (outcome.status === "stale_policy") {
        const { traceId: errorTrace, body } = errorBody(
          "STALE_POLICY",
          "The privacy policy changed. Reload and review the current policy.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        preferenceUpdateResponseSchema.parse({ effective: outcome.effective, at: outcome.at }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/health/detail", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const now = runtime.clock.nowMs();
      const backupManifest = await readBackupManifest(runtime.config.backupManifestPath);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "health.inspect",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        const probes = await tx.probes.latest();
        const probeChecks: HealthCheck[] = [];
        const incidentView = (incident: Awaited<ReturnType<typeof tx.health.reconcileIncident>>) =>
          incident
            ? {
                openedAt: incident.opened,
                restoredAt: incident.restored,
                worst: incident.worst,
                durationMs:
                  incident.restored === null
                    ? null
                    : Math.max(0, incident.restored - incident.opened),
              }
            : null;
        const queryStart = performance.now();
        const installation = await tx.installations.getSingleton();
        const latencyMs = Math.max(0, Math.round(performance.now() - queryStart));
        const storageState = installation ? "ok" : "failed";
        const storageIncident = await tx.health.reconcileIncident({
          key: "storage",
          state: storageState,
          now,
        });
        const checks: HealthCheck[] = [
          {
            key: "storage",
            state: storageState,
            essential: true,
            observedAt: now,
            ageMs: 0,
            stale: false,
            latencyMs,
            detailCode: installation ? "ok" : "installation_missing",
            repairAction: installation
              ? null
              : "Check database connectivity and restore the latest verified backup.",
            lastSuccessAt: installation ? now : null,
            oldestDueJob: null,
            incident: incidentView(storageIncident),
          },
        ];
        const schemaOk =
          installation !== null &&
          installation.schemaLevel === schemaLevelFor(runtime.database.dialect);
        const schemaIncident = await tx.health.reconcileIncident({
          key: "schema",
          state: schemaOk ? "ok" : "failed",
          now,
        });
        checks.push({
          key: "schema",
          state: schemaOk ? "ok" : "failed",
          essential: true,
          observedAt: now,
          ageMs: 0,
          stale: false,
          latencyMs,
          detailCode: schemaOk ? "ok" : "schema_mismatch",
          repairAction: schemaOk
            ? null
            : "Run database migrations with bun run db:setup before serving traffic.",
          lastSuccessAt: schemaOk ? now : null,
          oldestDueJob: null,
          incident: incidentView(schemaIncident),
        });
        const oldest = await tx.jobs.oldestDue(now);
        const oldestAge = oldest ? Math.max(0, now - oldest.dueAt) : null;
        const backlog = oldestAge !== null && oldestAge > 30_000;
        const scheduledState = backlog ? "failed" : "ok";
        const scheduledIncident = await tx.health.reconcileIncident({
          key: "scheduled_work",
          state: scheduledState,
          now,
        });
        checks.push({
          key: "scheduled_work",
          state: scheduledState,
          essential: false,
          observedAt: now,
          ageMs: oldestAge,
          stale: false,
          latencyMs: null,
          detailCode: backlog ? "worker_backlog" : oldest ? "job_due" : "ok",
          repairAction: backlog
            ? "Start or restart the background worker and inspect failed jobs."
            : null,
          lastSuccessAt: backlog ? null : now,
          oldestDueJob: oldest
            ? { id: oldest.id, kind: oldest.kind, dueAt: oldest.dueAt, ageMs: oldestAge ?? 0 }
            : null,
          incident: incidentView(scheduledIncident),
        });
        const usedBytes = await tx.probes.usageBytes();
        const quotaBytes = runtime.config.storageQuotaBytes;
        const usedRatio = quotaBytes > 0 ? Number((usedBytes / quotaBytes).toFixed(4)) : 1;
        const quotaState: HealthCheck["state"] =
          usedBytes >= quotaBytes
            ? "failed"
            : usedBytes * 100 >= quotaBytes * 80
              ? "degraded"
              : "ok";
        const quotaDetail =
          quotaState === "failed"
            ? "storage_quota_exceeded"
            : quotaState === "degraded"
              ? "storage_quota_warning"
              : "ok";
        const quotaIncident = await tx.health.reconcileIncident({
          key: "storage.quota",
          state: quotaState,
          now,
        });
        checks.push({
          key: "storage.quota",
          state: quotaState,
          essential: false,
          observedAt: now,
          ageMs: 0,
          stale: false,
          latencyMs: null,
          detailCode: quotaDetail,
          repairAction:
            quotaState === "ok"
              ? null
              : "Free space, increase STORAGE_QUOTA_BYTES or move storage before writes fail.",
          lastSuccessAt: quotaState === "ok" ? now : null,
          oldestDueJob: null,
          incident: incidentView(quotaIncident),
          metrics: { usedBytes, quotaBytes, usedRatio },
        });
        const backupMaxAgeMs = runtime.config.backupMaxAgeMs;
        if (backupManifest.kind === "ok") {
          const backupAgeMs = Math.max(0, now - backupManifest.verifiedAt);
          const backupState: HealthCheck["state"] =
            backupAgeMs > backupMaxAgeMs ? "degraded" : "ok";
          const backupIncident = await tx.health.reconcileIncident({
            key: "backup.latest",
            state: backupState,
            now,
          });
          checks.push({
            key: "backup.latest",
            state: backupState,
            essential: false,
            observedAt: backupManifest.verifiedAt,
            ageMs: backupAgeMs,
            stale: backupAgeMs > backupMaxAgeMs,
            latencyMs: null,
            detailCode: backupState === "ok" ? "backup_fresh" : "backup_stale",
            repairAction:
              backupState === "ok"
                ? null
                : "Create a fresh verified backup; the latest manifest is older than the allowed age.",
            lastSuccessAt: backupState === "ok" ? backupManifest.verifiedAt : null,
            oldestDueJob: null,
            incident: incidentView(backupIncident),
            metrics: {
              ageMs: backupAgeMs,
              maxAgeMs: backupMaxAgeMs,
              verifiedAt: backupManifest.verifiedAt,
            },
          });
        } else {
          const backupState: HealthCheck["state"] =
            backupManifest.kind === "invalid" ? "failed" : "unknown";
          const backupIncident =
            backupManifest.kind === "invalid"
              ? await tx.health.reconcileIncident({
                  key: "backup.latest",
                  state: "failed",
                  now,
                })
              : null;
          checks.push({
            key: "backup.latest",
            state: backupState,
            essential: false,
            observedAt: null,
            ageMs: null,
            stale: false,
            latencyMs: null,
            detailCode: backupManifest.kind === "invalid" ? "backup_unverified" : "backup_missing",
            repairAction:
              backupManifest.kind === "invalid"
                ? "Repair the backup manifest and verify a clean restore before relying on it."
                : "Create and verify a backup, then record its verified manifest.",
            lastSuccessAt: null,
            oldestDueJob: null,
            incident: incidentView(backupIncident),
            metrics: { maxAgeMs: backupMaxAgeMs },
          });
        }
        const uptimeMs = Math.max(0, Math.round(process.uptime() * 1000));
        checks.push({
          key: "uptime",
          state: "ok",
          essential: false,
          observedAt: now,
          ageMs: 0,
          stale: false,
          latencyMs: null,
          detailCode: "ok",
          repairAction: null,
          lastSuccessAt: now,
          oldestDueJob: null,
          incident: null,
          metrics: { uptimeMs },
        });
        for (const probe of probes) {
          const ageMs = Math.max(0, now - probe.observedAt);
          const stale = ageMs > 5 * 60 * 1000;
          const state = stale ? "unknown" : probe.state;
          const detailCode = stale ? "stale_probe" : probe.detailCode;
          const incident = await tx.health.reconcileIncident({ key: probe.key, state, now });
          const lastSuccessAt = await tx.probes.lastSuccessAt(probe.key);
          probeChecks.push({
            key: probe.key,
            state,
            essential: false,
            observedAt: probe.observedAt,
            ageMs,
            stale,
            latencyMs: probe.latencyMs,
            detailCode,
            repairAction:
              state === "ok"
                ? null
                : `Run a health check job or inspect the ${probe.key} integration.`,
            lastSuccessAt,
            oldestDueJob: null,
            incident: incidentView(incident),
          });
        }
        const allChecks = [...checks, ...probeChecks];
        for (const check of allChecks) {
          if (!check.incident) continue;
          const open = check.incident.restoredAt === null;
          const sourceKey = `health:${check.key}:${check.incident.openedAt}:${open ? check.incident.worst : "recovered"}`;
          const severity = open
            ? check.incident.worst === "failed"
              ? "critical"
              : "warning"
            : "info";
          await tx.jobs.enqueue({
            kind: "notice.event",
            dedupeKey: sourceKey,
            dueAt: now,
            payload: {
              sourceKey,
              kind: "health.incident",
              target: "/admin/health",
              severity,
            },
            trace: `health-${check.key}-${check.incident.openedAt}-${open ? "open" : "recovered"}`,
            now,
          });
        }
        return { checks: allChecks, observedAt: now };
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect health.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(healthDetailResponseSchema.parse(result), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/health/provider-probes", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown = {};
    try {
      const text = await c.req.text();
      if (text.trim().length > 0) payload = JSON.parse(text);
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = providerProbeRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "connectionId must be a string.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const loaded = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "health.inspect",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const connections = parsed.data.connectionId
          ? [await tx.integrations.getConnection(parsed.data.connectionId)].filter(
              (candidate): candidate is ConnectionRecord => candidate !== null,
            )
          : await tx.integrations.listConnections();
        if (parsed.data.connectionId && connections.length === 0) {
          return { kind: "missing" as const };
        }
        const items = [];
        for (const connection of connections) {
          const secretRecord = connection.secretRef
            ? await tx.integrations.getSecret(connection.secretRef)
            : null;
          items.push({ connection, secretRecord });
        }
        return { kind: "ok" as const, items };
      });
      if (loaded.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect system health.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (loaded.kind === "missing") {
        const { traceId, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const traceId = requestTraceId(c);
      const probed = await Promise.all(
        loaded.items.map(async ({ connection, secretRecord }) => {
          const adapter = getProviderAdapter(connection.provider);
          const started = performance.now();
          let result: { ok: boolean; errorCode?: string } = {
            ok: false,
            errorCode: "unknown_provider",
          };
          if (adapter) {
            let secretValue: string | undefined;
            if (secretRecord) {
              try {
                secretValue = decryptSecret(runtime.config.betterAuthSecret, secretRecord);
              } catch {
                result = { ok: false, errorCode: "secret_unreadable" };
              }
            }
            if (!secretRecord || secretValue !== undefined) {
              result = await adapter.test({
                config: connection.config,
                ...(secretValue ? { secret: secretValue } : {}),
                timeoutMs: runtime.config.providerProbeTimeoutMs,
              });
            }
          }
          const latencyMs = Math.max(0, Math.round(performance.now() - started));
          const observedAt = runtime.clock.nowMs();
          const state: "ok" | "failed" = result.ok ? "ok" : "failed";
          const detailCode = result.ok ? "ok" : (result.errorCode ?? "probe_failed");
          return { connection, state, detailCode, latencyMs, observedAt };
        }),
      );
      await runtime.database.transaction(async (tx) => {
        for (const item of probed) {
          const key = `provider:${item.connection.id}`;
          await tx.probes.record({
            key,
            observedAt: item.observedAt,
            latencyMs: item.latencyMs,
            state: item.state,
            detailCode: item.detailCode,
          });
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "provider.probed",
            targetKey: `connection:${item.connection.id}`,
            outcome: item.state === "ok" ? "success" : "failure",
            change: {
              connectionId: item.connection.id,
              provider: item.connection.provider,
              state: item.state,
              detailCode: item.detailCode,
              latencyMs: item.latencyMs,
            },
            trace: traceId,
            at: item.observedAt,
          });
        }
      });
      return c.json(
        providerProbeResponseSchema.parse({
          probes: probed.map((item) => ({
            connectionId: item.connection.id,
            provider: item.connection.provider,
            key: `provider:${item.connection.id}`,
            state: item.state,
            detailCode: item.detailCode,
            latencyMs: item.latencyMs,
            observedAt: item.observedAt,
          })),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/health/diagnostics", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const limitParam = c.req.query("limit");
    let limit = 200;
    if (limitParam !== undefined) {
      if (!/^[1-9]\d{0,3}$/.test(limitParam) || Number(limitParam) > 500) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "limit must be between 1 and 500.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      limit = Number(limitParam);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "health.inspect",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        const spans = await tx.telemetry.listRecent(limit);
        const installation = await tx.installations.getSingleton();
        return {
          spans,
          installation,
        };
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect system health.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const exported = buildDiagnosticsExport(
        result.spans,
        result.installation,
        runtime.clock.nowMs(),
      );
      c.header("content-disposition", 'attachment; filename="diagnostic-export.json"');
      return c.json(diagnosticsExportResponseSchema.parse(exported), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/notices", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const stateParam = c.req.query("state");
    if (stateParam !== undefined && stateParam !== "all" && stateParam !== "unread") {
      const { traceId, body } = errorBody("INVALID_REQUEST", "state must be all or unread.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const kind = c.req.query("kind");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const notices = await tx.notifications.listForRecipient(session.user.id, {
          ...(stateParam === "unread" ? { state: "unread" as const } : {}),
          ...(kind ? { kind } : {}),
        });
        const unreadCount = await tx.notifications.countUnread(session.user.id);
        return {
          unreadCount,
          notices: notices.map((notice) => {
            const requiredAbility = NOTICE_KIND_ABILITIES[notice.kind];
            const accessible = requiredAbility
              ? evaluatePolicy(snapshot, {
                  userId: session.user.id,
                  ability: requiredAbility,
                  scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
                }).allowed
              : true;
            return {
              id: notice.id,
              kind: notice.kind,
              sourceKey: notice.sourceKey,
              target: accessible ? notice.target : null,
              accessible,
              severity: notice.severity,
              readAt: notice.readAt,
              createdAt: notice.createdAt,
            };
          }),
        };
      });
      return c.json(noticeListResponseSchema.parse(result), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/notices/:id/read", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown = {};
    try {
      const raw = await c.req.text();
      payload = raw.trim().length > 0 ? JSON.parse(raw) : {};
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (!markNoticeReadRequestSchema.safeParse(payload).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Unexpected fields in read request.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const noticeId = c.req.param("id");
      const outcome = await runtime.database.transaction(async (tx) =>
        tx.notifications.markRead({
          noticeId,
          recipientUserId: session.user.id,
          at: runtime.clock.nowMs(),
        }),
      );
      if (outcome.status === "not_found") {
        const { traceId, body } = errorBody("NOT_FOUND", "That notice does not exist.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(markNoticeReadResponseSchema.parse({ readAt: outcome.readAt }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  const connectionSummary = (c: ConnectionRecord) =>
    connectionSummarySchema.parse({
      id: c.id,
      kind: c.kind,
      provider: c.provider,
      label: c.label,
      config: c.config,
      scopes: [...c.scopes],
      state: c.state,
      capabilities: [...c.capabilities],
      checkedAt: c.checkedAt,
      lastErrorCode: c.lastErrorCode,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    });

  app.get("/connections", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.integrations.listConnections();
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        connectionListResponseSchema.parse({ connections: result.map(connectionSummary) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/connections", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = connectionCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check connection kind, provider, label, config and scopes.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const adapter = getProviderAdapter(parsed.data.provider);
      if (!adapter) {
        const { traceId, body } = errorBody(
          "UNKNOWN_PROVIDER",
          "That provider is not supported.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      if (adapter.requiresSecret && !parsed.data.secret) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "A credential is required for this provider.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      const now = runtime.clock.nowMs();
      const traceId = randomUUID();
      const connection = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        const created = await tx.integrations.createConnection({
          id: randomUUID(),
          kind: parsed.data.kind,
          provider: parsed.data.provider,
          label: parsed.data.label,
          config: parsed.data.config,
          ...(parsed.data.secret
            ? { secret: encryptSecret(runtime.config.betterAuthSecret, parsed.data.secret) }
            : {}),
          scopes: parsed.data.scopes ?? [],
          state: "configured",
          createdAt: now,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "integration.created",
          targetKey: `connection:${created.id}`,
          outcome: "success",
          change: {
            connectionId: created.id,
            provider: created.provider,
            kind: created.kind,
            label: created.label,
            hasAuth: Boolean(parsed.data.secret),
          },
          trace: traceId,
          at: now,
        });
        return created;
      });
      if (!connection) {
        const { traceId: et, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, et);
        return c.json(body, 403);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(connectionSummarySchema.parse(connectionSummary(connection)), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/connections/:id/test", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const connection = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const record = await tx.integrations.getConnection(id);
        if (!record) return { kind: "missing" as const };
        if (record.state === "disconnected") return { kind: "disconnected" as const };
        const secret = record.secretRef ? await tx.integrations.getSecret(record.secretRef) : null;
        return { kind: "ok" as const, record, secret };
      });
      if (connection.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (connection.kind === "missing") {
        const { traceId, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      if (connection.kind === "disconnected") {
        const { traceId, body } = errorBody(
          "CONNECTION_DISCONNECTED",
          "That connection is disconnected.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 409);
      }
      const adapter = getProviderAdapter(connection.record.provider);
      if (!adapter) {
        const { traceId, body } = errorBody(
          "UNKNOWN_PROVIDER",
          "That provider is not supported.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      let secretValue: string | undefined;
      if (connection.record.secretRef) {
        if (!connection.secret) {
          const { traceId, body } = errorBody(
            "INTERNAL_ERROR",
            "The credential could not be loaded.",
            false,
          );
          c.header(TRACE_HEADER, traceId);
          return c.json(body, 500);
        }
        secretValue = decryptSecret(runtime.config.betterAuthSecret, connection.secret);
      }
      const started = performance.now();
      const result = await adapter.test({
        config: connection.record.config,
        ...(secretValue ? { secret: secretValue } : {}),
      });
      const latencyMs = Math.max(0, Math.round(performance.now() - started));
      const now = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const updated = await runtime.database.transaction(async (tx) => {
        const state = result.ok ? "connected" : "error";
        const next = await tx.integrations.updateTest(id, {
          state,
          capabilities: [...result.capabilities],
          checkedAt: now,
          lastErrorCode: result.ok ? null : (result.errorCode ?? "test_failed"),
          updatedAt: now,
        });
        await tx.probes.record({
          key: `integration:${id}`,
          observedAt: now,
          latencyMs,
          state: result.ok ? "ok" : "failed",
          detailCode: result.ok ? "ok" : (result.errorCode ?? "test_failed"),
        });
        await tx.telemetry.recordSpan({
          trace: traceId,
          kind: "provider",
          name: connection.record.provider,
          startedAt: Math.max(0, now - latencyMs),
          durationMs: latencyMs,
          outcome: result.ok ? "success" : "failure",
          attributes: { provider: connection.record.provider },
          at: now,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "integration.tested",
          targetKey: `connection:${id}`,
          outcome: result.ok ? "success" : "failure",
          change: {
            connectionId: id,
            provider: connection.record.provider,
            state,
            capabilities: [...result.capabilities],
            errorCode: result.ok ? null : (result.errorCode ?? "test_failed"),
            latencyMs,
          },
          trace: traceId,
          at: now,
        });
        if (next) {
          await tx.outbox.append({
            aggregateType: "connection",
            aggregateId: id,
            streamSequence: next.revision,
            eventType: "integration.checked",
            eventVersion: 1,
            occurredAt: now,
            trace: traceId,
            payload: { connectionId: id, state },
            availableAt: now,
          });
        }
        return next;
      });
      if (!updated) {
        const { traceId: et, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, et);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        connectionTestResponseSchema.parse({
          capabilities: [...updated.capabilities],
          checkedAt: now,
          state: updated.state,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/connections/:id/disconnect", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const now = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.integrations.getConnection(id);
        if (!existing) return { kind: "missing" as const };
        await tx.integrations.disconnect(id, now);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "integration.disconnected",
          targetKey: `connection:${id}`,
          outcome: "success",
          change: { connectionId: id, provider: existing.provider },
          trace: traceId,
          at: now,
        });
        return { kind: "ok" as const };
      });
      if (result.kind === "forbidden") {
        const { traceId: et, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, et);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: et, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, et);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(connectionDisconnectResponseSchema.parse({ state: "disconnected" }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/connections/:id/deliveries", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = integrationDeliveryRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "eventId is required.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const now = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.integrations.getConnection(id);
        if (!existing) return { kind: "missing" as const };
        const enqueued = await tx.jobs.enqueue({
          kind: "integration.delivery",
          dedupeKey: `integration-delivery:${id}:${parsed.data.eventId}`,
          dueAt: now,
          payload: { connectionId: id, eventId: parsed.data.eventId },
          trace: traceId,
          now,
        });
        return { kind: "ok" as const, jobId: enqueued.job.id };
      });
      if (result.kind === "forbidden") {
        const { traceId: et, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, et);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: et, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, et);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(integrationDeliveryResponseSchema.parse({ jobId: result.jobId }), 202);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/integrations/inbound/:connectionId", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const connectionId = c.req.param("connectionId");
      const rawBody = await c.req.text();
      const signature = c.req.header("x-provider-signature") ?? "";
      const lookup = await runtime.database.transaction(async (tx) => {
        const record = await tx.integrations.getConnection(connectionId);
        if (!record) return { kind: "missing" as const };
        if (record.state !== "connected") return { kind: "disconnected" as const };
        const secret = record.secretRef ? await tx.integrations.getSecret(record.secretRef) : null;
        return { kind: "ok" as const, record, secret };
      });
      if (lookup.kind === "missing") {
        const { traceId, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      if (lookup.kind === "disconnected") {
        const { traceId, body } = errorBody(
          "CONNECTION_DISCONNECTED",
          "That connection is disconnected.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 409);
      }
      const adapter = getProviderAdapter(lookup.record.provider);
      if (!adapter?.verifyInbound || !lookup.secret) {
        const { traceId, body } = errorBody(
          "INVALID_SIGNATURE",
          "Inbound authenticity could not be verified.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      let secretValue: string;
      try {
        secretValue = decryptSecret(runtime.config.betterAuthSecret, lookup.secret);
      } catch {
        const { traceId, body } = errorBody(
          "INVALID_SIGNATURE",
          "Inbound authenticity could not be verified.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (!adapter.verifyInbound({ secret: secretValue, rawBody, signature })) {
        const { traceId, body } = errorBody(
          "INVALID_SIGNATURE",
          "Inbound authenticity could not be verified.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = null;
      }
      const providerId =
        parsedBody &&
        typeof parsedBody === "object" &&
        typeof (parsedBody as { providerId?: unknown }).providerId === "string"
          ? (parsedBody as { providerId: string }).providerId
          : "";
      if (!providerId || providerId.length > 200) {
        const { traceId, body } = errorBody("INVALID_REQUEST", "providerId is required.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      const now = runtime.clock.nowMs();
      const traceId = randomUUID();
      const outcome = await runtime.database.transaction(async (tx) => {
        const inserted = await tx.integrations.recordInbound({
          connectionId,
          providerId,
          received: now,
          status: "accepted",
          payload: { providerId },
        });
        if (!inserted) return "duplicate" as const;
        await tx.audit.append({
          actorKey: `provider:${lookup.record.provider}`,
          action: "integration.inbound",
          targetKey: `connection:${connectionId}`,
          outcome: "success",
          change: { connectionId, providerId },
          trace: traceId,
          at: now,
        });
        await tx.outbox.append({
          aggregateType: "integration",
          aggregateId: `${connectionId}:${providerId}`,
          streamSequence: 1,
          eventType: "integration.received",
          eventVersion: 1,
          occurredAt: now,
          trace: traceId,
          payload: { connectionId, providerId },
          availableAt: now,
        });
        return "accepted" as const;
      });
      c.header(TRACE_HEADER, traceId);
      return c.json(inboundResponseSchema.parse({ status: outcome }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/api-credentials", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const credentials = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.integrations.listCredentials();
      });
      if (!credentials) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        apiCredentialListResponseSchema.parse({
          credentials: credentials.map(apiCredentialSummary),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/api-credentials", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = apiCredentialCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check credential name, scopes and optional expiry.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      if (parsed.data.expiresAt !== undefined && parsed.data.expiresAt !== null) {
        if (parsed.data.expiresAt <= at) {
          const { traceId, body } = errorBody(
            "INVALID_REQUEST",
            "expiresAt must be in the future.",
            false,
          );
          c.header(TRACE_HEADER, traceId);
          return c.json(body, 400);
        }
      }
      const token = generateApiToken();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const scopes = [...new Set(parsed.data.scopes)];
        const credential = await tx.integrations.createCredential({
          name: parsed.data.name,
          tokenHash: token.tokenHash,
          keyPrefix: token.keyPrefix,
          scopes,
          expiresAt: parsed.data.expiresAt ?? null,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "api_credential.created",
          targetKey: `api_credential:${credential.id}`,
          outcome: "success",
          change: {
            recordId: credential.id,
            name: credential.name,
            keyPrefix: credential.keyPrefix,
            scopes,
            hasExpiry: credential.expiresAt !== null,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, credential };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        apiCredentialResponseSchema.parse({
          credential: apiCredentialSummary(result.credential),
          token: token.token,
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/api-credentials/:id/rotate", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const token = generateApiToken();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.integrations.getCredential(id);
        if (!existing) return { kind: "missing" as const };
        if (existing.state !== "active") return { kind: "revoked" as const };
        const rotated = await tx.integrations.rotateCredential(id, {
          tokenHash: token.tokenHash,
          keyPrefix: token.keyPrefix,
          at,
        });
        if (!rotated) return { kind: "revoked" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "api_credential.rotated",
          targetKey: `api_credential:${id}`,
          outcome: "success",
          change: {
            recordId: id,
            name: rotated.name,
            keyPrefix: rotated.keyPrefix,
            revision: rotated.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, credential: rotated };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "API_CREDENTIAL_NOT_FOUND",
          "That API credential does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "revoked") {
        const { traceId: errorTrace, body } = errorBody(
          "API_CREDENTIAL_REVOKED",
          "Revoked credentials cannot be rotated.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        apiCredentialResponseSchema.parse({
          credential: apiCredentialSummary(result.credential),
          token: token.token,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/api-credentials/:id/revoke", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const revoked = await tx.integrations.revokeCredential(id, at);
        if (!revoked) return { kind: "missing" as const };
        if (revoked.changed) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "api_credential.revoked",
            targetKey: `api_credential:${id}`,
            outcome: "success",
            change: {
              recordId: id,
              name: revoked.credential.name,
              keyPrefix: revoked.credential.keyPrefix,
              revision: revoked.credential.revision,
            },
            trace: traceId,
            at,
          });
        }
        return { kind: "ok" as const, credential: revoked.credential };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "API_CREDENTIAL_NOT_FOUND",
          "That API credential does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        apiCredentialSummaryResponseSchema.parse({
          credential: apiCredentialSummary(result.credential),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/api/connections", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const credential = await resolveApiCredential(runtime, c.req.raw.headers);
      if (!credential) {
        const { traceId, body } = errorBody(
          "UNAUTHENTICATED",
          "A valid API credential is required.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (!credential.scopes.includes("connections.read")) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "The API credential lacks the connections.read scope.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const connections = await runtime.database.transaction(async (tx) =>
        tx.integrations.listConnections(),
      );
      return c.json(
        connectionListResponseSchema.parse({
          connections: connections.map(connectionSummary),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/api/connections/:id/outbound-deliveries/:eventId", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const credential = await resolveApiCredential(runtime, c.req.raw.headers);
      if (!credential) {
        const { traceId, body } = errorBody(
          "UNAUTHENTICATED",
          "A valid API credential is required.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (!credential.scopes.includes("deliveries.read")) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "The API credential lacks the deliveries.read scope.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const connectionId = c.req.param("id");
      const eventId = c.req.param("eventId");
      const disposition = await runtime.database.transaction(async (tx) =>
        outboundDeliveryDisposition(tx, connectionId, eventId),
      );
      if (!disposition) {
        const { traceId, body } = errorBody(
          "DELIVERY_NOT_FOUND",
          "That outbound delivery does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(outboundDeliveryDispositionSchema.parse(disposition), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/api/connections/:id/subscription", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await requireApiCredentialScope(
        runtime,
        c.req.raw.headers,
        "subscriptions.read",
      );
      if (!access.ok) {
        const { traceId, body } = errorBody(access.code, access.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, access.status);
      }
      const connectionId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const connection = await tx.integrations.getConnection(connectionId);
        if (!connection) return { kind: "missing_connection" as const };
        const subscription = await tx.integrations.getSubscriptionByConnection(connectionId);
        if (!subscription) return { kind: "missing_subscription" as const };
        return { kind: "ok" as const, subscription };
      });
      if (result.kind === "missing_connection") {
        const { traceId, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      if (result.kind === "missing_subscription") {
        const { traceId, body } = errorBody(
          "SUBSCRIPTION_NOT_FOUND",
          "That connection has no outbound subscription.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        outboundSubscriptionResponseSchema.parse({
          subscription: outboundSubscriptionSummary(result.subscription),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/api/connections/:id/subscription", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = outboundSubscriptionUpsertRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check subscription URL and subscribed event types.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const url = validateWebhookUrl(parsed.data.url);
    const eventTypes = normalizeEventTypes(parsed.data.eventTypes);
    if (!url || !eventTypes) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Use an http(s) subscription URL without embedded credentials and valid event types.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await requireApiCredentialScope(
        runtime,
        c.req.raw.headers,
        "subscriptions.manage",
      );
      if (!access.ok) {
        const { traceId, body } = errorBody(access.code, access.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, access.status);
      }
      const connectionId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const connection = await tx.integrations.getConnection(connectionId);
        if (!connection) return { kind: "missing" as const };
        if (connection.state === "disconnected") return { kind: "disconnected" as const };
        const existing = await tx.integrations.getSubscriptionByConnection(connectionId);
        let secretPlain: string | undefined;
        if (!existing || !existing.secretRef) {
          secretPlain = generateSubscriptionSecret();
        }
        const saved = await tx.integrations.upsertSubscription({
          connectionId,
          url,
          eventTypes,
          ...(secretPlain
            ? { secret: encryptSecret(runtime.config.betterAuthSecret, secretPlain) }
            : {}),
          at,
        });
        if (!saved) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `api_credential:${access.credential.id}`,
          action: "integration.subscription_saved",
          targetKey: `connection:${connectionId}`,
          outcome: "success",
          change: {
            connectionId,
            subscriptionId: saved.subscription.id,
            host: new URL(url).host,
            eventTypes,
            signingIssued: Boolean(secretPlain),
            caller: "scoped_key",
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, saved, secretPlain };
      });
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "disconnected") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_DISCONNECTED",
          "That connection is disconnected.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        outboundSubscriptionResponseSchema.parse({
          subscription: outboundSubscriptionSummary(result.saved.subscription),
          ...(result.secretPlain ? { secret: result.secretPlain } : {}),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/api/connections/:id/subscription/rotate-secret", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await requireApiCredentialScope(
        runtime,
        c.req.raw.headers,
        "subscriptions.manage",
      );
      if (!access.ok) {
        const { traceId, body } = errorBody(access.code, access.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, access.status);
      }
      const connectionId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const secretPlain = generateSubscriptionSecret();
      const result = await runtime.database.transaction(async (tx) => {
        const connection = await tx.integrations.getConnection(connectionId);
        if (!connection) return { kind: "missing_connection" as const };
        const rotated = await tx.integrations.rotateSubscriptionSecret({
          connectionId,
          secret: encryptSecret(runtime.config.betterAuthSecret, secretPlain),
          at,
        });
        if (!rotated) return { kind: "missing_subscription" as const };
        await tx.audit.append({
          actorKey: `api_credential:${access.credential.id}`,
          action: "integration.subscription_secret_rotated",
          targetKey: `connection:${connectionId}`,
          outcome: "success",
          change: {
            connectionId,
            subscriptionId: rotated.subscription.id,
            revision: rotated.subscription.revision,
            caller: "scoped_key",
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, subscription: rotated.subscription };
      });
      if (result.kind === "missing_connection") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "missing_subscription") {
        const { traceId: errorTrace, body } = errorBody(
          "SUBSCRIPTION_NOT_FOUND",
          "That connection has no outbound subscription.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        outboundSubscriptionSecretResponseSchema.parse({
          subscription: outboundSubscriptionSummary(result.subscription),
          secret: secretPlain,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.delete("/api/connections/:id/subscription", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await requireApiCredentialScope(
        runtime,
        c.req.raw.headers,
        "subscriptions.manage",
      );
      if (!access.ok) {
        const { traceId, body } = errorBody(access.code, access.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, access.status);
      }
      const connectionId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const connection = await tx.integrations.getConnection(connectionId);
        if (!connection) return { kind: "missing_connection" as const };
        const disabled = await tx.integrations.disableSubscription(connectionId, at);
        if (!disabled) return { kind: "missing_subscription" as const };
        if (disabled.changed) {
          await tx.audit.append({
            actorKey: `api_credential:${access.credential.id}`,
            action: "integration.subscription_disabled",
            targetKey: `connection:${connectionId}`,
            outcome: "success",
            change: {
              connectionId,
              subscriptionId: disabled.subscription.id,
              revision: disabled.subscription.revision,
              caller: "scoped_key",
            },
            trace: traceId,
            at,
          });
        }
        return { kind: "ok" as const, subscription: disabled.subscription };
      });
      if (result.kind === "missing_connection") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "missing_subscription") {
        const { traceId: errorTrace, body } = errorBody(
          "SUBSCRIPTION_NOT_FOUND",
          "That connection has no outbound subscription.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        outboundSubscriptionDisableResponseSchema.parse({
          subscription: outboundSubscriptionSummary(result.subscription),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/api/connections/:id/outbound-deliveries/:eventId/retry", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await requireApiCredentialScope(
        runtime,
        c.req.raw.headers,
        "deliveries.retry",
      );
      if (!access.ok) {
        const { traceId, body } = errorBody(access.code, access.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, access.status);
      }
      const connectionId = c.req.param("id");
      const eventId = c.req.param("eventId");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const outcome = await runtime.database.transaction(async (tx) =>
        retryFailedOutboundDelivery(tx, {
          connectionId,
          eventId,
          actorKey: `api_credential:${access.credential.id}`,
          traceId,
          at,
        }),
      );
      if (outcome.kind === "missing_connection") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (outcome.kind === "delivery_not_found") {
        const { traceId: errorTrace, body } = errorBody(
          "DELIVERY_NOT_FOUND",
          "That outbound delivery does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (outcome.kind === "not_retryable") {
        const { traceId: errorTrace, body } = errorBody(
          "DELIVERY_NOT_RETRYABLE",
          "Only a permanently failed delivery can be explicitly retried.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (outcome.kind === "stale_attempt") {
        const { traceId: errorTrace, body } = errorBody(
          "STALE_ATTEMPT",
          "The delivery job changed; refresh before retrying.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        outboundDeliveryRetryResponseSchema.parse({
          jobId: outcome.jobId,
          state: "pending",
        }),
        202,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/connections/:id/subscription", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = outboundSubscriptionUpsertRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check subscription URL and subscribed event types.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const url = validateWebhookUrl(parsed.data.url);
    const eventTypes = normalizeEventTypes(parsed.data.eventTypes);
    if (!url || !eventTypes) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Use an http(s) subscription URL without embedded credentials and valid event types.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const connectionId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const connection = await tx.integrations.getConnection(connectionId);
        if (!connection) return { kind: "missing" as const };
        if (connection.state === "disconnected") return { kind: "disconnected" as const };
        const existing = await tx.integrations.getSubscriptionByConnection(connectionId);
        let secretPlain: string | undefined;
        if (!existing || !existing.secretRef) {
          secretPlain = generateSubscriptionSecret();
        }
        const saved = await tx.integrations.upsertSubscription({
          connectionId,
          url,
          eventTypes,
          ...(secretPlain
            ? { secret: encryptSecret(runtime.config.betterAuthSecret, secretPlain) }
            : {}),
          at,
        });
        if (!saved) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "integration.subscription_saved",
          targetKey: `connection:${connectionId}`,
          outcome: "success",
          change: {
            connectionId,
            subscriptionId: saved.subscription.id,
            host: new URL(url).host,
            eventTypes,
            signingIssued: Boolean(secretPlain),
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, saved, secretPlain };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "disconnected") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_DISCONNECTED",
          "That connection is disconnected.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        outboundSubscriptionResponseSchema.parse({
          subscription: outboundSubscriptionSummary(result.saved.subscription),
          ...(result.secretPlain ? { secret: result.secretPlain } : {}),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/connections/:id/subscription", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const connectionId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const connection = await tx.integrations.getConnection(connectionId);
        if (!connection) return { kind: "missing_connection" as const };
        const subscription = await tx.integrations.getSubscriptionByConnection(connectionId);
        if (!subscription) return { kind: "missing_subscription" as const };
        return { kind: "ok" as const, subscription };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing_connection") {
        const { traceId, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      if (result.kind === "missing_subscription") {
        const { traceId, body } = errorBody(
          "SUBSCRIPTION_NOT_FOUND",
          "That connection has no outbound subscription.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        outboundSubscriptionResponseSchema.parse({
          subscription: outboundSubscriptionSummary(result.subscription),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/connections/:id/subscription/rotate-secret", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const connectionId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const secretPlain = generateSubscriptionSecret();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const connection = await tx.integrations.getConnection(connectionId);
        if (!connection) return { kind: "missing_connection" as const };
        const rotated = await tx.integrations.rotateSubscriptionSecret({
          connectionId,
          secret: encryptSecret(runtime.config.betterAuthSecret, secretPlain),
          at,
        });
        if (!rotated) return { kind: "missing_subscription" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "integration.subscription_secret_rotated",
          targetKey: `connection:${connectionId}`,
          outcome: "success",
          change: {
            connectionId,
            subscriptionId: rotated.subscription.id,
            revision: rotated.subscription.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, subscription: rotated.subscription };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing_connection") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "missing_subscription") {
        const { traceId: errorTrace, body } = errorBody(
          "SUBSCRIPTION_NOT_FOUND",
          "That connection has no outbound subscription.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        outboundSubscriptionSecretResponseSchema.parse({
          subscription: outboundSubscriptionSummary(result.subscription),
          secret: secretPlain,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.delete("/connections/:id/subscription", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const connectionId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const connection = await tx.integrations.getConnection(connectionId);
        if (!connection) return { kind: "missing_connection" as const };
        const disabled = await tx.integrations.disableSubscription(connectionId, at);
        if (!disabled) return { kind: "missing_subscription" as const };
        if (disabled.changed) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "integration.subscription_disabled",
            targetKey: `connection:${connectionId}`,
            outcome: "success",
            change: {
              connectionId,
              subscriptionId: disabled.subscription.id,
              revision: disabled.subscription.revision,
            },
            trace: traceId,
            at,
          });
        }
        return { kind: "ok" as const, subscription: disabled.subscription };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing_connection") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "missing_subscription") {
        const { traceId: errorTrace, body } = errorBody(
          "SUBSCRIPTION_NOT_FOUND",
          "That connection has no outbound subscription.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        outboundSubscriptionDisableResponseSchema.parse({
          subscription: outboundSubscriptionSummary(result.subscription),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/connections/:id/outbound-deliveries", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = outboundDeliveryRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check eventId, eventType and payload.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const connectionId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const connection = await tx.integrations.getConnection(connectionId);
        if (!connection) return { kind: "missing" as const };
        if (connection.state === "disconnected") return { kind: "disconnected" as const };
        const subscription = await tx.integrations.getSubscriptionByConnection(connectionId);
        if (!subscription) return { kind: "subscription_missing" as const };
        if (!subscription.enabled || !subscription.secretRef) {
          return { kind: "subscription_disabled" as const };
        }
        if (
          !subscription.eventTypes.includes("*") &&
          !subscription.eventTypes.includes(parsed.data.eventType)
        ) {
          return { kind: "not_subscribed" as const };
        }
        const enqueued = await tx.jobs.enqueue({
          kind: "integration.webhook",
          dedupeKey: `integration-webhook:${connectionId}:${parsed.data.eventId}`,
          dueAt: at,
          payload: {
            connectionId,
            eventId: parsed.data.eventId,
            eventType: parsed.data.eventType,
            data: parsed.data.payload,
          },
          trace: traceId,
          now: at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "integration.outbound_enqueued",
          targetKey: `connection:${connectionId}`,
          outcome: "success",
          change: {
            connectionId,
            eventId: parsed.data.eventId,
            eventType: parsed.data.eventType,
            jobId: enqueued.job.id,
            created: enqueued.created,
          },
          trace: traceId,
          at,
        });
        await tx.developer.recordTraceRef({
          trace: traceId,
          eventId: parsed.data.eventId,
          deliveryKey: `${connectionId}:${parsed.data.eventId}`,
          at,
        });
        return { kind: "ok" as const, jobId: enqueued.job.id };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "disconnected") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_DISCONNECTED",
          "That connection is disconnected.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "subscription_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SUBSCRIPTION_NOT_FOUND",
          "That connection has no outbound subscription.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "subscription_disabled") {
        const { traceId: errorTrace, body } = errorBody(
          "SUBSCRIPTION_DISABLED",
          "That outbound subscription is disabled.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "not_subscribed") {
        const { traceId: errorTrace, body } = errorBody(
          "EVENT_NOT_SUBSCRIBED",
          "That event type is not subscribed on this connection.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(outboundDeliveryEnqueueResponseSchema.parse({ jobId: result.jobId }), 202);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/connections/:id/outbound-deliveries/:eventId/retry", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const connectionId = c.req.param("id");
      const eventId = c.req.param("eventId");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const outcome = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        return retryFailedOutboundDelivery(tx, {
          connectionId,
          eventId,
          actorKey: `user:${session.user.id}`,
          traceId,
          at,
        });
      });
      if (outcome.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (outcome.kind === "missing_connection") {
        const { traceId: errorTrace, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (outcome.kind === "delivery_not_found") {
        const { traceId: errorTrace, body } = errorBody(
          "DELIVERY_NOT_FOUND",
          "That outbound delivery does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (outcome.kind === "not_retryable") {
        const { traceId: errorTrace, body } = errorBody(
          "DELIVERY_NOT_RETRYABLE",
          "Only a permanently failed delivery can be explicitly retried.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (outcome.kind === "stale_attempt") {
        const { traceId: errorTrace, body } = errorBody(
          "STALE_ATTEMPT",
          "The delivery job changed; refresh before retrying.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        outboundDeliveryRetryResponseSchema.parse({
          jobId: outcome.jobId,
          state: "pending",
        }),
        202,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/connections/:id/outbound-deliveries/:eventId", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const connectionId = c.req.param("id");
      const eventId = c.req.param("eventId");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "integrations.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const connection = await tx.integrations.getConnection(connectionId);
        if (!connection) return { kind: "missing_connection" as const };
        const disposition = await outboundDeliveryDisposition(tx, connectionId, eventId);
        if (!disposition) return { kind: "missing_delivery" as const };
        return { kind: "ok" as const, disposition };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage integrations.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing_connection") {
        const { traceId, body } = errorBody(
          "CONNECTION_NOT_FOUND",
          "That connection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      if (result.kind === "missing_delivery") {
        const { traceId, body } = errorBody(
          "DELIVERY_NOT_FOUND",
          "That outbound delivery does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(outboundDeliveryDispositionSchema.parse(result.disposition), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/business", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "business.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        const business = await tx.business.getBusiness();
        const locations = await tx.business.listLocations();
        return { business, locations };
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit the business profile.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        businessProfileResponseSchema.parse({
          business: result.business ? businessBody(result.business) : null,
          locations: result.locations.map((location) =>
            locationBody(location, result.business?.contact),
          ),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/business", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = businessUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check business name, locale, currency and contact channels.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "business.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const saved = await tx.business.upsertBusiness({
          name: parsed.data.name,
          locale: parsed.data.locale,
          currency: parsed.data.currency,
          contact: parsed.data.contact,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "business.updated",
          targetKey: "business:singleton",
          outcome: "success",
          change: {
            name: saved.name,
            locale: saved.locale,
            currency: saved.currency,
            channelCount: Object.keys(saved.contact).length,
            revision: saved.revision,
          },
          trace: traceId,
          at,
        });
        const locations = await tx.business.listLocations();
        return { kind: "ok" as const, business: saved, locations };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit the business profile.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        businessProfileResponseSchema.parse({
          business: businessBody(result.business),
          locations: result.locations.map((location) =>
            locationBody(location, result.business.contact),
          ),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/locations", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = locationCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check location name, address and named time zone.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (!isValidTimeZone(parsed.data.zone)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Choose a valid IANA time zone.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "business.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const created = await tx.business.createLocation({
          id: randomUUID(),
          name: parsed.data.name,
          address: parsed.data.address,
          zone: parsed.data.zone,
          contact: parsed.data.contact ?? {},
          active: true,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "location.created",
          targetKey: `location:${created.id}`,
          outcome: "success",
          change: { locationId: created.id, zone: created.zone, active: created.active },
          trace: traceId,
          at,
        });
        const business = await tx.business.getBusiness();
        return {
          kind: "ok" as const,
          location: created,
          businessContact: business?.contact ?? null,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit the business profile.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        locationResponseSchema.parse({
          location: locationBody(result.location, result.businessContact),
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/locations/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = locationUpdateRequestSchema.safeParse(payload);
    if (
      !parsed.success ||
      (parsed.data.name === undefined &&
        parsed.data.address === undefined &&
        parsed.data.contact === undefined &&
        parsed.data.active === undefined)
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check location name, address, contact override or active flag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "business.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.business.getLocation(id);
        if (!existing) return { kind: "missing" as const };
        const updated = await tx.business.updateLocation(id, {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.address !== undefined ? { address: parsed.data.address } : {}),
          ...(parsed.data.contact !== undefined ? { contact: parsed.data.contact } : {}),
          ...(parsed.data.active !== undefined ? { active: parsed.data.active } : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        const fieldsChanged = [
          ...(parsed.data.name !== undefined ? ["name"] : []),
          ...(parsed.data.address !== undefined ? ["address"] : []),
          ...(parsed.data.contact !== undefined ? ["contact"] : []),
          ...(parsed.data.active !== undefined ? ["active"] : []),
        ];
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "location.updated",
          targetKey: `location:${id}`,
          outcome: "success",
          change: { locationId: id, active: updated.active, fieldsChanged },
          trace: traceId,
          at,
        });
        const business = await tx.business.getBusiness();
        return {
          kind: "ok" as const,
          location: updated,
          businessContact: business?.contact ?? null,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit the business profile.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCATION_NOT_FOUND",
          "That location does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        locationResponseSchema.parse({
          location: locationBody(result.location, result.businessContact),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/locations/:id/departments", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "business.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const location = await tx.business.getLocation(id);
        if (!location) return { kind: "missing" as const };
        const business = await tx.business.getBusiness();
        const departments = await tx.business.listDepartments(id);
        return {
          kind: "ok" as const,
          location,
          businessContact: business?.contact ?? null,
          departments,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit the business profile.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "LOCATION_NOT_FOUND",
          "That location does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        locationDepartmentsResponseSchema.parse({
          location: locationBody(result.location, result.businessContact),
          departments: result.departments.map((department) =>
            departmentBody(department, result.businessContact, result.location.contact),
          ),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/locations/:id/departments", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = departmentCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check department name and contact override channels.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "business.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await tx.business.createDepartment({
          locationId: id,
          name: parsed.data.name,
          contact: parsed.data.contact ?? {},
          at,
        });
        if (outcome.status === "location_missing") return { kind: "missing" as const };
        if (outcome.status === "location_archived") return { kind: "archived" as const };
        if (outcome.status === "name_conflict") return { kind: "conflict" as const };
        const location = await tx.business.getLocation(id);
        if (!location) return { kind: "missing" as const };
        const business = await tx.business.getBusiness();
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "department.created",
          targetKey: `department:${outcome.department.id}`,
          outcome: "success",
          change: {
            departmentId: outcome.department.id,
            locationId: id,
            channelCount: Object.keys(outcome.department.contact).length,
            revision: outcome.department.revision,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          department: outcome.department,
          location,
          businessContact: business?.contact ?? null,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit the business profile.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCATION_NOT_FOUND",
          "That location does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "archived") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCATION_ARCHIVED",
          "That location is archived; re-enable it before editing departments.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "DEPARTMENT_NAME_CONFLICT",
          "A department with that name already exists at this location.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        departmentResponseSchema.parse({
          department: departmentBody(
            result.department,
            result.businessContact,
            result.location.contact,
          ),
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/departments/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = departmentUpdateRequestSchema.safeParse(payload);
    if (!parsed.success || (parsed.data.name === undefined && parsed.data.contact === undefined)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check department name or contact override channels.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = randomUUID();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "business.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.business.getDepartment(id);
        if (!existing) return { kind: "not_found" as const };
        const outcome = await tx.business.updateDepartment(id, {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.contact !== undefined ? { contact: parsed.data.contact } : {}),
          at,
        });
        if (outcome.status === "not_found") return { kind: "not_found" as const };
        if (outcome.status === "location_archived") return { kind: "archived" as const };
        if (outcome.status === "name_conflict") return { kind: "conflict" as const };
        const location = await tx.business.getLocation(outcome.department.locationId);
        if (!location) return { kind: "not_found" as const };
        const business = await tx.business.getBusiness();
        const fieldsChanged = [
          ...(parsed.data.name !== undefined ? ["name"] : []),
          ...(parsed.data.contact !== undefined ? ["contact"] : []),
        ];
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "department.updated",
          targetKey: `department:${id}`,
          outcome: "success",
          change: {
            departmentId: id,
            locationId: location.id,
            fieldsChanged,
            channelCount: Object.keys(outcome.department.contact).length,
            revision: outcome.department.revision,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          department: outcome.department,
          location,
          businessContact: business?.contact ?? null,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit the business profile.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "not_found") {
        const { traceId: errorTrace, body } = errorBody(
          "DEPARTMENT_NOT_FOUND",
          "That department does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "archived") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCATION_ARCHIVED",
          "That location is archived; re-enable it before editing departments.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "DEPARTMENT_NAME_CONFLICT",
          "A department with that name already exists at this location.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        departmentResponseSchema.parse({
          department: departmentBody(
            result.department,
            result.businessContact,
            result.location.contact,
          ),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/locations/:id/hours", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "business.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const config = await tx.business.getHoursConfig(id);
        if (!config) return { kind: "missing" as const };
        const business = await tx.business.getBusiness();
        return { kind: "ok" as const, config, businessContact: business?.contact ?? null };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit the business profile.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "LOCATION_NOT_FOUND",
          "That location does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        hoursConfigResponseSchema.parse({
          location: locationBody(result.config.location, result.businessContact),
          zone: result.config.zone,
          version: result.config.version,
          week: result.config.week,
          exceptions: result.config.exceptions,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/locations/:id/hours", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = hoursUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check week intervals, exception intervals and named time zone.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (!isValidTimeZone(parsed.data.zone)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Choose a valid IANA time zone.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const validated = validateBusinessHours({
      week: parsed.data.week,
      exceptions: parsed.data.exceptions,
    });
    if (!validated.ok) {
      const { traceId, body } = errorBody("INVALID_REQUEST", validated.message, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "business.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.business.getLocation(id);
        if (!existing) return { kind: "missing" as const };
        const saved = await tx.business.saveHours({
          locationId: id,
          week: validated.week,
          exceptions: validated.exceptions,
          zone: parsed.data.zone,
          at,
        });
        if (!saved) return { kind: "missing" as const };
        const weekIntervalCount = validated.week.reduce(
          (count, day) => count + day.intervals.length,
          0,
        );
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "hours.changed",
          targetKey: `location:${id}`,
          outcome: "success",
          change: {
            locationId: id,
            version: saved.version,
            weekIntervalCount,
            exceptionCount: validated.exceptions.length,
            zoneChanged: existing.zone !== saved.zone,
          },
          trace: traceId,
          at,
        });
        await tx.outbox.append({
          aggregateType: "location",
          aggregateId: id,
          streamSequence: saved.version,
          eventType: "hours.changed",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: { locationId: id, version: saved.version },
          availableAt: at,
        });
        return { kind: "ok" as const, version: saved.version };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit the business profile.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCATION_NOT_FOUND",
          "That location does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        hoursUpdateResponseSchema.parse({ version: result.version, conflicts: [] }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/locales", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "locales.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        const defaultLocale = locales.find((locale) => locale.isDefault)?.tag ?? null;
        return { kind: "ok" as const, locales, defaultLocale };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit localization.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.defaultLocale === null) {
        const { traceId, body } = errorBody(
          "INTERNAL_ERROR",
          "The request could not be completed.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 500);
      }
      return c.json(
        localeListResponseSchema.parse({
          locales: result.locales.map(localeBody),
          defaultLocale: result.defaultLocale,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/locales/:tag", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const tagParsed = localeTagSchema.safeParse(c.req.param("tag"));
    if (!tagParsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Use a lowercase BCP-47-like locale tag such as en or fr-CA.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = localeUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check locale fallback, enabled and default fields.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const tag = tagParsed.data;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "locales.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await tx.localization.upsertLocale({
          tag,
          ...(parsed.data.fallback !== undefined ? { fallback: parsed.data.fallback } : {}),
          ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
          ...(parsed.data.default !== undefined ? { default: parsed.data.default } : {}),
          at,
        });
        if (outcome.status === "fallback_missing") {
          return { kind: "fallback_missing" as const, fallback: outcome.fallback };
        }
        if (outcome.status === "fallback_cycle") {
          return { kind: "fallback_cycle" as const, path: outcome.path };
        }
        if (outcome.status === "default_required") return { kind: "default_required" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "locale.updated",
          targetKey: `locale:${tag}`,
          outcome: "success",
          change: {
            tag,
            fallback: outcome.locale.fallback,
            enabled: outcome.locale.enabled,
            default: outcome.locale.isDefault,
            revision: outcome.locale.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, locale: outcome.locale };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit localization.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "fallback_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "FALLBACK_MISSING",
          `Fallback locale ${result.fallback} does not exist.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "fallback_cycle") {
        const { traceId: errorTrace, body } = errorBody(
          "FALLBACK_CYCLE",
          `Fallback would create a cycle: ${result.path}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "default_required") {
        const { traceId: errorTrace, body } = errorBody(
          "DEFAULT_LOCALE_REQUIRED",
          "The default locale must stay enabled and a default locale is required.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(localeResponseSchema.parse({ locale: localeBody(result.locale) }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/translation-sources", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "locales.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const sources = await tx.localization.listSources();
        return { kind: "ok" as const, sources };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit localization.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        translationSourceListResponseSchema.parse({
          sources: result.sources.map(translationSourceBody),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/translation-sources/:subject", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const subjectParsed = translationSubjectSchema.safeParse(c.req.param("subject"));
    if (!subjectParsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Subject must be a stable identifier.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = translationSourceUpsertRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check source fields and requiredFields.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const fieldKeys = Object.keys(parsed.data.fields);
    const requiredFields = parsed.data.requiredFields ?? [];
    if (
      fieldKeys.length === 0 ||
      requiredFields.some((field) => !fieldKeys.includes(field)) ||
      new Set(requiredFields).size !== requiredFields.length
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide at least one field and list only existing unique field keys as required.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const subject = subjectParsed.data;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "locales.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const saved = await tx.localization.saveSource({
          subject,
          fields: parsed.data.fields,
          requiredFields,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "translation.source_updated",
          targetKey: `subject:${subject}`,
          outcome: "success",
          change: {
            subject,
            version: saved.version,
            fieldCount: Object.keys(saved.fields).length,
            requiredCount: saved.requiredFields.length,
            revision: saved.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, source: saved };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit localization.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        translationSourceResponseSchema.parse({
          source: translationSourceBody(result.source),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/translations/queue", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "locales.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        const sources = await tx.localization.listSources();
        const translations = await tx.localization.listTranslations();
        const paths = new Map<string, string>();
        for (const source of sources) {
          for (const locale of locales) {
            const pathRecord = await tx.localization.getLocalPathForSubject(
              source.subject,
              locale.tag,
            );
            if (pathRecord) paths.set(`${source.subject}:${locale.tag}`, pathRecord.path);
          }
        }
        return {
          kind: "ok" as const,
          queue: buildTranslationQueue(locales, sources, translations, paths),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit localization.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(translationQueueResponseSchema.parse(result.queue), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/translations/:subject/:locale", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const subjectParsed = translationSubjectSchema.safeParse(c.req.param("subject"));
    const localeParsed = localeTagSchema.safeParse(c.req.param("locale"));
    if (!subjectParsed.success || !localeParsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Use a valid subject and lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = translationUpsertRequestSchema.safeParse(payload);
    if (
      !parsed.success ||
      (Object.keys(parsed.data.fields).length === 0 && parsed.data.path === undefined)
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide translation fields or a localized path.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const subject = subjectParsed.data;
      const locale = localeParsed.data;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "locales.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await tx.localization.saveTranslation({
          subject,
          locale,
          sourceVersion: parsed.data.sourceVersion,
          fields: parsed.data.fields,
          ...(parsed.data.path !== undefined ? { path: parsed.data.path } : {}),
          at,
        });
        if (outcome.status === "source_missing") return { kind: "source_missing" as const };
        if (outcome.status === "source_conflict") {
          return {
            kind: "source_conflict" as const,
            currentSourceVersion: outcome.currentSourceVersion,
          };
        }
        if (outcome.status === "locale_missing") return { kind: "locale_missing" as const };
        if (outcome.status === "locale_disabled") return { kind: "locale_disabled" as const };
        if (outcome.status === "path_invalid") return { kind: "path_invalid" as const };
        if (outcome.status === "path_conflict") {
          return {
            kind: "path_conflict" as const,
            path: outcome.path,
            subject: outcome.subject,
          };
        }
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "translation.saved",
          targetKey: `translation:${subject}:${locale}`,
          outcome: "success",
          change: {
            subject,
            locale,
            sourceVersion: parsed.data.sourceVersion,
            currentSourceVersion: outcome.currentSourceVersion,
            state: outcome.state,
            conflict: outcome.conflict,
            fieldCount: Object.keys(parsed.data.fields).length,
            path: outcome.path,
          },
          trace: traceId,
          at,
        });
        const streamSequence = await tx.outbox.nextStreamSequence(
          "translation",
          `${subject}:${locale}`,
        );
        await tx.outbox.append({
          aggregateType: "translation",
          aggregateId: `${subject}:${locale}`,
          streamSequence,
          eventType: "translation.saved",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: {
            subject,
            locale,
            sourceVersion: parsed.data.sourceVersion,
            state: outcome.state,
          },
          availableAt: at,
        });
        return { kind: "ok" as const, outcome };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit localization.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "source_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SUBJECT_NOT_FOUND",
          "That translation subject does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "source_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "SOURCE_CONFLICT",
          `The source is at version ${result.currentSourceVersion}; refresh before saving.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "locale_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_NOT_FOUND",
          "That locale does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "locale_disabled") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_DISABLED",
          "That locale is disabled.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "path_invalid") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Localized path is invalid after normalization.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "path_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "PATH_CONFLICT",
          `Path ${result.path} already belongs to subject ${result.subject}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        translationSaveResponseSchema.parse({
          state: result.outcome.state,
          conflict: result.outcome.conflict,
          currentSourceVersion: result.outcome.currentSourceVersion,
          path: result.outcome.path,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/translations/:subject/:locale/approve", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const subjectParsed = translationSubjectSchema.safeParse(c.req.param("subject"));
    const localeParsed = localeTagSchema.safeParse(c.req.param("locale"));
    if (!subjectParsed.success || !localeParsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Use a valid subject and lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = translationApproveRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide sourceVersion as a positive integer.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const subject = subjectParsed.data;
      const locale = localeParsed.data;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "locales.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await tx.localization.approveTranslation({
          subject,
          locale,
          sourceVersion: parsed.data.sourceVersion,
          at,
        });
        if (outcome.status === "source_missing") return { kind: "source_missing" as const };
        if (outcome.status === "locale_missing") return { kind: "locale_missing" as const };
        if (outcome.status === "locale_disabled") return { kind: "locale_disabled" as const };
        if (outcome.status === "source_conflict") {
          return {
            kind: "source_conflict" as const,
            currentSourceVersion: outcome.currentSourceVersion,
            fields: outcome.fields,
          };
        }
        if (outcome.status === "required_missing") {
          return { kind: "required_missing" as const, missingRequired: outcome.missingRequired };
        }
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "translation.approved",
          targetKey: `translation:${subject}:${locale}`,
          outcome: "success",
          change: {
            subject,
            locale,
            sourceVersion: outcome.sourceVersion,
            fieldCount: outcome.fieldCount,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, outcome };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit localization.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "source_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SUBJECT_NOT_FOUND",
          "That translation subject does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "locale_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_NOT_FOUND",
          "That locale does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "locale_disabled") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_DISABLED",
          "That locale is disabled.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "source_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "SOURCE_CONFLICT",
          `The source advanced to version ${result.currentSourceVersion}; resave the draft against the current source.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "required_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "REQUIRED_TRANSLATION_MISSING",
          `Required legal copy is missing or stale: ${result.missingRequired.join(", ")}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        translationApproveResponseSchema.parse({
          state: "approved",
          sourceVersion: result.outcome.sourceVersion,
          fieldCount: result.outcome.fieldCount,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/locales", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.database.transaction(async (tx) => {
        const locales = await tx.localization.listLocales();
        return { locales };
      });
      const enabled = result.locales.filter((locale) => locale.enabled);
      const defaultRecord =
        enabled.find((locale) => locale.isDefault) ?? result.locales.find((l) => l.isDefault);
      if (!defaultRecord) {
        const { traceId, body } = errorBody(
          "INTERNAL_ERROR",
          "The request could not be completed.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 500);
      }
      return c.json(
        publicLocaleListResponseSchema.parse({
          locales: enabled.map((locale) => ({
            tag: locale.tag,
            fallback: locale.fallback,
            default: locale.isDefault,
          })),
          defaultLocale: defaultRecord.tag,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/localization/resolve", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const localeQuery = c.req.query("locale");
    const subjectQuery = c.req.query("subject");
    const pathQuery = c.req.query("path");
    if (localeQuery !== undefined && !localeTagSchema.safeParse(localeQuery).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (subjectQuery !== undefined && !translationSubjectSchema.safeParse(subjectQuery).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "subject must be a stable identifier.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    let normalizedPath: string | null = null;
    if (pathQuery !== undefined) {
      normalizedPath = normalizeLocalPath(pathQuery);
      if (normalizedPath === null) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "path is invalid after normalization.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
    }
    if (subjectQuery === undefined && normalizedPath === null) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Provide a subject or path.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.database.transaction(async (tx) => {
        const locales = await tx.localization.listLocales();
        const defaultRecord = locales.find((locale) => locale.isDefault) ?? locales[0] ?? null;
        if (!defaultRecord) return { kind: "locale_missing" as const };
        const requestedLocale = localeQuery ?? defaultRecord.tag;
        const requestedConfig = locales.find((locale) => locale.tag === requestedLocale);
        if (!requestedConfig) return { kind: "locale_missing" as const };
        if (!requestedConfig.enabled) return { kind: "locale_disabled" as const };
        let subject = subjectQuery;
        if (subject === undefined) {
          if (normalizedPath === null) return { kind: "subject_missing" as const };
          const pathRow = await tx.localization.getLocalPath(requestedLocale, normalizedPath);
          if (!pathRow) return { kind: "subject_missing" as const };
          subject = pathRow.subject;
        }
        if (subject === undefined) return { kind: "subject_missing" as const };
        const source = await tx.localization.getSource(subject);
        if (!source) return { kind: "subject_missing" as const };
        const translations = await tx.localization.listTranslations(subject);
        const resolution = resolveLocalizedFields({
          source: {
            version: source.version,
            fields: source.fields,
            requiredFields: source.requiredFields,
          },
          translations: translations.map((translation) => ({
            locale: translation.locale,
            field: translation.fieldKey,
            value: translation.value,
            sourceVersion: translation.sourceVersion,
            state: translation.state,
          })),
          locales: locales.map((locale) => ({ tag: locale.tag, fallback: locale.fallback })),
          requestedLocale,
          defaultLocale: defaultRecord.tag,
        });
        if (!resolution.ok) {
          return {
            kind: "required_missing" as const,
            missingRequired: resolution.missingRequired,
          };
        }
        const pathRecord = await tx.localization.getLocalPathForSubject(subject, requestedLocale);
        return {
          kind: "ok" as const,
          subject,
          requestedLocale,
          defaultLocale: defaultRecord.tag,
          path: pathRecord?.path ?? null,
          sourceVersion: source.version,
          resolution,
        };
      });
      if (result.kind === "locale_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_NOT_FOUND",
          "That locale does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "locale_disabled") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_DISABLED",
          "That locale is disabled.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "subject_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SUBJECT_NOT_FOUND",
          "No localized subject matches the selected locale and path.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "required_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "REQUIRED_TRANSLATION_MISSING",
          `Required legal copy is missing or stale: ${result.missingRequired.join(", ")}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      return c.json(
        localizationResolveResponseSchema.parse({
          subject: result.subject,
          locale: result.requestedLocale,
          requestedLocale: result.requestedLocale,
          defaultLocale: result.defaultLocale,
          path: result.path,
          fields: result.resolution.fields,
          fallbackFields: result.resolution.fallbackFields,
          usedFallback: result.resolution.usedFallback,
          sourceVersion: result.sourceVersion,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/folders", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const folders = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.media.listFolders();
      });
      if (!folders) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        folderListResponseSchema.parse({ folders: folders.map((folder) => folderBody(folder)) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/folders", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = folderCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check folder name and parent.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const parentId = parsed.data.parentId ?? null;
        const folders = await tx.media.listFolders();
        if (parentId !== null && !folders.some((folder) => folder.id === parentId)) {
          return { kind: "parent_missing" as const };
        }
        if (
          folders.some(
            (folder) =>
              folder.parentId === parentId &&
              folder.name.toLowerCase() === parsed.data.name.trim().toLowerCase(),
          )
        ) {
          return { kind: "conflict" as const };
        }
        const folder = await tx.media.createFolder({
          parentId,
          name: parsed.data.name.trim(),
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "folder.created",
          targetKey: `folder:${folder.id}`,
          outcome: "success",
          change: {
            folderId: folder.id,
            parentId: folder.parentId,
            revision: folder.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, folder };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "parent_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "FOLDER_NOT_FOUND",
          "That parent folder does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "FOLDER_CONFLICT",
          "A folder with that name already exists under the parent.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(folderResponseSchema.parse({ folder: folderBody(result.folder) }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/folders/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = folderUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Check folder name or parent.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.media.getFolder(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        const parentProvided = Object.hasOwn(parsed.data, "parentId");
        const parentId = parentProvided ? (parsed.data.parentId ?? null) : existing.parentId;
        const name = parsed.data.name?.trim() ?? existing.name;
        const folders = await tx.media.listFolders();
        if (parentId !== null && !folders.some((folder) => folder.id === parentId)) {
          return { kind: "parent_missing" as const };
        }
        let cursor: string | null = parentId;
        while (cursor !== null) {
          if (cursor === existing.id) return { kind: "conflict" as const };
          const parent = folders.find((folder) => folder.id === cursor);
          if (!parent) return { kind: "parent_missing" as const };
          cursor = parent.parentId;
        }
        if (
          folders.some(
            (folder) =>
              folder.id !== existing.id &&
              folder.parentId === parentId &&
              folder.name.toLowerCase() === name.toLowerCase(),
          )
        ) {
          return { kind: "conflict" as const };
        }
        const changed: string[] = [];
        if (parentProvided && parentId !== existing.parentId) changed.push("parentId");
        if (name !== existing.name) changed.push("name");
        if (changed.length === 0) return { kind: "ok" as const, folder: existing };
        const updated = await tx.media.updateFolder({
          id: existing.id,
          ...(parentProvided ? { parentId } : {}),
          ...(name !== existing.name ? { name } : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "folder.updated",
          targetKey: `folder:${updated.id}`,
          outcome: "success",
          change: {
            folderId: updated.id,
            parentId: updated.parentId,
            changedFields: changed,
            revision: updated.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, folder: updated };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "FOLDER_NOT_FOUND",
          "That media folder does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "parent_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "FOLDER_NOT_FOUND",
          "That parent folder does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "FOLDER_CONFLICT",
          "Folder name or parent would create a duplicate or cycle.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(folderResponseSchema.parse({ folder: folderBody(result.folder) }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.delete("/folders/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.media.getFolder(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        const childFolders = await tx.media.countChildFolders(existing.id);
        const folderAssets = await tx.media.countAssetsInFolder(existing.id);
        if (childFolders > 0 || folderAssets > 0) return { kind: "not_empty" as const };
        await tx.media.deleteFolder(existing.id);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "folder.deleted",
          targetKey: `folder:${existing.id}`,
          outcome: "success",
          change: { folderId: existing.id, revision: existing.revision },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "FOLDER_NOT_FOUND",
          "That media folder does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "not_empty") {
        const { traceId: errorTrace, body } = errorBody(
          "FOLDER_NOT_EMPTY",
          "Move child folders and assets before deleting this folder.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(folderDeleteResponseSchema.parse({ deleted: true }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/assets", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = assetCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check title, alt text, tags and visibility.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const folderId = parsed.data.folderId ?? null;
        if (folderId !== null) {
          const folder = await tx.media.getFolder(folderId);
          if (!folder) return { kind: "folder_missing" as const };
        }
        const asset = await tx.media.createAsset({
          folderId,
          kind: parsed.data.kind ?? "image",
          title: parsed.data.title,
          alt: parsed.data.alt ?? "",
          tags: normalizeMediaTags(parsed.data.tags),
          visibility: parsed.data.visibility ?? "public",
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "asset.created",
          targetKey: `asset:${asset.id}`,
          outcome: "success",
          change: {
            assetId: asset.id,
            kind: asset.kind,
            folderId: asset.folderId,
            visibility: asset.visibility,
            state: asset.state,
            revision: asset.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, asset };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "folder_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "FOLDER_NOT_FOUND",
          "That media folder does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(assetResponseSchema.parse({ asset: assetBody(result.asset) }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/assets", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const query = c.req.query("q")?.trim();
      const folderFilter = c.req.query("folderId");
      const tagFilter = c.req.query("tag")?.trim().toLowerCase();
      const kindFilter = c.req.query("kind");
      if (
        (query !== undefined && query.length > 100) ||
        (folderFilter !== undefined && folderFilter.length > 120) ||
        (tagFilter !== undefined && (tagFilter.length === 0 || tagFilter.length > 40)) ||
        (kindFilter !== undefined && !["image", "video", "file"].includes(kindFilter))
      ) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "Check media filter q, folderId, tag or kind.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        let assets = [...(await tx.media.listAssets())];
        if (folderFilter !== undefined) {
          const wanted = folderFilter === "none" ? null : folderFilter;
          assets = assets.filter((asset) => asset.folderId === wanted);
        }
        if (tagFilter !== undefined) {
          assets = assets.filter((asset) => asset.tags.includes(tagFilter));
        }
        if (kindFilter !== undefined) {
          assets = assets.filter((asset) => asset.kind === kindFilter);
        }
        if (query !== undefined && query.length > 0) {
          const needle = query.toLowerCase();
          assets = assets.filter((asset) => asset.title.toLowerCase().includes(needle));
        }
        return { kind: "ok" as const, assets };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        assetListResponseSchema.parse({ assets: result.assets.map((asset) => assetBody(asset)) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/assets/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const assetId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const asset = await tx.media.getAsset(assetId);
        if (!asset) return { kind: "missing" as const };
        const versionRecords = await tx.media.listVersions(assetId);
        const versions = [];
        for (const version of versionRecords) {
          const variants = await tx.media.listVariants(version.id);
          versions.push(assetVersionBody(version, variants));
        }
        return { kind: "ok" as const, asset, versions };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody("ASSET_NOT_FOUND", "That asset does not exist.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        assetDetailResponseSchema.parse({
          asset: assetBody(result.asset),
          versions: result.versions,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/assets/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = assetUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check title, alt text, tags or folder.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.media.getAsset(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        const folderProvided = Object.hasOwn(parsed.data, "folderId");
        const folderId = folderProvided ? (parsed.data.folderId ?? null) : existing.folderId;
        if (folderId !== null) {
          const folder = await tx.media.getFolder(folderId);
          if (!folder) return { kind: "folder_missing" as const };
        }
        const title = parsed.data.title ?? existing.title;
        const alt = parsed.data.alt ?? existing.alt;
        const tags =
          parsed.data.tags !== undefined
            ? normalizeMediaTags(parsed.data.tags)
            : [...existing.tags];
        const changed: string[] = [];
        if (title !== existing.title) changed.push("title");
        if (alt !== existing.alt) changed.push("alt");
        if (JSON.stringify(tags) !== JSON.stringify(existing.tags)) changed.push("tags");
        if (folderProvided && folderId !== existing.folderId) changed.push("folderId");
        if (changed.length === 0) return { kind: "ok" as const, asset: existing };
        const updated = await tx.media.updateAsset({
          id: existing.id,
          title,
          alt,
          tags,
          ...(folderProvided ? { folderId } : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "asset.updated",
          targetKey: `asset:${updated.id}`,
          outcome: "success",
          change: {
            assetId: updated.id,
            folderId: updated.folderId,
            changedFields: changed,
            revision: updated.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, asset: updated };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_NOT_FOUND",
          "That asset does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "folder_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "FOLDER_NOT_FOUND",
          "That media folder does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(assetResponseSchema.parse({ asset: assetBody(result.asset) }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/assets/:id/uploads", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = uploadCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check filename, image content type and positive byte size.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const assetId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        if (parsed.data.size > runtime.config.mediaMaxUploadBytes) {
          const asset = await tx.media.getAsset(assetId);
          if (asset) {
            await tx.audit.append({
              actorKey: `user:${session.user.id}`,
              action: "upload.rejected",
              targetKey: `asset:${assetId}`,
              outcome: "failure",
              change: {
                assetId,
                errorCode: "upload_too_large",
                declaredBytes: parsed.data.size,
                maxBytes: runtime.config.mediaMaxUploadBytes,
              },
              trace: traceId,
              at,
            });
          }
          return { kind: "too_large" as const };
        }
        const outcome = await tx.media.createUpload({
          assetId,
          filename: parsed.data.filename,
          declaredSize: parsed.data.size,
          contentType: parsed.data.contentType,
          expiresAt: at + 15 * 60 * 1000,
          quotaBytes: runtime.config.storageQuotaBytes,
          at,
        });
        if (outcome.status === "asset_missing") return { kind: "asset_missing" as const };
        if (outcome.status === "asset_archived") return { kind: "asset_archived" as const };
        if (outcome.status === "kind_mismatch") return { kind: "kind_mismatch" as const };
        if (outcome.status === "quota_exceeded") {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "upload.quota_rejected",
            targetKey: `asset:${assetId}`,
            outcome: "failure",
            change: {
              assetId,
              declaredBytes: parsed.data.size,
              usedBytes: outcome.usedBytes,
              quotaBytes: outcome.quotaBytes,
            },
            trace: traceId,
            at,
          });
          return {
            kind: "quota_exceeded" as const,
            usedBytes: outcome.usedBytes,
            quotaBytes: outcome.quotaBytes,
          };
        }
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "upload.created",
          targetKey: `upload:${outcome.upload.id}`,
          outcome: "success",
          change: {
            uploadId: outcome.upload.id,
            assetId,
            visibility: outcome.upload.visibility,
            declaredBytes: outcome.upload.declaredSize,
            mediaType: outcome.upload.contentType,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, upload: outcome.upload };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "asset_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_NOT_FOUND",
          "That asset does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "asset_archived") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_ARCHIVED",
          "That asset is archived and cannot accept uploads.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "kind_mismatch") {
        const { traceId: errorTrace, body } = errorBody(
          "MEDIA_TYPE_MISMATCH",
          "The upload media type does not match this asset kind.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "quota_exceeded") {
        const { traceId: errorTrace, body } = errorBody(
          "STORAGE_QUOTA_EXCEEDED",
          "Storage quota is insufficient for this upload reservation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "too_large") {
        const { traceId: errorTrace, body } = errorBody(
          "UPLOAD_TOO_LARGE",
          "Upload size exceeds the configured maximum.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 413);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(uploadResponseSchema.parse({ upload: uploadBody(result.upload) }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/uploads/:id/content", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const uploadId = c.req.param("id");
      const rawBytes = new Uint8Array(await c.req.arrayBuffer());
      const headerContentType =
        (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const upload = await tx.media.getUpload(uploadId);
        if (!upload) return { kind: "missing" as const };
        if (upload.state === "expired" || upload.expiresAt <= at) {
          if (upload.state === "reserved" || upload.state === "quarantined") {
            await tx.media.markUploadExpired(upload.id, at);
            await tx.media.syncBatchItemForUpload({
              uploadId: upload.id,
              state: "expired",
              errorCode: "upload_expired",
              at,
            });
          }
          return { kind: "expired" as const };
        }
        if (upload.state === "rejected")
          return { kind: "rejected" as const, errorCode: "upload_rejected" };
        if (upload.state !== "reserved") return { kind: "not_reserved" as const };
        const reject = async (errorCode: string) => {
          const rejected = await tx.media.markUploadRejected(upload.id, errorCode, at);
          await tx.media.syncBatchItemForUpload({
            uploadId: upload.id,
            state: "rejected",
            errorCode,
            at,
          });
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "upload.rejected",
            targetKey: `upload:${upload.id}`,
            outcome: "failure",
            change: { uploadId: upload.id, assetId: upload.assetId, errorCode },
            trace: traceId,
            at,
          });
          return { kind: "rejected" as const, errorCode, upload: rejected };
        };
        if (rawBytes.byteLength > runtime.config.mediaMaxUploadBytes) {
          return reject("upload_too_large");
        }
        if (rawBytes.byteLength !== upload.declaredSize) return reject("size_mismatch");
        if (headerContentType !== upload.contentType) return reject("media_type_mismatch");
        const declaredKind = mediaKindForContentType(upload.contentType);
        if (declaredKind === null) return reject("media_type_mismatch");
        if (declaredKind === "image" && detectImageContentType(rawBytes) !== upload.contentType) {
          return reject("media_type_mismatch");
        }
        const meta = await inspectMediaUpload(
          rawBytes,
          upload.contentType as MediaUploadContentType,
        );
        if (!meta) return reject(declaredKind === "image" ? "invalid_image" : "invalid_media");
        const digest = sha256HexBytes(rawBytes);
        const storage = mediaStorage(runtime.config);
        await storage.putObject({
          key: upload.quarantineKey,
          bytes: rawBytes,
          contentType: upload.contentType,
        });
        const stored = await storage.getObject(upload.quarantineKey);
        if (sha256HexBytes(stored) !== digest) throw new Error("Quarantine object digest mismatch");
        const saved = await tx.media.markUploadQuarantined({
          uploadId: upload.id,
          digest,
          width: meta.width,
          height: meta.height,
          contentType: upload.contentType,
          quarantineKey: upload.quarantineKey,
          at,
        });
        if (!saved) return { kind: "missing" as const };
        await tx.media.syncBatchItemForUpload({
          uploadId: upload.id,
          state: "quarantined",
          errorCode: null,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "upload.quarantined",
          targetKey: `upload:${upload.id}`,
          outcome: "success",
          change: {
            uploadId: upload.id,
            assetId: upload.assetId,
            digest,
            width: meta.width,
            height: meta.height,
            bytes: rawBytes.byteLength,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, upload: saved };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "UPLOAD_NOT_FOUND",
          "That upload does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "expired") {
        const { traceId: errorTrace, body } = errorBody(
          "UPLOAD_EXPIRED",
          "That upload reservation has expired.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "not_reserved") {
        const { traceId: errorTrace, body } = errorBody(
          "UPLOAD_INVALID",
          "That upload is no longer accepting content.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "rejected") {
        const tooLarge = result.errorCode === "upload_too_large";
        const { traceId: errorTrace, body } = errorBody(
          tooLarge ? "UPLOAD_TOO_LARGE" : "UPLOAD_INVALID",
          tooLarge
            ? "Upload content exceeds the configured maximum."
            : `Upload rejected: ${result.errorCode}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, tooLarge ? 413 : 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(uploadResponseSchema.parse({ upload: uploadBody(result.upload) }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/asset-batches", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = assetBatchCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check batch key, folder, visibility and file descriptors.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (parsed.data.files.some((file) => file.size > runtime.config.mediaMaxUploadBytes)) {
        const { traceId, body } = errorBody(
          "UPLOAD_TOO_LARGE",
          "A file exceeds the configured maximum upload size.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 413);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const batchKey = parsed.data.batchKey?.trim() ?? null;
        if (batchKey !== null) {
          const existing = await tx.media.getBatchByKey(batchKey);
          if (existing) {
            return {
              kind: "replayed" as const,
              batch: existing,
              items: await tx.media.listBatchItems(existing.id),
            };
          }
        }
        const batchFolderId = parsed.data.folderId ?? null;
        const folderIds = new Set<string>();
        if (batchFolderId !== null) folderIds.add(batchFolderId);
        for (const file of parsed.data.files) {
          if (file.folderId !== undefined && file.folderId !== null) folderIds.add(file.folderId);
        }
        for (const folderId of folderIds) {
          if (!(await tx.media.getFolder(folderId))) return { kind: "folder_missing" as const };
        }
        const totalBytes = parsed.data.files.reduce((sum, file) => sum + file.size, 0);
        const usedBytes = await tx.media.usedStorageBytes();
        if (usedBytes + totalBytes > runtime.config.storageQuotaBytes) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "asset.batch_quota_rejected",
            targetKey: "asset_batch:quota",
            outcome: "failure",
            change: {
              fileCount: parsed.data.files.length,
              declaredBytes: totalBytes,
              usedBytes,
              quotaBytes: runtime.config.storageQuotaBytes,
            },
            trace: traceId,
            at,
          });
          return {
            kind: "quota_exceeded" as const,
            usedBytes,
            quotaBytes: runtime.config.storageQuotaBytes,
          };
        }
        const visibility = parsed.data.visibility ?? "public";
        const itemInputs: Array<{
          itemIndex: number;
          assetId: string;
          uploadId: string;
          filename: string;
          contentType: string;
          declaredSize: number;
        }> = [];
        for (const [itemIndex, file] of parsed.data.files.entries()) {
          const kind = mediaKindForContentType(file.contentType);
          if (!kind) return { kind: "invalid" as const };
          const folderId = file.folderId !== undefined ? file.folderId : batchFolderId;
          const fallbackTitle =
            file.filename.replace(/\.[^.]+$/, "").trim() || file.filename.trim();
          const title = (file.title ?? fallbackTitle).slice(0, 160);
          const asset = await tx.media.createAsset({
            folderId,
            kind,
            title,
            alt: file.alt ?? "",
            tags: normalizeMediaTags(file.tags),
            visibility,
            at,
          });
          const uploadOutcome = await tx.media.createUpload({
            assetId: asset.id,
            filename: file.filename,
            declaredSize: file.size,
            contentType: file.contentType,
            expiresAt: at + 15 * 60 * 1000,
            quotaBytes: runtime.config.storageQuotaBytes,
            at,
          });
          if (uploadOutcome.status !== "ok") {
            throw new Error(`Batch upload reservation failed: ${uploadOutcome.status}`);
          }
          itemInputs.push({
            itemIndex,
            assetId: asset.id,
            uploadId: uploadOutcome.upload.id,
            filename: file.filename,
            contentType: file.contentType,
            declaredSize: file.size,
          });
        }
        const batch = await tx.media.createBatch({
          batchKey,
          folderId: batchFolderId,
          visibility,
          items: itemInputs,
          at,
        });
        const items = await tx.media.listBatchItems(batch.id);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "asset.batch_created",
          targetKey: `asset_batch:${batch.id}`,
          outcome: "success",
          change: {
            batchId: batch.id,
            folderId: batch.folderId,
            itemCount: items.length,
            visibility: batch.visibility,
            hasBatchKey: batch.batchKey !== null,
            revision: batch.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, batch, items };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "folder_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "FOLDER_NOT_FOUND",
          "That media folder does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "quota_exceeded") {
        const { traceId: errorTrace, body } = errorBody(
          "STORAGE_QUOTA_EXCEEDED",
          "Storage quota is insufficient for this batch reservation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody(
          "MEDIA_TYPE_MISMATCH",
          "A batch file uses an unsupported media type.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      const replay = result.kind === "replayed";
      const body = {
        batch: batchBody(result.batch),
        items: result.items.map((item) => batchItemBody(item)),
      };
      return c.json(assetBatchResponseSchema.parse(body), replay ? 200 : 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/asset-batches", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const batches = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.media.listBatches();
      });
      if (!batches) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        assetBatchListResponseSchema.parse({ batches: batches.map((batch) => batchBody(batch)) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/asset-batches/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const batch = await tx.media.getBatch(c.req.param("id"));
        if (!batch) return { kind: "missing" as const };
        return {
          kind: "ok" as const,
          batch,
          items: await tx.media.listBatchItems(batch.id),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_BATCH_NOT_FOUND",
          "That media batch does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      return c.json(
        assetBatchResponseSchema.parse({
          batch: batchBody(result.batch),
          items: result.items.map((item) => batchItemBody(item)),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/asset-batches/:batchId/items/:itemId/retry", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const batch = await tx.media.getBatch(c.req.param("batchId"));
        if (!batch) return { kind: "batch_missing" as const };
        const item = await tx.media.getBatchItem(batch.id, c.req.param("itemId"));
        if (!item) return { kind: "item_missing" as const };
        if (item.state !== "rejected" && item.state !== "expired") {
          return { kind: "not_retryable" as const };
        }
        const outcome = await tx.media.createUpload({
          assetId: item.assetId,
          filename: item.filename,
          declaredSize: item.declaredSize,
          contentType: item.contentType,
          expiresAt: at + 15 * 60 * 1000,
          quotaBytes: runtime.config.storageQuotaBytes,
          at,
        });
        if (outcome.status === "asset_missing") return { kind: "asset_missing" as const };
        if (outcome.status === "asset_archived") return { kind: "asset_archived" as const };
        if (outcome.status === "kind_mismatch") return { kind: "kind_mismatch" as const };
        if (outcome.status === "quota_exceeded") {
          return {
            kind: "quota_exceeded" as const,
            usedBytes: outcome.usedBytes,
            quotaBytes: outcome.quotaBytes,
          };
        }
        const updated = await tx.media.retryBatchItem({
          batchId: batch.id,
          itemId: item.id,
          uploadId: outcome.upload.id,
          at,
        });
        if (!updated) return { kind: "item_missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "asset.batch_item_retried",
          targetKey: `asset_batch_item:${updated.id}`,
          outcome: "success",
          change: {
            batchId: batch.id,
            itemId: updated.id,
            assetId: updated.assetId,
            uploadId: outcome.upload.id,
            retryCount: updated.retryCount,
            revision: updated.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, item: updated, upload: outcome.upload };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "batch_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_BATCH_NOT_FOUND",
          "That media batch does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "item_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_BATCH_ITEM_NOT_FOUND",
          "That media batch item does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "not_retryable") {
        const { traceId: errorTrace, body } = errorBody(
          "MEDIA_BATCH_ITEM_NOT_RETRYABLE",
          "Only rejected or expired batch items can be retried.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "asset_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_NOT_FOUND",
          "That asset does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "asset_archived") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_ARCHIVED",
          "That asset is archived and cannot accept uploads.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "kind_mismatch") {
        const { traceId: errorTrace, body } = errorBody(
          "MEDIA_TYPE_MISMATCH",
          "The upload media type does not match this asset kind.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "quota_exceeded") {
        const { traceId: errorTrace, body } = errorBody(
          "STORAGE_QUOTA_EXCEEDED",
          "Storage quota is insufficient for this retry reservation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        assetBatchRetryResponseSchema.parse({
          item: batchItemBody(result.item),
          upload: uploadBody(result.upload),
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/assets/:id/finalize", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = assetFinalizeRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide uploadId, alt text and optional focus coordinates.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const assetId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await tx.media.finalizeUpload({
          assetId,
          uploadId: parsed.data.uploadId,
          alt: parsed.data.alt,
          focus: parsed.data.focus ?? { x: 0.5, y: 0.5 },
          at,
        });
        if (outcome.status === "asset_missing") return { kind: "asset_missing" as const };
        if (outcome.status === "upload_missing") return { kind: "upload_missing" as const };
        if (outcome.status === "upload_asset_mismatch")
          return { kind: "upload_asset_mismatch" as const };
        if (outcome.status === "upload_rejected") return { kind: "upload_rejected" as const };
        if (outcome.status === "upload_expired") return { kind: "upload_expired" as const };
        if (outcome.status === "upload_not_ready") return { kind: "upload_not_ready" as const };
        if (outcome.status === "asset_archived") return { kind: "asset_archived" as const };
        if (outcome.newlyFinalized) {
          await tx.jobs.enqueue({
            kind: "media.process",
            dedupeKey: `media.process:${parsed.data.uploadId}`,
            dueAt: at,
            payload: {
              uploadId: parsed.data.uploadId,
              assetId,
              versionId: outcome.versionId,
            },
            trace: traceId,
            now: at,
          });
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "media.finalize_requested",
            targetKey: `asset:${assetId}`,
            outcome: "success",
            change: {
              assetId,
              uploadId: parsed.data.uploadId,
              versionId: outcome.versionId,
              state: "processing",
            },
            trace: traceId,
            at,
          });
        }
        return {
          kind: "ok" as const,
          versionId: outcome.versionId,
          state: outcome.state,
          newlyFinalized: outcome.newlyFinalized,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "asset_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_NOT_FOUND",
          "That asset does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "upload_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "UPLOAD_NOT_FOUND",
          "That upload does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "asset_archived") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_ARCHIVED",
          "That asset is archived.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "upload_expired") {
        const { traceId: errorTrace, body } = errorBody(
          "UPLOAD_EXPIRED",
          "That upload reservation has expired.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (
        result.kind === "upload_rejected" ||
        result.kind === "upload_not_ready" ||
        result.kind === "upload_asset_mismatch"
      ) {
        const { traceId: errorTrace, body } = errorBody(
          "UPLOAD_INVALID",
          "That upload cannot be finalized for this asset.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, result.kind === "upload_asset_mismatch" ? 400 : 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        assetFinalizeResponseSchema.parse({
          versionId: result.versionId,
          state: result.state,
        }),
        result.newlyFinalized ? 202 : 200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/assets/:id/content", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const assetId = c.req.param("id");
      const requestedVersionId = c.req.query("versionId");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const asset = await tx.media.getAsset(assetId);
        if (!asset) return { kind: "missing" as const };
        const versionId = requestedVersionId ?? asset.currentVersionId;
        if (!versionId) return { kind: "missing" as const };
        const version = await tx.media.getVersion(versionId);
        if (!version || version.assetId !== assetId) return { kind: "missing" as const };
        const blob = await tx.media.getBlob(version.blobId);
        if (!blob) return { kind: "missing" as const };
        return { kind: "ok" as const, blob, version };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "ASSET_NOT_FOUND",
          "That asset content does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const storage = mediaStorage(runtime.config);
      const bytes = await storage.getObject(result.blob.blobKey);
      if (sha256HexBytes(bytes) !== result.blob.digest) {
        throw new Error("Asset content digest mismatch");
      }
      return new Response(bytes as unknown as BodyInit, {
        status: 200,
        headers: {
          "content-type": result.blob.contentType,
          "content-length": String(bytes.byteLength),
          "cache-control": "private, max-age=0",
          "x-content-type-options": "nosniff",
        },
      });
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/assets/:id/variants/:recipe/content", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const variantKey = "";
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const assetId = c.req.param("id");
      const recipe = c.req.param("recipe");
      const requestedVersionId = c.req.query("versionId");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "media.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const asset = await tx.media.getAsset(assetId);
        if (!asset) return { kind: "missing" as const };
        const versionId = requestedVersionId ?? asset.currentVersionId;
        if (!versionId) return { kind: "missing" as const };
        const version = await tx.media.getVersion(versionId);
        if (!version || version.assetId !== assetId) return { kind: "missing" as const };
        const variant = await tx.media.getVariant(versionId, recipe);
        if (!variant) return { kind: "missing" as const };
        return { kind: "ok" as const, variant };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage media.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "VARIANT_NOT_FOUND",
          "That media variant does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const storage = mediaStorage(runtime.config);
      const bytes = await storage.getObject(result.variant.blobKey);
      if (sha256HexBytes(bytes) !== result.variant.digest) {
        throw new Error("Variant digest mismatch");
      }
      return new Response(bytes as unknown as BodyInit, {
        status: 200,
        headers: {
          "content-type": result.variant.contentType,
          "content-length": String(bytes.byteLength),
          "cache-control": "private, max-age=0",
          "x-content-type-options": "nosniff",
        },
      });
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/assets", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.database.transaction(async (tx) => {
        const assets = await tx.media.listAssets();
        const ready = assets.filter(
          (asset) => asset.state === "ready" && asset.visibility === "public",
        );
        const mapped = [];
        for (const asset of ready) {
          if (!asset.currentVersionId) continue;
          const version = await tx.media.getVersion(asset.currentVersionId);
          if (!version || version.assetId !== asset.id) continue;
          const blob = await tx.media.getBlob(version.blobId);
          const variants = await tx.media.listVariants(version.id);
          mapped.push({
            id: asset.id,
            kind: asset.kind,
            title: asset.title,
            alt: asset.alt,
            tags: [...asset.tags],
            currentVersionId: version.id,
            width: blob?.width ?? null,
            height: blob?.height ?? null,
            variants: variants.map((variant) => ({
              recipe: variant.recipe,
              contentType: variant.contentType,
              width: variant.width,
              height: variant.height,
              size: variant.size,
            })),
          });
        }
        return mapped;
      });
      return c.json(publicAssetListResponseSchema.parse({ assets: result }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/assets/:id/variants/:recipe/content", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const assetId = c.req.param("id");
      const recipe = c.req.param("recipe");
      const result = await runtime.database.transaction(async (tx) => {
        const asset = await tx.media.getAsset(assetId);
        if (
          !asset ||
          asset.state !== "ready" ||
          asset.visibility !== "public" ||
          !asset.currentVersionId
        ) {
          return null;
        }
        const version = await tx.media.getVersion(asset.currentVersionId);
        if (!version || version.assetId !== asset.id) return null;
        const variant = await tx.media.getVariant(version.id, recipe);
        return variant;
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "VARIANT_NOT_FOUND",
          "That public media variant does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const storage = mediaStorage(runtime.config);
      const bytes = await storage.getObject(result.blobKey);
      if (sha256HexBytes(bytes) !== result.digest) {
        throw new Error("Public variant digest mismatch");
      }
      return new Response(bytes as unknown as BodyInit, {
        status: 200,
        headers: {
          "content-type": result.contentType,
          "content-length": String(bytes.byteLength),
          "cache-control": "public, max-age=60",
          "x-content-type-options": "nosniff",
        },
      });
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/assets/:id/content", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const assetId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const asset = await tx.media.getAsset(assetId);
        if (
          !asset ||
          asset.state !== "ready" ||
          asset.visibility !== "public" ||
          !asset.currentVersionId
        ) {
          return null;
        }
        const version = await tx.media.getVersion(asset.currentVersionId);
        if (!version || version.assetId !== asset.id) return null;
        const blob = await tx.media.getBlob(version.blobId);
        if (!blob) return null;
        return blob;
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "ASSET_NOT_FOUND",
          "That public asset content does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const storage = mediaStorage(runtime.config);
      const bytes = await storage.getObject(result.blobKey);
      if (sha256HexBytes(bytes) !== result.digest) {
        throw new Error("Public asset content digest mismatch");
      }
      return new Response(bytes as unknown as BodyInit, {
        status: 200,
        headers: {
          "content-type": result.contentType,
          "content-length": String(bytes.byteLength),
          "cache-control": "public, max-age=60",
          "x-content-type-options": "nosniff",
        },
      });
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/brand/revisions", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = brandRevisionCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check parent revision, typed brand tokens and logo version.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "brand.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        if (parsed.data.parent) {
          const parent = await tx.brand.getRevision(parsed.data.parent);
          if (!parent) return { kind: "parent_missing" as const };
        }
        if (parsed.data.logo !== undefined && parsed.data.logo !== null) {
          const logoVersion = await tx.media.getVersion(parsed.data.logo);
          if (!logoVersion) return { kind: "logo_missing" as const };
          const logoAsset = await tx.media.getAsset(logoVersion.assetId);
          if (!logoAsset || logoAsset.state !== "ready") {
            return { kind: "logo_not_ready" as const };
          }
        }
        const outcome = await tx.brand.createRevision({
          ...(parsed.data.parent !== undefined ? { parentId: parsed.data.parent } : {}),
          tokens: parsed.data.tokens,
          ...(parsed.data.logo !== undefined ? { logoVersionId: parsed.data.logo } : {}),
          at,
        });
        if (outcome.status === "parent_missing") return { kind: "parent_missing" as const };
        if (outcome.status === "token_cycle") {
          return { kind: "token_cycle" as const, cycle: outcome.cycle };
        }
        if (outcome.status === "invalid_token") {
          return { kind: "invalid_token" as const, message: outcome.message };
        }
        const revision = outcome.revision;
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "brand.revised",
          targetKey: `brand_revision:${revision.id}`,
          outcome: "success",
          change: {
            revisionId: revision.id,
            parentId: revision.parentId,
            valueCount: Object.keys(revision.tokens).length,
            issueCount: revision.issues.length,
            logoVersionId: revision.logoVersionId,
            state: revision.state,
            version: revision.revision,
          },
          trace: traceId,
          at,
        });
        await tx.outbox.append({
          aggregateType: "brand",
          aggregateId: revision.id,
          streamSequence: 1,
          eventType: "brand.revised",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: { revisionId: revision.id },
          availableAt: at,
        });
        return { kind: "ok" as const, revision };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit brand tokens.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "parent_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "REVISION_NOT_FOUND",
          "That parent brand revision does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "logo_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_NOT_FOUND",
          "That logo asset version does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "logo_not_ready") {
        const { traceId: errorTrace, body } = errorBody(
          "ASSET_NOT_READY",
          "That logo asset is not ready for use.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "token_cycle") {
        const { traceId: errorTrace, body } = errorBody(
          "TOKEN_CYCLE",
          `Token alias cycle: ${result.cycle.join(" -> ")}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "invalid_token") {
        const { traceId: errorTrace, body } = errorBody("INVALID_REQUEST", result.message, false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        brandRevisionCreateResponseSchema.parse({
          revisionId: result.revision.id,
          issues: result.revision.issues.map(brandIssueBody),
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/brand", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "brand.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const revisions = await tx.brand.listRevisions();
        const latest = await tx.brand.getLatestRevision();
        const published = await tx.brand.getPublishedRevision();
        return { kind: "ok" as const, revisions, latest, published };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit brand tokens.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        brandRevisionListResponseSchema.parse({
          revisions: result.revisions.map(brandRevisionBody),
          latest: result.latest ? brandRevisionBody(result.latest) : null,
          published: result.published ? brandRevisionBody(result.published) : null,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/brand/revisions/:id/preview", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const revisionId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "brand.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const revision = await tx.brand.getRevision(revisionId);
        if (!revision) return { kind: "missing" as const };
        let logo = null;
        if (revision.logoVersionId) {
          const version = await tx.media.getVersion(revision.logoVersionId);
          const asset = version ? await tx.media.getAsset(version.assetId) : null;
          if (version && asset && asset.state === "ready") {
            logo = {
              versionId: version.id,
              assetId: asset.id,
              title: asset.title,
              alt: asset.alt,
              recipe: MEDIA_THUMBNAIL_RECIPE,
            };
          }
        }
        return { kind: "ok" as const, revision, logo };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit brand tokens.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "REVISION_NOT_FOUND",
          "That brand revision does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        brandPreviewResponseSchema.parse({
          revision: brandRevisionBody(result.revision),
          logo: result.logo,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/brand/revisions/:id/publish", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const revisionId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "brand.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.brand.getRevision(revisionId);
        if (!existing) return { kind: "missing" as const };
        const outcome = await tx.brand.publishRevision(revisionId, at);
        if (outcome.status === "missing") return { kind: "missing" as const };
        if (existing.state !== "published") {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "brand.published",
            targetKey: `brand_revision:${revisionId}`,
            outcome: "success",
            change: {
              revisionId,
              parentId: outcome.revision.parentId,
              issueCount: outcome.revision.issues.length,
              state: outcome.revision.state,
              version: outcome.revision.revision,
            },
            trace: traceId,
            at,
          });
          const sequence = await tx.outbox.nextStreamSequence("brand", revisionId);
          await tx.outbox.append({
            aggregateType: "brand",
            aggregateId: revisionId,
            streamSequence: sequence,
            eventType: "brand.published",
            eventVersion: 1,
            occurredAt: at,
            trace: traceId,
            payload: { revisionId },
            availableAt: at,
          });
        }
        return { kind: "ok" as const, revision: outcome.revision };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit brand tokens.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "REVISION_NOT_FOUND",
          "That brand revision does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        brandRevisionResponseSchema.parse({ revision: brandRevisionBody(result.revision) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/brand", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.database.transaction(async (tx) => {
        const published = await tx.brand.getPublishedRevision();
        if (!published) return null;
        let logo = null;
        if (published.logoVersionId) {
          const version = await tx.media.getVersion(published.logoVersionId);
          const asset = version ? await tx.media.getAsset(version.assetId) : null;
          if (version && asset && asset.state === "ready") {
            logo = {
              versionId: version.id,
              assetId: asset.id,
              title: asset.title,
              alt: asset.alt,
              recipe: MEDIA_THUMBNAIL_RECIPE,
            };
          }
        }
        return { revision: published, logo };
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "REVISION_NOT_FOUND",
          "No brand revision has been published yet.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        brandPreviewResponseSchema.parse({
          revision: brandRevisionBody(result.revision),
          logo: result.logo,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/collection-presets", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        return { kind: "ok" as const };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const presets = Object.values(CMS_COLLECTION_PRESETS).map((preset) => ({
        key: preset.key,
        fields: preset.fields.map((field) => ({
          key: field.key,
          label: field.label,
          type: field.type,
          required: field.required,
          unique: field.unique,
        })),
      }));
      return c.json(collectionPresetListResponseSchema.parse({ presets }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/collections", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = collectionCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check collection key and field definitions or preset.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const fields =
      parsed.data.preset !== undefined
        ? CMS_COLLECTION_PRESETS[parsed.data.preset].fields.map((field) => ({
            key: field.key,
            label: field.label,
            type: field.type,
            required: field.required,
            unique: field.unique,
          }))
        : (parsed.data.fields ?? []);
    const problem = cmsFieldInputProblem(fields);
    if (problem) {
      const { traceId, body } = errorBody("INVALID_REQUEST", problem, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = parsed.data.key;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const created = await tx.cms.createCollection({ key, fields, at });
        if (!created) return { kind: "exists" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "cms.collection.created",
          targetKey: `cms_collection:${key}`,
          outcome: "success",
          change: {
            collectionKey: key,
            schemaId: created.schema.id,
            fieldCount: created.schema.fields.length,
            version: created.schema.number,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, created };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "exists") {
        const { traceId: errorTrace, body } = errorBody(
          "COLLECTION_EXISTS",
          "A collection with that key already exists.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        collectionResponseSchema.parse({
          collection: cmsCollectionBody(result.created.collection, result.created.schema),
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/collections", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const records = await tx.cms.listCollections();
        const collections = [];
        for (const record of records) {
          const loaded = await tx.cms.getCollection(record.key);
          if (loaded) collections.push(cmsCollectionBody(loaded[0], loaded[1]));
        }
        return { kind: "ok" as const, collections };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(collectionListResponseSchema.parse({ collections: result.collections }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/collections/:key", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = c.req.param("key");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const loaded = await tx.cms.getCollection(key);
        if (!loaded) return { kind: "missing" as const };
        return {
          kind: "ok" as const,
          collection: cmsCollectionBody(loaded[0], loaded[1]),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "COLLECTION_NOT_FOUND",
          "That collection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(collectionResponseSchema.parse({ collection: result.collection }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/collections/:key/schema", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = schemaUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check field definitions for the new schema version.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const problem = cmsFieldInputProblem(parsed.data.fields);
    if (problem) {
      const { traceId, body } = errorBody("INVALID_REQUEST", problem, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = c.req.param("key");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await tx.cms.updateSchema({
          collectionKey: key,
          fields: parsed.data.fields,
          at,
        });
        if (outcome.status === "collection_missing") {
          return { kind: "collection_missing" as const };
        }
        if (outcome.status === "field_missing") {
          return { kind: "field_missing" as const, fieldId: outcome.fieldId };
        }
        if (outcome.status === "type_change") {
          return { kind: "type_change" as const, outcome };
        }
        if (outcome.status === "field_bound") {
          return { kind: "field_bound" as const, outcome };
        }
        if (outcome.changed) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "cms.schema.updated",
            targetKey: `cms_collection:${key}`,
            outcome: "success",
            change: {
              collectionKey: key,
              schemaId: outcome.schema.id,
              number: outcome.schema.number,
              fieldCount: outcome.schema.fields.length,
              changed: outcome.changed,
            },
            trace: traceId,
            at,
          });
        }
        return { kind: "ok" as const, schema: outcome.schema, changed: outcome.changed };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "collection_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "COLLECTION_NOT_FOUND",
          "That collection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "field_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SCHEMA_NOT_FOUND",
          `Field ${result.fieldId} does not exist in the active schema.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "type_change") {
        const { traceId: errorTrace, body } = errorBody(
          "FIELD_TYPE_CHANGE_REQUIRES_MIGRATION",
          `Changing ${result.outcome.fieldKey} from ${result.outcome.previousType} to ${result.outcome.nextType} requires a dry-run migration.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "field_bound") {
        const { traceId: errorTrace, body } = errorBody(
          "FIELD_BOUND",
          `Field ${result.outcome.fieldId} is bound to consumers: ${result.outcome.consumers.join(", ")}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        schemaResponseSchema.parse({
          schema: cmsSchemaBody(result.schema),
          changed: result.changed,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/collections/:key/bindings", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = cmsBindingCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide fieldId and consumer for the binding.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = c.req.param("key");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await tx.cms.createBinding({
          collectionKey: key,
          fieldId: parsed.data.fieldId,
          consumer: parsed.data.consumer,
          at,
        });
        if (outcome.status === "collection_missing") {
          return { kind: "collection_missing" as const };
        }
        if (outcome.status === "field_missing") {
          return { kind: "field_missing" as const };
        }
        if (outcome.created) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "cms.binding.created",
            targetKey: `cms_collection:${key}`,
            outcome: "success",
            change: {
              collectionKey: key,
              fieldId: outcome.binding.fieldId,
              consumer: outcome.binding.consumer,
            },
            trace: traceId,
            at,
          });
        }
        return { kind: "ok" as const, binding: outcome.binding, created: outcome.created };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "collection_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "COLLECTION_NOT_FOUND",
          "That collection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "field_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SCHEMA_NOT_FOUND",
          "That field does not exist in the active schema.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        cmsBindingResponseSchema.parse({ binding: cmsBindingBody(result.binding) }),
        result.created ? 201 : 200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/collections/:key/bindings", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = c.req.param("key");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const loaded = await tx.cms.getCollection(key);
        if (!loaded) return { kind: "collection_missing" as const };
        const bindings = await tx.cms.listBindings(key);
        return { kind: "ok" as const, bindings };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "collection_missing") {
        const { traceId, body } = errorBody(
          "COLLECTION_NOT_FOUND",
          "That collection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        cmsBindingListResponseSchema.parse({
          bindings: result.bindings.map(cmsBindingBody),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/collections/:key/entries", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = cmsEntryCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check schemaId, locale and entry values.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = c.req.param("key");
      const entryIdParam = null;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        const defaultLocale = locales.find((locale) => locale.isDefault) ?? locales[0] ?? null;
        if (!defaultLocale) return { kind: "locale_missing" as const };
        const localeTag = parsed.data.locale ?? defaultLocale.tag;
        const localeConfig = locales.find((locale) => locale.tag === localeTag);
        if (!localeConfig) return { kind: "locale_missing" as const };
        if (!localeConfig.enabled) return { kind: "locale_disabled" as const };
        const outcome = await tx.cms.createEntryRevision({
          collectionKey: key,
          ...(entryIdParam ? { entryId: entryIdParam } : {}),
          schemaId: parsed.data.schemaId ?? null,
          locale: localeTag,
          values: parsed.data.values,
          at,
        });
        if (outcome.status === "collection_missing") {
          return { kind: "collection_missing" as const };
        }
        if (outcome.status === "schema_missing") {
          return { kind: "schema_missing" as const };
        }
        if (outcome.status === "entry_missing") {
          return { kind: "entry_missing" as const };
        }
        if (outcome.status === "invalid_values") {
          return { kind: "invalid_values" as const, errors: outcome.errors };
        }
        if (outcome.status === "unique_conflict") {
          return { kind: "unique_conflict" as const, outcome };
        }
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "cms.revised",
          targetKey: `cms_entry:${outcome.entry.id}`,
          outcome: "success",
          change: {
            entryId: outcome.entry.id,
            revisionId: outcome.revision.id,
            collectionKey: key,
            schemaId: outcome.revision.schemaId,
            locale: localeTag,
            valueCount: Object.keys(outcome.revision.data).length,
            status: outcome.revision.status,
          },
          trace: traceId,
          at,
        });
        const streamSequence = await tx.outbox.nextStreamSequence("cms_entry", outcome.entry.id);
        await tx.outbox.append({
          aggregateType: "cms_entry",
          aggregateId: outcome.entry.id,
          streamSequence,
          eventType: "cms.revised",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: {
            entryId: outcome.entry.id,
            revisionId: outcome.revision.id,
          },
          availableAt: at,
        });
        return {
          kind: "ok" as const,
          entryId: outcome.entry.id,
          revisionId: outcome.revision.id,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "collection_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "COLLECTION_NOT_FOUND",
          "That collection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "schema_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SCHEMA_NOT_FOUND",
          "That schema does not exist for this collection.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "entry_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "ENTRY_NOT_FOUND",
          "That entry does not exist in this collection.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "locale_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_NOT_FOUND",
          "That locale does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "locale_disabled") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_DISABLED",
          "That locale is disabled.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "invalid_values") {
        const message = result.errors
          .map((error) => `${error.fieldKey}: ${error.message}`)
          .join("; ");
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          `Validation failed: ${message}`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "unique_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "UNIQUE_VALUE_CONFLICT",
          `Unique value for field ${result.outcome.fieldKey} is already claimed.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        cmsEntryCreateResponseSchema.parse({
          entryId: result.entryId,
          revisionId: result.revisionId,
        }),
        201,
      );
    } catch (error) {
      if (isUniqueDatabaseError(error)) {
        const { traceId, body } = errorBody(
          "UNIQUE_VALUE_CONFLICT",
          "A unique field value was claimed concurrently.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 409);
      }
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/collections/:key/entries/:entryId/revisions", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = cmsEntryCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check schemaId, locale and entry values.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = c.req.param("key");
      const entryIdParam = c.req.param("entryId");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        const defaultLocale = locales.find((locale) => locale.isDefault) ?? locales[0] ?? null;
        if (!defaultLocale) return { kind: "locale_missing" as const };
        const localeTag = parsed.data.locale ?? defaultLocale.tag;
        const localeConfig = locales.find((locale) => locale.tag === localeTag);
        if (!localeConfig) return { kind: "locale_missing" as const };
        if (!localeConfig.enabled) return { kind: "locale_disabled" as const };
        const outcome = await tx.cms.createEntryRevision({
          collectionKey: key,
          ...(entryIdParam ? { entryId: entryIdParam } : {}),
          schemaId: parsed.data.schemaId ?? null,
          locale: localeTag,
          values: parsed.data.values,
          at,
        });
        if (outcome.status === "collection_missing") {
          return { kind: "collection_missing" as const };
        }
        if (outcome.status === "schema_missing") {
          return { kind: "schema_missing" as const };
        }
        if (outcome.status === "entry_missing") {
          return { kind: "entry_missing" as const };
        }
        if (outcome.status === "invalid_values") {
          return { kind: "invalid_values" as const, errors: outcome.errors };
        }
        if (outcome.status === "unique_conflict") {
          return { kind: "unique_conflict" as const, outcome };
        }
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "cms.revised",
          targetKey: `cms_entry:${outcome.entry.id}`,
          outcome: "success",
          change: {
            entryId: outcome.entry.id,
            revisionId: outcome.revision.id,
            collectionKey: key,
            schemaId: outcome.revision.schemaId,
            locale: localeTag,
            valueCount: Object.keys(outcome.revision.data).length,
            status: outcome.revision.status,
          },
          trace: traceId,
          at,
        });
        const streamSequence = await tx.outbox.nextStreamSequence("cms_entry", outcome.entry.id);
        await tx.outbox.append({
          aggregateType: "cms_entry",
          aggregateId: outcome.entry.id,
          streamSequence,
          eventType: "cms.revised",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: {
            entryId: outcome.entry.id,
            revisionId: outcome.revision.id,
          },
          availableAt: at,
        });
        return {
          kind: "ok" as const,
          entryId: outcome.entry.id,
          revisionId: outcome.revision.id,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "collection_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "COLLECTION_NOT_FOUND",
          "That collection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "schema_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SCHEMA_NOT_FOUND",
          "That schema does not exist for this collection.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "entry_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "ENTRY_NOT_FOUND",
          "That entry does not exist in this collection.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "locale_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_NOT_FOUND",
          "That locale does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "locale_disabled") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_DISABLED",
          "That locale is disabled.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "invalid_values") {
        const message = result.errors
          .map((error) => `${error.fieldKey}: ${error.message}`)
          .join("; ");
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          `Validation failed: ${message}`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "unique_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "UNIQUE_VALUE_CONFLICT",
          `Unique value for field ${result.outcome.fieldKey} is already claimed.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        cmsEntryCreateResponseSchema.parse({
          entryId: result.entryId,
          revisionId: result.revisionId,
        }),
        201,
      );
    } catch (error) {
      if (isUniqueDatabaseError(error)) {
        const { traceId, body } = errorBody(
          "UNIQUE_VALUE_CONFLICT",
          "A unique field value was claimed concurrently.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 409);
      }
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/collections/:key/entries/:entryId/publications", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const collectionKey = c.req.param("key");
      const entryId = c.req.param("entryId");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const loaded = await tx.cms.getCollection(collectionKey);
        if (!loaded) return { kind: "collection_missing" as const };
        const entry = await tx.cms.getEntry(entryId);
        if (!entry || entry.collectionKey !== collectionKey) {
          return { kind: "entry_missing" as const };
        }
        const publications = await tx.cms.listPublications(collectionKey, entryId);
        return { kind: "ok" as const, publications };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "collection_missing") {
        const { traceId, body } = errorBody(
          "COLLECTION_NOT_FOUND",
          "That collection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      if (result.kind === "entry_missing") {
        const { traceId, body } = errorBody(
          "ENTRY_NOT_FOUND",
          "That entry does not exist in this collection.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        cmsPublicationListResponseSchema.parse({
          publications: result.publications.map(cmsPublicationBody),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/collections/:key/entries/:entryId/publish", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = cmsEntryPublishRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide pageKey and optional locale, revisionId, slugFieldId or expiresAt.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const collectionKey = c.req.param("key");
      const entryId = c.req.param("entryId");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const cmsDecision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        const siteDecision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!cmsDecision.allowed || !siteDecision.allowed) return { kind: "forbidden" as const };
        const loaded = await tx.cms.getCollection(collectionKey);
        if (!loaded) return { kind: "collection_missing" as const };
        const entry = await tx.cms.getEntry(entryId);
        if (!entry || entry.collectionKey !== collectionKey) {
          return { kind: "entry_missing" as const };
        }
        const locales = await tx.localization.listLocales();
        let localeTag = parsed.data.locale ?? null;
        let revision: Awaited<ReturnType<typeof tx.cms.getEntryRevision>> = null;
        if (parsed.data.revisionId) {
          revision = await tx.cms.getEntryRevision(parsed.data.revisionId);
          if (!revision || revision.entryId !== entryId) {
            return { kind: "revision_missing" as const };
          }
          if (localeTag !== null && revision.locale !== localeTag) {
            return {
              kind: "invalid" as const,
              message: "Revision locale does not match the requested locale.",
            };
          }
          localeTag = revision.locale;
        } else {
          if (localeTag === null) {
            const defaultLocale = locales.find((locale) => locale.isDefault) ?? locales[0] ?? null;
            if (!defaultLocale) return { kind: "locale_missing" as const };
            localeTag = defaultLocale.tag;
          }
          revision = await tx.cms.getLatestEntryRevisionForLocale(entryId, localeTag);
          if (!revision) return { kind: "revision_missing" as const };
        }
        const localeConfig = locales.find((locale) => locale.tag === localeTag);
        if (!localeConfig) return { kind: "locale_missing" as const };
        if (!localeConfig.enabled) return { kind: "locale_disabled" as const };
        const schema = await tx.cms.getSchema(revision.schemaId);
        if (!schema || schema.collectionKey !== collectionKey) {
          return { kind: "schema_missing" as const };
        }
        const slugField = parsed.data.slugFieldId
          ? schema.fields.find((field) => field.id === parsed.data.slugFieldId)
          : (schema.fields.find((field) => field.key === "slug") ??
            schema.fields.find((field) => field.unique && field.type === "text"));
        if (!slugField || slugField.type !== "text") {
          return {
            kind: "invalid" as const,
            message: "Collection schema needs a text slug field to publish a dynamic page.",
          };
        }
        const rawSlug = revision.data[slugField.id];
        if (typeof rawSlug !== "string" || rawSlug.trim().length === 0) {
          return {
            kind: "invalid" as const,
            message: "Published revision has no slug value.",
          };
        }
        const slug = rawSlug.trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(slug)) {
          return {
            kind: "invalid" as const,
            message: "Slug must be lowercase letters, digits, dash or underscore.",
          };
        }
        if (parsed.data.expiresAt !== undefined && parsed.data.expiresAt <= at) {
          return {
            kind: "invalid" as const,
            message: "expiresAt must be in the future.",
          };
        }
        const templateResult = await loadCmsTemplate(tx, {
          templatePageKey: parsed.data.pageKey,
          locale: localeTag,
        });
        if (!templateResult.ok) {
          if (templateResult.code === "template_missing") {
            return { kind: "template_missing" as const, message: templateResult.message };
          }
          return { kind: "invalid" as const, message: templateResult.message };
        }
        const template = templateResult.template;
        const concretePageKey = `cms-${collectionKey.slice(0, 40)}-${entryId}`;
        const concretePath = substituteSiteRouteParams(template.page.path, { slug });
        const projectedTree = projectCmsTemplateTree(
          template.page.tree as unknown as Record<string, unknown>,
          { collectionKey, data: revision.data },
        );
        const page = concreteCmsPage({
          templatePage: template.page,
          templatePageKey: parsed.data.pageKey,
          concretePageKey,
          path: concretePath,
          tree: projectedTree,
        });
        const live = await tx.site.getLive();
        let liveManifest: SiteManifest | null = null;
        if (live.releaseId) {
          const raw = await tx.site.getReleaseManifest(live.releaseId);
          const parsedLive = raw ? siteManifestSchema.safeParse(raw) : null;
          if (!parsedLive?.success) {
            return { kind: "invalid" as const, message: "Live site manifest is invalid." };
          }
          liveManifest = parsedLive.data;
        }
        const manifestResult = buildCmsManifestWithPage(liveManifest, {
          page,
          templatePageKey: parsed.data.pageKey,
          assets: template.assets,
          dependencies: template.dependencies,
          entrySourceKey: `cms_entry:${entryId}:${localeTag}`,
        });
        if (!manifestResult.ok) {
          if (manifestResult.code === "route_conflict" || manifestResult.code === "reserved_path") {
            return {
              kind: "route_conflict" as const,
              message: manifestResult.message,
            };
          }
          return { kind: "invalid" as const, message: manifestResult.message };
        }
        let removal: ReturnType<typeof buildSiteRemovalManifest> | null = null;
        if (parsed.data.expiresAt !== undefined) {
          removal = buildSiteRemovalManifest(manifestResult.manifest, {
            scope: "page",
            pageKey: concretePageKey,
            locale: localeTag,
          });
          if (!removal.ok) {
            return { kind: "invalid" as const, message: removal.message };
          }
        }
        const published = await publishCmsSiteManifest(tx, {
          baseGeneration: live.generation,
          manifest: manifestResult.manifest,
          digest: manifestResult.digest,
          at,
          traceId,
          actorKey: `user:${session.user.id}`,
          appUrl: runtime.config.appUrl,
          searchReason: "cms.published",
          auditExtra: {
            cmsCollection: collectionKey,
            cmsEntryId: entryId,
            cmsLocale: localeTag,
          },
        });
        if (published.status === "stale_generation") {
          return { kind: "stale" as const, currentGeneration: published.currentGeneration };
        }
        await cancelPendingCmsExpirationSchedules(tx, {
          pageKey: concretePageKey,
          locale: localeTag,
          at,
          traceId,
          actorKey: `user:${session.user.id}`,
          reason: "publication_replaced",
        });
        const publishedRevision = await tx.cms.publishEntryRevision({
          entryId,
          revisionId: revision.id,
          locale: localeTag,
          at,
        });
        if (!publishedRevision) throw new Error("CMS revision publish transition failed");
        const publication = await tx.cms.upsertPublication({
          collectionKey,
          entryId,
          revisionId: revision.id,
          locale: localeTag,
          templatePageKey: parsed.data.pageKey,
          pageKey: concretePageKey,
          slug,
          path: concretePath,
          expiresAt: parsed.data.expiresAt ?? null,
          at,
        });
        const bindings = await tx.cms.replacePublicationBindings({
          publicationId: publication.id,
          bindings: collectCmsTemplateBindings(
            template.page.tree as unknown as Record<string, unknown>,
            collectionKey,
          ),
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "cms.publication_published",
          targetKey: `cms_publication:${publication.id}`,
          outcome: "success",
          change: {
            publicationId: publication.id,
            collectionKey,
            entryId,
            revisionId: revision.id,
            locale: localeTag,
            pageKey: concretePageKey,
            templatePageKey: parsed.data.pageKey,
            releaseId: published.release.id,
            generation: published.generation,
            bindingCount: bindings.length,
            expiresAt: publication.expiresAt,
          },
          trace: traceId,
          at,
        });
        await tx.outbox.append({
          aggregateType: "cms_publication",
          aggregateId: publication.id,
          streamSequence: publication.revision,
          eventType: "cms.publication_published",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: {
            publicationId: publication.id,
            collectionKey,
            entryId,
            revisionId: revision.id,
            locale: localeTag,
            pageKey: concretePageKey,
            releaseId: published.release.id,
            generation: published.generation,
          },
          availableAt: at,
        });
        let scheduleId: string | null = null;
        if (removal?.ok && parsed.data.expiresAt !== undefined) {
          const expiresAt = parsed.data.expiresAt;
          const readyOutcome = await tx.site.createReadyRelease({
            baseGeneration: published.generation,
            manifest: removal.manifest as unknown as Record<string, unknown>,
            digest: removal.digest,
            effectiveAt: expiresAt,
            routes: removal.manifest.routes,
            dependencies: removal.manifest.dependencies,
            at,
          });
          if (readyOutcome.status !== "ok") {
            throw new Error("CMS expiration release preparation raced live site");
          }
          const removalRelease = readyOutcome.release;
          const schedule = await tx.site.createSchedule({
            action: "expire",
            scope: "page",
            pageKey: concretePageKey,
            locale: localeTag,
            releaseId: removalRelease.id,
            baseGeneration: published.generation,
            baseReleaseId: published.release.id,
            scheduledAt: expiresAt,
            at,
          });
          const job = await tx.jobs.enqueue({
            kind: "site.schedule",
            dedupeKey: `site.schedule:${schedule.id}`,
            dueAt: expiresAt,
            payload: { scheduleId: schedule.id },
            trace: traceId,
            now: at,
          });
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "site.scheduled",
            targetKey: `site_schedule:${schedule.id}`,
            outcome: "success",
            change: {
              scheduleId: schedule.id,
              action: schedule.action,
              scope: schedule.scope,
              pageKey: schedule.pageKey,
              locale: schedule.locale,
              releaseId: removalRelease.id,
              baseGeneration: schedule.baseGeneration,
              scheduledAt: schedule.scheduledAt,
              jobId: job.job.id,
              pageCount: removal.manifest.pages.length,
              routeCount: removal.manifest.routes.length,
              cmsPublicationId: publication.id,
            },
            trace: traceId,
            at,
          });
          await tx.outbox.append({
            aggregateType: "site_schedule",
            aggregateId: schedule.id,
            streamSequence: 1,
            eventType: "site.scheduled",
            eventVersion: 1,
            occurredAt: at,
            trace: traceId,
            payload: {
              scheduleId: schedule.id,
              action: schedule.action,
              scope: schedule.scope,
              releaseId: removalRelease.id,
              baseGeneration: schedule.baseGeneration,
              scheduledAt: schedule.scheduledAt,
            },
            availableAt: at,
          });
          scheduleId = schedule.id;
        }
        return {
          kind: "ok" as const,
          publication,
          bindings,
          releaseId: published.release.id,
          generation: published.generation,
          scheduleId,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish CMS content.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      const respond = (code: string, message: string, status: 400 | 404 | 409) => {
        const { traceId: errorTrace, body } = errorBody(code, message.slice(0, 500), false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, status);
      };
      if (result.kind === "collection_missing") {
        return respond("COLLECTION_NOT_FOUND", "That collection does not exist.", 404);
      }
      if (result.kind === "entry_missing") {
        return respond("ENTRY_NOT_FOUND", "That entry does not exist in this collection.", 404);
      }
      if (result.kind === "revision_missing") {
        return respond(
          "REVISION_NOT_FOUND",
          "No matching entry revision exists for the locale.",
          404,
        );
      }
      if (result.kind === "schema_missing") {
        return respond("SCHEMA_NOT_FOUND", "That schema does not exist for this collection.", 404);
      }
      if (result.kind === "locale_missing") {
        return respond("LOCALE_NOT_FOUND", "That locale does not exist.", 404);
      }
      if (result.kind === "locale_disabled") {
        return respond("LOCALE_DISABLED", "That locale is disabled.", 409);
      }
      if (result.kind === "template_missing") {
        return respond("CMS_TEMPLATE_NOT_FOUND", result.message, 404);
      }
      if (result.kind === "route_conflict") {
        return respond("ROUTE_CONFLICT", result.message, 409);
      }
      if (result.kind === "stale") {
        return respond(
          "STALE_GENERATION",
          `Site generation is ${result.currentGeneration}; retry publish.`,
          409,
        );
      }
      if (result.kind === "invalid") {
        return respond("INVALID_REQUEST", result.message, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        cmsEntryPublishResponseSchema.parse({
          publication: cmsPublicationBody(result.publication),
          bindings: result.bindings.map((binding) => ({
            nodeId: binding.nodeId,
            prop: binding.prop,
            fieldId: binding.fieldId,
            sourceKey: binding.sourceKey,
          })),
          releaseId: result.releaseId,
          generation: result.generation,
          scheduleId: result.scheduleId,
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/collections/:key/entries/:entryId/unpublish", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = cmsEntryUnpublishRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Provide locale.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const collectionKey = c.req.param("key");
      const entryId = c.req.param("entryId");
      const localeTag = parsed.data.locale;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const cmsDecision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        const siteDecision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!cmsDecision.allowed || !siteDecision.allowed) return { kind: "forbidden" as const };
        const publication = await tx.cms.getPublicationForEntryLocale(
          collectionKey,
          entryId,
          localeTag,
        );
        if (!publication || publication.state !== "published") {
          return { kind: "publication_missing" as const };
        }
        const live = await tx.site.getLive();
        if (!live.releaseId) {
          return { kind: "invalid" as const, message: "No live site manifest exists." };
        }
        const raw = await tx.site.getReleaseManifest(live.releaseId);
        const parsedLive = raw ? siteManifestSchema.safeParse(raw) : null;
        if (!parsedLive?.success) {
          return { kind: "invalid" as const, message: "Live site manifest is invalid." };
        }
        const removal = removeCmsPageFromManifest(parsedLive.data, {
          pageKey: publication.pageKey,
          locale: publication.locale,
        });
        if (!removal.ok) {
          return { kind: "invalid" as const, message: removal.message };
        }
        if (!removal.changed) {
          return {
            kind: "invalid" as const,
            message: "Published CMS page is not present in the live site manifest.",
          };
        }
        const published = await publishCmsSiteManifest(tx, {
          baseGeneration: live.generation,
          manifest: removal.manifest,
          digest: removal.digest,
          at,
          traceId,
          actorKey: `user:${session.user.id}`,
          appUrl: runtime.config.appUrl,
          searchReason: "cms.removed",
          auditExtra: {
            cmsCollection: collectionKey,
            cmsEntryId: entryId,
            cmsLocale: localeTag,
            cmsPublicationId: publication.id,
            removal: "unpublished",
          },
        });
        if (published.status === "stale_generation") {
          return { kind: "stale" as const, currentGeneration: published.currentGeneration };
        }
        await cancelPendingCmsExpirationSchedules(tx, {
          pageKey: publication.pageKey,
          locale: publication.locale,
          at,
          traceId,
          actorKey: `user:${session.user.id}`,
          reason: "publication_unpublished",
        });
        const cleared = await tx.cms.clearPublication({
          publicationId: publication.id,
          state: "removed",
          at,
        });
        if (!cleared) throw new Error("CMS publication clear raced");
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "cms.publication_removed",
          targetKey: `cms_publication:${publication.id}`,
          outcome: "success",
          change: {
            publicationId: publication.id,
            collectionKey,
            entryId,
            revisionId: publication.revisionId,
            locale: publication.locale,
            pageKey: publication.pageKey,
            releaseId: published.release.id,
            generation: published.generation,
            bindingCount: cleared.bindingCount,
            reason: "unpublished",
          },
          trace: traceId,
          at,
        });
        await tx.outbox.append({
          aggregateType: "cms_publication",
          aggregateId: publication.id,
          streamSequence: cleared.publication.revision,
          eventType: "cms.publication_removed",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: {
            publicationId: publication.id,
            collectionKey,
            entryId,
            revisionId: publication.revisionId,
            locale: publication.locale,
            pageKey: publication.pageKey,
            releaseId: published.release.id,
            generation: published.generation,
            reason: "unpublished",
          },
          availableAt: at,
        });
        return {
          kind: "ok" as const,
          publication: cleared.publication,
          bindingsRemoved: cleared.bindingCount,
          releaseId: published.release.id,
          generation: published.generation,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish CMS content.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "publication_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CMS_PUBLICATION_NOT_FOUND",
          "No published CMS page exists for that entry and locale.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "stale") {
        const { traceId: errorTrace, body } = errorBody(
          "STALE_GENERATION",
          `Site generation is ${result.currentGeneration}; refresh and retry removal.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          result.message.slice(0, 500),
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        cmsEntryUnpublishResponseSchema.parse({
          publication: cmsPublicationBody(result.publication),
          bindingsRemoved: result.bindingsRemoved,
          releaseId: result.releaseId,
          generation: result.generation,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/collections/:key/entries", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const limitParam = c.req.query("limit");
    let limit = 20;
    if (limitParam !== undefined) {
      if (!/^[1-9]\d{0,2}$/.test(limitParam) || Number(limitParam) > 100) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "limit must be between 1 and 100.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      limit = Number(limitParam);
    }
    const filterParam = c.req.query("filter");
    const parsedFilter = filterParam !== undefined ? parseCmsFilter(filterParam) : null;
    if (parsedFilter !== null && !parsedFilter.ok) {
      const { traceId, body } = errorBody("INVALID_REQUEST", parsedFilter.message, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const cursorParam = c.req.query("cursor");
    let cursor: { createdAt: number; entryId: string } | null = null;
    if (cursorParam !== undefined) {
      try {
        const decoded = Buffer.from(cursorParam, "base64url").toString("utf8");
        const separator = decoded.lastIndexOf(":");
        const createdAt = Number(decoded.slice(0, separator));
        const entryId = decoded.slice(separator + 1);
        if (
          separator <= 0 ||
          !Number.isSafeInteger(createdAt) ||
          createdAt < 0 ||
          entryId.length === 0
        ) {
          throw new Error("invalid cursor");
        }
        cursor = { createdAt, entryId };
      } catch {
        const { traceId, body } = errorBody("INVALID_REQUEST", "cursor is invalid.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = c.req.param("key");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const loaded = await tx.cms.getCollection(key);
        if (!loaded) return { kind: "collection_missing" as const };
        const activeSchema = loaded[1];
        if (!activeSchema) return { kind: "collection_missing" as const };
        const fieldsById = new Map(activeSchema.fields.map((field) => [field.id, field]));
        let filterField: CmsSchemaFieldRecord | null = null;
        if (parsedFilter !== null && parsedFilter.ok) {
          filterField =
            activeSchema.fields.find(
              (field) =>
                field.key === parsedFilter.filter.field || field.id === parsedFilter.filter.field,
            ) ?? null;
          if (!filterField)
            return { kind: "bad_filter" as const, message: "Unknown filter field." };
          const checked = matchesCmsFilter(
            toCoreCmsField(filterField),
            undefined,
            parsedFilter.filter,
          );
          if (!checked.ok) return { kind: "bad_filter" as const, message: checked.message };
        }
        const rows = await tx.cms.listEntryRevisionsForCollection(key, localeParam);
        const matched = [];
        for (const row of rows) {
          if (filterField && parsedFilter !== null && parsedFilter.ok) {
            const evaluated = matchesCmsFilter(
              toCoreCmsField(filterField),
              row.revision.data[filterField.id],
              parsedFilter.filter,
            );
            if (!evaluated.ok) {
              return { kind: "bad_filter" as const, message: evaluated.message };
            }
            if (!evaluated.matched) continue;
          }
          matched.push(row);
        }
        const afterCursor = cursor
          ? matched.filter(
              (row) =>
                row.entry.createdAt > cursor.createdAt ||
                (row.entry.createdAt === cursor.createdAt && row.entry.id > cursor.entryId),
            )
          : matched;
        const page = afterCursor.slice(0, limit);
        const hasMore = afterCursor.length > limit;
        const last = page[page.length - 1];
        const nextCursor =
          hasMore && last
            ? Buffer.from(`${last.entry.createdAt}:${last.entry.id}`, "utf8").toString("base64url")
            : null;
        const entries = page.map((row) => ({
          entryId: row.entry.id,
          revisionId: row.revision.id,
          schemaId: row.revision.schemaId,
          locale: row.revision.locale,
          status: row.revision.status,
          fields: cmsRevisionFields(row.revision.data, fieldsById),
          createdAt: row.revision.createdAt,
        }));
        return { kind: "ok" as const, entries, nextCursor };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "collection_missing") {
        const { traceId, body } = errorBody(
          "COLLECTION_NOT_FOUND",
          "That collection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      if (result.kind === "bad_filter") {
        const { traceId, body } = errorBody("INVALID_REQUEST", result.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      return c.json(
        cmsEntryListResponseSchema.parse({
          entries: result.entries,
          nextCursor: result.nextCursor,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/collections/:key/entries/:entryId", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = c.req.param("key");
      const entryId = c.req.param("entryId");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "cms.write",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const loaded = await tx.cms.getCollection(key);
        if (!loaded || !loaded[1]) return { kind: "collection_missing" as const };
        const activeSchema = loaded[1];
        const entry = await tx.cms.getEntry(entryId);
        if (!entry || entry.collectionKey !== key) return { kind: "missing" as const };
        const revisions = await tx.cms.listEntryRevisions(entryId);
        const fieldsById = new Map(activeSchema.fields.map((field) => [field.id, field]));
        const headRecord =
          revisions.find((revision) => revision.id === entry.headRevisionId) ??
          revisions[revisions.length - 1] ??
          null;
        return {
          kind: "ok" as const,
          entry,
          headRevision: headRecord ? cmsRevisionBody(headRecord, fieldsById) : null,
          revisions: revisions.map((revision) => cmsRevisionBody(revision, fieldsById)),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage CMS content.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "collection_missing") {
        const { traceId, body } = errorBody(
          "COLLECTION_NOT_FOUND",
          "That collection does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "ENTRY_NOT_FOUND",
          "That entry does not exist in this collection.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        cmsEntryDetailResponseSchema.parse({
          entry: cmsEntryBody(result.entry),
          headRevision: result.headRevision,
          revisions: result.revisions,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/designs", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = designCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check pageKey and optional locale.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        const defaultLocale = locales.find((locale) => locale.isDefault) ?? locales[0] ?? null;
        if (!defaultLocale) return { kind: "locale_missing" as const };
        const localeTag = parsed.data.locale ?? defaultLocale.tag;
        const localeConfig = locales.find((locale) => locale.tag === localeTag);
        if (!localeConfig) return { kind: "locale_missing" as const };
        if (!localeConfig.enabled) return { kind: "locale_disabled" as const };
        const result = await tx.studio.getOrCreateDesign({
          pageKey: parsed.data.pageKey,
          locale: localeTag,
          at,
        });
        if (result.created) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "design.created",
            targetKey: `design:${result.design.id}`,
            outcome: "success",
            change: {
              designId: result.design.id,
              pageKey: result.design.pageKey,
              locale: result.design.locale,
            },
            trace: traceId,
            at,
          });
        }
        return { kind: "ok" as const, design: result.design, created: result.created };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit designs.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "locale_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_NOT_FOUND",
          "That locale does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "locale_disabled") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_DISABLED",
          "That locale is disabled.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        designResponseSchema.parse({ design: designBody(result.design) }),
        result.created ? 201 : 200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/designs", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const designs = await tx.studio.listDesigns();
        return { kind: "ok" as const, designs };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit designs.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        designListResponseSchema.parse({ designs: result.designs.map(designBody) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/designs/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const designId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const design = await tx.studio.getDesign(designId);
        if (!design) return { kind: "missing" as const };
        const revisions = await tx.studio.listRevisions(designId);
        const head = revisions.find((revision) => revision.id === design.headRevisionId) ?? null;
        return {
          kind: "ok" as const,
          design,
          head,
          revisions,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit designs.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "DESIGN_NOT_FOUND",
          "That design does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        designDetailResponseSchema.parse({
          design: designBody(result.design),
          headRevision: result.head ? designRevisionBody(result.head) : null,
          revisions: result.revisions.map(designRevisionBody),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/designs/:id/revisions", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = designRevisionCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide base revision and design tree.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const adapted = adaptStudioTree(parsed.data.tree);
    if (!adapted.ok) {
      const { traceId, body } = errorBody("INVALID_REQUEST", adapted.message, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const treeValidation = validateStudioTree(adapted.tree);
    if (!treeValidation.ok) {
      const first = treeValidation.issues[0];
      const message = first
        ? `${first.code} at ${first.path}${first.nodeId ? ` (node ${first.nodeId})` : ""}: ${first.message}`
        : "Design tree failed validation.";
      const { traceId, body } = errorBody("INVALID_REQUEST", message, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const designId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const base = parsed.data.base ?? null;
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const design = await tx.studio.getDesign(designId);
        if (!design) return { kind: "design_missing" as const };
        const issues: DesignIssueRecord[] = [];
        const bindings: Array<{
          nodeId: string;
          prop: string;
          fieldId: string;
          sourceKey: string;
        }> = [];
        const fieldCache = new Map<string, Set<string> | null>();
        let nodeCount = 0;
        const walk = async (node: typeof adapted.tree.root): Promise<void> => {
          nodeCount += 1;
          for (const binding of node.bindings ?? []) {
            let fieldIds = fieldCache.get(binding.sourceKey);
            if (fieldIds === undefined) {
              const loaded = await tx.cms.getCollection(binding.sourceKey);
              const active = loaded?.[1] ?? null;
              fieldIds = active ? new Set(active.fields.map((field) => field.id)) : null;
              fieldCache.set(binding.sourceKey, fieldIds);
            }
            if (!fieldIds || !fieldIds.has(binding.fieldId)) {
              issues.push({
                code: "missing_field",
                severity: "error",
                nodeId: node.id,
                fieldId: binding.fieldId,
                sourceKey: binding.sourceKey,
                message: `Field ${binding.fieldId} in ${binding.sourceKey} is missing on node ${node.id}.`,
              });
            } else {
              bindings.push({
                nodeId: node.id,
                prop: binding.prop,
                fieldId: binding.fieldId,
                sourceKey: binding.sourceKey,
              });
            }
          }
          for (const child of node.children) await walk(child);
        };
        await walk(adapted.tree.root);
        const outcome = await tx.studio.createRevision({
          designId,
          baseRevisionId: base,
          schemaVersion: adapted.tree.schemaVersion,
          tree: adapted.tree as unknown as Record<string, unknown>,
          authorUserId: session.user.id,
          issues,
          bindings,
          at,
        });
        if (outcome.status === "design_missing") return { kind: "design_missing" as const };
        if (outcome.status === "conflict") {
          return {
            kind: "conflict" as const,
            currentHeadRevisionId: outcome.currentHeadRevisionId,
          };
        }
        const revision = outcome.revision;
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "design.saved",
          targetKey: `design:${designId}`,
          outcome: "success",
          change: {
            designId,
            revisionId: revision.id,
            baseRevisionId: base,
            schemaVersion: revision.schemaVersion,
            nodeCount,
            issueCount: issues.length,
            bindingCount: bindings.length,
            status: revision.status,
          },
          trace: traceId,
          at,
        });
        const streamSequence = await tx.outbox.nextStreamSequence("design", designId);
        await tx.outbox.append({
          aggregateType: "design",
          aggregateId: designId,
          streamSequence,
          eventType: "design.saved",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: { designId, revisionId: revision.id },
          availableAt: at,
        });
        return {
          kind: "ok" as const,
          revisionId: revision.id,
          issues: revision.issues,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit designs.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "design_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "DESIGN_NOT_FOUND",
          "That design does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "REVISION_CONFLICT",
          `Design head is ${result.currentHeadRevisionId ?? "none"}; reload and rebase before saving.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        designRevisionCreateResponseSchema.parse({
          revisionId: result.revisionId,
          issues: result.issues.map(designIssueBody),
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/designs/:id/revisions/:revisionId/release", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const designId = c.req.param("id");
      const revisionId = c.req.param("revisionId");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "studio.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.studio.getRevision(revisionId);
        const outcome = await tx.studio.releaseRevision({
          designId,
          revisionId,
          at,
        });
        if (outcome.status === "design_missing") return { kind: "design_missing" as const };
        if (outcome.status === "revision_missing") return { kind: "revision_missing" as const };
        if (outcome.status === "not_head") {
          return { kind: "not_head" as const, headRevisionId: outcome.headRevisionId };
        }
        if (outcome.status === "blocked") {
          return { kind: "blocked" as const, issues: outcome.issues };
        }
        if (existing?.status !== "released") {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "design.released",
            targetKey: `design:${designId}`,
            outcome: "success",
            change: {
              designId,
              revisionId,
              issueCount: outcome.revision.issues.length,
              status: outcome.revision.status,
            },
            trace: traceId,
            at,
          });
          const streamSequence = await tx.outbox.nextStreamSequence("design", designId);
          await tx.outbox.append({
            aggregateType: "design",
            aggregateId: designId,
            streamSequence,
            eventType: "design.released",
            eventVersion: 1,
            occurredAt: at,
            trace: traceId,
            payload: { designId, revisionId },
            availableAt: at,
          });
        }
        return { kind: "ok" as const, revision: outcome.revision };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit designs.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "design_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "DESIGN_NOT_FOUND",
          "That design does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "revision_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "REVISION_NOT_FOUND",
          "That design revision does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "not_head") {
        const { traceId: errorTrace, body } = errorBody(
          "REVISION_CONFLICT",
          `Only the current head revision can be released; head is ${result.headRevisionId ?? "none"}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "blocked") {
        const details = result.issues
          .map(
            (issue) =>
              `node ${issue.nodeId ?? "unknown"} field ${issue.fieldId ?? "unknown"} in ${issue.sourceKey ?? "unknown"} (${issue.code})`,
          )
          .join("; ");
        const { traceId: errorTrace, body } = errorBody(
          "DESIGN_ISSUES_BLOCK_RELEASE",
          `Release blocked by issues: ${details}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        designReleaseResponseSchema.parse({
          revision: designRevisionBody(result.revision),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/menus", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = menuCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check menu key and optional locale.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "navigation.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        const defaultLocale = locales.find((locale) => locale.isDefault) ?? locales[0] ?? null;
        if (!defaultLocale) return { kind: "locale_missing" as const };
        const localeTag = parsed.data.locale ?? defaultLocale.tag;
        const localeConfig = locales.find((locale) => locale.tag === localeTag);
        if (!localeConfig) return { kind: "locale_missing" as const };
        if (!localeConfig.enabled) return { kind: "locale_disabled" as const };
        const created = await tx.navigation.getOrCreateMenu({
          key: parsed.data.key,
          locale: localeTag,
          at,
        });
        if (created.created) {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "menu.created",
            targetKey: `menu:${created.menu.id}`,
            outcome: "success",
            change: {
              menuId: created.menu.id,
              key: created.menu.key,
              locale: created.menu.locale,
            },
            trace: traceId,
            at,
          });
        }
        return { kind: "ok" as const, menu: created.menu, created: created.created };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit navigation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "locale_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_NOT_FOUND",
          "That locale does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "locale_disabled") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCALE_DISABLED",
          "That locale is disabled.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        menuResponseSchema.parse({ menu: menuBody(result.menu) }),
        result.created ? 201 : 200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/menus", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "navigation.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const menus = await tx.navigation.listMenus();
        return { kind: "ok" as const, menus };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit navigation.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(menuListResponseSchema.parse({ menus: result.menus.map(menuBody) }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/menus/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const menuId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "navigation.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const menu = await tx.navigation.getMenu(menuId);
        if (!menu) return { kind: "missing" as const };
        const records = await tx.navigation.listRevisions(menuId);
        const revisions = [];
        for (const record of records) {
          const targets = await tx.navigation.listTargets(record.id);
          revisions.push(menuRevisionBody(record, targets));
        }
        return { kind: "ok" as const, menu, revisions };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit navigation.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody("MENU_NOT_FOUND", "That menu does not exist.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const headRevision =
        result.revisions.find((revision) => revision.id === result.menu.headRevisionId) ?? null;
      return c.json(
        menuDetailResponseSchema.parse({
          menu: menuBody(result.menu),
          headRevision,
          revisions: result.revisions,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/menus/:id/revisions", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = menuRevisionCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide tree, optional layout and optional base revision.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const adapted = adaptMenuTree(parsed.data.tree);
    if (!adapted.ok) {
      const { traceId, body } = errorBody("INVALID_REQUEST", adapted.message, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const validation = validateMenuTree(adapted.tree);
    if (!validation.ok) {
      const first = validation.issues[0];
      const message = first
        ? `${first.code} at ${first.path}${first.nodeId ? ` (node ${first.nodeId})` : ""}: ${first.message}`
        : "Menu tree failed validation.";
      const { traceId, body } = errorBody("INVALID_REQUEST", message, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const menuId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const base = parsed.data.base ?? null;
      const layout = parsed.data.layout ?? "bar";
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "navigation.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const menu = await tx.navigation.getMenu(menuId);
        if (!menu) return { kind: "menu_missing" as const };
        const unresolved: Array<{
          nodeId: string;
          code: "missing_target" | "missing_translation";
          targetKind: "subject" | "collection" | "external";
          targetKey: string;
          message: string;
        }> = [];
        const targets: Array<{
          nodeId: string;
          subject: string;
          kind: "subject" | "collection" | "external";
          destination: string | null;
        }> = [];
        let itemCount = 0;
        const walk = async (
          nodes: readonly (typeof adapted.tree.items)[number][],
        ): Promise<void> => {
          for (const node of nodes) {
            itemCount += 1;
            const target = node.target;
            if (target.kind === "external") {
              targets.push({
                nodeId: node.id,
                subject: `external:${target.url}`,
                kind: "external",
                destination: target.url,
              });
            } else if (target.kind === "subject") {
              const source = await tx.localization.getSource(target.subject);
              const path = await tx.localization.getLocalPathForSubject(
                target.subject,
                menu.locale,
              );
              if (!source) {
                unresolved.push({
                  nodeId: node.id,
                  code: "missing_target",
                  targetKind: "subject",
                  targetKey: target.subject,
                  message: `Subject ${target.subject} is missing for node ${node.id}.`,
                });
                targets.push({
                  nodeId: node.id,
                  subject: `subject:${target.subject}`,
                  kind: "subject",
                  destination: null,
                });
              } else if (!path) {
                unresolved.push({
                  nodeId: node.id,
                  code: "missing_translation",
                  targetKind: "subject",
                  targetKey: target.subject,
                  message: `Locale ${menu.locale} has no path for subject ${target.subject} on node ${node.id}.`,
                });
                targets.push({
                  nodeId: node.id,
                  subject: `subject:${target.subject}`,
                  kind: "subject",
                  destination: null,
                });
              } else {
                targets.push({
                  nodeId: node.id,
                  subject: `subject:${target.subject}`,
                  kind: "subject",
                  destination: path.path,
                });
              }
            } else if (target.kind === "collection") {
              const loaded = await tx.cms.getCollection(target.collection);
              const entry = loaded ? await tx.cms.getEntry(target.entryId) : null;
              const targetKey = `${target.collection}:${target.entryId}`;
              if (!loaded || !entry || entry.collectionKey !== target.collection) {
                unresolved.push({
                  nodeId: node.id,
                  code: "missing_target",
                  targetKind: "collection",
                  targetKey,
                  message: `Collection target ${targetKey} is missing for node ${node.id}.`,
                });
                targets.push({
                  nodeId: node.id,
                  subject: `collection:${targetKey}`,
                  kind: "collection",
                  destination: null,
                });
              } else {
                const entryRevisions = await tx.cms.listEntryRevisions(entry.id);
                const hasLocale = entryRevisions.some(
                  (revision) => revision.locale === menu.locale,
                );
                if (!hasLocale) {
                  unresolved.push({
                    nodeId: node.id,
                    code: "missing_translation",
                    targetKind: "collection",
                    targetKey,
                    message: `Locale ${menu.locale} has no entry revision for ${targetKey} on node ${node.id}.`,
                  });
                  targets.push({
                    nodeId: node.id,
                    subject: `collection:${targetKey}`,
                    kind: "collection",
                    destination: null,
                  });
                } else {
                  targets.push({
                    nodeId: node.id,
                    subject: `collection:${targetKey}`,
                    kind: "collection",
                    destination: `collection:${target.collection}:${entry.id}`,
                  });
                }
              }
            }
            await walk(node.children);
          }
        };
        await walk(adapted.tree.items);
        const outcome = await tx.navigation.createRevision({
          menuId,
          baseRevisionId: base,
          layout,
          tree: adapted.tree as unknown as Record<string, unknown>,
          unresolved,
          targets,
          at,
        });
        if (outcome.status === "menu_missing") return { kind: "menu_missing" as const };
        if (outcome.status === "conflict") {
          return {
            kind: "conflict" as const,
            currentHeadRevisionId: outcome.currentHeadRevisionId,
          };
        }
        const revision = outcome.revision;
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "menu.revised",
          targetKey: `menu:${menuId}`,
          outcome: "success",
          change: {
            menuId,
            revisionId: revision.id,
            baseRevisionId: base,
            layout,
            itemCount,
            unresolvedCount: unresolved.length,
            status: revision.status,
          },
          trace: traceId,
          at,
        });
        const streamSequence = await tx.outbox.nextStreamSequence("menu", menuId);
        await tx.outbox.append({
          aggregateType: "menu",
          aggregateId: menuId,
          streamSequence,
          eventType: "menu.revised",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: { menuId, revisionId: revision.id },
          availableAt: at,
        });
        return {
          kind: "ok" as const,
          revisionId: revision.id,
          unresolved: revision.unresolved,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit navigation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "menu_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "MENU_NOT_FOUND",
          "That menu does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "REVISION_CONFLICT",
          `Menu head is ${result.currentHeadRevisionId ?? "none"}; reload before saving.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        menuRevisionCreateResponseSchema.parse({
          revisionId: result.revisionId,
          unresolved: result.unresolved.map(menuUnresolvedBody),
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/menus/:id/revisions/:revisionId/publish", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const menuId = c.req.param("id");
      const revisionId = c.req.param("revisionId");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "navigation.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.navigation.getRevision(revisionId);
        const outcome = await tx.navigation.publishRevision({
          menuId,
          revisionId,
          at,
        });
        if (outcome.status === "menu_missing") return { kind: "menu_missing" as const };
        if (outcome.status === "revision_missing") return { kind: "revision_missing" as const };
        if (outcome.status === "not_head") {
          return { kind: "not_head" as const, headRevisionId: outcome.headRevisionId };
        }
        if (outcome.status === "unresolved") {
          return { kind: "unresolved" as const, unresolved: outcome.unresolved };
        }
        if (existing?.status !== "published") {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "menu.published",
            targetKey: `menu:${menuId}`,
            outcome: "success",
            change: {
              menuId,
              revisionId,
              unresolvedCount: outcome.revision.unresolved.length,
              status: outcome.revision.status,
            },
            trace: traceId,
            at,
          });
          const streamSequence = await tx.outbox.nextStreamSequence("menu", menuId);
          await tx.outbox.append({
            aggregateType: "menu",
            aggregateId: menuId,
            streamSequence,
            eventType: "menu.published",
            eventVersion: 1,
            occurredAt: at,
            trace: traceId,
            payload: { menuId, revisionId },
            availableAt: at,
          });
        }
        const targets = await tx.navigation.listTargets(revisionId);
        return { kind: "ok" as const, revision: outcome.revision, targets };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit navigation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "menu_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "MENU_NOT_FOUND",
          "That menu does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "revision_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "REVISION_NOT_FOUND",
          "That menu revision does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "not_head") {
        const { traceId: errorTrace, body } = errorBody(
          "REVISION_CONFLICT",
          `Only the current head revision can be published; head is ${result.headRevisionId ?? "none"}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "unresolved") {
        const details = result.unresolved
          .map((entry) => `node ${entry.nodeId} (${entry.code}: ${entry.message})`)
          .join("; ");
        const { traceId: errorTrace, body } = errorBody(
          "MENU_UNRESOLVED_TARGETS",
          `Menu release blocked by unresolved targets: ${details}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        menuPublishResponseSchema.parse({
          revision: menuRevisionBody(result.revision, result.targets),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/setup/overview", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "setup.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const overview = await buildSetupOverview(tx, { appUrl: runtime.config.appUrl });
        return { kind: "ok" as const, overview };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to installation setup.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(setupOverviewResponseSchema.parse(result.overview), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/setup/checks", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = setupCheckRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide a setup check target such as publish or preview.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "setup.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const checked = await runSetupCheck(tx, {
          target: parsed.data.target,
          appUrl: runtime.config.appUrl,
          at,
        });
        return { kind: "ok" as const, checked };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to installation setup.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(setupCheckResponseSchema.parse(result.checked), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/setup/skip", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = setupSkipRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide a setup step to skip.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "setup.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const skipped = await skipSetupStep(tx, {
          step: parsed.data.step,
          appUrl: runtime.config.appUrl,
          at,
        });
        if (skipped.status === "required") return { kind: "required" as const };
        return { kind: "ok" as const, overview: skipped.overview };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to installation setup.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "required") {
        const { traceId, body } = errorBody(
          "SETUP_STEP_REQUIRED",
          "Required setup steps cannot be skipped.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 409);
      }
      return c.json(setupOverviewResponseSchema.parse(result.overview), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/setup/domains", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "setup.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const installation = await tx.installations.getSingleton();
        if (!installation) throw new Error("Installation is missing");
        const domains = installation.domainMappings.map((mapping) => ({
          hostname: mapping.hostname,
          verifiedAt: mapping.verifiedAt,
        }));
        return {
          kind: "ok" as const,
          domains,
          siteAddress: siteAddressFromDomains(runtime.config.appUrl, installation.domainMappings),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to installation setup.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        setupDomainsResponseSchema.parse({
          domains: result.domains,
          siteAddress: result.siteAddress,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/setup/domains/challenge", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = setupDomainChallengeRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Provide a valid hostname.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const hostname = normalizeSetupHostname(parsed.data.hostname);
    if (!hostname) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "hostname must be a lowercase DNS hostname without scheme or path.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "setup.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        return {
          kind: "ok" as const,
          challenge: createDomainChallenge(hostname, runtime.config.betterAuthSecret),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to installation setup.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(setupDomainChallengeSchema.parse(result.challenge), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/setup/domains/verify", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = setupDomainVerifyRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide hostname and recordValue proof.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const hostname = normalizeSetupHostname(parsed.data.hostname);
    if (!hostname) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "hostname must be a lowercase DNS hostname without scheme or path.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "setup.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        if (
          !verifyDomainChallenge(
            hostname,
            parsed.data.recordValue.trim(),
            runtime.config.betterAuthSecret,
          )
        ) {
          return { kind: "unverified" as const };
        }
        const installation = await tx.installations.getSingleton();
        if (!installation) throw new Error("Installation is missing");
        const mappings = installation.domainMappings.filter(
          (mapping) => mapping.hostname !== hostname,
        );
        mappings.push({ hostname, verifiedAt: at });
        const updated = await tx.installations.setDomainMappings({
          domainMappings: mappings,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "setup.domain.verified",
          targetKey: `installation:${updated.id}`,
          outcome: "success",
          change: { hostname, verifiedAt: at },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          domain: { hostname, verifiedAt: at },
          address: `https://${hostname}`,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to installation setup.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "unverified") {
        const { traceId: errorTrace, body } = errorBody(
          "DOMAIN_UNVERIFIED",
          "Hostname control is not verified; the domain was not associated with the site.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        setupDomainVerifyResponseSchema.parse({
          domain: result.domain,
          address: result.address,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/catalog/categories", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const categories = await tx.catalog.listCategories();
        return {
          kind: "ok" as const,
          categories: categories.map(catalogCategoryToContract),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        catalogCategoryListResponseSchema.parse({ categories: result.categories }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/catalog/categories", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = catalogCategoryCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide a category name and optional parentId/position.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        if (parsed.data.parentId) {
          const parent = await tx.catalog.getCategory(parsed.data.parentId);
          if (!parent) return { kind: "parent_missing" as const };
        }
        const existing = await tx.catalog.listCategories();
        const position =
          parsed.data.position ??
          existing.reduce((max, entry) => Math.max(max, entry.position), -1) + 1;
        const created = await tx.catalog.createCategory({
          name: parsed.data.name,
          parentId: parsed.data.parentId ?? null,
          position,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "catalog.category.created",
          targetKey: `catalog_category:${created.id}`,
          outcome: "success",
          change: {
            categoryId: created.id,
            position: created.position,
            parentSet: created.parentId !== null,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          category: catalogCategoryToContract(created),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "parent_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CATALOG_CATEGORY_NOT_FOUND",
          "Parent category does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(catalogCategoryResponseSchema.parse({ category: result.category }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/catalog/categories/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = catalogCategoryUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide category name, parentId or position to update.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.catalog.getCategory(id);
        if (!existing) return { kind: "missing" as const };
        if (parsed.data.parentId !== undefined && parsed.data.parentId !== null) {
          if (parsed.data.parentId === id) return { kind: "cycle" as const };
          let cursor: string | null = parsed.data.parentId;
          let steps = 0;
          while (cursor !== null && steps < 100) {
            if (cursor === id) return { kind: "cycle" as const };
            const parent = await tx.catalog.getCategory(cursor);
            if (!parent) return { kind: "parent_missing" as const };
            cursor = parent.parentId;
            steps += 1;
          }
        }
        const updated = await tx.catalog.updateCategory(id, {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.parentId !== undefined ? { parentId: parsed.data.parentId } : {}),
          ...(parsed.data.position !== undefined ? { position: parsed.data.position } : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "catalog.category.updated",
          targetKey: `catalog_category:${id}`,
          outcome: "success",
          change: {
            categoryId: id,
            position: updated.position,
            parentSet: updated.parentId !== null,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          category: catalogCategoryToContract(updated),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing" || result.kind === "parent_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CATALOG_CATEGORY_NOT_FOUND",
          "That category does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "cycle") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Category parent would create a cycle.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(catalogCategoryResponseSchema.parse({ category: result.category }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/catalog/services", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const services = await tx.catalog.listServices();
        const activeLocations = (await tx.business.listLocations()).filter(
          (location) => location.active,
        );
        const rows = [];
        for (const service of services) {
          const offerings = (await tx.catalog.listOfferings(service.id)).map(
            catalogOfferingToContract,
          );
          const missingLocations =
            service.active && service.bookable
              ? activeLocations
                  .filter(
                    (location) =>
                      !offerings.some(
                        (offering) => offering.locationId === location.id && offering.visible,
                      ),
                  )
                  .map((location) => location.id)
              : [];
          rows.push({
            service: catalogServiceToContract(service),
            offerings,
            missingLocations,
          });
        }
        return { kind: "ok" as const, services: rows };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(catalogServiceListResponseSchema.parse({ services: result.services }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/catalog/services", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = catalogServiceCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide categoryId, title, kind, pricing and bookable.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const scheduleError = validateServiceSchedule({
      bookable: parsed.data.bookable,
      durationMin: parsed.data.durationMin ?? null,
    });
    if (scheduleError) {
      const { traceId, body } = errorBody("INVALID_REQUEST", scheduleError, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const category = await tx.catalog.getCategory(parsed.data.categoryId);
        if (!category) return { kind: "category_missing" as const };
        const created = await tx.catalog.createService({
          categoryId: parsed.data.categoryId,
          title: parsed.data.title,
          kind: parsed.data.kind,
          pricing: parsed.data.pricing,
          durationMin: parsed.data.durationMin ?? null,
          beforeMin: parsed.data.beforeMin ?? 0,
          afterMin: parsed.data.afterMin ?? 0,
          bookable: parsed.data.bookable,
          active: parsed.data.active ?? true,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "catalog.service.created",
          targetKey: `catalog_service:${created.id}`,
          outcome: "success",
          change: {
            serviceId: created.id,
            categoryId: created.categoryId,
            kind: created.kind,
            pricing: created.pricing,
            bookable: created.bookable,
            durationSet: created.durationMin !== null,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          service: catalogServiceToContract(created),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "category_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CATALOG_CATEGORY_NOT_FOUND",
          "That category does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(catalogServiceResponseSchema.parse({ service: result.service }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/catalog/services/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const service = await tx.catalog.getService(id);
        if (!service) return { kind: "missing" as const };
        return {
          kind: "ok" as const,
          detail: await buildAdminServiceDetail(tx, service),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "CATALOG_SERVICE_NOT_FOUND",
          "That catalog service does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(catalogServiceDetailResponseSchema.parse(result.detail), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/catalog/services/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = catalogServiceUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide service fields to update.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.catalog.getService(id);
        if (!existing) return { kind: "missing" as const };
        if (parsed.data.categoryId !== undefined) {
          const category = await tx.catalog.getCategory(parsed.data.categoryId);
          if (!category) return { kind: "category_missing" as const };
        }
        const nextBookable = parsed.data.bookable ?? existing.bookable;
        const nextDuration =
          parsed.data.durationMin === undefined ? existing.durationMin : parsed.data.durationMin;
        const scheduleError = validateServiceSchedule({
          bookable: nextBookable,
          durationMin: nextDuration,
        });
        if (scheduleError) return { kind: "invalid", message: scheduleError };
        const updated = await tx.catalog.updateService(id, {
          ...(parsed.data.categoryId !== undefined ? { categoryId: parsed.data.categoryId } : {}),
          ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
          ...(parsed.data.kind !== undefined ? { kind: parsed.data.kind } : {}),
          ...(parsed.data.pricing !== undefined ? { pricing: parsed.data.pricing } : {}),
          ...(parsed.data.durationMin !== undefined
            ? { durationMin: parsed.data.durationMin }
            : {}),
          ...(parsed.data.beforeMin !== undefined ? { beforeMin: parsed.data.beforeMin } : {}),
          ...(parsed.data.afterMin !== undefined ? { afterMin: parsed.data.afterMin } : {}),
          ...(parsed.data.bookable !== undefined ? { bookable: parsed.data.bookable } : {}),
          ...(parsed.data.active !== undefined ? { active: parsed.data.active } : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "catalog.service.updated",
          targetKey: `catalog_service:${id}`,
          outcome: "success",
          change: {
            serviceId: id,
            kind: updated.kind,
            pricing: updated.pricing,
            bookable: updated.bookable,
            active: updated.active,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          service: catalogServiceToContract(updated),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CATALOG_SERVICE_NOT_FOUND",
          "That catalog service does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "category_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CATALOG_CATEGORY_NOT_FOUND",
          "That category does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody("INVALID_REQUEST", result.message, false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(catalogServiceResponseSchema.parse({ service: result.service }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/catalog/services/:id/offerings/:location", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = catalogOfferingUpsertRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide currency, visible and optional amount.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const serviceId = c.req.param("id");
      const locationId = c.req.param("location");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const service = await tx.catalog.getService(serviceId);
        if (!service) return { kind: "service_missing" as const };
        const location = await tx.business.getLocation(locationId);
        if (!location) return { kind: "location_missing" as const };
        const checked = validateOfferingPrice(service.pricing, parsed.data.amount);
        if (!checked.ok) return { kind: "invalid", message: checked.message };
        const saved = await tx.catalog.saveOffering({
          serviceId,
          locationId,
          amount: checked.amount,
          currency: parsed.data.currency,
          visible: parsed.data.visible,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "offering.changed",
          targetKey: `catalog_offering:${serviceId}:${locationId}`,
          outcome: "success",
          change: {
            serviceId,
            locationId,
            version: saved.version,
            visible: saved.visible,
            currency: saved.currency,
            pricing: service.pricing,
            amountSet: saved.amount !== null,
          },
          trace: traceId,
          at,
        });
        await tx.outbox.append({
          aggregateType: "catalog_offering",
          aggregateId: `${serviceId}:${locationId}`,
          streamSequence: saved.version,
          eventType: "offering.changed",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: {
            serviceId,
            locationId,
            version: saved.version,
          },
          availableAt: at,
        });
        return { kind: "ok" as const, version: saved.version };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "service_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CATALOG_SERVICE_NOT_FOUND",
          "That catalog service does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "location_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LOCATION_NOT_FOUND",
          "That location does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody("INVALID_REQUEST", result.message, false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(catalogOfferingUpsertResponseSchema.parse({ version: result.version }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/catalog/services/:id/offerings/:location/history", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const serviceId = c.req.param("id");
      const locationId = c.req.param("location");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const service = await tx.catalog.getService(serviceId);
        if (!service) return { kind: "missing" as const };
        const entries = await tx.catalog.listOfferingHistory(serviceId, locationId);
        return {
          kind: "ok" as const,
          entries: entries.map((entry) => ({
            serviceId: entry.serviceId,
            locationId: entry.locationId,
            version: entry.version,
            amount: entry.amount,
            currency: entry.currency,
            visible: entry.visible,
            recordedAt: entry.recordedAt,
          })),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "CATALOG_SERVICE_NOT_FOUND",
          "That catalog service does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(catalogOfferingHistoryResponseSchema.parse({ entries: result.entries }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/catalog/services/:id/offerings/:location/versions/:version", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const version = Number(c.req.param("version"));
    if (!Number.isInteger(version) || version < 1) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "version must be a positive integer.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const serviceId = c.req.param("id");
      const locationId = c.req.param("location");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const snapshotEntry = await tx.catalog.getOfferingSnapshot(serviceId, locationId, version);
        if (!snapshotEntry) return { kind: "missing" as const };
        return {
          kind: "ok" as const,
          snapshot: {
            serviceId: snapshotEntry.serviceId,
            locationId: snapshotEntry.locationId,
            version: snapshotEntry.version,
            amount: snapshotEntry.amount,
            currency: snapshotEntry.currency,
            visible: snapshotEntry.visible,
            recordedAt: snapshotEntry.recordedAt,
          },
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "CATALOG_OFFERING_NOT_FOUND",
          "That offering snapshot does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        catalogOfferingSnapshotResponseSchema.parse({ snapshot: result.snapshot }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/catalog/services/:id/package-lines", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = catalogPackageLineCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide itemServiceId and optional units.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const packageServiceId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const packageService = await tx.catalog.getService(packageServiceId);
        if (!packageService) return { kind: "missing" as const };
        if (packageService.kind !== "package") return { kind: "not_package" as const };
        const itemService = await tx.catalog.getService(parsed.data.itemServiceId);
        if (!itemService) return { kind: "item_missing" as const };
        const allLines = await tx.catalog.listPackageLines();
        const cycle = detectPackageCycle(allLines, {
          packageServiceId,
          itemServiceId: parsed.data.itemServiceId,
        });
        if (cycle) {
          const serviceById = new Map<string, string>([
            [packageService.id, packageService.title],
            [itemService.id, itemService.title],
          ]);
          const titles: string[] = [];
          for (const id of cycle) {
            let title = serviceById.get(id);
            if (title === undefined) {
              const entry = await tx.catalog.getService(id);
              title = entry?.title ?? id;
              serviceById.set(id, title);
            }
            titles.push(title);
          }
          return { kind: "cycle" as const, path: titles.join(" -> ") };
        }
        const created = await tx.catalog.createPackageLine({
          packageServiceId,
          itemServiceId: parsed.data.itemServiceId,
          units: parsed.data.units ?? 1,
          at,
        });
        if (created.status === "exists") return { kind: "exists" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "catalog.package_line.created",
          targetKey: `catalog_service:${packageServiceId}`,
          outcome: "success",
          change: {
            packageServiceId,
            itemServiceId: parsed.data.itemServiceId,
            units: created.line.units,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          line: catalogPackageLineToContract(created.line),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing" || result.kind === "item_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CATALOG_SERVICE_NOT_FOUND",
          "That catalog service does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "not_package") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Package lines can only be added to a package-kind service.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "cycle") {
        const { traceId: errorTrace, body } = errorBody(
          "CATALOG_PACKAGE_CYCLE",
          `Package cycle rejected: ${result.path}.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "exists") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "That package line already exists.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(catalogPackageLineResponseSchema.parse({ line: result.line }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/catalog/services/:id/extras", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = catalogExtraCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide extra name, price, minutes and limit.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const serviceId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "catalog.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const service = await tx.catalog.getService(serviceId);
        if (!service) return { kind: "missing" as const };
        const created = await tx.catalog.createExtra({
          serviceId,
          name: parsed.data.name,
          price: parsed.data.price,
          minutes: parsed.data.minutes,
          limit: parsed.data.limit,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "catalog.extra.created",
          targetKey: `catalog_service:${serviceId}`,
          outcome: "success",
          change: {
            extraId: created.id,
            serviceId,
            price: created.price,
            minutes: created.minutes,
            limit: created.limit,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          extra: {
            id: created.id,
            serviceId: created.serviceId,
            name: created.name,
            price: created.price,
            minutes: created.minutes,
            limit: created.limit,
          },
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage the catalog.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CATALOG_SERVICE_NOT_FOUND",
          "That catalog service does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(catalogExtraResponseSchema.parse({ extra: result.extra }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/localization/links", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const subjectParam = c.req.query("subject");
    const subjectParsed = translationSubjectSchema.safeParse(subjectParam);
    if (!subjectParsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "subject query parameter is required and must be valid.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.database.transaction(async (tx) => {
        const locales = await tx.localization.listLocales();
        const locale =
          localeParam ?? locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? null;
        if (!locale || !locales.some((entry) => entry.tag === locale)) {
          return { kind: "invalid_locale" as const };
        }
        const links = await resolvePublishedLanguageLinks(tx, {
          subject: subjectParsed.data,
          locale,
        });
        return { kind: "ok" as const, links };
      });
      if (result.kind === "invalid_locale") {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      return c.json(localizationLinksResponseSchema.parse(result.links), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/localization/format", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const minorRaw = c.req.query("minorAmount") ?? "1234";
    const minorAmount = Number(minorRaw);
    if (
      !/^-?\d+$/.test(minorRaw) ||
      !Number.isSafeInteger(minorAmount) ||
      Math.abs(minorAmount) > 1_000_000_000_000
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "minorAmount must be a safe integer.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const currency = (c.req.query("currency") ?? "USD").trim();
    if (!/^[A-Z]{3}$/.test(currency)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "currency must be a 3-letter uppercase code.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const numberRaw = c.req.query("number") ?? "1234.5";
    const numberValue = Number(numberRaw);
    if (
      numberRaw.trim().length === 0 ||
      !Number.isFinite(numberValue) ||
      Math.abs(numberValue) > 1_000_000_000_000_000
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "number must be a finite number.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const instantRaw = c.req.query("instant");
    const instantParam = instantRaw === undefined ? null : Number(instantRaw);
    if (
      instantParam !== null &&
      (!Number.isSafeInteger(instantParam) ||
        instantParam < 0 ||
        instantParam > 8_640_000_000_000_000)
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "instant must be a non-negative epoch millisecond timestamp.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const visitorZone = (c.req.query("visitorZone") ?? "UTC").trim();
    if (!isValidTimeZone(visitorZone)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "visitorZone must be a valid IANA time zone.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const branchZoneParam = c.req.query("branchZone");
    if (branchZoneParam !== undefined && !isValidTimeZone(branchZoneParam.trim())) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "branchZone must be a valid IANA time zone.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const instantMs = instantParam === null ? runtime.clock.nowMs() : instantParam;
      const result = await runtime.database.transaction(async (tx) => {
        const locales = await tx.localization.listLocales();
        const locale =
          localeParam ?? locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? null;
        if (!locale || !locales.some((entry) => entry.tag === locale)) {
          return { kind: "invalid_locale" as const };
        }
        let branchZone = branchZoneParam?.trim() ?? null;
        if (branchZone === null) {
          const locations = await tx.business.listLocations();
          branchZone = locations.find((location) => location.active)?.zone ?? "UTC";
        }
        return {
          kind: "ok" as const,
          locale,
          branchZone,
        };
      });
      if (result.kind === "invalid_locale") {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      const formattedInstant = new Date(instantMs);
      return c.json(
        localizationFormatResponseSchema.parse({
          locale: result.locale,
          direction: localeDirection(result.locale),
          money: {
            minorAmount,
            currency,
            formatted: formatLocalizedMoney({
              minorAmount,
              currency,
              locale: result.locale,
            }),
          },
          number: {
            value: numberValue,
            formatted: formatLocalizedNumber({
              value: numberValue,
              locale: result.locale,
            }),
          },
          instant: {
            epochMs: instantMs,
            isoUtc: formattedInstant.toISOString(),
            visitor: formatLocalizedDateTime({
              epochMs: instantMs,
              locale: result.locale,
              timeZone: visitorZone,
            }),
            branch: formatLocalizedDateTime({
              epochMs: instantMs,
              locale: result.locale,
              timeZone: result.branchZone,
            }),
            visitorZone,
            branchZone: result.branchZone,
          },
          longTextSample: localizedLongTextSample(result.locale),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/catalog", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const locationId = (c.req.query("location") ?? "").trim();
    if (locationId.length === 0) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "location query parameter is required.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const locales = await tx.localization.listLocales();
        const locale =
          localeParam ?? locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? "en";
        if (localeParam !== undefined && !locales.some((entry) => entry.tag === localeParam)) {
          return { kind: "invalid_locale" as const };
        }
        const catalog = await buildPublicCatalog(tx, {
          locationId,
          locale,
          generatedAt: at,
        });
        if (!catalog) return { kind: "missing" as const };
        return { kind: "ok" as const, catalog };
      });
      if (result.kind === "invalid_locale") {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "LOCATION_NOT_FOUND",
          "That active location does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(catalogPublicResponseSchema.parse(result.catalog), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/help", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const contextRaw = (c.req.query("context") ?? "general").trim();
    if (
      contextRaw.length === 0 ||
      contextRaw.length > 120 ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(contextRaw)
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "context must be 1 to 120 letters, digits, dots, underscores, colons or hyphens.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "help.read",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        const locale =
          localeParam ?? locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? null;
        if (!locale || !locales.some((entry) => entry.tag === locale)) {
          return { kind: "invalid_locale" as const };
        }
        const help = await resolveHelp(tx, {
          userId: session.user.id,
          context: contextRaw,
          requestedLocale: locale,
        });
        return { kind: "ok" as const, help };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to local help.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "invalid_locale") {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      return c.json(helpResponseSchema.parse(result.help), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/help/progress", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = helpProgressRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide guideKey, step and action advance/skip/reset.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "help.read",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await advanceHelpProgress(tx, {
          userId: session.user.id,
          request: parsed.data,
          at,
          traceId,
        });
        if (outcome.status === "ok") {
          return { kind: "ok" as const, response: outcome.response };
        }
        return { kind: outcome.status };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to local help.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "not_found") {
        const { traceId: errorTrace, body } = errorBody(
          "GUIDE_NOT_FOUND",
          "That help guide is not available for your permissions and enabled modules.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "outdated") {
        const { traceId: errorTrace, body } = errorBody(
          "GUIDE_STEP_OUTDATED",
          "That guide step is no longer the current step; reload local help.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "unverified") {
        const { traceId: errorTrace, body } = errorBody(
          "GUIDE_STEP_UNVERIFIED",
          "Complete the real action for this step or explicitly skip it.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(helpProgressResponseSchema.parse(result.response), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/presets", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "presets.apply",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const summaries = await listPresetSummaries(tx);
        return { kind: "ok" as const, summaries };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to browse presets.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(presetListResponseSchema.parse({ presets: [...result.summaries] }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/presets/:key/apply", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const keyParsed = presetKeySchema.safeParse(c.req.param("key"));
    if (!keyParsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Preset key is invalid.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = presetApplyRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide version and optional choices (runKey and conflict resolutions).",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = keyParsed.data;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "presets.apply",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const runKey = parsed.data.choices?.runKey ?? `preset-${newId()}`;
        const existing = await tx.presets.getApplication(runKey);
        if (existing) {
          if (existing.presetKey !== key || existing.presetNumber !== parsed.data.version) {
            return { kind: "run_conflict" as const };
          }
          const replay = presetApplyResponseSchema.safeParse({
            runId: existing.runKey,
            diff: existing.report,
          });
          if (!replay.success) return { kind: "run_conflict" as const };
          return { kind: "replayed" as const, response: replay.data };
        }
        const presetRecord = await tx.presets.getPreset(key, parsed.data.version);
        if (!presetRecord) {
          const latest = await tx.presets.getLatestPreset(key);
          return latest
            ? ({ kind: "version_missing" } as const)
            : ({ kind: "preset_missing" } as const);
        }
        const preset = presetToContract(presetRecord);
        const outcome = await applyPresetToConfig(tx, {
          preset,
          ...(parsed.data.choices !== undefined ? { choices: parsed.data.choices } : {}),
          runId: runKey,
          userId: session.user.id,
          at,
        });
        if (outcome.status === "missing_module") {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "preset.apply.rejected",
            targetKey: `preset:${key}:${parsed.data.version}`,
            outcome: "failure",
            change: {
              presetKey: key,
              presetNumber: parsed.data.version,
              missingCount: outcome.missing.length,
              missingPaths: outcome.missing.map((entry) => entry.path),
              missingKeys: outcome.missing.map((entry) => entry.key),
            },
            trace: traceId,
            at,
          });
          return { kind: "missing_module" as const, missing: outcome.missing };
        }
        await tx.presets.recordApplication({
          runKey,
          presetKey: key,
          presetNumber: parsed.data.version,
          baseline: outcome.baseline,
          report: outcome.diff as unknown as Record<string, unknown>,
          at,
        });
        const createdPages = outcome.diff.pages.filter((page) => page.status === "created").length;
        const preservedPages = outcome.diff.pages.filter(
          (page) => page.status === "preserved",
        ).length;
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "preset.applied",
          targetKey: `preset:${key}:${parsed.data.version}`,
          outcome: "success",
          change: {
            presetKey: key,
            presetNumber: parsed.data.version,
            runId: runKey,
            modulesActivated: outcome.diff.modules.activated.length,
            templatesCreated: outcome.diff.templates.created.length,
            templatesPreserved: outcome.diff.templates.preserved.length,
            collectionsCreated: outcome.diff.collections.created.length,
            pagesCreated: createdPages,
            pagesPreserved: preservedPages,
            conflictCount: outcome.diff.conflicts.length,
            bookingHidden: outcome.diff.booking.hidden,
          },
          trace: traceId,
          at,
        });
        const aggregateId = `${key}:${parsed.data.version}`;
        const streamSequence = await tx.outbox.nextStreamSequence("preset", aggregateId);
        await tx.outbox.append({
          aggregateType: "preset",
          aggregateId,
          streamSequence,
          eventType: "preset.applied",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: { runId: runKey, presetKey: key },
          availableAt: at,
        });
        await tx.setup.setPreset({
          presetKey: key,
          presetNumber: parsed.data.version,
          at,
        });
        return {
          kind: "ok" as const,
          response: presetApplyResponseSchema.parse({
            runId: runKey,
            diff: outcome.diff,
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to apply presets.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "run_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "PRESET_RUN_CONFLICT",
          "That runKey was already used for a different preset or version.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "preset_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "PRESET_NOT_FOUND",
          "That preset does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "version_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "PRESET_VERSION_NOT_FOUND",
          "That preset version does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "missing_module") {
        const details = result.missing
          .map((entry) => `${entry.path} (module=${entry.key})`)
          .join(", ");
        const { traceId: errorTrace, body } = errorBody(
          "PRESET_MISSING_MODULE",
          `Missing required preset module: ${details}. Configuration was not changed.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      const response = presetApplyResponseSchema.parse(result.response);
      return c.json(response, result.kind === "replayed" ? 200 : 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/templates", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = templateCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide key, kind, title, rights, content and requires for the template.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const validated = validateTemplatePayload(
      parsed.data.content,
      parsed.data.requires as unknown as Record<string, unknown>,
    );
    if (!validated.ok) {
      const { traceId, body } = errorBody(validated.code, validated.message, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "templates.use",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const created = await tx.templates.createTemplate({
          key: parsed.data.key,
          kind: parsed.data.kind,
          title: parsed.data.title,
          purpose: parsed.data.purpose ?? "general",
          industry: parsed.data.industry ?? "general",
          ownerUserId: session.user.id,
          content: parsed.data.content as unknown as Record<string, unknown>,
          requires: parsed.data.requires as unknown as Record<string, unknown>,
          rights: parsed.data.rights,
          createdByUserId: session.user.id,
          at,
        });
        if (created.status === "key_conflict") return { kind: "conflict" as const };
        const summary = await templateSummaryFromRecord(tx, created.template);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "template.created",
          targetKey: `template:${created.template.id}`,
          outcome: "success",
          change: {
            templateId: created.template.id,
            versionId: created.version.id,
            kind: created.template.kind,
            purpose: created.template.purpose,
            industry: created.template.industry,
            nodeCount: validated.componentTypes.length,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          response: templateCreateResponseSchema.parse({
            template: summary,
            version: versionToContract(created.version),
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage templates.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "TEMPLATE_KEY_CONFLICT",
          "A template with this key already exists.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(result.response, 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/templates/:id/versions", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const templateId = c.req.param("id");
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = templateVersionCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide rights, content and requires for the new template version.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const validated = validateTemplatePayload(
      parsed.data.content,
      parsed.data.requires as unknown as Record<string, unknown>,
    );
    if (!validated.ok) {
      const { traceId, body } = errorBody(validated.code, validated.message, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "templates.use",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const created = await tx.templates.createVersion({
          templateId,
          content: parsed.data.content as unknown as Record<string, unknown>,
          requires: parsed.data.requires as unknown as Record<string, unknown>,
          rights: parsed.data.rights,
          createdByUserId: session.user.id,
          at,
        });
        if (created.status === "template_missing") return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "template.version.created",
          targetKey: `template_version:${created.version.id}`,
          outcome: "success",
          change: {
            templateId,
            versionId: created.version.id,
            number: created.version.number,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          response: templateVersionResponseSchema.parse({
            version: versionToContract(created.version),
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage templates.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "TEMPLATE_NOT_FOUND",
          "That template does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(result.response, 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/templates", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "templates.use",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const purpose = c.req.query("purpose");
        const industry = c.req.query("industry");
        const records = await tx.templates.listTemplates();
        const filtered = records.filter(
          (record) =>
            (purpose === undefined || record.purpose === purpose) &&
            (industry === undefined || record.industry === industry),
        );
        const summaries = [];
        for (const record of filtered) {
          summaries.push(await templateSummaryFromRecord(tx, record));
        }
        return {
          kind: "ok" as const,
          templates: templateListResponseSchema.parse({ templates: summaries }).templates,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to browse templates.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(templateListResponseSchema.parse({ templates: result.templates }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/templates/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "templates.use",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const template = await tx.templates.getTemplate(id);
        if (!template) return { kind: "missing" as const };
        const versions = await tx.templates.listVersions(id);
        return {
          kind: "ok" as const,
          detail: templateDetailResponseSchema.parse({
            template: await templateSummaryFromRecord(tx, template),
            versions: versions.map(versionToContract),
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to browse templates.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "TEMPLATE_NOT_FOUND",
          "That template does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(result.detail, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/templates/:id/versions/:number/preview", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const id = c.req.param("id");
    const number = Number(c.req.param("number"));
    if (!Number.isInteger(number) || number < 1) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Template version number must be a positive integer.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "templates.use",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const template = await tx.templates.getTemplate(id);
        if (!template) return { kind: "template_missing" as const };
        const version = await tx.templates.getVersionByNumber(id, number);
        if (!version) return { kind: "version_missing" as const };
        return {
          kind: "ok" as const,
          preview: await buildTemplatePreview(tx, template, version),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to preview templates.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "template_missing") {
        const { traceId, body } = errorBody(
          "TEMPLATE_NOT_FOUND",
          "That template does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      if (result.kind === "version_missing") {
        const { traceId, body } = errorBody(
          "TEMPLATE_VERSION_NOT_FOUND",
          "That template version does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(templatePreviewResponseSchema.parse(result.preview), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/templates/:version/apply", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const versionId = c.req.param("version");
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = templateApplyRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide target, mode (copy|linked) and optional idempotencyKey.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const headerKey = c.req.header("idempotency-key");
    const idempotencyKey = parsed.data.idempotencyKey ?? headerKey ?? null;
    if (
      idempotencyKey !== null &&
      (idempotencyKey.length < 1 ||
        idempotencyKey.length > 120 ||
        !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey))
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "idempotencyKey must be 1 to 120 letters, digits, dots, underscores, colons or hyphens.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "templates.use",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const version = await tx.templates.getVersion(versionId);
        if (!version) return { kind: "version_missing" as const };
        const template = await tx.templates.getTemplate(version.templateId);
        if (!template) return { kind: "version_missing" as const };
        const runId = idempotencyKey ?? newId();
        const existing = await tx.templates.getImportResult(runId);
        if (existing) {
          if (
            existing.templateVersionId !== version.id ||
            existing.targetDesignId !== parsed.data.target ||
            existing.mode !== parsed.data.mode
          ) {
            return { kind: "run_conflict" as const };
          }
          const replay = templateApplyResponseSchema.safeParse(existing.result);
          if (!replay.success) return { kind: "run_conflict" as const };
          return { kind: "replayed" as const, response: replay.data };
        }
        const outcome = await applyTemplateInstantiation(tx, {
          template,
          version,
          mode: parsed.data.mode,
          target: parsed.data.target,
          runId,
          userId: session.user.id,
          at,
        });
        if (outcome.status === "invalid") {
          return { kind: "invalid" as const, code: outcome.code, message: outcome.message };
        }
        if (outcome.status === "missing") {
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "template.apply.rejected",
            targetKey: `template_version:${version.id}`,
            outcome: "failure",
            change: {
              versionId: version.id,
              runId,
              mode: parsed.data.mode,
              missingCount: outcome.missing.length,
              missingPaths: outcome.missing.map((entry) => entry.path),
            },
            trace: traceId,
            at,
          });
          return { kind: "missing" as const, missing: outcome.missing };
        }
        if (outcome.status === "target_missing") return { kind: "target_missing" as const };
        if (outcome.status === "conflict") return { kind: "conflict" as const };
        if (outcome.status === "apply_failed") {
          return { kind: "apply_failed" as const, message: outcome.message };
        }
        await tx.templates.recordImport({
          runId,
          templateVersionId: version.id,
          targetDesignId: parsed.data.target,
          mode: parsed.data.mode,
          result: outcome.response as unknown as Record<string, unknown>,
          mappings: outcome.mappings,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "template.applied",
          targetKey: `template_version:${version.id}`,
          outcome: "success",
          change: {
            versionId: version.id,
            templateId: template.id,
            runId,
            mode: parsed.data.mode,
            designId: outcome.designId,
            revisionId: outcome.revisionId,
            copiedNodeCount: outcome.response.report.copiedNodeCount,
            linkedNodeCount: outcome.response.report.linkedNodeIds.length,
            componentCount: outcome.response.report.dependencies.components,
            schemaCount: outcome.response.report.dependencies.collections,
            assetCount: outcome.response.report.dependencies.assets,
          },
          trace: traceId,
          at,
        });
        const streamSequence = await tx.outbox.nextStreamSequence("template_version", version.id);
        await tx.outbox.append({
          aggregateType: "template_version",
          aggregateId: version.id,
          streamSequence,
          eventType: "template.applied",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: { versionId: version.id, runId },
          availableAt: at,
        });
        return { kind: "ok" as const, response: outcome.response };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to apply templates.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "version_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "TEMPLATE_VERSION_NOT_FOUND",
          "That template version does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "run_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "TEMPLATE_RUN_CONFLICT",
          "That idempotencyKey was already used for a different template, target or mode.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody(result.code, result.message, false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "missing") {
        const details = result.missing
          .map((entry) => `${entry.path} (${entry.kind}=${entry.key})`)
          .join(", ");
        const { traceId: errorTrace, body } = errorBody(
          "TEMPLATE_MISSING_DEPENDENCY",
          `Missing template dependencies: ${details}. No partial copy was created.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "target_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "DESIGN_NOT_FOUND",
          "That target Studio design does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "REVISION_CONFLICT",
          "The target design head changed; retry the import.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "apply_failed") {
        const { traceId: errorTrace, body } = errorBody(
          "TEMPLATE_APPLY_FAILED",
          result.message,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      const response = templateApplyResponseSchema.parse(result.response);
      return c.json(response, result.kind === "replayed" ? 200 : 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/search", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const queryText = (c.req.query("q") ?? "").trim();
    if (queryText.length === 0 || queryText.length > 120) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "q must contain 1 to 120 characters.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const scopeParsed = searchScopeSchema.safeParse(c.req.query("scope") ?? "public");
    if (!scopeParsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "scope must be public or staff.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const limitRaw = c.req.query("limit");
    const limit = limitRaw === undefined ? 10 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "limit must be an integer from 1 to 50.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const cursorRaw = c.req.query("cursor");
    let offset = 0;
    if (cursorRaw !== undefined) {
      const decoded = decodeSearchCursor(cursorRaw);
      if (decoded === null) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "cursor is invalid or expired.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      offset = decoded;
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      const scope = scopeParsed.data;
      if (scope === "staff" && !session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const now = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        if (scope === "staff" && session) {
          const snapshot = await tx.policy.getSnapshot();
          const decision = evaluatePolicy(snapshot, {
            userId: session.user.id,
            ability: "search.query",
            scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
          });
          if (!decision.allowed) return { kind: "forbidden" as const };
        }
        const locales = await tx.localization.listLocales();
        const localeTag =
          localeParam ?? locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? null;
        if (!localeTag || !locales.some((entry) => entry.tag === localeTag)) {
          return { kind: "invalid_locale" as const };
        }
        const response = await runAuthorizedSearch(tx, {
          userId: session?.user.id ?? null,
          query: queryText,
          locale: localeTag,
          scope,
          offset,
          limit,
          now,
        });
        await tx.search.incrementMetric({
          day: searchDayKey(now),
          termKey: searchTermKey(queryText),
          scope,
          resultsDelta: response.items.length,
          clicksDelta: 0,
          at: now,
        });
        return { kind: "ok" as const, response };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to staff search.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "invalid_locale") {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      return c.json(searchResponseSchema.parse(result.response), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/search/reindex", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      payload = {};
    }
    const parsed = searchReindexRequestSchema.safeParse(payload ?? {});
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide an optional audience public, staff or all.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const audience = parsed.data.audience ?? "all";
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "search.query",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const enqueued = await tx.jobs.enqueue({
          kind: "search.reindex",
          dedupeKey: `search.reindex:${audience}:${newId()}`,
          dueAt: at,
          payload: { audience, reason: "manual.reindex" },
          trace: traceId,
          now: at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "search.reindex.requested",
          targetKey: `search_index:${audience}`,
          outcome: "success",
          change: { audience, jobId: enqueued.job.id },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, jobId: enqueued.job.id };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to rebuild search indexes.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      return c.json(
        searchReindexResponseSchema.parse({
          jobId: result.jobId,
          audience,
          queued: true,
        }),
        202,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/search/refresh", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = searchRefreshRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide subject, locale and optional audience.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const audience = parsed.data.audience ?? "public";
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "search.query",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        if (!locales.some((entry) => entry.tag === parsed.data.locale)) {
          return { kind: "invalid_locale" as const };
        }
        const enqueued = await tx.jobs.enqueue({
          kind: "search.update",
          dedupeKey: `search.update:${audience}:${parsed.data.subject}:${parsed.data.locale}:${newId()}`,
          dueAt: at,
          payload: {
            audience,
            subject: parsed.data.subject,
            locale: parsed.data.locale,
          },
          trace: traceId,
          now: at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "search.refresh.requested",
          targetKey: `search_row:${audience}:${parsed.data.subject}:${parsed.data.locale}`,
          outcome: "success",
          change: { audience, jobId: enqueued.job.id },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, jobId: enqueued.job.id };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to refresh search indexes.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "invalid_locale") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      return c.json(searchRefreshResponseSchema.parse({ jobId: result.jobId }), 202);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/search/clicks", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = searchClickRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide a hashed termKey and scope.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const at = runtime.clock.nowMs();
      await runtime.database.transaction(async (tx) => {
        await tx.search.incrementMetric({
          day: searchDayKey(at),
          termKey: parsed.data.termKey,
          scope: parsed.data.scope,
          resultsDelta: 0,
          clicksDelta: 1,
          at,
        });
      });
      return c.json(searchClickResponseSchema.parse({ recorded: true }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/seo/meta", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "seo.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const ctx = await loadSeoContext(tx, runtime.config.appUrl);
        const overview = await buildSeoOverview(tx, ctx);
        return { kind: "ok" as const, overview };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit SEO metadata.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(seoMetaOverviewResponseSchema.parse(result.overview), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/seo/diagnostics", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "seo.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const live = await tx.site.getLive();
        const scans = live.releaseId ? await tx.seo.listScans(live.releaseId) : [];
        const latest = scans[0] ?? null;
        const entries = latest
          ? scans
              .filter(
                (scan) => scan.scanId === latest.scanId && scan.checkedAt === latest.checkedAt,
              )
              .map((scan) => ({
                url: scan.url,
                result: scan.result,
                detail: scan.detail,
              }))
          : [];
        return {
          kind: "ok" as const,
          diagnostics: {
            releaseId: live.releaseId,
            generation: live.generation,
            latestScanId: latest?.scanId ?? null,
            latestCheckedAt: latest?.checkedAt ?? null,
            entries,
          },
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to SEO diagnostics.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(seoDiagnosticsResponseSchema.parse(result.diagnostics), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/seo/scans", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = seoScanEnqueueRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide an optional releaseId to scan.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "seo.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const live = await tx.site.getLive();
        const releaseId = parsed.data.releaseId ?? live.releaseId;
        if (!releaseId) return { kind: "missing" as const };
        const release = await tx.site.getRelease(releaseId);
        if (!release) return { kind: "missing" as const };
        if (release.state === "failed" || release.state === "preparing") {
          return { kind: "not_ready" as const, state: release.state };
        }
        const scanId = newId();
        const enqueued = await tx.jobs.enqueue({
          kind: "seo.scan",
          dedupeKey: `seo.scan:${scanId}`,
          dueAt: at,
          payload: { releaseId, scanId },
          trace: traceId,
          now: at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "seo.scan.requested",
          targetKey: `site_release:${releaseId}`,
          outcome: "success",
          change: { releaseId, scanId, jobId: enqueued.job.id },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          releaseId,
          scanId,
          jobId: enqueued.job.id,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to request SEO scans.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "RELEASE_NOT_FOUND",
          "That site release does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "not_ready") {
        const { traceId: errorTrace, body } = errorBody(
          "RELEASE_NOT_READY",
          `Release is ${result.state} and cannot be scanned.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        seoScanEnqueueResponseSchema.parse({
          releaseId: result.releaseId,
          scanId: result.scanId,
          jobId: result.jobId,
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/seo/:subject/:locale", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const subjectParsed = seoSubjectSchema.safeParse(c.req.param("subject"));
    const localeParsed = localeTagSchema.safeParse(c.req.param("locale"));
    if (!subjectParsed.success || !localeParsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "SEO subject and locale must be valid path parameters.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = seoMetaUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide title, description, indexable and structured data schema.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const subject = subjectParsed.data;
      const locale = localeParsed.data;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "seo.edit",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        if (!locales.some((entry) => entry.tag === locale)) {
          return { kind: "unknown_locale" as const };
        }
        const existing = await tx.seo.getMeta(subject, locale);
        const canonical =
          parsed.data.canonical === undefined
            ? (existing?.canonical ?? null)
            : parsed.data.canonical;
        const socialImageAssetVersionId =
          parsed.data.socialImageAssetVersionId === undefined
            ? (existing?.socialImageAssetVersionId ?? null)
            : parsed.data.socialImageAssetVersionId;
        const saved = await tx.seo.upsertMeta({
          subject,
          locale,
          title: parsed.data.title,
          description: parsed.data.description,
          canonical,
          socialImageAssetVersionId,
          indexable: parsed.data.indexable,
          schema: parsed.data.schema,
          updatedByUserId: session.user.id,
          at,
        });
        const ctx = await loadSeoContext(tx, runtime.config.appUrl);
        const resolved = await resolveSeoEntry(tx, ctx, { subject, locale });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "seo.meta.updated",
          targetKey: `seo_meta:${subject}:${locale}`,
          outcome: "success",
          change: {
            subject,
            locale,
            revision: saved.revision,
            indexable: saved.indexable,
            canonicalSet: saved.canonical !== null,
            issueCount: resolved.issues.length,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          issues: resolved.issues,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to edit SEO metadata.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "unknown_locale") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(seoMetaUpdateResponseSchema.parse({ issues: result.issues }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/seo/page", async (c) => {
    c.header("Cache-Control", "no-store");
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const pathParam = c.req.query("path");
    const normalizedPath = pathParam !== undefined ? normalizeSitePath(pathParam) : null;
    if (normalizedPath === null) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "path must be a valid normalized site path.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.database.transaction(async (tx) => {
        const policy = await tx.site.getPolicy();
        if (policy.maintenance) {
          return {
            kind: "maintenance" as const,
            message: policy.message,
            retryAt: policy.retryAt,
          };
        }
        const ctx = await loadSeoContext(tx, runtime.config.appUrl);
        if (!ctx.liveManifest || !ctx.liveReleaseId || ctx.liveReleaseState !== "active") {
          return { kind: "not_found" as const };
        }
        if (ctx.liveEffectiveAt !== null && ctx.liveEffectiveAt > runtime.clock.nowMs()) {
          return { kind: "not_found" as const };
        }
        let localeTag = localeParam;
        if (localeTag === undefined) {
          localeTag = ctx.defaultLocaleTag;
        }
        const page = ctx.liveManifest.pages.find(
          (entry) => entry.locale === localeTag && entry.path === normalizedPath,
        );
        if (!page || page.access !== "public") return { kind: "not_found" as const };
        const route = ctx.liveManifest.routes.find(
          (entry) =>
            entry.locale === localeTag && entry.path === normalizedPath && entry.kind === "page",
        );
        if (!route) return { kind: "not_found" as const };
        const seo = await buildPublicSeoPage(tx, ctx, {
          page,
          releaseId: ctx.liveReleaseId,
        });
        return { kind: "ok" as const, seo };
      });
      if (result.kind === "maintenance") {
        const now = runtime.clock.nowMs();
        if (result.retryAt !== null && result.retryAt > now) {
          c.header("Retry-After", String(Math.max(1, Math.ceil((result.retryAt - now) / 1000))));
        }
        c.header(TRACE_HEADER, requestTraceId(c));
        return c.json(
          siteMaintenanceNoticeSchema.parse({
            status: "maintenance",
            message: result.message.length > 0 ? result.message : "The site is under maintenance.",
            retryAt: result.retryAt,
          }),
          503,
        );
      }
      if (result.kind === "not_found") {
        const { traceId, body } = errorBody(
          "SITE_PAGE_NOT_FOUND",
          "That public page is not available in the live site release.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(seoPublicPageSchema.parse(result.seo), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/seo/sitemap.xml", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const xml = await runtime.database.transaction(async (tx) => {
        const ctx = await loadSeoContext(tx, runtime.config.appUrl);
        return buildSitemapXml(tx, ctx, runtime.clock.nowMs());
      });
      c.header("Content-Type", "application/xml; charset=utf-8");
      c.header("Cache-Control", "no-store");
      return c.body(xml, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/seo/robots.txt", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      c.header("Content-Type", "text/plain; charset=utf-8");
      c.header("Cache-Control", "no-store");
      return c.body(buildRobotsTxt(runtime.config.appUrl), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site/maintenance", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const policy = await tx.site.getPolicy();
        return { kind: "ok" as const, policy };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to configure the site.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        siteMaintenancePolicyResponseSchema.parse({
          policy: {
            revision: result.policy.revision,
            maintenance: result.policy.maintenance,
            message: result.policy.message,
            retryAt: result.policy.retryAt,
            updatedAt: result.policy.updatedAt,
            updatedByUserId: result.policy.updatedByUserId,
          },
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/site/maintenance", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = siteMaintenanceUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide active and optionally message/retryAt.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.site.getPolicy();
        const message =
          parsed.data.message !== undefined ? parsed.data.message.trim() : existing.message;
        if (parsed.data.active && message.length === 0) {
          return { kind: "invalid" as const };
        }
        const retryAt = parsed.data.active
          ? parsed.data.retryAt === undefined
            ? existing.retryAt
            : parsed.data.retryAt
          : parsed.data.retryAt === undefined
            ? null
            : parsed.data.retryAt;
        const policy = await tx.site.updatePolicy({
          maintenance: parsed.data.active,
          message,
          retryAt: parsed.data.active ? retryAt : null,
          updatedByUserId: session.user.id,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.policy.changed",
          targetKey: `site_policy:${policy.revision}`,
          outcome: "success",
          change: {
            version: policy.revision,
            maintenance: policy.maintenance,
            retryAt: policy.retryAt,
            messageLength: policy.message.length,
          },
          trace: traceId,
          at,
        });
        await tx.outbox.append({
          aggregateType: "site_policy",
          aggregateId: "global",
          streamSequence: policy.revision,
          eventType: "site.policyChanged",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: { version: policy.revision, maintenance: policy.maintenance },
          availableAt: at,
        });
        return { kind: "ok" as const, policy };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to configure the site.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "An active maintenance policy requires a non-empty message.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        siteMaintenanceUpdateResponseSchema.parse({ version: result.policy.revision }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/site/status", async (c) => {
    c.header("Cache-Control", "no-store");
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.database.transaction(async (tx) => {
        const policy = await tx.site.getPolicy();
        const live = await tx.site.getLive();
        return { policy, live };
      });
      return c.json(
        sitePublicStatusSchema.parse({
          maintenance: result.policy.maintenance,
          message: result.policy.message,
          retryAt: result.policy.retryAt,
          releaseId: result.live.releaseId,
          generation: result.live.generation,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site/cookie-categories", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const categories = await runtime.database.transaction(async (tx) => {
        const records = await tx.siteAdmin.listCookieCategories();
        return records.map(cookieCategoryToContract);
      });
      return c.json(siteCookieCategoryListResponseSchema.parse({ categories }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site/scripts", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const scripts = (await tx.siteAdmin.listScripts()).map(siteScriptToContract);
        return { kind: "ok" as const, scripts };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to configure site scripts.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(siteScriptListResponseSchema.parse({ scripts: result.scripts }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/site/scripts", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = siteScriptCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide provider, purpose, placement, origin and consentCategory.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const origin = normalizeScriptOrigin(parsed.data.origin);
    if (!origin) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "origin must be an https origin without credentials, path, query or fragment.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const category = await tx.siteAdmin.getCookieCategory(parsed.data.consentCategory);
        if (!category) return { kind: "category_missing" as const };
        if (category.required) return { kind: "consent_required" as const };
        const digest = computeScriptDigest({
          provider: parsed.data.provider,
          purpose: parsed.data.purpose,
          placement: parsed.data.placement,
          origin,
          consentCategory: category.key,
        });
        const created = await tx.siteAdmin.createScript({
          provider: parsed.data.provider,
          purpose: parsed.data.purpose,
          placement: parsed.data.placement,
          origin,
          consentCategory: category.key,
          digest,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.script.created",
          targetKey: `site_script:${created.id}`,
          outcome: "success",
          change: {
            scriptId: created.id,
            placement: created.placement,
            consentCategory: created.consentCategory,
            origin: created.origin,
            digestPrefix: created.digest.slice(0, 12),
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          script: siteScriptToContract(created),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to configure site scripts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "category_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "COOKIE_CATEGORY_NOT_FOUND",
          "That cookie consent category does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "consent_required") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Custom scripts must use an optional consent category.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(siteScriptResponseSchema.parse({ script: result.script }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/site/scripts/:id/approve", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = siteScriptApprovalRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Provide approved boolean.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const updated = await tx.siteAdmin.setScriptApproval({
          id,
          approvedByUserId: parsed.data.approved ? session.user.id : null,
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.script.approval",
          targetKey: `site_script:${id}`,
          outcome: "success",
          change: {
            scriptId: id,
            approved: parsed.data.approved,
            enabled: updated.enabled,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          script: siteScriptToContract(updated),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to configure site scripts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SCRIPT_NOT_FOUND",
          "That site script does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(siteScriptResponseSchema.parse({ script: result.script }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/site/scripts/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = siteScriptUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Provide enabled boolean.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const id = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.siteAdmin.getScript(id);
        if (!existing) return { kind: "missing" as const };
        if (parsed.data.enabled && existing.approvedByUserId === null) {
          return { kind: "not_approved" as const };
        }
        const updated = await tx.siteAdmin.setScriptEnabled({
          id,
          enabled: parsed.data.enabled,
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.script.updated",
          targetKey: `site_script:${id}`,
          outcome: "success",
          change: { scriptId: id, enabled: updated.enabled },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          script: siteScriptToContract(updated),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to configure site scripts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SCRIPT_NOT_FOUND",
          "That site script does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "not_approved") {
        const { traceId: errorTrace, body } = errorBody(
          "SCRIPT_NOT_APPROVED",
          "A script must be approved before it can be enabled.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(siteScriptResponseSchema.parse({ script: result.script }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site/legal-pages", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const kindParam = c.req.query("kind");
    if (kindParam !== undefined && !siteLegalPageKindSchema.safeParse(kindParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "kind is not a supported legal page kind.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        let pages = await tx.siteAdmin.listLegalPages();
        if (kindParam !== undefined) pages = pages.filter((page) => page.kind === kindParam);
        if (localeParam !== undefined) pages = pages.filter((page) => page.locale === localeParam);
        return {
          kind: "ok" as const,
          pages: pages.map(siteLegalPageToContract),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to configure legal pages.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(siteLegalPageListResponseSchema.parse({ pages: result.pages }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/site/legal-pages", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = siteLegalPageCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide kind, pageKey, title and body.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.configure",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        const locale =
          parsed.data.locale ??
          locales.find((entry) => entry.isDefault)?.tag ??
          locales[0]?.tag ??
          null;
        if (!locale || !locales.some((entry) => entry.tag === locale)) {
          return { kind: "invalid_locale" as const };
        }
        const created = await tx.siteAdmin.createLegalPage({
          kind: parsed.data.kind,
          locale,
          pageKey: parsed.data.pageKey,
          title: parsed.data.title,
          body: parsed.data.body,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.legal.published",
          targetKey: `site_legal_page:${created.id}`,
          outcome: "success",
          change: {
            legalPageId: created.id,
            kind: created.kind,
            locale: created.locale,
            version: created.version,
          },
          trace: traceId,
          at,
        });
        return {
          kind: "ok" as const,
          page: siteLegalPageToContract(created),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to configure legal pages.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "invalid_locale") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(siteLegalPageResponseSchema.parse({ page: result.page }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/site/legal/:kind", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const kindParsed = siteLegalPageKindSchema.safeParse(c.req.param("kind"));
    if (!kindParsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "That legal page kind is not supported.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.database.transaction(async (tx) => {
        const locales = await tx.localization.listLocales();
        const defaultLocale =
          locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? "en";
        const locale = localeParam ?? defaultLocale;
        if (localeParam !== undefined && !locales.some((entry) => entry.tag === locale)) {
          return { kind: "invalid_locale" as const };
        }
        let page = await tx.siteAdmin.getLatestLegalPage(kindParsed.data, locale);
        if (!page && locale !== defaultLocale) {
          page = await tx.siteAdmin.getLatestLegalPage(kindParsed.data, defaultLocale);
        }
        if (!page) return { kind: "missing" as const };
        return { kind: "ok" as const, page: siteLegalPageToContract(page) };
      });
      if (result.kind === "invalid_locale") {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "LEGAL_PAGE_NOT_FOUND",
          "No legal page has been published for that kind.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(publicSiteLegalPageResponseSchema.parse({ page: result.page }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/site/scripts", async (c) => {
    c.header("Cache-Control", "no-store");
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const placementParsed = siteScriptPlacementSchema.safeParse(c.req.query("placement"));
    if (!placementParsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "placement must be head, body_start or body_end.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const pathParam = c.req.query("path") ?? "/";
    const normalizedPath = normalizeSitePath(pathParam);
    if (normalizedPath === null) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "path must be a valid normalized site path.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (session || isReservedSitePath(normalizedPath)) {
        return c.json(
          publicSiteScriptsResponseSchema.parse({
            privileged: true,
            scripts: [],
            consent: [],
          }),
          200,
        );
      }
      const resolved = await resolvePrivacySubject(runtime, c.req.raw.headers);
      const result = await runtime.database.transaction(async (tx) => {
        const policy = await tx.site.getPolicy();
        if (policy.maintenance) {
          return { kind: "privileged" as const };
        }
        const live = await tx.site.getLive();
        if (live.releaseId) {
          const release = await tx.site.getRelease(live.releaseId);
          if (release?.state === "active") {
            const rawManifest = await tx.site.getReleaseManifest(live.releaseId);
            const parsedManifest = rawManifest ? siteManifestSchema.safeParse(rawManifest) : null;
            if (
              parsedManifest?.success &&
              parsedManifest.data.pages.some(
                (page) => page.access === "protected" && page.path === normalizedPath,
              )
            ) {
              return { kind: "privileged" as const };
            }
          }
        }
        const categories = await tx.siteAdmin.listCookieCategories();
        const consentEntries: {
          category: string;
          purpose: string | null;
          effective: "granted" | "denied";
        }[] = [];
        const consentMap = new Map<string, "granted" | "denied">();
        for (const category of categories) {
          let effective: "granted" | "denied";
          if (category.required) {
            effective = "granted";
          } else if (category.purpose !== null) {
            const decision = await tx.privacy.getDecision({
              subject: resolved.subject,
              purpose: category.purpose,
              channel: category.channel ?? "web",
            });
            effective = decision.effective;
          } else {
            effective = category.defaultEnabled ? "granted" : "denied";
          }
          consentMap.set(category.key, effective);
          consentEntries.push({
            category: category.key,
            purpose: category.purpose,
            effective,
          });
        }
        const scripts = (await tx.siteAdmin.listScripts())
          .filter(
            (script) =>
              script.enabled &&
              script.approvedByUserId !== null &&
              script.placement === placementParsed.data &&
              consentMap.get(script.consentCategory) === "granted",
          )
          .map(publicSiteScript);
        return {
          kind: "ok" as const,
          privileged: false,
          scripts,
          consent: consentEntries,
        };
      });
      if (resolved.setCookie) c.header("set-cookie", resolved.setCookie, { append: true });
      return c.json(
        publicSiteScriptsResponseSchema.parse({
          privileged: result.privileged,
          scripts: result.kind === "ok" ? result.scripts : [],
          consent: result.kind === "ok" ? result.consent : [],
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const live = await tx.site.getLive();
        const release = live.releaseId ? await tx.site.getRelease(live.releaseId) : null;
        return { kind: "ok" as const, live, release };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        siteLiveResponseSchema.parse({
          releaseId: result.live.releaseId,
          generation: result.live.generation,
          release: result.release ? siteReleaseBody(result.release) : null,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site/pages", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const pages = await tx.site.listPages();
        return { kind: "ok" as const, pages };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        sitePageListResponseSchema.parse({ pages: result.pages.map(sitePageBody) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/site/pages/:key", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const keyParsed = sitePageKeySchema.safeParse(c.req.param("key"));
    if (!keyParsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Page key is invalid.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = sitePageUpdateRequestSchema.safeParse(payload);
    if (
      !parsed.success ||
      (parsed.data.access === undefined &&
        parsed.data.layoutKey === undefined &&
        parsed.data.password === undefined)
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide access, layoutKey and/or password.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (
      parsed.data.layoutKey !== undefined &&
      resolveSiteLayoutChain(parsed.data.layoutKey) === null
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "layoutKey does not exist in the site layout registry.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const key = keyParsed.data;
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.site.getPage(key);
        const nextAccess = parsed.data.access ?? existing?.access ?? "public";
        const nextPasswordHash =
          parsed.data.password === undefined
            ? (existing?.passwordHash ?? null)
            : parsed.data.password === null
              ? null
              : hashSitePassword(parsed.data.password);
        if (nextAccess === "password" && nextPasswordHash === null) {
          return { kind: "password_required" as const };
        }
        const page = await tx.site.upsertPage({
          key,
          ...(parsed.data.access !== undefined ? { access: parsed.data.access } : {}),
          ...(parsed.data.layoutKey !== undefined ? { layoutKey: parsed.data.layoutKey } : {}),
          ...(parsed.data.password !== undefined ? { passwordHash: nextPasswordHash } : {}),
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.page.updated",
          targetKey: `site_page:${key}`,
          outcome: "success",
          change: {
            pageKey: key,
            access: page.access,
            layoutKey: page.layoutKey,
            hashConfigured: page.passwordHash !== null,
            revision: page.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, page };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "password_required") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Password access requires a password between 4 and 128 characters.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(sitePageResponseSchema.parse({ page: sitePageBody(result.page) }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site/releases", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const releases = await tx.site.listReleases();
        const live = await tx.site.getLive();
        return { kind: "ok" as const, releases, live };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        siteReleaseListResponseSchema.parse({
          releases: result.releases.map(siteReleaseBody),
          live: { releaseId: result.live.releaseId, generation: result.live.generation },
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site/releases/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const releaseId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const release = await tx.site.getRelease(releaseId);
        if (!release) return { kind: "missing" as const };
        let manifest = null;
        if (release.state !== "failed") {
          const raw = await tx.site.getReleaseManifest(releaseId);
          if (raw) {
            const parsedManifest = siteManifestSchema.safeParse(raw);
            if (parsedManifest.success) manifest = parsedManifest.data;
          }
        }
        return { kind: "ok" as const, release, manifest };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "RELEASE_NOT_FOUND",
          "That site release does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        siteReleaseDetailResponseSchema.parse({
          release: siteReleaseBody(result.release),
          manifest: result.manifest,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/site/releases", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = siteReleaseCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide baseGeneration and selected revisionIds.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const live = await tx.site.getLive();
        if (live.generation !== parsed.data.baseGeneration) {
          return { kind: "stale" as const, currentGeneration: live.generation };
        }
        let liveManifest: SiteManifest | null = null;
        if (live.releaseId) {
          const raw = await tx.site.getReleaseManifest(live.releaseId);
          if (raw) {
            const liveParsed = siteManifestSchema.safeParse(raw);
            if (liveParsed.success) liveManifest = liveParsed.data;
          }
        }
        const candidate = await buildSiteCandidate(tx, {
          revisionIds: parsed.data.revisionIds,
          liveManifest,
          ...(parsed.data.redirects !== undefined ? { redirects: parsed.data.redirects } : {}),
        });
        if (!candidate.ok) {
          const digest = createHash("sha256")
            .update(
              JSON.stringify({
                failure: candidate.failure,
                revisionIds: parsed.data.revisionIds,
              }),
            )
            .digest("hex");
          const outcome = await tx.site.createRelease({
            baseGeneration: parsed.data.baseGeneration,
            manifest: {},
            digest,
            effectiveAt: parsed.data.effectiveAt ?? null,
            mode: "failed",
            failureCode: candidate.failure.code,
            failureDetail: {
              ...(candidate.failure.detail ?? {}),
              message: candidate.failure.message,
            },
            at,
          });
          if (outcome.status === "stale_generation") {
            return { kind: "stale" as const, currentGeneration: outcome.currentGeneration };
          }
          await tx.audit.append({
            actorKey: `user:${session.user.id}`,
            action: "site.release_failed",
            targetKey: `site_release:${outcome.release.id}`,
            outcome: "failure",
            change: {
              releaseId: outcome.release.id,
              baseGeneration: parsed.data.baseGeneration,
              failureCode: candidate.failure.code,
              revisionCount: parsed.data.revisionIds.length,
            },
            trace: traceId,
            at,
          });
          return { kind: "ok" as const, release: outcome.release };
        }
        const outcome = await tx.site.createRelease({
          baseGeneration: parsed.data.baseGeneration,
          manifest: candidate.manifest as unknown as Record<string, unknown>,
          digest: candidate.digest,
          effectiveAt: parsed.data.effectiveAt ?? null,
          mode: "active",
          routes: candidate.manifest.routes,
          dependencies: candidate.manifest.dependencies,
          at,
        });
        if (outcome.status === "stale_generation") {
          return { kind: "stale" as const, currentGeneration: outcome.currentGeneration };
        }
        const release = outcome.release;
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.published",
          targetKey: `site_release:${release.id}`,
          outcome: "success",
          change: {
            releaseId: release.id,
            generation: release.generation,
            baseReleaseId: release.baseReleaseId,
            digest: release.digest,
            pageCount: candidate.manifest.pages.length,
            routeCount: candidate.manifest.routes.length,
            assetCount: candidate.manifest.assets.length,
            dependencyCount: candidate.manifest.dependencies.length,
          },
          trace: traceId,
          at,
        });
        if (release.generation !== null) {
          await tx.outbox.append({
            aggregateType: "site",
            aggregateId: "live",
            streamSequence: release.generation,
            eventType: "site.published",
            eventVersion: 1,
            occurredAt: at,
            trace: traceId,
            payload: { releaseId: release.id, generation: release.generation },
            availableAt: at,
          });
          await tx.jobs.enqueue({
            kind: "search.reindex",
            dedupeKey: `search.reindex:public:site:${release.id}`,
            dueAt: at,
            payload: { audience: "public", reason: "site.published" },
            trace: traceId,
            now: at,
          });
          await evaluateSetupCompletion(tx, {
            appUrl: runtime.config.appUrl,
            at,
            traceId,
            actorKey: `user:${session.user.id}`,
            releaseId: release.id,
          });
        }
        return { kind: "ok" as const, release };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "stale") {
        const { traceId: errorTrace, body } = errorBody(
          "STALE_GENERATION",
          `Site generation is ${result.currentGeneration}; refresh baseGeneration before publishing.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        siteReleaseCreateResponseSchema.parse({
          releaseId: result.release.id,
          state: result.release.state,
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/site/releases/:id/activate", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = siteActivateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Provide baseGeneration.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const releaseId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const activation = await activatePreparedSiteRelease(tx, {
          releaseId,
          baseGeneration: parsed.data.baseGeneration,
          at,
          traceId,
          actorKey: `user:${session.user.id}`,
          appUrl: runtime.config.appUrl,
        });
        if (activation.status === "stale_generation") {
          return { kind: "stale" as const, currentGeneration: activation.currentGeneration };
        }
        if (activation.status === "release_missing") return { kind: "missing" as const };
        if (activation.status === "release_not_ready") {
          return { kind: "not_ready" as const, state: activation.state };
        }
        return {
          kind: "ok" as const,
          release: activation.release,
          generation: activation.generation,
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "stale") {
        const { traceId: errorTrace, body } = errorBody(
          "STALE_GENERATION",
          `Site generation is ${result.currentGeneration}; refresh baseGeneration before publishing.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "RELEASE_NOT_FOUND",
          "That site release does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "not_ready") {
        const { traceId: errorTrace, body } = errorBody(
          "RELEASE_NOT_READY",
          `Release is ${result.state} and cannot be activated.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        siteActivateResponseSchema.parse({
          releaseId: result.release.id,
          state: "active",
          generation: result.generation,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/site/preview", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = sitePreviewRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide a revisionId to preview privately.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const designRevision = await tx.studio.getRevision(parsed.data.revisionId);
        if (!designRevision) {
          return {
            kind: "ok" as const,
            preview: {
              valid: false,
              page: null,
              assets: [],
              dependencies: [],
              failureCode: "dependency_missing",
              message: "That design revision does not exist.",
            },
          };
        }
        const candidate = await buildSiteCandidate(tx, {
          revisionIds: [parsed.data.revisionId],
          liveManifest: null,
          allowUnreleased: true,
        });
        if (!candidate.ok) {
          return {
            kind: "ok" as const,
            preview: {
              valid: false,
              page: null,
              assets: [],
              dependencies: [],
              failureCode: candidate.failure.code,
              message: candidate.failure.message,
            },
          };
        }
        const page =
          candidate.manifest.pages.find(
            (entry) => entry.designRevisionId === parsed.data.revisionId,
          ) ?? null;
        return {
          kind: "ok" as const,
          preview: {
            valid: page !== null,
            page,
            assets: candidate.manifest.assets,
            dependencies: candidate.manifest.dependencies,
            failureCode: page ? null : "path_unresolved",
            message: page ? null : "Preview page could not be resolved.",
          },
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to preview the site.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(sitePreviewResponseSchema.parse(result.preview), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site/schedules", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        return { kind: "ok" as const, schedules: await tx.site.listSchedules() };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        siteScheduleListResponseSchema.parse({
          schedules: result.schedules.map(siteScheduleBody),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site/schedules/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const scheduleId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const schedule = await tx.site.getSchedule(scheduleId);
        if (!schedule) return { kind: "missing" as const };
        return { kind: "ok" as const, schedule };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "SITE_SCHEDULE_NOT_FOUND",
          "That site schedule does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        siteScheduleResponseSchema.parse({ schedule: siteScheduleBody(result.schedule) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/site/schedules", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = siteScheduleCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check scheduled site action, scope, target, baseGeneration and scheduledAt.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        if (parsed.data.scheduledAt <= at) {
          return {
            kind: "invalid" as const,
            message: "scheduledAt must be in the future relative to the current time.",
          };
        }
        const live = await tx.site.getLive();
        if (live.generation !== parsed.data.baseGeneration) {
          return { kind: "stale" as const, currentGeneration: live.generation };
        }
        let liveManifest: SiteManifest | null = null;
        if (live.releaseId) {
          const raw = await tx.site.getReleaseManifest(live.releaseId);
          if (raw) {
            const parsedManifest = siteManifestSchema.safeParse(raw);
            if (parsedManifest.success) liveManifest = parsedManifest.data;
          }
        }
        let manifest: SiteManifest;
        let digest: string;
        if (parsed.data.action === "publish") {
          const candidate = await buildSiteCandidate(tx, {
            revisionIds: parsed.data.revisionIds ?? [],
            liveManifest,
          });
          if (!candidate.ok) {
            return {
              kind: "invalid" as const,
              message: candidate.failure.message,
            };
          }
          const scopeError = validateScheduledPagePublish(liveManifest, candidate.manifest, {
            scope: parsed.data.scope,
            ...(parsed.data.pageKey !== undefined ? { pageKey: parsed.data.pageKey } : {}),
            ...(parsed.data.locale !== undefined ? { locale: parsed.data.locale } : {}),
          });
          if (scopeError) return { kind: "invalid" as const, message: scopeError };
          manifest = candidate.manifest;
          digest = candidate.digest;
        } else {
          if (!liveManifest) {
            return {
              kind: "invalid" as const,
              message: "No live site release is available to schedule an unpublish or expiration.",
            };
          }
          const removal = buildSiteRemovalManifest(liveManifest, {
            scope: parsed.data.scope,
            ...(parsed.data.pageKey !== undefined ? { pageKey: parsed.data.pageKey } : {}),
            ...(parsed.data.locale !== undefined ? { locale: parsed.data.locale } : {}),
          });
          if (!removal.ok) {
            return { kind: "invalid" as const, message: removal.message };
          }
          manifest = removal.manifest;
          digest = removal.digest;
        }
        const readyOutcome = await tx.site.createReadyRelease({
          baseGeneration: parsed.data.baseGeneration,
          manifest: manifest as unknown as Record<string, unknown>,
          digest,
          effectiveAt: parsed.data.scheduledAt,
          routes: manifest.routes,
          dependencies: manifest.dependencies,
          at,
        });
        if (readyOutcome.status === "stale_generation") {
          return { kind: "stale" as const, currentGeneration: readyOutcome.currentGeneration };
        }
        const release = readyOutcome.release;
        const schedule = await tx.site.createSchedule({
          action: parsed.data.action,
          scope: parsed.data.scope,
          pageKey: parsed.data.scope === "page" ? (parsed.data.pageKey ?? null) : null,
          locale: parsed.data.scope === "page" ? (parsed.data.locale ?? null) : null,
          releaseId: release.id,
          baseGeneration: parsed.data.baseGeneration,
          baseReleaseId: live.releaseId,
          scheduledAt: parsed.data.scheduledAt,
          at,
        });
        const job = await tx.jobs.enqueue({
          kind: "site.schedule",
          dedupeKey: `site.schedule:${schedule.id}`,
          dueAt: parsed.data.scheduledAt,
          payload: { scheduleId: schedule.id },
          trace: traceId,
          now: at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.scheduled",
          targetKey: `site_schedule:${schedule.id}`,
          outcome: "success",
          change: {
            scheduleId: schedule.id,
            action: schedule.action,
            scope: schedule.scope,
            pageKey: schedule.pageKey,
            locale: schedule.locale,
            releaseId: release.id,
            baseGeneration: schedule.baseGeneration,
            scheduledAt: schedule.scheduledAt,
            jobId: job.job.id,
            pageCount: manifest.pages.length,
            routeCount: manifest.routes.length,
          },
          trace: traceId,
          at,
        });
        await tx.outbox.append({
          aggregateType: "site_schedule",
          aggregateId: schedule.id,
          streamSequence: 1,
          eventType: "site.scheduled",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: {
            scheduleId: schedule.id,
            action: schedule.action,
            scope: schedule.scope,
            releaseId: release.id,
            baseGeneration: schedule.baseGeneration,
            scheduledAt: schedule.scheduledAt,
          },
          availableAt: at,
        });
        return { kind: "ok" as const, schedule };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "stale") {
        const { traceId: errorTrace, body } = errorBody(
          "STALE_GENERATION",
          `Site generation is ${result.currentGeneration}; refresh baseGeneration before scheduling.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          result.message.slice(0, 500),
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        siteScheduleResponseSchema.parse({ schedule: siteScheduleBody(result.schedule) }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/site/schedules/:id/cancel", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const scheduleId = c.req.param("id");
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.site.getSchedule(scheduleId);
        if (!existing) return { kind: "missing" as const };
        if (existing.state !== "scheduled") {
          return { kind: "not_cancellable" as const, state: existing.state };
        }
        const cancelled = await tx.site.cancelSchedule({ id: scheduleId, at });
        if (!cancelled || cancelled.state !== "cancelled") {
          return { kind: "not_cancellable" as const, state: cancelled?.state ?? existing.state };
        }
        if (cancelled.releaseId) {
          await tx.site.markReleaseFailed({
            releaseId: cancelled.releaseId,
            failureCode: "schedule_cancelled",
            failureDetail: { scheduleId: cancelled.id, action: cancelled.action },
            at,
          });
        }
        const job = await tx.jobs.getByDedupeKey(`site.schedule:${cancelled.id}`);
        if (job && (job.state === "pending" || job.state === "leased" || job.state === "failed")) {
          await tx.jobs.cancel({ jobId: job.id, at });
        }
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.schedule_cancelled",
          targetKey: `site_schedule:${cancelled.id}`,
          outcome: "success",
          change: {
            scheduleId: cancelled.id,
            action: cancelled.action,
            scope: cancelled.scope,
            pageKey: cancelled.pageKey,
            locale: cancelled.locale,
            releaseId: cancelled.releaseId,
            jobId: job?.id ?? null,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, schedule: cancelled };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "SITE_SCHEDULE_NOT_FOUND",
          "That site schedule does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "not_cancellable") {
        const { traceId: errorTrace, body } = errorBody(
          "SITE_SCHEDULE_NOT_CANCELLABLE",
          `Site schedule is ${result.state} and cannot be cancelled.`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        siteScheduleResponseSchema.parse({ schedule: siteScheduleBody(result.schedule) }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/site/errors", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.site.listErrors();
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        siteErrorListResponseSchema.parse({
          errors: result.map((entry) => ({
            status: entry.status,
            title: entry.title,
            message: entry.message,
            layoutKey: entry.layoutKey,
            createdAt: entry.createdAt,
            updatedAt: entry.updatedAt,
            revision: entry.revision,
          })),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/site/errors/:status", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const statusParam = c.req.param("status");
    if (!/^(401|403|404|500)$/.test(statusParam)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "status must be one of 401, 403, 404 or 500.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const status = Number(statusParam) as 401 | 403 | 404 | 500;
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = siteErrorUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide a custom error title, message and optional layoutKey.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (
      parsed.data.layoutKey !== undefined &&
      resolveSiteLayoutChain(parsed.data.layoutKey) === null
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "layoutKey does not exist in the site layout registry.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.site.getError(status);
        const layoutKey = parsed.data.layoutKey ?? existing?.layoutKey ?? "default";
        if (resolveSiteLayoutChain(layoutKey) === null) {
          return { kind: "invalid" as const, message: "layoutKey does not resolve." };
        }
        const saved = await tx.site.upsertError({
          status,
          title: parsed.data.title,
          message: parsed.data.message,
          layoutKey,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.error.updated",
          targetKey: `site_error:${status}`,
          outcome: "success",
          change: {
            status,
            layoutKey: saved.layoutKey,
            titleLength: saved.title.length,
            messageLength: saved.message.length,
            revision: saved.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, saved };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody("INVALID_REQUEST", result.message, false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        siteErrorResponseSchema.parse({
          error: {
            status: result.saved.status,
            title: result.saved.title,
            message: result.saved.message,
            layoutKey: result.saved.layoutKey,
            createdAt: result.saved.createdAt,
            updatedAt: result.saved.updatedAt,
            revision: result.saved.revision,
          },
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/site/refresh", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = siteRefreshRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide one or more dependency source keys to refresh.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "site.publish",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const live = await tx.site.getLive();
        if (!live.releaseId) return { kind: "missing_release" as const };
        const release = await tx.site.getRelease(live.releaseId);
        if (!release || release.state !== "active") return { kind: "missing_release" as const };
        const rawManifest = await tx.site.getReleaseManifest(live.releaseId);
        const parsedManifest = rawManifest ? siteManifestSchema.safeParse(rawManifest) : null;
        if (!parsedManifest?.success) return { kind: "missing_release" as const };
        const manifest = parsedManifest.data;
        const requested = parsed.data.sources;
        const matchesSource = (sourceKey: string, requestedSource: string): boolean =>
          sourceKey === requestedSource ||
          sourceKey.startsWith(`${requestedSource}:`) ||
          sourceKey.startsWith(`${requestedSource}/`);
        const matched = manifest.dependencies.filter((dependency) =>
          requested.some((source) => matchesSource(dependency.sourceKey, source)),
        );
        if (matched.length === 0) {
          return { kind: "no_dependents" as const };
        }
        const sourceKeys = [...new Set(matched.map((dependency) => dependency.sourceKey))].sort();
        const consumerKeys = [...new Set(matched.map((dependency) => dependency.consumer))].sort();
        const affectedPages: Array<{
          pageKey: string;
          locale: string;
          path: string;
          subject: string;
        }> = [];
        const seenPages = new Set<string>();
        for (const consumer of consumerKeys) {
          if (!consumer.startsWith("page:")) continue;
          const rest = consumer.slice("page:".length);
          const separator = rest.indexOf(":");
          if (separator <= 0) continue;
          const pageKey = rest.slice(0, separator);
          const locale = rest.slice(separator + 1);
          const key = `${locale}:${pageKey}`;
          if (seenPages.has(key)) continue;
          const page = manifest.pages.find(
            (entry) => entry.pageKey === pageKey && entry.locale === locale,
          );
          if (!page) continue;
          seenPages.add(key);
          affectedPages.push({
            pageKey,
            locale,
            path: page.path,
            subject: pageKey,
          });
        }
        const searchJobIds: string[] = [];
        for (const [index, page] of affectedPages.entries()) {
          const enqueued = await tx.jobs.enqueue({
            kind: "search.update",
            dedupeKey: `search.update:public:${page.subject}:${page.locale}:site-refresh:${traceId}:${index}`,
            dueAt: at,
            payload: { audience: "public", subject: page.subject, locale: page.locale },
            trace: traceId,
            now: at,
          });
          searchJobIds.push(enqueued.job.id);
        }
        const scanId = newId();
        const seoJob = await tx.jobs.enqueue({
          kind: "seo.scan",
          dedupeKey: `seo.scan:${scanId}`,
          dueAt: at,
          payload: { releaseId: live.releaseId, scanId },
          trace: traceId,
          now: at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "site.refresh_requested",
          targetKey: `site_release:${live.releaseId}`,
          outcome: "success",
          change: {
            releaseId: live.releaseId,
            generation: live.generation,
            sourceKeys,
            matchedDependencies: matched.length,
            affectedPageCount: affectedPages.length,
            searchJobCount: searchJobIds.length,
            scanId,
            seoJobId: seoJob.job.id,
            reason: parsed.data.reason ?? "dependency",
          },
          trace: traceId,
          at,
        });
        const streamSequence = await tx.outbox.nextStreamSequence("site_release", live.releaseId);
        await tx.outbox.append({
          aggregateType: "site_release",
          aggregateId: live.releaseId,
          streamSequence,
          eventType: "site.refresh_requested",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: {
            releaseId: live.releaseId,
            generation: live.generation,
            scanId,
            sourceCount: sourceKeys.length,
            affectedPageCount: affectedPages.length,
          },
          availableAt: at,
        });
        return {
          kind: "ok" as const,
          response: {
            releaseId: live.releaseId,
            generation: live.generation,
            sourceKeys,
            dependents: matched.length,
            affectedPages,
            searchJobIds,
            seoScanId: scanId,
            seoJobId: seoJob.job.id,
          },
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to publish the site.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing_release") {
        const { traceId: errorTrace, body } = errorBody(
          "RELEASE_NOT_FOUND",
          "No active live site release is available for dependency refresh.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "no_dependents") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "No live manifest dependencies match the requested sources.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      return c.json(siteRefreshResponseSchema.parse(result.response), 202);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/site/error", async (c) => {
    c.header("Cache-Control", "no-store");
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const statusParam = c.req.query("status") ?? "404";
    if (!/^(401|403|404|500)$/.test(statusParam)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "status must be one of 401, 403, 404 or 500.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const status = Number(statusParam) as 401 | 403 | 404 | 500;
    try {
      const runtime = await deps.getRuntime();
      const stored = await runtime.database.transaction(async (tx) => tx.site.getError(status));
      const defaults: Record<401 | 403 | 404 | 500, { title: string; message: string }> = {
        401: { title: "Sign in required", message: "Sign in to continue." },
        403: { title: "Access denied", message: "You do not have access to this page." },
        404: {
          title: "Page not found",
          message: "That page is not available in the live site release.",
        },
        500: { title: "Something went wrong", message: "The request could not be completed." },
      };
      const title = stored?.title ?? defaults[status].title;
      const message = stored?.message ?? defaults[status].message;
      const layoutKey = stored?.layoutKey ?? "default";
      const layouts = resolveSiteLayoutChain(layoutKey) ?? ["default"];
      return c.json(
        publicSiteErrorResponseSchema.parse({
          status,
          title,
          message,
          layoutKey,
          layouts,
          configured: stored !== null,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/site/page", async (c) => {
    c.header("Cache-Control", "no-store");
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const pathParam = c.req.query("path");
    const normalizedPath = pathParam !== undefined ? normalizeSitePath(pathParam) : null;
    if (normalizedPath === null) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "path must be a valid normalized site path.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const suppliedPassword = c.req.header("x-site-password") ?? "";
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      const result = await runtime.database.transaction(async (tx) => {
        const policy = await tx.site.getPolicy();
        if (policy.maintenance) {
          return {
            kind: "maintenance" as const,
            message: policy.message,
            retryAt: policy.retryAt,
          };
        }
        const live = await tx.site.getLive();
        if (!live.releaseId) return { kind: "not_found" as const, customError: null };
        const release = await tx.site.getRelease(live.releaseId);
        if (!release || release.state !== "active") {
          return { kind: "not_found" as const, customError: null };
        }
        const rawManifest = await tx.site.getReleaseManifest(live.releaseId);
        if (!rawManifest) return { kind: "not_found" as const, customError: null };
        const parsedManifest = siteManifestSchema.safeParse(rawManifest);
        if (!parsedManifest.success) return { kind: "not_found" as const, customError: null };
        const manifest = parsedManifest.data;
        let localeTag = localeParam;
        if (localeTag === undefined) {
          const locales = await tx.localization.listLocales();
          const defaultLocale = locales.find((locale) => locale.isDefault) ?? locales[0] ?? null;
          if (!defaultLocale) return { kind: "not_found" as const, customError: null };
          localeTag = defaultLocale.tag;
        }
        const findPageMatch = (
          targetPath: string,
        ): { page: (typeof manifest.pages)[number]; params: Record<string, string> } | null => {
          const exact = manifest.pages.find(
            (entry) => entry.locale === localeTag && entry.path === targetPath,
          );
          if (exact) return { page: exact, params: {} };
          const dynamicPages = manifest.pages
            .filter((entry) => entry.locale === localeTag && isDynamicSitePath(entry.path))
            .map((entry) => ({ entry, params: matchSiteRoutePattern(entry.path, targetPath) }))
            .filter(
              (
                entry,
              ): entry is {
                entry: (typeof manifest.pages)[number];
                params: Record<string, string>;
              } => entry.params !== null,
            )
            .sort((a, b) => {
              const staticCount = (path: string) =>
                path.split("/").filter((segment) => segment.length > 0 && !segment.startsWith(":"))
                  .length;
              const delta = staticCount(b.entry.path) - staticCount(a.entry.path);
              return delta !== 0 ? delta : a.entry.path.localeCompare(b.entry.path);
            });
          const chosen = dynamicPages[0];
          return chosen ? { page: chosen.entry, params: chosen.params } : null;
        };
        const matched = findPageMatch(normalizedPath);
        if (matched) {
          const page = matched.page;
          if (page.access === "protected") {
            if (!session) return { kind: "unauthenticated" as const };
            const snapshot = await tx.policy.getSnapshot();
            const decision = evaluatePolicy(snapshot, {
              userId: session.user.id,
              ability: "site.publish",
              scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
            });
            if (!decision.allowed) return { kind: "forbidden" as const };
          }
          if (
            page.access === "password" &&
            (page.passwordHash === null ||
              suppliedPassword.length === 0 ||
              !verifySitePassword(suppliedPassword, page.passwordHash))
          ) {
            return { kind: "password_required" as const };
          }
          return {
            kind: "ok" as const,
            generation: live.generation,
            releaseId: live.releaseId,
            locale: localeTag,
            path: normalizedPath,
            routePattern: page.path,
            routeParams: matched.params,
            page,
            assets: manifest.assets,
            menus: manifest.menus.filter((menu) => menu.locale === localeTag),
          };
        }
        const findRedirectMatch = (
          targetPath: string,
        ): {
          route: (typeof manifest.routes)[number];
          params: Record<string, string>;
          target: string;
        } | null => {
          const exact = manifest.routes.find(
            (route) =>
              route.locale === localeTag && route.kind === "redirect" && route.path === targetPath,
          );
          if (exact) return { route: exact, params: {}, target: exact.targetKey };
          const dynamicRoutes = manifest.routes
            .filter(
              (route) =>
                route.locale === localeTag &&
                route.kind === "redirect" &&
                isDynamicSitePath(route.path),
            )
            .map((route) => ({ route, params: matchSiteRoutePattern(route.path, targetPath) }))
            .filter(
              (
                entry,
              ): entry is {
                route: (typeof manifest.routes)[number];
                params: Record<string, string>;
              } => entry.params !== null,
            )
            .sort((a, b) => {
              const staticCount = (path: string) =>
                path.split("/").filter((segment) => segment.length > 0 && !segment.startsWith(":"))
                  .length;
              const delta = staticCount(b.route.path) - staticCount(a.route.path);
              return delta !== 0 ? delta : a.route.path.localeCompare(b.route.path);
            });
          const chosen = dynamicRoutes[0];
          if (!chosen) return null;
          return {
            route: chosen.route,
            params: chosen.params,
            target: substituteSiteRouteParams(chosen.route.targetKey, chosen.params),
          };
        };
        const firstRedirect = findRedirectMatch(normalizedPath);
        if (firstRedirect) {
          let targetPath = firstRedirect.target;
          const visited = new Set<string>([`${localeTag}:${normalizedPath}`]);
          for (let step = 0; step < 32; step += 1) {
            const normalizedTarget = normalizeSitePath(targetPath);
            if (normalizedTarget === null) break;
            targetPath = normalizedTarget;
            if (findPageMatch(targetPath)) {
              return {
                kind: "redirect" as const,
                locale: localeTag,
                from: normalizedPath,
                targetPath,
              };
            }
            const next = findRedirectMatch(targetPath);
            if (!next) {
              return {
                kind: "redirect" as const,
                locale: localeTag,
                from: normalizedPath,
                targetPath,
              };
            }
            const visitKey = `${localeTag}:${targetPath}`;
            if (visited.has(visitKey)) break;
            visited.add(visitKey);
            targetPath = next.target;
          }
        }
        const customError = await tx.site.getError(404);
        return { kind: "not_found" as const, customError };
      });
      if (result.kind === "maintenance") {
        const now = runtime.clock.nowMs();
        if (result.retryAt !== null && result.retryAt > now) {
          c.header("Retry-After", String(Math.max(1, Math.ceil((result.retryAt - now) / 1000))));
        }
        c.header(TRACE_HEADER, requestTraceId(c));
        return c.json(
          siteMaintenanceNoticeSchema.parse({
            status: "maintenance",
            message: result.message.length > 0 ? result.message : "The site is under maintenance.",
            retryAt: result.retryAt,
          }),
          503,
        );
      }
      if (result.kind === "unauthenticated") {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (result.kind === "password_required") {
        const { traceId, body } = errorBody(
          "SITE_PAGE_PASSWORD_REQUIRED",
          "A password is required for this page.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        c.header("WWW-Authenticate", "SitePassword");
        return c.json(body, 401);
      }
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to this protected page.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "redirect") {
        c.header("Location", result.targetPath);
        c.header(TRACE_HEADER, requestTraceId(c));
        return c.json(
          sitePublicRedirectResponseSchema.parse({
            redirect: {
              locale: result.locale,
              from: result.from,
              targetPath: result.targetPath,
              canonical: true,
            },
          }),
          308,
        );
      }
      if (result.kind === "not_found") {
        if (result.customError) {
          c.header("x-site-error", "custom");
          c.header("x-site-error-layout", result.customError.layoutKey);
        }
        const message = result.customError
          ? `${result.customError.title}: ${result.customError.message}`.slice(0, 500)
          : "That page is not available in the live site release.";
        const { traceId, body } = errorBody("SITE_PAGE_NOT_FOUND", message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        sitePublicPageResponseSchema.parse({
          generation: result.generation,
          releaseId: result.releaseId,
          locale: result.locale,
          path: result.path,
          routePattern: result.routePattern,
          routeParams: result.routeParams,
          pageKey: result.page.pageKey,
          access: result.page.access,
          layoutKey: result.page.layoutKey,
          layouts: result.page.layouts,
          tree: result.page.tree,
          assets: result.assets,
          menus: result.menus,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/business", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const result = await runtime.database.transaction(async (tx) => {
        const business = await tx.business.getBusiness();
        const locations = await tx.business.listLocations();
        const active = locations.filter((location) => location.active);
        const departmentsByLocation = new Map<string, readonly DepartmentRecord[]>();
        for (const location of active) {
          departmentsByLocation.set(location.id, await tx.business.listDepartments(location.id));
        }
        return { business, locations: active, departmentsByLocation };
      });
      return c.json(
        publicBusinessResponseSchema.parse({
          business: result.business
            ? {
                name: result.business.name,
                locale: result.business.locale,
                currency: result.business.currency,
                contact: result.business.contact,
              }
            : null,
          locations: result.locations.map((location) => ({
            ...publicLocationBody(location, result.business?.contact),
            departments: (result.departmentsByLocation.get(location.id) ?? []).map(
              (department) => ({
                id: department.id,
                name: department.name,
                effectiveContact: resolveContact(
                  contactChannels(result.business?.contact),
                  contactChannels(location.contact),
                  contactChannels(department.contact),
                ),
              }),
            ),
          })),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/locations/:id/hours", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const daysParam = c.req.query("days");
    let days = 7;
    if (daysParam !== undefined) {
      if (!/^[1-9]\d{0,2}$/.test(daysParam) || Number(daysParam) > 31) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "days must be between 1 and 31.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      days = Number(daysParam);
    }
    const fromParam = c.req.query("from");
    if (fromParam !== undefined && !parseCalendarDate(fromParam)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "from must be a valid YYYY-MM-DD date.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const id = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const config = await tx.business.getHoursConfig(id);
        if (!config) return null;
        const now = runtime.clock.nowMs();
        const from = fromParam ?? projectLocalDate(now, config.zone);
        const configured =
          config.version > 0 ||
          config.week.some((day) => day.intervals.length > 0) ||
          config.exceptions.length > 0;
        const business = await tx.business.getBusiness();
        return {
          config,
          businessContact: business?.contact ?? null,
          configured,
          days: projectHoursRange({
            from,
            days,
            week: config.week,
            exceptions: config.exceptions,
          }),
        };
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "LOCATION_NOT_FOUND",
          "That location does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        publicLocationHoursResponseSchema.parse({
          location: publicLocationBody(result.config.location, result.businessContact),
          version: result.config.version,
          zone: result.config.zone,
          configured: result.configured,
          days: result.days,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/public/locations/:id/preview", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const dateParam = c.req.query("date");
    const timeParam = c.req.query("time");
    if (dateParam !== undefined && !parseCalendarDate(dateParam)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "date must be a valid YYYY-MM-DD date.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (timeParam !== undefined && parseHoursTime(timeParam) === null) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "time must be a valid HH:MM time.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const id = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        const config = await tx.business.getHoursConfig(id);
        if (!config) return null;
        const configured =
          config.version > 0 ||
          config.week.some((day) => day.intervals.length > 0) ||
          config.exceptions.length > 0;
        const preview = previewBusinessHours({
          ...(dateParam !== undefined ? { date: dateParam } : {}),
          ...(timeParam !== undefined ? { time: timeParam } : {}),
          nowMs: runtime.clock.nowMs(),
          zone: config.zone,
          week: config.week,
          exceptions: config.exceptions,
          configured,
        });
        return { config, preview };
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "LOCATION_NOT_FOUND",
          "That location does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        publicHoursPreviewResponseSchema.parse({
          locationId: id,
          date: result.preview.date,
          time: result.preview.time,
          zone: result.config.zone,
          status: result.preview.status,
          reason: result.preview.reason,
          intervals: result.preview.intervals,
          exceptionApplied: result.preview.exceptionApplied,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/developer/operations", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await resolveDeveloperAccess(runtime, c.req.raw.headers);
      if (access.kind === "unauthenticated") {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (access.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "The client lacks the developer.inspect scope.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const result = await runtime.database.transaction(async (tx) => {
        let allowed: (grant: { kind: "ability" | "apiScope"; key: string }) => boolean;
        if (access.kind === "session") {
          const snapshot = await tx.policy.getSnapshot();
          const decision = evaluatePolicy(snapshot, {
            userId: access.userId,
            ability: "developer.inspect",
            scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
          });
          if (!decision.allowed) return { kind: "forbidden" as const };
          allowed = (grant) => {
            if (grant.kind === "ability") {
              return evaluatePolicy(snapshot, {
                userId: access.userId,
                ability: grant.key,
                scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
              }).allowed;
            }
            return evaluatePolicy(snapshot, {
              userId: access.userId,
              ability: "integrations.manage",
              scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
            }).allowed;
          };
        } else {
          allowed = (grant) => access.client.scopes.includes(grant.key);
        }
        const operations = developerOperationsFor(allowed);
        return { kind: "ok" as const, operations };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect developer operations.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(developerOperationsResponse(result.operations), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/developer/operations/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await resolveDeveloperAccess(runtime, c.req.raw.headers);
      if (access.kind === "unauthenticated") {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (access.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "The client lacks the developer.inspect scope.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const operationId = c.req.param("id");
      const result = await runtime.database.transaction(async (tx) => {
        let allowed: (grant: { kind: "ability" | "apiScope"; key: string }) => boolean;
        if (access.kind === "session") {
          const snapshot = await tx.policy.getSnapshot();
          const decision = evaluatePolicy(snapshot, {
            userId: access.userId,
            ability: "developer.inspect",
            scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
          });
          if (!decision.allowed) return { kind: "forbidden" as const };
          allowed = (grant) => {
            if (grant.kind === "ability") {
              return evaluatePolicy(snapshot, {
                userId: access.userId,
                ability: grant.key,
                scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
              }).allowed;
            }
            return evaluatePolicy(snapshot, {
              userId: access.userId,
              ability: "integrations.manage",
              scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
            }).allowed;
          };
        } else {
          allowed = (grant) => access.client.scopes.includes(grant.key);
        }
        const all = developerOperationsFor(() => true);
        if (!all.some((operation) => operation.id === operationId)) {
          return { kind: "not_found" as const };
        }
        const operations = developerOperationsFor(allowed).filter(
          (operation) => operation.id === operationId,
        );
        if (operations.length === 0) return { kind: "not_allowed" as const };
        return { kind: "ok" as const, operations };
      });
      if (result.kind === "not_found") {
        const { traceId, body } = errorBody("NOT_FOUND", "That operation does not exist.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      if (result.kind === "forbidden" || result.kind === "not_allowed") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "That operation is not available for the current grants.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(developerOperationsResponse(result.operations), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/developer/clients", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "developer.inspect",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.developer.listClients();
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect developer clients.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(
        developerClientListResponseSchema.parse({
          clients: result.map((client) => developerClientBody(client)),
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/developer/clients", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = developerClientCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check client name and scopes.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (!developerClientScopesAreUnique(parsed.data.scopes)) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Client scopes must be unique.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const mutation = requireDeveloperMutationHeaders(c, DEVELOPER_INTENTS.clientCreate);
    if (!mutation.ok) {
      c.header(TRACE_HEADER, mutation.traceId);
      return c.json(mutation.body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const actorKey = `user:${session.user.id}`;
      const secret = `sbp_dev_${createHmac("sha256", runtime.config.betterAuthSecret)
        .update(`${DEVELOPER_INTENTS.clientCreate}:${actorKey}:${mutation.key}`)
        .digest("base64url")
        .slice(0, 32)}`;
      const bodyHash = requestHash({
        name: parsed.data.name,
        scopes: parsed.data.scopes,
      });
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "developer.inspect",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.developer.getIdempotency(mutation.key);
        if (existing) {
          if (
            existing.action !== DEVELOPER_INTENTS.clientCreate ||
            existing.actorKey !== actorKey ||
            existing.requestHash !== bodyHash
          ) {
            return { kind: "conflict" as const };
          }
          const clientId =
            typeof existing.response.clientId === "string" ? existing.response.clientId : "";
          const client = clientId ? await tx.developer.getClient(clientId) : null;
          if (!client) return { kind: "missing" as const };
          return {
            kind: "ok" as const,
            status: existing.statusCode,
            response: developerClientResponseSchema.parse({
              client: developerClientBody(client),
              secret,
            }),
          };
        }
        const nameConflict = await tx.developer.getClientByName(parsed.data.name);
        if (nameConflict) return { kind: "name_conflict" as const };
        const created = await tx.developer.createClient({
          name: parsed.data.name,
          scopes: parsed.data.scopes,
          secretRef: `devref_${newId()}`,
          secretHash: hashDeveloperSecret(secret),
          at,
        });
        await tx.audit.append({
          actorKey,
          action: "developer.client_created",
          targetKey: `developer_client:${created.id}`,
          outcome: "success",
          change: {
            clientId: created.id,
            name: created.name,
            scopes: [...created.scopes],
            revision: created.revision,
          },
          trace: traceId,
          at,
        });
        await tx.developer.saveIdempotency({
          key: mutation.key,
          action: DEVELOPER_INTENTS.clientCreate,
          actorKey,
          requestHash: bodyHash,
          statusCode: 201,
          response: { clientId: created.id },
          at,
        });
        return {
          kind: "ok" as const,
          status: 201,
          response: developerClientResponseSchema.parse({
            client: developerClientBody(created),
            secret,
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect developer clients.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "IDEMPOTENCY_CONFLICT",
          "That Idempotency-Key was already used for another request.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "name_conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "DEVELOPER_CLIENT_NAME_CONFLICT",
          "A developer client with that name already exists.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "DEVELOPER_CLIENT_NOT_FOUND",
          "That developer client does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(result.response, result.status === 201 ? 201 : 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/developer/clients/:id/revoke", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const mutation = requireDeveloperMutationHeaders(c, DEVELOPER_INTENTS.clientRevoke);
    if (!mutation.ok) {
      c.header(TRACE_HEADER, mutation.traceId);
      return c.json(mutation.body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const clientId = c.req.param("id");
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const actorKey = `user:${session.user.id}`;
      const bodyHash = requestHash({ clientId });
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "developer.inspect",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.developer.getIdempotency(mutation.key);
        if (existing) {
          if (
            existing.action !== DEVELOPER_INTENTS.clientRevoke ||
            existing.actorKey !== actorKey ||
            existing.requestHash !== bodyHash
          ) {
            return { kind: "conflict" as const };
          }
          const storedId =
            typeof existing.response.clientId === "string" ? existing.response.clientId : "";
          const client = storedId ? await tx.developer.getClient(storedId) : null;
          if (!client) return { kind: "missing" as const };
          return {
            kind: "ok" as const,
            status: existing.statusCode,
            response: developerClientSummaryResponseSchema.parse({
              client: developerClientBody(client),
            }),
          };
        }
        const before = await tx.developer.getClient(clientId);
        if (!before) return { kind: "missing" as const };
        const updated = await tx.developer.revokeClient({ id: clientId, at });
        if (!updated) return { kind: "missing" as const };
        if (before.revokedAt === null && updated.revokedAt !== null) {
          await tx.audit.append({
            actorKey,
            action: "developer.client_revoked",
            targetKey: `developer_client:${updated.id}`,
            outcome: "success",
            change: {
              clientId: updated.id,
              name: updated.name,
              revokedAt: updated.revokedAt,
              revision: updated.revision,
            },
            trace: traceId,
            at,
          });
        }
        await tx.developer.saveIdempotency({
          key: mutation.key,
          action: DEVELOPER_INTENTS.clientRevoke,
          actorKey,
          requestHash: bodyHash,
          statusCode: 200,
          response: { clientId: updated.id },
          at,
        });
        return {
          kind: "ok" as const,
          status: 200,
          response: developerClientSummaryResponseSchema.parse({
            client: developerClientBody(updated),
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect developer clients.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "IDEMPOTENCY_CONFLICT",
          "That Idempotency-Key was already used for another request.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "DEVELOPER_CLIENT_NOT_FOUND",
          "That developer client does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(result.response, result.status === 201 ? 201 : 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/developer/extensions/preview", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = extensionPreviewRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check the extension manifest and trust value.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await resolveDeveloperAccess(runtime, c.req.raw.headers);
      if (access.kind === "unauthenticated") {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (access.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "The client lacks the developer.inspect scope.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const result = await runtime.database.transaction(async (tx) => {
        if (access.kind === "session") {
          const snapshot = await tx.policy.getSnapshot();
          const decision = evaluatePolicy(snapshot, {
            userId: access.userId,
            ability: "developer.inspect",
            scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
          });
          if (!decision.allowed) return { kind: "forbidden" as const };
        }
        const current = await tx.developer.getExtension(parsed.data.manifest.key);
        const pending = await tx.jobs.list({ state: "pending", limit: 200 });
        return {
          kind: "ok" as const,
          preview: evaluateExtensionCandidate({
            manifest: parsed.data.manifest,
            trust: parsed.data.trust,
            currentVersion: current?.version ?? null,
            pendingJobs: pending.length,
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect extensions.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(result.preview, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/developer/extensions", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await resolveDeveloperAccess(runtime, c.req.raw.headers);
      if (access.kind === "unauthenticated") {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (access.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "The client lacks the developer.inspect scope.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const result = await runtime.database.transaction(async (tx) => {
        if (access.kind === "session") {
          const snapshot = await tx.policy.getSnapshot();
          const decision = evaluatePolicy(snapshot, {
            userId: access.userId,
            ability: "developer.inspect",
            scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
          });
          if (!decision.allowed) return null;
        }
        return tx.developer.listExtensions();
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect extensions.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(extensionListToResponse(result), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/developer/extensions/install", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = extensionCandidateSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check the extension manifest and trust value.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const mutation = requireDeveloperMutationHeaders(c, DEVELOPER_INTENTS.extensionInstall);
    if (!mutation.ok) {
      c.header(TRACE_HEADER, mutation.traceId);
      return c.json(mutation.body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await resolveDeveloperAccess(runtime, c.req.raw.headers);
      if (access.kind === "unauthenticated") {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (access.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "The client lacks the developer.inspect scope.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const actorKey =
        access.kind === "session"
          ? `user:${access.userId}`
          : `developer_client:${access.client.id}`;
      const bodyHash = requestHash({
        manifest: parsed.data.manifest,
        trust: parsed.data.trust,
      });
      const result = await runtime.database.transaction(async (tx) => {
        if (access.kind === "session") {
          const snapshot = await tx.policy.getSnapshot();
          const decision = evaluatePolicy(snapshot, {
            userId: access.userId,
            ability: "developer.inspect",
            scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
          });
          if (!decision.allowed) return { kind: "forbidden" as const };
        }
        const existing = await tx.developer.getIdempotency(mutation.key);
        if (existing) {
          if (
            existing.action !== DEVELOPER_INTENTS.extensionInstall ||
            existing.actorKey !== actorKey ||
            existing.requestHash !== bodyHash
          ) {
            return { kind: "conflict" as const };
          }
          const stored = extensionResponseSchema.safeParse(existing.response);
          if (!stored.success) return { kind: "invalid" as const };
          return { kind: "ok" as const, status: existing.statusCode, response: stored.data };
        }
        const current = await tx.developer.getExtension(parsed.data.manifest.key);
        const pending = await tx.jobs.list({ state: "pending", limit: 200 });
        const preview = evaluateExtensionCandidate({
          manifest: parsed.data.manifest,
          trust: parsed.data.trust,
          currentVersion: current?.version ?? null,
          pendingJobs: pending.length,
        });
        if (!preview.compatible) {
          return { kind: "incompatible" as const, issues: preview.issues };
        }
        const saved = await tx.developer.upsertExtension({
          key: parsed.data.manifest.key,
          version: parsed.data.manifest.version,
          manifest: parsed.data.manifest as unknown as Record<string, unknown>,
          trust: parsed.data.trust,
          state: "installed",
          at,
        });
        await tx.audit.append({
          actorKey:
            access.kind === "session"
              ? `user:${access.userId}`
              : `developer_client:${access.client.id}`,
          action: "extension.installed",
          targetKey: `extension:${saved.key}`,
          outcome: "success",
          change: {
            extensionKey: saved.key,
            version: saved.version,
            trust: saved.trust,
            previousVersion: preview.changes.currentVersion,
            scopeCount: parsed.data.manifest.scopes.length,
            routeCount: preview.changes.routeCount,
            jobCount: preview.changes.jobCount,
            declarative: preview.changes.declarative,
            revision: saved.revision,
          },
          trace: traceId,
          at,
        });
        const event = await tx.outbox.append({
          aggregateType: "extension",
          aggregateId: saved.key,
          streamSequence: saved.revision,
          eventType: "extension.installed",
          eventVersion: 1,
          occurredAt: at,
          trace: traceId,
          payload: {
            extensionKey: saved.key,
            version: saved.version,
            trust: saved.trust,
            previousVersion: preview.changes.currentVersion,
            declarative: preview.changes.declarative,
          },
          availableAt: at,
        });
        await tx.developer.recordTraceRef({
          trace: traceId,
          eventId: event.id,
          deliveryKey: `extension:${saved.key}`,
          at,
        });
        const response = extensionToResponse(saved);
        await tx.developer.saveIdempotency({
          key: mutation.key,
          action: DEVELOPER_INTENTS.extensionInstall,
          actorKey,
          requestHash: bodyHash,
          statusCode: 201,
          response: response as unknown as Record<string, unknown>,
          at,
        });
        return { kind: "ok" as const, status: 201, response };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to install extensions.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "IDEMPOTENCY_CONFLICT",
          "That Idempotency-Key was already used for another request.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody(
          "INTERNAL_ERROR",
          "The request could not be completed.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 500);
      }
      if (result.kind === "incompatible") {
        const detail = result.issues
          .map((issue) => `${issue.field ? `${issue.field}: ` : ""}${issue.message}`)
          .join("; ")
          .slice(0, 420);
        const { traceId: errorTrace, body } = errorBody(
          "EXTENSION_INCOMPATIBLE",
          `Extension manifest is incompatible: ${detail}`,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(result.response, result.status === 201 ? 201 : 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/developer/traces/:trace", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const access = await resolveDeveloperAccess(runtime, c.req.raw.headers);
      if (access.kind === "unauthenticated") {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (access.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "The client lacks the developer.inspect scope.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      const trace = c.req.param("trace");
      const result = await runtime.database.transaction(async (tx) => {
        if (access.kind === "session") {
          const snapshot = await tx.policy.getSnapshot();
          const decision = evaluatePolicy(snapshot, {
            userId: access.userId,
            ability: "developer.inspect",
            scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
          });
          if (!decision.allowed) return { kind: "forbidden" as const };
        }
        const spans = await tx.telemetry.listByTrace(trace, 100);
        const audits = (await tx.audit.query({ trace, limit: 100 })).items;
        const events = await tx.outbox.listByTrace(trace, 100);
        const refs = await tx.developer.listTraceRefs(trace);
        if (spans.length === 0 && audits.length === 0 && events.length === 0 && refs.length === 0) {
          return { kind: "missing" as const };
        }
        const operations = [
          ...spans.map((span) => {
            let method: string | null = null;
            let path: string | null = null;
            if (span.kind === "request") {
              const separator = span.name.indexOf(" ");
              if (separator > 0) {
                method = span.name.slice(0, separator);
                path = span.name.slice(separator + 1);
              } else {
                path = span.name;
              }
            }
            const statusCode =
              typeof span.attributes.statusCode === "number" ? span.attributes.statusCode : null;
            return {
              id: `span:${span.id}`,
              kind: span.kind,
              name: span.name,
              method,
              path,
              action: null,
              outcome: span.outcome,
              statusCode,
              durationMs: span.durationMs,
              at: span.startedAt,
              correlationId: span.trace,
              change: null,
            };
          }),
          ...audits.map((audit) => ({
            id: `audit:${audit.id}`,
            kind: "audit" as const,
            name: audit.action,
            method: null,
            path: null,
            action: audit.action,
            outcome: audit.outcome,
            statusCode: null,
            durationMs: null,
            at: audit.at,
            correlationId: trace,
            change: redactTraceRecord(audit.change),
          })),
        ].sort((a, b) => (a.at === b.at ? a.id.localeCompare(b.id) : a.at - b.at));
        const traceEvents = events.map((event) => ({
          id: event.id,
          eventType: event.eventType,
          aggregateType: event.aggregateType,
          aggregateId: event.aggregateId,
          eventVersion: event.eventVersion,
          streamSequence: event.streamSequence,
          occurredAt: event.occurredAt,
          trace: event.trace,
          payload: redactTraceRecord(event.payload),
        }));
        const seenDeliveries = new Set<string>();
        const deliveries: Array<Record<string, unknown>> = [];
        for (const ref of refs) {
          if (ref.deliveryKey.startsWith("extension:") || seenDeliveries.has(ref.deliveryKey)) {
            continue;
          }
          const separator = ref.deliveryKey.indexOf(":");
          if (separator <= 0) continue;
          const connectionId = ref.deliveryKey.slice(0, separator);
          const eventId = ref.deliveryKey.slice(separator + 1);
          const disposition = await outboundDeliveryDisposition(tx, connectionId, eventId);
          if (!disposition) continue;
          seenDeliveries.add(ref.deliveryKey);
          deliveries.push({
            eventId,
            connectionId,
            deliveryKey: ref.deliveryKey,
            disposition: disposition.disposition,
            jobState: disposition.jobState,
            attempts: disposition.attempts,
          });
        }
        return {
          kind: "ok" as const,
          response: developerTraceResponseSchema.parse({
            trace,
            operations,
            events: traceEvents,
            deliveries,
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to inspect traces.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "TRACE_NOT_FOUND",
          "No operations, events or deliveries were recorded for that trace.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(result.response, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/contacts/intake", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmIntakeRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check contact display, channels and enquiry source.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const outcome = await processCrmIntake(tx, {
          request: parsed.data,
          at,
          traceId,
          actorKey: `user:${session.user.id}`,
        });
        if (!outcome.ok) return { kind: "invalid" as const, message: outcome.message };
        await recalculateLeadScoresForContact(tx, outcome.contact.id, at);
        return {
          kind: "ok" as const,
          outcome: {
            ...outcome,
            leads: await tx.crm.listLeadsForContact(outcome.contact.id),
          },
        };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody("INVALID_REQUEST", result.message, false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      const outcome = result.outcome;
      const response = crmIntakeResponseSchema.parse({
        resolution: outcome.resolution,
        replayed: outcome.replayed,
        contact: outcome.contact,
        channels: outcome.channels,
        activity: outcome.activity,
        leads: outcome.leads,
        reviewId: outcome.reviewId,
        candidateCount: outcome.candidateCount,
      });
      c.header(TRACE_HEADER, traceId);
      const status = outcome.replayed || outcome.resolution === "verified" ? 200 : 201;
      return c.json(response, status);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/public/enquiries", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmPublicEnquiryRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check contact name, email or phone and enquiry source.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const request: CrmIntakeRequest = {
        ...(parsed.data.display !== undefined ? { display: parsed.data.display } : {}),
        ...(parsed.data.channels !== undefined
          ? {
              channels: parsed.data.channels.map((channel) => ({
                kind: channel.kind,
                value: channel.value,
                verified: false,
              })),
            }
          : {}),
        source: parsed.data.source ?? "public_enquiry",
        activity: {
          sourceKey: parsed.data.activity.sourceKey,
          at,
          ...(parsed.data.activity.kind !== undefined ? { kind: parsed.data.activity.kind } : {}),
          ...(parsed.data.activity.summary !== undefined
            ? { summary: parsed.data.activity.summary }
            : {}),
        },
      };
      const outcome = await runtime.database.transaction(async (tx) => {
        const result = await processCrmIntake(tx, {
          request,
          at,
          traceId,
          actorKey: "public:web",
        });
        if (!result.ok) return { kind: "invalid" as const };
        await recalculateLeadScoresForContact(tx, result.contact.id, at);
        return { kind: "ok" as const, outcome: result };
      });
      if (outcome.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Check contact name, email or phone and enquiry source.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      const result = outcome.outcome;
      const response = crmPublicEnquiryResponseSchema.parse({
        status: result.resolution === "candidate" ? "candidate" : "recorded",
        replayed: result.replayed,
        reviewQueued: result.reviewId !== null && !result.replayed,
      });
      c.header(TRACE_HEADER, traceId);
      return c.json(response, result.replayed ? 200 : 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/contacts", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const query = c.req.query("q")?.trim();
    if (query !== undefined && query.length > 100) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Search text must be at most 100 characters.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const access = resolveCrmAccess(snapshot, session.user.id);
        if (!access.hasAny) return null;
        const rawContacts = query
          ? await tx.crm.searchContacts(query)
          : (await tx.crm.listContacts()).filter((contact) => contact.state !== "merged");
        const contacts = rawContacts.filter((contact) => access.canAccessContact(contact));
        const items = [];
        for (const contact of contacts) {
          items.push({ contact, channels: await tx.crm.listChannels(contact.id) });
        }
        return items;
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(crmContactListResponseSchema.parse({ contacts: result }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/contacts/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const access = resolveCrmAccess(snapshot, session.user.id);
        if (!access.hasAny) return { kind: "forbidden" as const };
        const contact = await resolveCanonicalContact(tx, c.req.param("id"));
        if (!contact) return { kind: "missing" as const };
        if (!access.canAccessContact(contact)) return { kind: "forbidden" as const };
        const channels = await tx.crm.listChannels(contact.id);
        const leads = await tx.crm.listLeadsForContact(contact.id);
        const activities = await tx.crm.listActivitiesForContact(contact.id);
        const allNotes = await tx.crm.listNotesForContact(contact.id);
        const notes = allNotes.filter(
          (note) => note.visibility === "team" || note.authorUserId === session.user.id,
        );
        return {
          kind: "ok" as const,
          response: crmContactDetailResponseSchema.parse({
            contact,
            channels,
            leads,
            activities,
            notes,
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "CRM_CONTACT_NOT_FOUND",
          "That contact does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(result.response, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/contacts/:id/notes", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmNoteCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check note visibility and text.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const access = resolveCrmAccess(snapshot, session.user.id);
        if (!access.hasAny) return { kind: "forbidden" as const };
        const contact = await resolveCanonicalContact(tx, c.req.param("id"));
        if (!contact) return { kind: "missing" as const };
        if (!access.canAccessContact(contact)) return { kind: "forbidden" as const };
        const note = await tx.crm.createNote({
          contactId: contact.id,
          authorUserId: session.user.id,
          visibility: parsed.data.visibility,
          body: parsed.data.body,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.note_created",
          targetKey: `crm_contact:${contact.id}`,
          outcome: "success",
          change: {
            noteId: note.id,
            contactId: contact.id,
            visibility: note.visibility,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, note };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_CONTACT_NOT_FOUND",
          "That contact does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmNoteResponseSchema.parse({ note: result.note }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/contacts/:id/merge", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmMergeRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check source contact, source version and merge choices.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { status: "forbidden" as const };
        const outcome = await mergeCrmContacts(tx, {
          canonicalId: c.req.param("id"),
          sourceId: parsed.data.sourceId,
          sourceVersion: parsed.data.sourceVersion,
          choices: parsed.data.choices,
          at,
          traceId,
          actorKey: `user:${session.user.id}`,
        });
        if (outcome.status !== "ok") return outcome;
        return {
          status: "ok" as const,
          response: crmMergeResponseSchema.parse({
            mergeId: outcome.mergeId,
            canonicalId: outcome.canonical.id,
            sourceId: outcome.source.id,
            canonical: outcome.canonical,
            source: outcome.source,
            moved: outcome.moved,
            consentAdjusted: outcome.consentAdjusted,
            mapping: outcome.mapping,
          }),
        };
      });
      if (result.status === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.status === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_CONTACT_NOT_FOUND",
          "One of those contacts does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.status === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_MERGE_CONFLICT",
          result.message,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(result.response, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/contacts/merges/:mergeId/reverse", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { status: "forbidden" as const };
        const outcome = await reverseCrmMerge(tx, {
          mergeId: c.req.param("mergeId"),
          at,
          traceId,
          actorKey: `user:${session.user.id}`,
        });
        if (outcome.status !== "ok") return outcome;
        return {
          status: "ok" as const,
          response: crmMergeReverseResponseSchema.parse({
            mergeId: outcome.mergeId,
            canonical: outcome.canonical,
            source: outcome.source,
            restored: outcome.restored,
          }),
        };
      });
      if (result.status === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.status === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_MERGE_NOT_FOUND",
          "That merge does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.status === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_MERGE_CONFLICT",
          result.message,
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(result.response, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/crm/reviews", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const statusQuery = c.req.query("status");
    if (
      statusQuery !== undefined &&
      statusQuery !== "open" &&
      statusQuery !== "resolved" &&
      statusQuery !== "dismissed"
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Review status must be open, resolved or dismissed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.crm.listReviews(statusQuery);
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(crmReviewListResponseSchema.parse({ reviews: result }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/crm/reviews/:id/resolve", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmReviewResolveRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check whether the review is resolved or dismissed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { status: "forbidden" as const };
        const review = await tx.crm.getReview(c.req.param("id"));
        if (!review) return { status: "missing" as const };
        if (review.status !== "open") {
          if (review.status === parsed.data.status) {
            return { status: "ok" as const, review };
          }
          return { status: "conflict" as const };
        }
        const resolved = await tx.crm.resolveReview({
          id: review.id,
          status: parsed.data.status,
          at,
        });
        if (!resolved) return { status: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.review_resolved",
          targetKey: `crm_review:${review.id}`,
          outcome: "success",
          change: {
            reviewId: review.id,
            kind: review.kind,
            status: resolved.status,
            candidateCount: review.candidateContactIds.length,
          },
          trace: traceId,
          at,
        });
        return { status: "ok" as const, review: resolved };
      });
      if (result.status === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.status === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_REVIEW_NOT_FOUND",
          "That review does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.status === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_REVIEW_CONFLICT",
          "That review was already closed with another outcome.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmReviewResponseSchema.parse({ review: result.review }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/crm/pipeline", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const access = resolveCrmAccess(snapshot, session.user.id);
        if (!access.hasAny) return null;
        const stages = await tx.crm.listStages();
        const leads = await tx.crm.listLeads();
        const contacts = await tx.crm.listContacts();
        const contactById = new Map(contacts.map((contact) => [contact.id, contact]));
        return stages.map((stage) => ({
          stage,
          leads: leads.filter(
            (lead) =>
              lead.stageId === stage.id &&
              access.canAccessLead(lead, contactById.get(lead.contactId) ?? null),
          ),
        }));
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(crmPipelineResponseSchema.parse({ stages: result }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/crm/stages", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const stages = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.crm.listStages();
      });
      if (!stages) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(crmStageListResponseSchema.parse({ stages }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/crm/stages", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmStageCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check pipeline, stage label and position.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const pipeline = parsed.data.pipeline ?? "default";
        const stages = await tx.crm.listStages();
        const pipelineStages = stages.filter((stage) => stage.pipeline === pipeline);
        const position =
          parsed.data.position ??
          pipelineStages.reduce((max, stage) => Math.max(max, stage.position), 0) + 1;
        const normalizedLabel = parsed.data.label.trim().toLowerCase();
        if (
          pipelineStages.some(
            (stage) => stage.label.toLowerCase() === normalizedLabel || stage.position === position,
          )
        ) {
          return { kind: "conflict" as const };
        }
        const stage = await tx.crm.createStage({
          pipeline,
          label: parsed.data.label.trim(),
          position,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.stage_created",
          targetKey: `crm_stage:${stage.id}`,
          outcome: "success",
          change: {
            stageId: stage.id,
            pipeline: stage.pipeline,
            position: stage.position,
            revision: stage.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, stage };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_STAGE_CONFLICT",
          "A stage already uses that pipeline label or position.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmStageResponseSchema.parse({ stage: result.stage }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/crm/stages/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmStageUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check stage label or position.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.crm.getStage(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        const label = parsed.data.label?.trim() ?? existing.label;
        const position = parsed.data.position ?? existing.position;
        const changed: string[] = [];
        if (label !== existing.label) changed.push("label");
        if (position !== existing.position) changed.push("position");
        if (changed.length === 0) return { kind: "ok" as const, stage: existing };
        const stages = await tx.crm.listStages();
        if (
          stages.some(
            (stage) =>
              stage.id !== existing.id &&
              stage.pipeline === existing.pipeline &&
              (stage.label.toLowerCase() === label.toLowerCase() || stage.position === position),
          )
        ) {
          return { kind: "conflict" as const };
        }
        const updated = await tx.crm.updateStage({
          id: existing.id,
          ...(changed.includes("label") ? { label } : {}),
          ...(changed.includes("position") ? { position } : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.stage_updated",
          targetKey: `crm_stage:${updated.id}`,
          outcome: "success",
          change: {
            stageId: updated.id,
            pipeline: updated.pipeline,
            position: updated.position,
            changedFields: changed,
            revision: updated.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, stage: updated };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_STAGE_NOT_FOUND",
          "That stage does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_STAGE_CONFLICT",
          "A stage already uses that pipeline label or position.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmStageResponseSchema.parse({ stage: result.stage }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.delete("/crm/stages/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.crm.getStage(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        const leadCount = await tx.crm.countLeadsForStage(existing.id);
        if (leadCount > 0) return { kind: "in_use" as const };
        await tx.crm.deleteStage(existing.id);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.stage_deleted",
          targetKey: `crm_stage:${existing.id}`,
          outcome: "success",
          change: {
            stageId: existing.id,
            pipeline: existing.pipeline,
            position: existing.position,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_STAGE_NOT_FOUND",
          "That stage does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "in_use") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_STAGE_IN_USE",
          "Move leads to another stage before deleting it.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmStageDeleteResponseSchema.parse({ deleted: true }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/crm/leads/:id/stage", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmLeadStageRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "stageId is required.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const lead = await tx.crm.getLead(c.req.param("id"));
        if (!lead) return { kind: "lead_missing" as const };
        const stage = await tx.crm.getStage(parsed.data.stageId);
        if (!stage) return { kind: "stage_missing" as const };
        const updated = await tx.crm.updateLead({ id: lead.id, stageId: stage.id, at });
        if (!updated) return { kind: "lead_missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.lead_stage_changed",
          targetKey: `crm_lead:${lead.id}`,
          outcome: "success",
          change: {
            leadId: lead.id,
            contactId: lead.contactId,
            previousStageId: lead.stageId,
            stageId: updated.stageId,
            revision: updated.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, lead: updated };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "lead_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_LEAD_NOT_FOUND",
          "That lead does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "stage_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_STAGE_NOT_FOUND",
          "That stage does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmLeadResponseSchema.parse({ lead: result.lead }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/crm/leads/:id/assign", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmLeadAssignRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "assignedUserId must be a user id or null.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const lead = await tx.crm.getLead(c.req.param("id"));
        if (!lead) return { kind: "lead_missing" as const };
        if (
          parsed.data.assignedUserId !== null &&
          !(await tx.scopeRecords.userExists(parsed.data.assignedUserId))
        ) {
          return { kind: "invalid_user" as const };
        }
        const contact = await tx.crm.getContact(lead.contactId);
        const updated = await tx.crm.updateLead({
          id: lead.id,
          assignedUserId: parsed.data.assignedUserId,
          at,
        });
        if (!updated) return { kind: "lead_missing" as const };
        const updatedContact =
          contact && contact.ownerUserId !== parsed.data.assignedUserId
            ? await tx.crm.updateContact({
                id: contact.id,
                ownerUserId: parsed.data.assignedUserId,
                at,
              })
            : contact;
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.lead_assigned",
          targetKey: `crm_lead:${lead.id}`,
          outcome: "success",
          change: {
            leadId: lead.id,
            contactId: contact?.id ?? lead.contactId,
            previousAssignedUserId: lead.assignedUserId,
            assignedUserId: updated.assignedUserId,
            previousOwnerUserId: contact?.ownerUserId ?? null,
            ownerUserId: updatedContact?.ownerUserId ?? null,
            revision: updated.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, lead: updated };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "lead_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_LEAD_NOT_FOUND",
          "That lead does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "invalid_user") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "assignedUserId must reference an existing user.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmLeadResponseSchema.parse({ lead: result.lead }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/crm/score-rules", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const rules = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.crm.listScoreRules();
      });
      if (!rules) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(crmScoreRuleListResponseSchema.parse({ rules }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/crm/score-rules", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmScoreRuleCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check scoring rule label, metric, comparator, value and points.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const configError = validateCrmScoreRuleConfig(
      parsed.data.metric,
      parsed.data.comparator,
      parsed.data.value,
    );
    if (configError) {
      const { traceId, body } = errorBody("INVALID_REQUEST", configError, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const rules = await tx.crm.listScoreRules();
        if (
          rules.some((rule) => rule.label.toLowerCase() === parsed.data.label.trim().toLowerCase())
        ) {
          return { kind: "conflict" as const };
        }
        const rule = await tx.crm.createScoreRule({
          label: parsed.data.label.trim(),
          metric: parsed.data.metric,
          comparator: parsed.data.comparator,
          value: parsed.data.value.trim(),
          points: parsed.data.points,
          enabled: parsed.data.enabled ?? true,
          at,
        });
        const rescoredLeadCount = await recalculateAllLeadScores(tx, at);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.score_rule_created",
          targetKey: `crm_score_rule:${rule.id}`,
          outcome: "success",
          change: {
            ruleId: rule.id,
            metric: rule.metric,
            comparator: rule.comparator,
            points: rule.points,
            enabled: rule.enabled,
            rescoredLeadCount,
            revision: rule.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, rule, rescoredLeadCount };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_SCORE_RULE_CONFLICT",
          "A scoring rule already uses that label.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        crmScoreRuleResponseSchema.parse({
          rule: result.rule,
          rescoredLeadCount: result.rescoredLeadCount,
        }),
        201,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/crm/score-rules/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmScoreRuleUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody("INVALID_REQUEST", "Check scoring rule fields.", false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.crm.getScoreRule(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        const metric = parsed.data.metric ?? existing.metric;
        const comparator = parsed.data.comparator ?? existing.comparator;
        const value = parsed.data.value?.trim() ?? existing.value;
        const configError = validateCrmScoreRuleConfig(metric, comparator, value);
        if (configError) return { kind: "invalid" as const, message: configError };
        const label = parsed.data.label?.trim() ?? existing.label;
        const rules = await tx.crm.listScoreRules();
        if (
          rules.some(
            (rule) => rule.id !== existing.id && rule.label.toLowerCase() === label.toLowerCase(),
          )
        ) {
          return { kind: "conflict" as const };
        }
        const updated = await tx.crm.updateScoreRule({
          id: existing.id,
          ...(parsed.data.label !== undefined ? { label } : {}),
          ...(parsed.data.metric !== undefined ? { metric } : {}),
          ...(parsed.data.comparator !== undefined ? { comparator } : {}),
          ...(parsed.data.value !== undefined ? { value } : {}),
          ...(parsed.data.points !== undefined ? { points: parsed.data.points } : {}),
          ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        const rescoredLeadCount = await recalculateAllLeadScores(tx, at);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.score_rule_updated",
          targetKey: `crm_score_rule:${updated.id}`,
          outcome: "success",
          change: {
            ruleId: updated.id,
            metric: updated.metric,
            comparator: updated.comparator,
            points: updated.points,
            enabled: updated.enabled,
            rescoredLeadCount,
            revision: updated.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, rule: updated, rescoredLeadCount };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_SCORE_RULE_NOT_FOUND",
          "That scoring rule does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody("INVALID_REQUEST", result.message, false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_SCORE_RULE_CONFLICT",
          "A scoring rule already uses that label.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        crmScoreRuleResponseSchema.parse({
          rule: result.rule,
          rescoredLeadCount: result.rescoredLeadCount,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.delete("/crm/score-rules/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.crm.getScoreRule(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        await tx.crm.deleteScoreRule(existing.id);
        const rescoredLeadCount = await recalculateAllLeadScores(tx, at);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.score_rule_deleted",
          targetKey: `crm_score_rule:${existing.id}`,
          outcome: "success",
          change: {
            ruleId: existing.id,
            rescoredLeadCount,
            revision: existing.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, rescoredLeadCount };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_SCORE_RULE_NOT_FOUND",
          "That scoring rule does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        crmScoreRuleDeleteResponseSchema.parse({
          deleted: true,
          rescoredLeadCount: result.rescoredLeadCount,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/crm/segments", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const access = resolveCrmAccess(snapshot, session.user.id);
        if (!access.hasAny) return null;
        const segments = await tx.crm.listSegments();
        const items = [];
        for (const segment of segments) {
          const rules = crmSegmentRulesSchema.parse(segment.rules);
          const members = await evaluateCrmSegment(tx, rules, access);
          items.push({ segment, memberCount: members.length });
        }
        return items;
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(crmSegmentListResponseSchema.parse({ segments: result }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/crm/segments", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmSegmentCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check segment label and rules.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        if (
          parsed.data.rules.stageId !== undefined &&
          !(await tx.crm.getStage(parsed.data.rules.stageId))
        ) {
          return {
            kind: "invalid" as const,
            message: "stageId does not reference a configured stage.",
          };
        }
        if (
          parsed.data.rules.assignedUserId !== undefined &&
          !(await tx.scopeRecords.userExists(parsed.data.rules.assignedUserId))
        ) {
          return {
            kind: "invalid" as const,
            message: "assignedUserId must reference an existing user.",
          };
        }
        const segments = await tx.crm.listSegments();
        if (
          segments.some(
            (segment) => segment.label.toLowerCase() === parsed.data.label.trim().toLowerCase(),
          )
        ) {
          return { kind: "conflict" as const };
        }
        const rules = parsed.data.rules as Record<string, unknown>;
        const segment = await tx.crm.createSegment({
          label: parsed.data.label.trim(),
          rules,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.segment_created",
          targetKey: `crm_segment:${segment.id}`,
          outcome: "success",
          change: {
            segmentId: segment.id,
            ruleKeys: Object.keys(rules),
            revision: segment.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, segment };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody("INVALID_REQUEST", result.message, false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_SEGMENT_CONFLICT",
          "A segment already uses that label.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmSegmentResponseSchema.parse({ segment: result.segment }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/crm/segments/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = crmSegmentUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check segment label and rules.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.crm.getSegment(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        const label = parsed.data.label?.trim() ?? existing.label;
        const rulesInput = parsed.data.rules ?? crmSegmentRulesSchema.parse(existing.rules);
        if (rulesInput.stageId !== undefined && !(await tx.crm.getStage(rulesInput.stageId))) {
          return {
            kind: "invalid" as const,
            message: "stageId does not reference a configured stage.",
          };
        }
        if (
          rulesInput.assignedUserId !== undefined &&
          !(await tx.scopeRecords.userExists(rulesInput.assignedUserId))
        ) {
          return {
            kind: "invalid" as const,
            message: "assignedUserId must reference an existing user.",
          };
        }
        const segments = await tx.crm.listSegments();
        if (
          segments.some(
            (segment) =>
              segment.id !== existing.id && segment.label.toLowerCase() === label.toLowerCase(),
          )
        ) {
          return { kind: "conflict" as const };
        }
        const rules = rulesInput as Record<string, unknown>;
        const updated = await tx.crm.updateSegment({
          id: existing.id,
          ...(parsed.data.label !== undefined ? { label } : {}),
          ...(parsed.data.rules !== undefined ? { rules } : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.segment_updated",
          targetKey: `crm_segment:${updated.id}`,
          outcome: "success",
          change: {
            segmentId: updated.id,
            ruleKeys: Object.keys(rules),
            revision: updated.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, segment: updated };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_SEGMENT_NOT_FOUND",
          "That segment does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "invalid") {
        const { traceId: errorTrace, body } = errorBody("INVALID_REQUEST", result.message, false);
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_SEGMENT_CONFLICT",
          "A segment already uses that label.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmSegmentResponseSchema.parse({ segment: result.segment }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.delete("/crm/segments/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "crm.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.crm.getSegment(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        await tx.crm.deleteSegment(existing.id);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "crm.segment_deleted",
          targetKey: `crm_segment:${existing.id}`,
          outcome: "success",
          change: { segmentId: existing.id, revision: existing.revision },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "CRM_SEGMENT_NOT_FOUND",
          "That segment does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(crmSegmentDeleteResponseSchema.parse({ deleted: true }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/crm/segments/:id/members", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const access = resolveCrmAccess(snapshot, session.user.id);
        if (!access.hasAny) return { kind: "forbidden" as const };
        const segment = await tx.crm.getSegment(c.req.param("id"));
        if (!segment) return { kind: "missing" as const };
        const rules = crmSegmentRulesSchema.parse(segment.rules);
        const members = await evaluateCrmSegment(tx, rules, access);
        return {
          kind: "ok" as const,
          response: crmSegmentMembersResponseSchema.parse({
            segment,
            members,
            count: members.length,
          }),
        };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage contacts.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "CRM_SEGMENT_NOT_FOUND",
          "That segment does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(result.response, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/links", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = shortLinkCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check short link slug, target, campaign parameters and expiry.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (parsed.data.utm !== undefined && parsed.data.utmPresetId !== undefined) {
      const { traceId, body } = errorBody(
        "LINK_INVALID_UTM",
        "Provide either explicit campaign parameters or a preset, not both.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const slug = normalizeShortLinkSlug(parsed.data.slug);
    if (slug === null) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Slug must use lowercase letters, digits and hyphens.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    let requestedDomain: string | null = null;
    if (parsed.data.domain !== undefined && parsed.data.domain !== null) {
      requestedDomain = normalizeDomainHostname(parsed.data.domain);
      if (requestedDomain === null) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "Branded domain must be a verified lowercase DNS hostname without scheme or path.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
    }
    const targetCheck = validateShortLinkTarget(parsed.data.target);
    if (!targetCheck.ok) {
      const code =
        targetCheck.code === "RESERVED_PATH"
          ? "LINK_RESERVED_PATH"
          : targetCheck.code === "REDIRECT_LOOP"
            ? "LINK_REDIRECT_LOOP"
            : "INVALID_REQUEST";
      const { traceId, body } = errorBody(code, targetCheck.message, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const utmCheck = validateShortLinkUtm(parsed.data.utm ?? {});
    if (!utmCheck.ok) {
      const { traceId, body } = errorBody("LINK_INVALID_UTM", utmCheck.message, false);
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const expiresAt = parsed.data.expiresAt ?? null;
      if (expiresAt !== null && expiresAt <= at) {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Expiry must be in the future.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        let utmValues = utmCheck.utm;
        let utmPresetApplied = false;
        if (parsed.data.utmPresetId !== undefined) {
          const preset = await tx.links.getUtmPreset(parsed.data.utmPresetId);
          if (!preset) return { kind: "preset_missing" as const };
          const presetUtmCheck = validateShortLinkUtm(preset.utm);
          if (!presetUtmCheck.ok || Object.keys(presetUtmCheck.utm).length === 0) {
            return { kind: "preset_missing" as const };
          }
          utmValues = presetUtmCheck.utm;
          utmPresetApplied = true;
        }
        if (requestedDomain !== null) {
          const installation = await tx.installations.getSingleton();
          if (
            !installation?.domainMappings.some((mapping) => mapping.hostname === requestedDomain)
          ) {
            return { kind: "domain_unverified" as const };
          }
        }
        const existing = await tx.links.getLinkBySlug(slug);
        if (existing) return { kind: "conflict" as const };
        const link = await tx.links.createLink({
          slug,
          domain: requestedDomain,
          target: targetCheck.target,
          utm: utmValues,
          expiresAt,
          enabled: true,
          at,
        });
        const qr = await tx.links.createQr({
          linkId: link.id,
          format: "svg",
          version: 1,
          at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "link.created",
          targetKey: `short_link:${link.id}`,
          outcome: "success",
          change: {
            linkId: link.id,
            slug: link.slug,
            domain: link.domain,
            target: link.target,
            utmKeys: Object.keys(link.utm),
            utmPresetApplied,
            hasExpiry: link.expiresAt !== null,
            expiresAt: link.expiresAt,
            qrId: qr.id,
            qrVersion: qr.version,
            revision: link.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, link, qr };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_SLUG_CONFLICT",
          "A short link already uses that slug.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      if (result.kind === "preset_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_UTM_PRESET_NOT_FOUND",
          "That UTM preset does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "domain_unverified") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_DOMAIN_UNVERIFIED",
          "Branded domain must be verified for this installation before use.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      const url = shortLinkQrPayload(runtime.config.appUrl, result.link.slug, result.link.domain);
      const response = shortLinkCreateResponseSchema.parse({
        linkId: result.link.id,
        url,
        link: result.link,
        qr: result.qr,
      });
      c.header(TRACE_HEADER, traceId);
      return c.json(response, 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/links", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        const links = await tx.links.listLinks();
        const views = [];
        for (const link of links) {
          views.push(await shortLinkViewFor(tx, runtime.config.appUrl, link, at));
        }
        return views;
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(shortLinkListResponseSchema.parse({ links: result }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/links/domains", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        const installation = await tx.installations.getSingleton();
        return (installation?.domainMappings ?? []).map((mapping) => mapping.hostname).sort();
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(shortLinkDomainListResponseSchema.parse({ domains: result }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/links/utm-presets", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const presets = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.links.listUtmPresets();
      });
      if (!presets) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(shortLinkUtmPresetListResponseSchema.parse({ presets }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/links/utm-presets", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = shortLinkUtmPresetCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check preset label and campaign parameters.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const utmCheck = validateShortLinkUtm(parsed.data.utm);
    if (!utmCheck.ok || Object.keys(utmCheck.utm).length === 0) {
      const { traceId, body } = errorBody(
        "LINK_INVALID_UTM",
        utmCheck.ok ? "Provide at least one approved campaign parameter." : utmCheck.message,
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const label = parsed.data.label.trim();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const presets = await tx.links.listUtmPresets();
        if (presets.some((preset) => preset.label.toLowerCase() === label.toLowerCase())) {
          return { kind: "conflict" as const };
        }
        const preset = await tx.links.createUtmPreset({ label, utm: utmCheck.utm, at });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "link.utm_preset_created",
          targetKey: `short_link_utm_preset:${preset.id}`,
          outcome: "success",
          change: {
            presetId: preset.id,
            utmKeys: Object.keys(preset.utm),
            revision: preset.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, preset };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_UTM_PRESET_CONFLICT",
          "A UTM preset already uses that label.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(shortLinkUtmPresetResponseSchema.parse({ preset: result.preset }), 201);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/links/utm-presets/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = shortLinkUtmPresetUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check preset label or campaign parameters.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    let utmCheck: ReturnType<typeof validateShortLinkUtm> | null = null;
    if (parsed.data.utm !== undefined) {
      utmCheck = validateShortLinkUtm(parsed.data.utm);
      if (!utmCheck.ok || Object.keys(utmCheck.utm).length === 0) {
        const { traceId, body } = errorBody(
          "LINK_INVALID_UTM",
          utmCheck.ok ? "Provide at least one approved campaign parameter." : utmCheck.message,
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.links.getUtmPreset(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        const label = parsed.data.label?.trim() ?? existing.label;
        if (parsed.data.label !== undefined) {
          const presets = await tx.links.listUtmPresets();
          if (
            presets.some(
              (preset) =>
                preset.id !== existing.id && preset.label.toLowerCase() === label.toLowerCase(),
            )
          ) {
            return { kind: "conflict" as const };
          }
        }
        const changed: string[] = [];
        if (label !== existing.label) changed.push("label");
        if (utmCheck?.ok) {
          const canonical = (utm: Record<string, string>) =>
            JSON.stringify(
              Object.keys(utm)
                .sort()
                .map((key) => [key, utm[key]]),
            );
          if (canonical(utmCheck.utm) !== canonical(existing.utm)) changed.push("utm");
        }
        if (changed.length === 0) {
          return { kind: "ok" as const, preset: existing, changed: false };
        }
        const updated = await tx.links.updateUtmPreset({
          id: existing.id,
          ...(parsed.data.label !== undefined ? { label } : {}),
          ...(utmCheck?.ok ? { utm: utmCheck.utm } : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "link.utm_preset_updated",
          targetKey: `short_link_utm_preset:${updated.id}`,
          outcome: "success",
          change: {
            presetId: updated.id,
            changedFields: changed,
            utmKeys: Object.keys(updated.utm),
            revision: updated.revision,
          },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, preset: updated, changed: true };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_UTM_PRESET_NOT_FOUND",
          "That UTM preset does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "conflict") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_UTM_PRESET_CONFLICT",
          "A UTM preset already uses that label.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 409);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(shortLinkUtmPresetResponseSchema.parse({ preset: result.preset }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.delete("/links/utm-presets/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.links.getUtmPreset(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        await tx.links.deleteUtmPreset(existing.id);
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "link.utm_preset_deleted",
          targetKey: `short_link_utm_preset:${existing.id}`,
          outcome: "success",
          change: { presetId: existing.id, revision: existing.revision },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_UTM_PRESET_NOT_FOUND",
          "That UTM preset does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(shortLinkUtmPresetDeleteResponseSchema.parse({ deleted: true }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/links/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const link = await tx.links.getLink(c.req.param("id"));
        if (!link) return { kind: "missing" as const };
        const view = await shortLinkViewFor(tx, runtime.config.appUrl, link, at);
        return { kind: "ok" as const, view };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "LINK_NOT_FOUND",
          "That short link does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(shortLinkResponseSchema.parse({ link: result.view }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.put("/links/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = shortLinkUpdateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check destination, campaign parameters, expiry or enabled state.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    if (parsed.data.utm !== undefined && parsed.data.utmPresetId !== undefined) {
      const { traceId, body } = errorBody(
        "LINK_INVALID_UTM",
        "Provide either explicit campaign parameters or a preset, not both.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const domainProvided = Object.hasOwn(parsed.data, "domain");
    let domainValue: string | null = null;
    if (domainProvided && parsed.data.domain !== null) {
      const normalized = normalizeDomainHostname(parsed.data.domain ?? "");
      if (normalized === null) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "Branded domain must be a verified lowercase DNS hostname without scheme or path.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      domainValue = normalized;
    }
    let targetCheck: ReturnType<typeof validateShortLinkTarget> | null = null;
    if (parsed.data.target !== undefined) {
      targetCheck = validateShortLinkTarget(parsed.data.target);
      if (!targetCheck.ok) {
        const code =
          targetCheck.code === "RESERVED_PATH"
            ? "LINK_RESERVED_PATH"
            : targetCheck.code === "REDIRECT_LOOP"
              ? "LINK_REDIRECT_LOOP"
              : "INVALID_REQUEST";
        const { traceId, body } = errorBody(code, targetCheck.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
    }
    let utmCheck: ReturnType<typeof validateShortLinkUtm> | null = null;
    if (parsed.data.utm !== undefined) {
      utmCheck = validateShortLinkUtm(parsed.data.utm);
      if (!utmCheck.ok) {
        const { traceId, body } = errorBody("LINK_INVALID_UTM", utmCheck.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      if (
        parsed.data.expiresAt !== undefined &&
        parsed.data.expiresAt !== null &&
        parsed.data.expiresAt <= at
      ) {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Expiry must be in the future.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const existing = await tx.links.getLinkForUpdate(c.req.param("id"));
        if (!existing) return { kind: "missing" as const };
        let utmValues: Record<string, string> | null = utmCheck?.ok ? utmCheck.utm : null;
        let utmPresetApplied = false;
        if (parsed.data.utmPresetId !== undefined) {
          const preset = await tx.links.getUtmPreset(parsed.data.utmPresetId);
          if (!preset) return { kind: "preset_missing" as const };
          const presetUtmCheck = validateShortLinkUtm(preset.utm);
          if (!presetUtmCheck.ok || Object.keys(presetUtmCheck.utm).length === 0) {
            return { kind: "preset_missing" as const };
          }
          utmValues = presetUtmCheck.utm;
          utmPresetApplied = true;
        }
        if (domainProvided && domainValue !== null) {
          const installation = await tx.installations.getSingleton();
          if (!installation?.domainMappings.some((mapping) => mapping.hostname === domainValue)) {
            return { kind: "domain_unverified" as const };
          }
        }
        const canonical = (utm: Record<string, string>) =>
          JSON.stringify(
            Object.keys(utm)
              .sort()
              .map((key) => [key, utm[key]]),
          );
        const changed: string[] = [];
        if (domainProvided && domainValue !== existing.domain) changed.push("domain");
        if (targetCheck?.ok && targetCheck.target !== existing.target) changed.push("target");
        if (utmValues !== null && canonical(utmValues) !== canonical(existing.utm)) {
          changed.push("utm");
        }
        if (
          Object.hasOwn(parsed.data, "expiresAt") &&
          (parsed.data.expiresAt ?? null) !== existing.expiresAt
        ) {
          changed.push("expiresAt");
        }
        if (parsed.data.enabled !== undefined && parsed.data.enabled !== existing.enabled) {
          changed.push("enabled");
        }
        if (changed.length === 0) {
          const view = await shortLinkViewFor(tx, runtime.config.appUrl, existing, at);
          return { kind: "ok" as const, view, changed: [], warning: null };
        }
        const updated = await tx.links.updateLink({
          id: existing.id,
          ...(domainProvided ? { domain: domainValue } : {}),
          ...(targetCheck?.ok ? { target: targetCheck.target } : {}),
          ...(utmValues !== null ? { utm: utmValues } : {}),
          ...(Object.hasOwn(parsed.data, "expiresAt")
            ? { expiresAt: parsed.data.expiresAt ?? null }
            : {}),
          ...(parsed.data.enabled !== undefined ? { enabled: parsed.data.enabled } : {}),
          at,
        });
        if (!updated) return { kind: "missing" as const };
        const warnings: string[] = [];
        if (changed.includes("target")) {
          warnings.push(
            "Destination changed. Existing printed QR codes stay valid and now lead to the new destination.",
          );
        }
        if (changed.includes("domain")) {
          warnings.push(
            "Branded domain changed. Existing printed QR codes still resolve through the previous address; reprint to encode the new branded URL.",
          );
        }
        const warning = warnings.length > 0 ? warnings.join(" ") : null;
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "link.updated",
          targetKey: `short_link:${updated.id}`,
          outcome: "success",
          change: {
            linkId: updated.id,
            slug: updated.slug,
            domain: updated.domain,
            changedFields: changed,
            target: updated.target,
            enabled: updated.enabled,
            hasExpiry: updated.expiresAt !== null,
            expiresAt: updated.expiresAt,
            utmKeys: Object.keys(updated.utm),
            utmPresetApplied,
            destinationChanged: changed.includes("target"),
            domainChanged: changed.includes("domain"),
            revision: updated.revision,
          },
          trace: traceId,
          at,
        });
        const view = await shortLinkViewFor(tx, runtime.config.appUrl, updated, at);
        return { kind: "ok" as const, view, changed, warning };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_NOT_FOUND",
          "That short link does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "preset_missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_UTM_PRESET_NOT_FOUND",
          "That UTM preset does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      if (result.kind === "domain_unverified") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_DOMAIN_UNVERIFIED",
          "Branded domain must be verified for this installation before use.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      c.header(TRACE_HEADER, traceId);
      return c.json(
        shortLinkUpdateResponseSchema.parse({
          link: result.view,
          changed: result.changed,
          warning: result.warning,
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/links/:id/qr", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const link = await tx.links.getLink(c.req.param("id"));
        if (!link) return { kind: "missing" as const };
        const qr = await tx.links.getOrCreateQr({ linkId: link.id, format: "svg", at });
        return { kind: "ok" as const, link, qr };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "LINK_NOT_FOUND",
          "That short link does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const payload = shortLinkQrPayload(
        runtime.config.appUrl,
        result.link.slug,
        result.link.domain,
      );
      const svg = await renderShortLinkQr(payload);
      return c.json(shortLinkQrResponseSchema.parse({ qr: result.qr, payload, svg }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/links/:id/qr.svg", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const link = await tx.links.getLink(c.req.param("id"));
        if (!link) return { kind: "missing" as const };
        await tx.links.getOrCreateQr({ linkId: link.id, format: "svg", at });
        return { kind: "ok" as const, link };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "LINK_NOT_FOUND",
          "That short link does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const payload = shortLinkQrPayload(
        runtime.config.appUrl,
        result.link.slug,
        result.link.domain,
      );
      const svg = await renderShortLinkQr(payload);
      c.header("Content-Type", "image/svg+xml; charset=utf-8");
      c.header("Cache-Control", "no-store");
      return c.body(svg, 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/links/:id/qr/export", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const formatResult = shortLinkQrExportFormatSchema.safeParse(c.req.query("format") ?? "svg");
    const sizeRaw = c.req.query("size") ?? "1024";
    const size = Number(sizeRaw);
    if (
      !formatResult.success ||
      !/^\d{3,4}$/.test(sizeRaw) ||
      !Number.isInteger(size) ||
      size < 128 ||
      size > 2048
    ) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "QR export accepts format svg or png and size 128 to 2048.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const link = await tx.links.getLink(c.req.param("id"));
        if (!link) return { kind: "missing" as const };
        return { kind: "ok" as const, link };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId: errorTrace, body } = errorBody(
          "LINK_NOT_FOUND",
          "That short link does not exist.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 404);
      }
      const link = result.link;
      const payload = shortLinkQrPayload(runtime.config.appUrl, link.slug, link.domain);
      const format = formatResult.data;
      let bytes: Buffer;
      let contentType: string;
      if (format === "svg") {
        bytes = Buffer.from(await renderShortLinkQr(payload, size), "utf8");
        contentType = "image/svg+xml; charset=utf-8";
      } else {
        bytes = await renderShortLinkQrPng(payload, size);
        contentType = "image/png";
      }
      c.header("Content-Type", contentType);
      c.header(
        "Content-Disposition",
        `attachment; filename="short-link-${link.slug}-${size}.${format}"`,
      );
      c.header("Cache-Control", "no-store");
      c.header("X-Content-Type-Options", "nosniff");
      c.header("X-QR-Format", format);
      c.header("X-QR-Size", String(size));
      c.header("X-QR-Payload-SHA256", createHash("sha256").update(payload).digest("hex"));
      c.header(TRACE_HEADER, traceId);
      return c.body(new Uint8Array(bytes), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/links/:id/scan-test", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const at = runtime.clock.nowMs();
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "links.manage",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const link = await tx.links.getLink(c.req.param("id"));
        if (!link) return { kind: "missing" as const };
        return { kind: "ok" as const, link };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to manage tracking links.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "LINK_NOT_FOUND",
          "That short link does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      const status = shortLinkStatus(result.link, at);
      const destination = buildShortLinkDestination(result.link.target, result.link.utm);
      return c.json(
        shortLinkScanTestResponseSchema.parse({
          linkId: result.link.id,
          status,
          path: buildShortLinkPath(result.link.slug),
          destination,
          qrPayload: shortLinkQrPayload(
            runtime.config.appUrl,
            result.link.slug,
            result.link.domain,
          ),
          redirectable: status === "active",
          message:
            status === "active"
              ? "Scan test resolves to the current destination without recording a touch."
              : status === "expired"
                ? "Scan test: this short link has expired and shows an explicit expired notice."
                : "Scan test: this short link is disabled and will not redirect.",
        }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/backups", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = backupCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check backup destinationRef and kind.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const allowed = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        }).allowed;
      });
      if (!allowed) {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      const backup = await performBackup({
        config: runtime.config,
        database: runtime.database,
        destinationRef: parsed.data.destinationRef,
        kind: parsed.data.kind,
        actorKey: `user:${session.user.id}`,
        traceId,
        at,
      });
      c.header(TRACE_HEADER, traceId);
      return c.json(
        backupCreateResponseSchema.parse({ backupId: backup.id, state: backup.state }),
        201,
      );
    } catch (error) {
      if (error instanceof BackupFailure) {
        const failure = backupFailureBody(error);
        const { traceId, body } = errorBody(failure.code, failure.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, failure.status as 400 | 404 | 409 | 500);
      }
      const { traceId, body } = errorBody(
        "BACKUP_FAILED",
        "The backup could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/backups", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return {
          backups: await tx.backup.listBackups(),
          latestVerifiedRestore: await tx.backup.latestVerifiedRestore(),
        };
      });
      if (!result) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(backupListResponseSchema.parse(result), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/backups/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const backup = await tx.backup.getBackup(c.req.param("id"));
        if (!backup) return { kind: "missing" as const };
        const objects = await tx.backup.listBackupObjects(backup.id);
        return { kind: "ok" as const, backup, objects };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "BACKUP_NOT_FOUND",
          "That backup does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(
        backupDetailResponseSchema.parse({ backup: result.backup, objects: result.objects }),
        200,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/restores", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const restores = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return null;
        return tx.backup.listRestores();
      });
      if (!restores) {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      return c.json(restoreListResponseSchema.parse({ restores }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.get("/restores/:id", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const restore = await tx.backup.getRestore(c.req.param("id"));
        if (!restore) return { kind: "missing" as const };
        return { kind: "ok" as const, restore };
      });
      if (result.kind === "forbidden") {
        const { traceId, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 403);
      }
      if (result.kind === "missing") {
        const { traceId, body } = errorBody(
          "RESTORE_NOT_FOUND",
          "That restore does not exist.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 404);
      }
      return c.json(restoreResponseSchema.parse({ restore: result.restore }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/backups/:id/restores", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = restoreCreateRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Check targetRef and targetStorageBucket.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const allowed = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        }).allowed;
      });
      if (!allowed) {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      const restore = await performRestore({
        config: runtime.config,
        database: runtime.database,
        backupId: c.req.param("id"),
        targetRef: parsed.data.targetRef,
        targetStorageBucket: parsed.data.targetStorageBucket,
        actorKey: `user:${session.user.id}`,
        traceId,
        at,
      });
      c.header(TRACE_HEADER, traceId);
      return c.json(restoreResponseSchema.parse({ restore }), 201);
    } catch (error) {
      if (error instanceof BackupFailure) {
        const failure = backupFailureBody(error);
        const { traceId, body } = errorBody(failure.code, failure.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, failure.status as 400 | 404 | 409 | 500);
      }
      const { traceId, body } = errorBody(
        "BACKUP_FAILED",
        "The restore could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/restores/:id/cutover", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = restoreCutoverRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Name the target and confirm the cutover checklist.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const traceId = requestTraceId(c);
      const at = runtime.clock.nowMs();
      const allowed = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        return evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "backup.operate",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        }).allowed;
      });
      if (!allowed) {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to operate backups.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      const restore = await performCutover({
        config: runtime.config,
        database: runtime.database,
        restoreId: c.req.param("id"),
        confirmTarget: parsed.data.confirmTarget,
        deletionsReconciled: parsed.data.deletionsReconciled,
        externalEffectsReconciled: parsed.data.externalEffectsReconciled,
        permissionsReconciled: parsed.data.permissionsReconciled,
        actorKey: `user:${session.user.id}`,
        traceId,
        at,
      });
      c.header(TRACE_HEADER, traceId);
      return c.json(restoreResponseSchema.parse({ restore }), 200);
    } catch (error) {
      if (error instanceof BackupFailure) {
        const failure = backupFailureBody(error);
        const { traceId, body } = errorBody(failure.code, failure.message, false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, failure.status as 400 | 404 | 409 | 500);
      }
      const { traceId, body } = errorBody(
        "BACKUP_FAILED",
        "The cutover could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.notFound((c) => {
    const { traceId, body } = errorBody(
      "NOT_FOUND",
      "No API operation exists at this address.",
      false,
    );
    c.header(TRACE_HEADER, traceId);
    return c.json(body, 404);
  });

  app.onError((_error, c) => {
    const { traceId, body } = errorBody(
      "INTERNAL_ERROR",
      "The request could not be completed.",
      false,
    );
    c.header(TRACE_HEADER, traceId);
    return c.json(body, 500);
  });

  return app;
}
