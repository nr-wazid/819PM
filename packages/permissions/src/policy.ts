export const OWNER_ROLE_NAME = "owner";
export const OWNER_BOOTSTRAP_SCOPE_KEY = "installation";

export const POLICY_SCOPES = [
  "installation",
  "business",
  "location",
  "branch",
  "assigned",
  "self",
] as const;
export type PolicyScope = (typeof POLICY_SCOPES)[number];

export const OWNER_BOOTSTRAP_ABILITIES = [
  "installation.manage",
  "roles.manage",
  "security.review",
  "health.inspect",
  "jobs.operate",
  "modules.configure",
  "integrations.manage",
  "business.edit",
  "locales.edit",
  "media.write",
  "brand.edit",
  "cms.write",
  "studio.edit",
  "navigation.edit",
  "site.publish",
  "site.configure",
  "seo.edit",
  "search.query",
  "templates.use",
  "presets.apply",
  "setup.manage",
  "help.read",
  "catalog.manage",
  "developer.inspect",
  "crm.manage",
  "tasks.assign",
  "resources.schedule",
  "forms.manage",
  "forms.submit",
  "booking.confirm",
  "queue.operate",
  "links.manage",
  "backup.operate",
  "interactive.evaluate",
  "engagement.manage",
  "offers.manage",
  "offers.reserve",
  "funnels.publish",
  "experiments.launch",
  "documents.review",
  "quotes.decide",
  "orders.advance",
  "payments.collect",
  "billing.issue",
  "cards.apply",
  "loyalty.redeem",
  "referrals.create",
  "memberships.reserve",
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
  portal: {
    system: false,
    rules: [{ ability: "portal.self", scope: "self" as const }],
  },
});

export const DELEGABLE_ABILITIES = [
  "installation.manage",
  "roles.manage",
  "security.review",
  "health.inspect",
  "jobs.operate",
  "modules.configure",
  "integrations.manage",
  "business.edit",
  "locales.edit",
  "media.write",
  "brand.edit",
  "cms.write",
  "studio.edit",
  "navigation.edit",
  "site.publish",
  "site.configure",
  "seo.edit",
  "search.query",
  "templates.use",
  "presets.apply",
  "setup.manage",
  "help.read",
  "catalog.manage",
  "contacts.read",
  "appointments.read",
  "appointments.manage",
  "data.export",
  "records.read",
  "portal.self",
  "developer.inspect",
  "crm.manage",
  "tasks.assign",
  "resources.schedule",
  "forms.manage",
  "forms.submit",
  "booking.confirm",
  "queue.operate",
  "links.manage",
  "backup.operate",
  "interactive.evaluate",
  "engagement.manage",
  "offers.manage",
  "offers.reserve",
  "funnels.publish",
  "experiments.launch",
  "documents.review",
  "quotes.decide",
  "orders.advance",
  "payments.collect",
  "billing.issue",
  "cards.apply",
  "loyalty.redeem",
  "referrals.create",
  "memberships.reserve",
  "crm.private.read",
  "cms.private.read",
  "cms.private.write",
] as const;
export type DelegableAbility = (typeof DELEGABLE_ABILITIES)[number];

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

export interface PolicyFieldMask {
  readonly resourceType: string;
  readonly fieldKey: string;
  readonly requiredAbility: string;
  readonly mode: "omit" | "redact";
  readonly masked: boolean;
}

export interface PolicySnapshot {
  readonly revision: number;
  readonly roles: readonly PolicyRole[];
  readonly rules: readonly PolicyRule[];
  readonly grants: readonly PolicyGrant[];
  readonly fieldMasks?: readonly PolicyFieldMask[];
}

export interface FieldMaskActor {
  readonly userId?: string | null;
  readonly serviceAbilities?: readonly string[] | null;
}

