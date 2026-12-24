import { parseSearchProviderSettings, type SearchProviderSettings } from "@sbp/core";
import { z } from "zod";

export type DatabaseDialect = "sqlite" | "postgres";

export interface AppConfig {
  readonly appUrl: string;
  readonly appOrigin: string;
  readonly port: number;
  readonly betterAuthSecret: string;
  readonly installClaimToken: string;
  readonly dbDialect: DatabaseDialect;
  readonly databaseUrl?: string;
  readonly sqlitePath?: string;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly smtpFrom: string;
  readonly storageQuotaBytes: number;
  readonly backupManifestPath: string;
  readonly erasureLedgerPath: string;
  readonly backupMaxAgeMs: number;
  readonly backupRootDir: string;
  readonly restoreRootDir: string;
  readonly recoveryKeyRef: string;
  readonly documentSignatureRegulatedReviewRef: string | null;
  readonly backupOffsiteBucket: string;
  readonly backupOffsitePrefix: string;
  readonly backupRetentionKeep: number;
  readonly backupCopyScheduleMinutes: number;
  readonly bookingHoldTtlMs: number;
  readonly pgDumpCommand: string;
  readonly pgRestoreCommand: string;
  readonly providerProbeTimeoutMs: number;
  readonly storageEndpoint: string;
  readonly storageRegion: string;
  readonly storageAccessKeyId: string;
  readonly storageSecretAccessKey: string;
  readonly storageBucket: string;
  readonly mediaMaxUploadBytes: number;
  readonly searchProvider: SearchProviderSettings;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const appUrlSchema = z.string().superRefine((value, ctx) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    ctx.addIssue({ code: "custom", message: "must be an absolute http(s) URL" });
    return;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    ctx.addIssue({ code: "custom", message: "must be an absolute http(s) URL" });
  }
});

const portSchema = z
  .string()
  .regex(/^[1-9]\d{0,4}$/, "must be an integer between 1 and 65535")
  .transform((value) => Number(value))
  .refine((value) => value >= 1 && value <= 65535, {
    message: "must be an integer between 1 and 65535",
  });

const dialectSchema = z.enum(["sqlite", "postgres"]);

const postgresUrlSchema = z.string().superRefine((value, ctx) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    ctx.addIssue({ code: "custom", message: "must be a valid postgres URL" });
    return;
  }
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    ctx.addIssue({ code: "custom", message: "must be a valid postgres URL" });
  }
});

