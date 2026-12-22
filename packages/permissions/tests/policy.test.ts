import { describe, expect, it } from "vitest";
import {
  evaluatePolicy,
  evaluateResourceAccess,
  OWNER_BOOTSTRAP_RULES,
  type PolicyScope,
  type PolicySnapshot,
} from "../src/index";

const snapshot: PolicySnapshot = {
  revision: 3,
  roles: [{ id: "role-owner", name: "owner", system: true }],
  rules: OWNER_BOOTSTRAP_RULES.map((rule, index) => ({
    id: `rule-${index}`,
    roleId: "role-owner",
    ability: rule.ability,
    scope: rule.scope,
  })),
  grants: [{ id: "grant-1", userId: "user-owner", roleId: "role-owner", scopeKey: "installation" }],
};

describe("K03 minimal policy boundary", () => {
  it("allows an explicit matching grant and ability", () => {
    expect(
      evaluatePolicy(snapshot, {
        userId: "user-owner",
        ability: "health.inspect",
        scopeKey: "installation",
      }),
    ).toEqual({ allowed: true, reason: "matched", policyRevision: 3 });
  });

  it("defaults to deny for unknown users, abilities and scopes", () => {
    expect(
      evaluatePolicy(snapshot, {
        userId: "user-unknown",
        ability: "health.inspect",
        scopeKey: "installation",
      }),
    ).toEqual({ allowed: false, reason: "no_grant", policyRevision: 3 });
    expect(
      evaluatePolicy(snapshot, {
        userId: "user-owner",
        ability: "roles.deleteEverything",
        scopeKey: "installation",
      }),
    ).toEqual({ allowed: false, reason: "no_rule", policyRevision: 3 });
    expect(
      evaluatePolicy(snapshot, {
        userId: "user-owner",
        ability: "health.inspect",
        scopeKey: "other-installation",
      }),
    ).toEqual({ allowed: false, reason: "scope_mismatch", policyRevision: 3 });
  });

  it("does not grant access from a missing role", () => {
    expect(
      evaluatePolicy(
        {
          ...snapshot,
          roles: [],
        },
        { userId: "user-owner", ability: "health.inspect", scopeKey: "installation" },
      ),
    ).toEqual({ allowed: false, reason: "no_role", policyRevision: 3 });
  });

  it("uses explicit abilities, not hardcoded role names", () => {
    expect(
      evaluatePolicy(
        {
          revision: 1,
          roles: [{ id: "r1", name: "owner", system: true }],
          rules: [],
          grants: [{ id: "g1", userId: "u1", roleId: "r1", scopeKey: "installation" }],
        },
        { userId: "u1", ability: "health.inspect", scopeKey: "installation" },
      ).allowed,
    ).toBe(false);
  });
});

describe("M51.B resource scopes", () => {
  const resource = {
    resourceType: "scope_record",
    resourceId: "rec-1",
    businessKey: "business-acme",
    locationKey: "branch-a",
    ownerUserId: "portal-a",
    assignedUserId: "staff-assigned",
  };
  function snapshotFor(
    scope: PolicyScope,
    grantScopeKey: string,
    userId = "staff",
  ): PolicySnapshot {
    return {
      revision: 4,
      roles: [{ id: "role-1", name: "custom", system: false }],
      rules: [{ id: "rule-1", roleId: "role-1", ability: "records.read", scope }],
      grants: [{ id: "grant-1", userId, roleId: "role-1", scopeKey: grantScopeKey }],
    };
  }

  it("business scope allows matching business across locations and denies other businesses", () => {
    const snapshot = snapshotFor("business", "business-acme");
    expect(
      evaluateResourceAccess(snapshot, { userId: "staff", ability: "records.read", resource }),
    ).toEqual({ allowed: true, reason: "matched", policyRevision: 4 });
    expect(
      evaluateResourceAccess(snapshot, {
        userId: "staff",
        ability: "records.read",
        resource: { ...resource, businessKey: "business-other" },
      }),
    ).toEqual({ allowed: false, reason: "scope_mismatch", policyRevision: 4 });
  });

  it("location and legacy branch scopes match only the granted location", () => {
    const scopes: PolicyScope[] = ["location", "branch"];
    for (const scope of scopes) {
      const snapshot = snapshotFor(scope, "branch-a");
      expect(
        evaluateResourceAccess(snapshot, { userId: "staff", ability: "records.read", resource })
          .allowed,
      ).toBe(true);
      expect(
        evaluateResourceAccess(snapshot, {
          userId: "staff",
          ability: "records.read",
          resource: { ...resource, locationKey: "branch-b" },
        }),
      ).toEqual({ allowed: false, reason: "scope_mismatch", policyRevision: 4 });
    }
  });

  it("assigned scope requires the resource to be assigned to the actor", () => {
    const base = snapshotFor("assigned", "branch-a", "staff-assigned");
    const snapshot: PolicySnapshot = {
      ...base,
      grants: [
        ...base.grants,
        { id: "grant-2", userId: "other-staff", roleId: "role-1", scopeKey: "branch-a" },
      ],
    };
    expect(
      evaluateResourceAccess(snapshot, {
        userId: "staff-assigned",
        ability: "records.read",
        resource,
      }).allowed,
    ).toBe(true);
    expect(
      evaluateResourceAccess(snapshot, {
        userId: "other-staff",
        ability: "records.read",
        resource,
      }),
    ).toEqual({ allowed: false, reason: "not_assigned", policyRevision: 4 });
  });

  it("self scope allows the owner and denies sibling records", () => {
    const base = snapshotFor("self", "self", "portal-a");
    const snapshot: PolicySnapshot = {
      ...base,
      grants: [
        ...base.grants,
        { id: "grant-2", userId: "portal-b", roleId: "role-1", scopeKey: "self" },
      ],
    };
    expect(
      evaluateResourceAccess(snapshot, { userId: "portal-a", ability: "records.read", resource })
        .allowed,
    ).toBe(true);
    expect(
      evaluateResourceAccess(snapshot, {
        userId: "portal-b",
        ability: "records.read",
        resource,
      }),
    ).toEqual({ allowed: false, reason: "not_owner", policyRevision: 4 });
  });

  it("evaluatePolicy delegates to resource scope rules when a resource is supplied", () => {
    const base = snapshotFor("self", "self", "portal-a");
    const snapshot: PolicySnapshot = {
      ...base,
      grants: [
        ...base.grants,
        { id: "grant-2", userId: "portal-b", roleId: "role-1", scopeKey: "self" },
      ],
    };
    expect(
      evaluatePolicy(snapshot, {
        userId: "portal-b",
        ability: "records.read",
        scopeKey: "self",
        resource,
      }),
    ).toEqual({ allowed: false, reason: "not_owner", policyRevision: 4 });
  });
});