export function actorHasAbility(
  snapshot: PolicySnapshot,
  userId: string,
  ability: string,
): boolean {
  const grants = snapshot.grants.filter((grant) => grant.userId === userId);
  for (const grant of grants) {
    const role = snapshot.roles.find((candidate) => candidate.id === grant.roleId);
    if (!role) continue;
    const rule = snapshot.rules.find(
      (candidate) => candidate.roleId === role.id && candidate.ability === ability,
    );
    if (!rule) continue;
    if (rule.scope === "installation") {
      if (grant.scopeKey === "installation") return true;
      continue;
    }
    return true;
  }
  return false;
}

export function resolveActiveFieldMasks(
  snapshot: PolicySnapshot,
  actor: FieldMaskActor,
): readonly PolicyFieldMask[] {
  const masks = snapshot.fieldMasks ?? [];
  return masks.filter((mask) => {
    if (!mask.masked) return false;
    if (actor.serviceAbilities) {
      return !actor.serviceAbilities.includes(mask.requiredAbility);
    }
    if (!actor.userId) return true;
    return !actorHasAbility(snapshot, actor.userId, mask.requiredAbility);
  });
}

export interface PolicyResourceContext {
  readonly resourceType: string;
  readonly resourceId: string;
  readonly businessKey: string;
  readonly locationKey?: string;
  readonly ownerUserId?: string;
  readonly assignedUserId?: string;
}

export interface AuthorizationRequest {
  readonly userId: string;
  readonly ability: string;
  readonly scopeKey: string;
  readonly resource?: PolicyResourceContext;
}

export interface ResourceAuthorizationRequest {
  readonly userId: string;
  readonly ability: string;
  readonly resource: PolicyResourceContext;
}

export type PolicyDenyReason =
  "no_grant" | "no_role" | "no_rule" | "scope_mismatch" | "not_owner" | "not_assigned";

export type PolicyDecision =
  | { readonly allowed: true; readonly reason: "matched"; readonly policyRevision: number }
  | {
      readonly allowed: false;
      readonly reason: PolicyDenyReason;
      readonly policyRevision: number;
    };

export function evaluateResourceAccess(
  snapshot: PolicySnapshot,
  request: ResourceAuthorizationRequest,
): PolicyDecision {
  const grants = snapshot.grants.filter((grant) => grant.userId === request.userId);
  if (grants.length === 0) {
    return { allowed: false, reason: "no_grant", policyRevision: snapshot.revision };
  }

  const resource = request.resource;
  let sawRole = false;
  let sawAbilityRule = false;
  let sawScopeMismatch = false;
  let sawNotOwner = false;
  let sawNotAssigned = false;

  for (const grant of grants) {
    const role = snapshot.roles.find((candidate) => candidate.id === grant.roleId);
    if (!role) {
      continue;
    }
    sawRole = true;
    const matchingRules = snapshot.rules.filter(
      (candidate) => candidate.roleId === role.id && candidate.ability === request.ability,
    );
    for (const rule of matchingRules) {
      sawAbilityRule = true;
      if (rule.scope === "installation") {
        if (grant.scopeKey === "installation") {
          return { allowed: true, reason: "matched", policyRevision: snapshot.revision };
        }
        sawScopeMismatch = true;
        continue;
      }
      if (rule.scope === "business") {
        if (grant.scopeKey === resource.businessKey) {
          return { allowed: true, reason: "matched", policyRevision: snapshot.revision };
        }
        sawScopeMismatch = true;
        continue;
      }
      if (rule.scope === "location" || rule.scope === "branch") {
        if (resource.locationKey !== undefined && grant.scopeKey === resource.locationKey) {
          return { allowed: true, reason: "matched", policyRevision: snapshot.revision };
        }
        sawScopeMismatch = true;
        continue;
      }
      if (rule.scope === "assigned") {
        const applies =
          grant.scopeKey === "assigned" ||
          grant.scopeKey === resource.businessKey ||
          (resource.locationKey !== undefined && grant.scopeKey === resource.locationKey);
        if (!applies) {
          sawScopeMismatch = true;
          continue;
        }
        if (resource.assignedUserId === request.userId) {
          return { allowed: true, reason: "matched", policyRevision: snapshot.revision };
        }
        sawNotAssigned = true;
        continue;
      }
      if (rule.scope === "self") {
        const applies = grant.scopeKey === "self" || grant.scopeKey === `self:${request.userId}`;
        if (!applies) {
          sawScopeMismatch = true;
          continue;
        }
        if (resource.ownerUserId === request.userId) {
          return { allowed: true, reason: "matched", policyRevision: snapshot.revision };
        }
        sawNotOwner = true;
      }
    }
  }

  if (!sawRole) {
    return { allowed: false, reason: "no_role", policyRevision: snapshot.revision };
  }
  if (!sawAbilityRule) {
    return { allowed: false, reason: "no_rule", policyRevision: snapshot.revision };
  }
  if (sawNotOwner) {
    return { allowed: false, reason: "not_owner", policyRevision: snapshot.revision };
  }
  if (sawNotAssigned) {
    return { allowed: false, reason: "not_assigned", policyRevision: snapshot.revision };
  }
  if (sawScopeMismatch) {
    return { allowed: false, reason: "scope_mismatch", policyRevision: snapshot.revision };
  }
  return { allowed: false, reason: "no_rule", policyRevision: snapshot.revision };
}

