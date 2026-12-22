import { describe, expect, it } from "vitest";
import { evaluatePolicy, OWNER_BOOTSTRAP_RULES, type PolicySnapshot } from "../src/index";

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