export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const issues: string[] = [];

  if (env.APP_URL === undefined || env.APP_URL.length === 0) {
    issues.push("APP_URL is required.");
  } else {
    const result = appUrlSchema.safeParse(env.APP_URL);
    if (!result.success) {
      issues.push(`APP_URL ${result.error.issues[0]?.message ?? "is invalid"}.`);
    }
  }

  let port = 3000;
  if (env.PORT !== undefined) {
    const result = portSchema.safeParse(env.PORT);
    if (!result.success) {
      issues.push(`PORT ${result.error.issues[0]?.message ?? "is invalid"}.`);
    } else {
      port = result.data;
    }
  }

  const betterAuthSecret = env.BETTER_AUTH_SECRET;
  if (betterAuthSecret === undefined || betterAuthSecret.length < 32) {
    issues.push("BETTER_AUTH_SECRET must be at least 32 characters.");
  }

  const installClaimToken = env.INSTALL_CLAIM_TOKEN;
  if (installClaimToken === undefined || installClaimToken.length < 16) {
    issues.push("INSTALL_CLAIM_TOKEN must be at least 16 characters.");
  }

  let smtpPort = 1025;
  if (env.SMTP_PORT !== undefined) {
    const result = portSchema.safeParse(env.SMTP_PORT);
    if (!result.success) {
      issues.push(`SMTP_PORT ${result.error.issues[0]?.message ?? "is invalid"}.`);
    } else {
      smtpPort = result.data;
    }
  }
  let storageQuotaBytes = 10 * 1024 * 1024 * 1024;
  if (env.STORAGE_QUOTA_BYTES !== undefined) {
    const result = z
      .string()
      .regex(/^[1-9]\d{0,15}$/, "must be a positive integer byte count")
      .transform((value) => Number(value))
      .safeParse(env.STORAGE_QUOTA_BYTES);
    if (!result.success || !Number.isSafeInteger(result.data)) {
      issues.push("STORAGE_QUOTA_BYTES must be a positive integer byte count.");
    } else {
      storageQuotaBytes = result.data;
    }
  }
  const backupManifestPath =
    env.BACKUP_MANIFEST_PATH && env.BACKUP_MANIFEST_PATH.trim().length > 0
      ? env.BACKUP_MANIFEST_PATH.trim()
      : "data/backup-manifest.json";
  const erasureLedgerPath =
    env.ERASURE_LEDGER_PATH && env.ERASURE_LEDGER_PATH.trim().length > 0
      ? env.ERASURE_LEDGER_PATH.trim()
      : "data/erasure-ledger.jsonl";
  let backupMaxAgeMs = 24 * 60 * 60 * 1000;
  if (env.BACKUP_MAX_AGE_MS !== undefined) {
    const result = z
      .string()
      .regex(/^[1-9]\d{0,15}$/, "must be a positive integer millisecond count")
      .transform((value) => Number(value))
      .safeParse(env.BACKUP_MAX_AGE_MS);
    if (!result.success || !Number.isSafeInteger(result.data)) {
      issues.push("BACKUP_MAX_AGE_MS must be a positive integer millisecond count.");
    } else {
      backupMaxAgeMs = result.data;
    }
  }
  const backupRootDir =
    env.BACKUP_ROOT_DIR && env.BACKUP_ROOT_DIR.trim().length > 0
      ? env.BACKUP_ROOT_DIR.trim()
      : "data/backups";
  const restoreRootDir =
    env.RESTORE_ROOT_DIR && env.RESTORE_ROOT_DIR.trim().length > 0
      ? env.RESTORE_ROOT_DIR.trim()
      : "data/restores";
  const recoveryKeyRef =
    env.RECOVERY_KEY_REF && env.RECOVERY_KEY_REF.trim().length > 0
      ? env.RECOVERY_KEY_REF.trim()
      : "env:BACKUP_RECOVERY_KEY";
  if (!/^env:[A-Z][A-Z0-9_]*$/.test(recoveryKeyRef)) {
    issues.push("RECOVERY_KEY_REF must look like env:VARIABLE_NAME.");
  }
  let documentSignatureRegulatedReviewRef: string | null = null;
  if (
    env.DOCUMENT_SIGNATURE_REGULATED_REVIEW_REF &&
    env.DOCUMENT_SIGNATURE_REGULATED_REVIEW_REF.trim().length > 0
  ) {
    const value = env.DOCUMENT_SIGNATURE_REGULATED_REVIEW_REF.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{2,119}$/.test(value)) {
      issues.push(
        "DOCUMENT_SIGNATURE_REGULATED_REVIEW_REF must be 3-120 safe reference characters.",
      );
    } else {
      documentSignatureRegulatedReviewRef = value;
    }
  }
  const backupOffsiteBucket =
    env.BACKUP_OFFSITE_BUCKET && env.BACKUP_OFFSITE_BUCKET.trim().length > 0
      ? env.BACKUP_OFFSITE_BUCKET.trim()
      : "service-platform-backups";
  if (!/^[a-z0-9][a-z0-9.-]{1,62}$/.test(backupOffsiteBucket)) {
    issues.push("BACKUP_OFFSITE_BUCKET must be a valid lowercase bucket name.");
  }
  const backupOffsitePrefix =
    env.BACKUP_OFFSITE_PREFIX && env.BACKUP_OFFSITE_PREFIX.trim().length > 0
      ? env.BACKUP_OFFSITE_PREFIX.trim()
      : "offsite-backups";
  if (
    !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(backupOffsitePrefix) ||
    backupOffsitePrefix.includes("..") ||
    backupOffsitePrefix.endsWith("/")
  ) {
    issues.push("BACKUP_OFFSITE_PREFIX must be a safe relative object prefix.");
  }
  let backupRetentionKeep = 3;
  if (env.BACKUP_RETENTION_KEEP !== undefined) {
    const result = z
      .string()
      .regex(/^[1-9]\d{0,2}$/, "must be an integer between 1 and 100")
      .transform((value) => Number(value))
      .safeParse(env.BACKUP_RETENTION_KEEP);
    if (!result.success || !Number.isSafeInteger(result.data) || result.data > 100) {
      issues.push("BACKUP_RETENTION_KEEP must be an integer between 1 and 100.");
    } else {
      backupRetentionKeep = result.data;
    }
  }
  let backupCopyScheduleMinutes = 60;
  if (env.BACKUP_OFFSITE_SCHEDULE_MINUTES !== undefined) {
    const result = z
      .string()
      .regex(/^[1-9]\d{0,4}$/, "must be an integer between 1 and 10080")
      .transform((value) => Number(value))
      .safeParse(env.BACKUP_OFFSITE_SCHEDULE_MINUTES);
    if (!result.success || !Number.isSafeInteger(result.data) || result.data > 10080) {
      issues.push("BACKUP_OFFSITE_SCHEDULE_MINUTES must be an integer between 1 and 10080.");
    } else {
      backupCopyScheduleMinutes = result.data;
    }
  }
  const pgDumpCommand =
    env.PG_DUMP_COMMAND && env.PG_DUMP_COMMAND.trim().length > 0
      ? env.PG_DUMP_COMMAND.trim()
      : "pg_dump -Fc --dbname={url}";
  const pgRestoreCommand =
    env.PG_RESTORE_COMMAND && env.PG_RESTORE_COMMAND.trim().length > 0
      ? env.PG_RESTORE_COMMAND.trim()
      : "pg_restore --no-owner --exit-on-error --dbname={url}";
  let providerProbeTimeoutMs = 2000;
  if (env.PROVIDER_PROBE_TIMEOUT_MS !== undefined) {
    const result = z
      .string()
      .regex(/^[1-9]\d{0,5}$/, "must be an integer between 1 and 30000")
      .transform((value) => Number(value))
      .refine((value) => value >= 1 && value <= 30_000, {
        message: "must be an integer between 1 and 30000",
      })
      .safeParse(env.PROVIDER_PROBE_TIMEOUT_MS);
    if (!result.success) {
      issues.push("PROVIDER_PROBE_TIMEOUT_MS must be an integer between 1 and 30000.");
    } else {
      providerProbeTimeoutMs = result.data;
    }
  }
  let bookingHoldTtlMs = 15 * 60_000;
  if (env.BOOKING_HOLD_TTL_MS !== undefined) {
    const result = z
      .string()
      .regex(/^[1-9]\d{0,8}$/, "must be an integer between 100 and 86400000")
      .transform((value) => Number(value))
      .safeParse(env.BOOKING_HOLD_TTL_MS);
    if (!result.success || !Number.isSafeInteger(result.data) || result.data > 86_400_000) {
      issues.push("BOOKING_HOLD_TTL_MS must be an integer between 100 and 86400000.");
    } else {
      bookingHoldTtlMs = result.data;
    }
  }
  const storageEndpoint =
    env.S3_ENDPOINT && env.S3_ENDPOINT.trim().length > 0
      ? env.S3_ENDPOINT.trim().replace(/\/+$/, "")
      : "http://localhost:9000";
  try {
    const endpointUrl = new URL(storageEndpoint);
    if (endpointUrl.protocol !== "http:" && endpointUrl.protocol !== "https:") {
      issues.push("S3_ENDPOINT must be an absolute http(s) URL.");
    }
  } catch {
    issues.push("S3_ENDPOINT must be an absolute http(s) URL.");
  }
  const storageRegion =
    env.S3_REGION && env.S3_REGION.trim().length > 0 ? env.S3_REGION.trim() : "us-east-1";
  const storageAccessKeyId =
    env.S3_ACCESS_KEY && env.S3_ACCESS_KEY.trim().length > 0
      ? env.S3_ACCESS_KEY.trim()
      : "rustfsadmin";
  const storageSecretAccessKey =
    env.S3_SECRET_KEY && env.S3_SECRET_KEY.trim().length > 0
      ? env.S3_SECRET_KEY.trim()
      : "rustfsadmin";
  const storageBucket =
    env.S3_BUCKET && env.S3_BUCKET.trim().length > 0 ? env.S3_BUCKET.trim() : "service-platform";
  if (!/^[a-z0-9][a-z0-9.-]{1,62}$/.test(storageBucket)) {
    issues.push("S3_BUCKET must be 3-63 lowercase letters, digits, dots or hyphens.");
  }
  let mediaMaxUploadBytes = 5 * 1024 * 1024;
  if (env.MEDIA_MAX_UPLOAD_BYTES !== undefined) {
    const result = z
      .string()
      .regex(/^[1-9]\d{0,9}$/, "must be a positive integer byte count")
      .transform((value) => Number(value))
      .refine((value) => value <= 100 * 1024 * 1024, {
        message: "must not exceed 104857600 bytes",
      })
      .safeParse(env.MEDIA_MAX_UPLOAD_BYTES);
    if (!result.success) {
      issues.push("MEDIA_MAX_UPLOAD_BYTES must be a positive integer up to 104857600.");
    } else {
      mediaMaxUploadBytes = result.data;
    }
  }
  const smtpHost = env.SMTP_HOST && env.SMTP_HOST.trim().length > 0 ? env.SMTP_HOST : "localhost";
  const smtpFrom =
    env.SMTP_FROM && env.SMTP_FROM.trim().length > 0 ? env.SMTP_FROM : "no-reply@localhost.test";
  const searchProviderParsed = parseSearchProviderSettings(env);
  issues.push(...searchProviderParsed.errors);

  let dbDialect: DatabaseDialect = "sqlite";
  if (env.DB_DIALECT !== undefined) {
    const result = dialectSchema.safeParse(env.DB_DIALECT);
    if (!result.success) {
      issues.push("DB_DIALECT must be sqlite or postgres.");
    } else {
      dbDialect = result.data;
    }
  }

  let databaseUrl: string | undefined;
  let sqlitePath: string | undefined = "data/service_platform.sqlite";
  if (dbDialect === "postgres") {
    if (env.DATABASE_URL === undefined || env.DATABASE_URL.length === 0) {
      issues.push("DATABASE_URL is required when DB_DIALECT is postgres.");
    } else {
      const result = postgresUrlSchema.safeParse(env.DATABASE_URL);
      if (!result.success) {
        issues.push("DATABASE_URL must be a valid postgres URL.");
      } else {
        databaseUrl = env.DATABASE_URL;
      }
    }
  } else if (env.SQLITE_PATH !== undefined) {
    if (env.SQLITE_PATH.trim().length === 0) {
      issues.push("SQLITE_PATH must not be empty.");
    } else {
      sqlitePath = env.SQLITE_PATH;
    }
  }

  if (issues.length > 0) {
    throw new ConfigError(issues.join(" "));
  }

  const appUrl = env.APP_URL ?? "";
  const appOrigin = new URL(appUrl).origin;

  return {
    appUrl,
    appOrigin,
    port,
    betterAuthSecret: betterAuthSecret ?? "",
    installClaimToken: installClaimToken ?? "",
    dbDialect,
    ...(dbDialect === "postgres" && databaseUrl ? { databaseUrl } : {}),
    ...(dbDialect === "sqlite" && sqlitePath ? { sqlitePath } : {}),
    smtpHost,
    smtpPort,
    smtpFrom,
    storageQuotaBytes,
    backupManifestPath,
    erasureLedgerPath,
    backupMaxAgeMs,
    backupRootDir,
    restoreRootDir,
    recoveryKeyRef,
    documentSignatureRegulatedReviewRef,
    backupOffsiteBucket,
    backupOffsitePrefix,
    backupRetentionKeep,
    backupCopyScheduleMinutes,
    bookingHoldTtlMs,
    pgDumpCommand,
    pgRestoreCommand,
    providerProbeTimeoutMs,
    storageEndpoint,
    storageRegion,
    storageAccessKeyId,
    storageSecretAccessKey,
    storageBucket,
    mediaMaxUploadBytes,
    searchProvider: searchProviderParsed.settings,
  };
}