export function evaluatePolicy(
  snapshot: PolicySnapshot,
  request: AuthorizationRequest,
): PolicyDecision {
  if (request.resource) {
    return evaluateResourceAccess(snapshot, {
      userId: request.userId,
      ability: request.ability,
      resource: request.resource,
    });
  }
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

export function canAccessOwnedResource(
  snapshot: PolicySnapshot,
  userId: string,
  ability: string,
  ownerUserId: string | null,
  assignedUserId: string | null,
): boolean {
  if (
    evaluatePolicy(snapshot, {
      userId,
      ability,
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    }).allowed
  ) {
    return true;
  }
  return evaluateResourceAccess(snapshot, {
    userId,
    ability,
    resource: {
      resourceType: "owned_resource",
      resourceId: "resource",
      businessKey: "",
      ...(ownerUserId ? { ownerUserId } : {}),
      ...(assignedUserId ? { assignedUserId } : {}),
    },
  }).allowed;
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

export interface RoleRuleInput {
  readonly ability: string;
  readonly scope: PolicyScope;
}

export interface RoleUpsertInput {
  readonly actorUserId: string;
  readonly roleName: string;
  readonly rules: readonly RoleRuleInput[];
  readonly at: number;
}

export type RoleUpsertOutcome =
  | {
      readonly status: "ok";
      readonly roleId: string;
      readonly roleName: string;
      readonly system: false;
      readonly rules: readonly RoleRuleInput[];
      readonly policyRevision: number;
      readonly created: boolean;
      readonly changed: boolean;
    }
  | { readonly status: "forbidden" }
  | { readonly status: "system_role" }
  | { readonly status: "invalid_role" };

export interface PolicyPort {
  bootstrapOwner(input: OwnerBootstrapInput): Promise<OwnerBootstrapResult>;
  getSnapshot(): Promise<PolicySnapshot>;
  applyGrantChange(input: GrantChangeInput): Promise<GrantChangeOutcome>;
  upsertRole(input: RoleUpsertInput): Promise<RoleUpsertOutcome>;
}

export const NOTICE_KIND_ABILITIES: Readonly<Record<string, string>> = Object.freeze({
  "health.incident": "health.inspect",
  "job.exhausted": "jobs.operate",
  "task.reminder": "tasks.assign",
  "task.escalation": "tasks.assign",
  "form.submission": "forms.manage",
  "queue.invitation": "queue.operate",
  "business.new_lead": "crm.manage",
  "business.task_due": "tasks.assign",
  "business.appointment_changed": "booking.confirm",
  "business.invoice_due": "billing.issue",
  "business.document_due": "documents.review",
});

export const NOTICE_SEVERITIES = ["info", "warning", "critical"] as const;
export type NoticeSeverity = (typeof NOTICE_SEVERITIES)[number];
