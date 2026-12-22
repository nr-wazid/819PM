"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface RoleRule {
  ability: string;
  scope: string;
}

interface RoleSummary {
  id: string;
  name: string;
  system: boolean;
  rules: RoleRule[];
}

interface RoleListResponse {
  roles: RoleSummary[];
  policyRevision: number;
}

interface RolePreview {
  roleId: string;
  roleName: string;
  scopeKey: string;
  abilities: string[];
  policyRevision: number;
}

interface SessionUser {
  user?: { id: string; email: string };
}

export default function RolesPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<RoleSummary[]>([]);
  const [policyRevision, setPolicyRevision] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [selectedRole, setSelectedRole] = useState("receptionist");
  const [scopeKey, setScopeKey] = useState("branch-a");
  const [preview, setPreview] = useState<RolePreview | null>(null);
  const [roleNameInput, setRoleNameInput] = useState("");
  const [roleRulesInput, setRoleRulesInput] = useState("records.read:business");

  const loadRoles = useCallback(async () => {
    const response = await fetch("/api/v1/roles", { credentials: "same-origin" });
    if (response.status === 401) {
      window.location.assign("/sign-in");
      return;
    }
    if (!response.ok) {
      setError("You do not have access to manage roles for this installation.");
      setRoles([]);
      return;
    }
    const data = (await response.json()) as RoleListResponse;
    setRoles(data.roles);
    setPolicyRevision(data.policyRevision);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        if (!sessionResponse.ok && sessionResponse.status !== 200) {
          window.location.assign("/sign-in");
          return;
        }
        const session = (await sessionResponse.json()) as SessionUser | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (cancelled) return;
        setEmail(session.user.email);
        await loadRoles();
      } catch {
        if (!cancelled) setError("Roles could not be loaded. Check the connection and reload.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [loadRoles]);

  async function saveRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    const name = roleNameInput.trim();
    const rules = roleRulesInput
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => {
        const separator = line.lastIndexOf(":");
        if (separator <= 0) return null;
        return {
          ability: line.slice(0, separator).trim(),
          scope: line.slice(separator + 1).trim(),
        };
      });
    if (
      !name ||
      rules.length === 0 ||
      rules.some((rule) => rule === null || !rule.ability || !rule.scope)
    ) {
      setError(
        "Enter a role name and one rule per line as ability:scope (for example records.read:business).",
      );
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/v1/roles", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ name, rules }),
      });
      const data = (await response.json().catch(() => null)) as {
        policyRevision?: number;
        code?: string;
        changed?: boolean;
        message?: string;
      } | null;
      if (!response.ok) {
        if (response.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setError(
          data?.code === "ROLE_SYSTEM"
            ? "System roles cannot be changed."
            : (data?.message ??
                "The role could not be saved. Check the name, abilities and scopes."),
        );
        return;
      }
      setPolicyRevision(data?.policyRevision ?? policyRevision);
      setSelectedRole(name);
      setMessage(
        data?.changed === false
          ? `Role ${name} already has those rules. Policy revision ${data?.policyRevision}.`
          : `Role ${name} saved. Policy revision ${data?.policyRevision}.`,
      );
      await loadRoles();
    } catch {
      setError("The role could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/roles/${encodeURIComponent(selectedRole)}/preview?scopeKey=${encodeURIComponent(scopeKey)}`,
        { credentials: "same-origin" },
      );
      if (!response.ok) {
        setPreview(null);
        setError("Rights could not be previewed. Check the role and scope, then try again.");
        return;
      }
      setPreview((await response.json()) as RolePreview);
    } catch {
      setPreview(null);
      setError("Rights could not be previewed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitGrant(enable: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const form = document.getElementById("grant-form") as HTMLFormElement | null;
    const formData = form ? new FormData(form) : null;
    const userId = String(formData?.get("userId") ?? "").trim();
    const grantRole = String(formData?.get("role") ?? selectedRole);
    const grantScope = String(formData?.get("scopeKey") ?? scopeKey).trim();
    if (!userId || !grantRole || !grantScope) {
      setError("Enter a user ID, role and scope.");
      setBusy(false);
      return;
    }
    try {
      const response = await fetch(`/api/v1/roles/${encodeURIComponent(grantRole)}/grants`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ userId, scopeKey: grantScope, enabled: enable }),
      });
      const data = (await response.json().catch(() => null)) as {
        policyRevision?: number;
        code?: string;
        message?: string;
      } | null;
      if (!response.ok) {
        if (response.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setError(
          data?.code === "LAST_OWNER"
            ? "At least one owner grant must remain. Grant the owner role to another account first."
            : (data?.message ?? "The grant could not be changed. Try again."),
        );
        return;
      }
      setPolicyRevision(data?.policyRevision ?? policyRevision);
      setMessage(
        enable
          ? `Access granted at ${grantScope}. Policy revision ${data?.policyRevision}.`
          : `Access revoked at ${grantScope}. Policy revision ${data?.policyRevision}.`,
      );
      if (!enable) {
        // Clear any preview that may show the revoked rights.
        setPreview(null);
      }
      await loadRoles();
    } catch {
      setError("The grant could not be changed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Roles and access</h1>
        <p role="status">Loading roles…</p>
      </>
    );
  }

  return (
    <>
      <h1>Roles and access</h1>
      <p>
        Signed in as <strong>{email}</strong>. Current policy revision:{" "}
        <strong>{policyRevision ?? "unknown"}</strong>.
      </p>
      <p>
        <a href="/account">Back to account and devices</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="roles-heading">
        <h2 id="roles-heading">Roles</h2>
        <ul className="session-list">
          {roles.map((role) => (
            <li key={role.id}>
              <strong>{role.name}</strong>
              {role.system ? " · system role" : ""}
              <div>
                Abilities:{" "}
                {role.rules.map((rule) => `${rule.ability} (${rule.scope})`).join(", ") || "none"}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="preview-heading">
        <h2 id="preview-heading">Preview role rights</h2>
        <form onSubmit={handlePreview} aria-busy={busy}>
          <div>
            <label htmlFor="preview-role">Role</label>
            <select
              id="preview-role"
              name="previewRole"
              value={selectedRole}
              onChange={(event) => setSelectedRole(event.target.value)}
            >
              {Array.from(
                new Set([
                  "receptionist",
                  "portal",
                  ...roles.map((role) => role.name),
                  selectedRole,
                ]),
              ).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="preview-scope">
              Scope key
              <span className="field-note">
                installation, branch-a, business-acme, assigned or self
              </span>
            </label>
            <input
              id="preview-scope"
              name="previewScope"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={scopeKey}
              onChange={(event) => setScopeKey(event.target.value)}
              required
            />
          </div>
          <button type="submit" disabled={busy}>
            {busy ? "Checking…" : "Preview rights"}
          </button>
        </form>
        {preview ? (
          <div aria-live="polite">
            <p>
              <strong>{preview.roleName}</strong> at <strong>{preview.scopeKey}</strong> can:
            </p>
            <ul>
              {preview.abilities.map((ability) => (
                <li key={ability}>{ability}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="delegated-role-heading">
        <h2 id="delegated-role-heading">Create or update a delegated role</h2>
        <p>
          Rules combine an explicit ability with a scope: installation, business, location, branch,
          assigned or self. System roles cannot be changed.
        </p>
        <form onSubmit={saveRole} aria-busy={busy}>
          <div>
            <label htmlFor="role-name">Role name</label>
            <input
              id="role-name"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={roleNameInput}
              onChange={(event) => setRoleNameInput(event.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="role-rules">
              Rules (one per line: ability:scope)
              <span className="field-note">For example records.read:business</span>
            </label>
            <textarea
              id="role-rules"
              rows={4}
              spellCheck={false}
              value={roleRulesInput}
              onChange={(event) => setRoleRulesInput(event.target.value)}
              required
            />
          </div>
          <button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save role"}
          </button>
        </form>
      </section>

      <section aria-labelledby="grant-heading">
        <h2 id="grant-heading">Grant or revoke access</h2>
        <p>
          Owner protection: at least one owner grant must remain. To hand over the business, grant
          the owner role to another account before removing the current owner.
        </p>
        <form id="grant-form" aria-busy={busy}>
          <div>
            <label htmlFor="grant-user">User ID</label>
            <input
              id="grant-user"
              name="userId"
              type="text"
              autoComplete="off"
              spellCheck={false}
              required
            />
          </div>
          <div>
            <label htmlFor="grant-role">Role</label>
            <select id="grant-role" name="role" defaultValue={selectedRole}>
              {Array.from(
                new Set([
                  "receptionist",
                  "portal",
                  "owner",
                  ...roles.map((role) => role.name),
                  selectedRole,
                ]),
              ).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="grant-scope">Scope key</label>
            <input
              id="grant-scope"
              name="scopeKey"
              type="text"
              autoComplete="off"
              spellCheck={false}
              defaultValue={scopeKey}
              required
            />
          </div>
          <div>
            <button type="button" disabled={busy} onClick={() => void submitGrant(true)}>
              Grant access
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void submitGrant(false)}
            >
              Revoke access
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
