export const ENVIRONMENT_CLASSES = ["standalone", "managed", "serverless"] as const;
export type EnvironmentClass = (typeof ENVIRONMENT_CLASSES)[number];

export const OPERATING_STATES = ["installing", "active", "maintenance"] as const;
export type OperatingState = (typeof OPERATING_STATES)[number];

export const AUDIT_OUTCOMES = ["success", "denied", "failure"] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const DOMAIN_HOSTNAME_PATTERN =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeDomainHostname(raw: string): string | null {
  const normalized = raw.trim().toLowerCase();
  if (!DOMAIN_HOSTNAME_PATTERN.test(normalized)) return null;
  return normalized;
}

export interface DomainMapping {
  readonly hostname: string;
  readonly verifiedAt: number;
}

export interface InstallationRecord {
  readonly id: string;
  readonly domainMappings: readonly DomainMapping[];
  readonly environmentClass: EnvironmentClass;
  readonly databaseIdentity: string;
  readonly schemaLevel: number;
  readonly operatingState: OperatingState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}

export interface NewInstallation {
  readonly id: string;
  readonly domainMappings: readonly DomainMapping[];
  readonly environmentClass: EnvironmentClass;
  readonly databaseIdentity: string;
  readonly schemaLevel: number;
  readonly operatingState: OperatingState;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly revision: number;
}
