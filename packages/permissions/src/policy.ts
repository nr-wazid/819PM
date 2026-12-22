export const OWNER_ROLE_NAME = "owner";
export const OWNER_BOOTSTRAP_SCOPE_KEY = "installation";

export const POLICY_SCOPES = ["installation", "branch", "self"] as const;
export type PolicyScope = (typeof POLICY_SCOPES)[number];

export const OWNER_BOOTSTRAP_ABILITIES = [
  "installation.manage",
  "roles.manage",
  "security.review",
  "health.inspect",
  "jobs.operate",
  "modules.configure",
  "integrations.manage",
] as const;

export interface RolePreset {
  readonly system: boolean;
  readonly rules: readonly OwnerBootstrapRule[];
}

export const ROLE_PRESETS: Readonly<Record<string, RolePreset>> = Object.freeze({
  receptionist: {
    system: false,
    rules: [
      { ability: "contacts.read", scope: "branch" as const },
      { ability: "appointments.read", scope: "branch" as const },
      { ability: "appointments.manage", scope: "branch" as const },
      { ability: "data.export", scope: "branch" as const },
    ],
  },
});

export interface OwnerBootstrapRule {
  readonly ability: string;
  readonly scope: PolicyScope;
}

export const OWNER_BOOTSTRAP_RULES: readonly OwnerBootstrapRule[] = OWNER_BOOTSTRAP_ABILITIES.map(
  (ability) => ({ ability, scope: "installation" as const }),
);

export interface PolicyRole {
  readonly id: string;
  readonly name: string;
  readonly system: boolean;
}

export interface PolicyRule {
  readonly id: string;
  readonly roleId: string;
  readonly ability: string;
  readonly scope: PolicyScope;
}

export interface PolicyGrant {
  readonly id: string;
  readonly userId: string;
  readonly roleId: string;
  readonly scopeKey: string;
}

export interface PolicySnapshot {
  readonly revision: number;
  readonly roles: readonly PolicyRole[];
  readonly rules: readonly PolicyRule[];
  readonly grants: readonly PolicyGrant[];
}

export interface AuthorizationRequest {
  readonly userId: string;
  readonly ability: string;
  readonly scopeKey: string;
}

export type PolicyDenyReason = "no_grant" | "no_role" | "no_rule" | "scope_mismatch";

export type PolicyDecision =
  | { readonly allowed: true; readonly reason: "matched"; readonly policyRevision: number }
  | {
      readonly allowed: false;
      readonly reason: PolicyDenyReason;
      readonly policyRevision: number;
    };

export function evaluatePolicy(
  snapshot: PolicySnapshot,
  request: AuthorizationRequest,
): PolicyDecision {
  const grants = snapshot.grants.filter((grant) => grant.userId === request.userId);
  if (grants.length === 0) {
    return { allowed: false, reason: "no_grant", policyRevision: snapshot.revision };
  }

  let sawRole = false;
  let sawScopeMismatch = false;
  for (const grant of grants) {
    const role = snapshot.roles.find((candidate) => candidate.id === grant.roleId);
    if (!role) {
      continue;
    }
    sawRole = true;
    if (grant.scopeKey !== request.scopeKey) {
      sawScopeMismatch = true;
      continue;
    }
    const rule = snapshot.rules.find(
      (candidate) => candidate.roleId === role.id && candidate.ability === request.ability,
    );
    if (rule) {
      return { allowed: true, reason: "matched", policyRevision: snapshot.revision };
    }
  }

  if (!sawRole) {
    return { allowed: false, reason: "no_role", policyRevision: snapshot.revision };
  }
  if (sawScopeMismatch) {
    return { allowed: false, reason: "scope_mismatch", policyRevision: snapshot.revision };
  }
  return { allowed: false, reason: "no_rule", policyRevision: snapshot.revision };
}

export interface OwnerBootstrapInput {
  readonly userId: string;
  readonly at: number;
  readonly scopeKey?: string;
}

export interface OwnerBootstrapResult {
  readonly roleId: string;
  readonly grantId: string;
  readonly policyRevision: number;
  readonly created: boolean;
}

/**
 * Implemented inside the caller's database unit of work so M50 can combine
 * identity claim and owner bootstrap with one transaction boundary.
 */
export interface GrantChangeInput {
  readonly actorUserId: string;
  readonly roleRef: string;
  readonly targetUserId: string;
  readonly scopeKey: string;
  readonly enabled: boolean;
  readonly at: number;
}

export type GrantChangeOutcome =
  | {
      readonly status: "ok";
      readonly roleId: string;
      readonly policyRevision: number;
      readonly changed: boolean;
      readonly grantId?: string;
    }
  | { readonly status: "forbidden" }
  | { readonly status: "role_not_found" }
  | { readonly status: "last_owner" };

export interface PolicyPort {
  bootstrapOwner(input: OwnerBootstrapInput): Promise<OwnerBootstrapResult>;
  getSnapshot(): Promise<PolicySnapshot>;
  applyGrantChange(input: GrantChangeInput): Promise<GrantChangeOutcome>;
}

export const NOTICE_KIND_ABILITIES: Readonly<Record<string, string>> = Object.freeze({
  "health.incident": "health.inspect",
  "job.exhausted": "jobs.operate",
});

export const NOTICE_SEVERITIES = ["info", "warning", "critical"] as const;
export type NoticeSeverity = (typeof NOTICE_SEVERITIES)[number];
