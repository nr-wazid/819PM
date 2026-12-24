"use client";

import { ShieldCheck, Users } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/ui/card";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { LinkButton } from "@/ui/link-button";
import { NativeSelect } from "@/ui/native-select";
import { PageHeader } from "@/ui/page-header";
import { Skeleton } from "@/ui/skeleton";
import { StatusMessage } from "@/ui/status-message";
import { Textarea } from "@/ui/textarea";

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
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          title="Roles and access"
          description="Review, preview and delegate scoped abilities for staff and portal accounts."
        />
        <Card>
          <CardContent className="space-y-3 p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading roles…
            </p>
            <Skeleton className="h-11 w-2/3" />
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Roles and access"
        description={
          <>
            Signed in as <strong>{email}</strong>. Current policy revision:{" "}
            <strong>{policyRevision ?? "unknown"}</strong>.
          </>
        }
        actions={
          <LinkButton href="/account" variant="outline">
            Back to account and devices
          </LinkButton>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Access change failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <StatusMessage tone="success" title="Policy updated">
          {message}
        </StatusMessage>
      ) : null}

      <section aria-labelledby="roles-heading">
        <Card>
          <CardHeader>
            <CardTitle id="roles-heading" className="flex items-center gap-2">
              <Users aria-hidden="true" className="size-4 text-muted-foreground" />
              Roles
            </CardTitle>
            <CardDescription>
              System and delegated roles with their current abilities and scopes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {roles.length === 0 ? (
              <p className="my-0 text-sm text-muted-foreground">No roles loaded yet.</p>
            ) : (
              <ul className="m-0 grid list-none gap-3 p-0">
                {roles.map((role) => (
                  <li
                    key={role.id}
                    className="rounded-lg border border-border bg-background/40 p-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>{role.name}</strong>
                      {role.system ? <Badge variant="secondary">system role</Badge> : null}
                    </div>
                    <p className="my-1 text-sm text-muted-foreground">
                      Abilities:{" "}
                      {role.rules.map((rule) => `${rule.ability} (${rule.scope})`).join(", ") ||
                        "none"}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="preview-heading">
        <Card>
          <CardHeader>
            <CardTitle id="preview-heading">Preview role rights</CardTitle>
            <CardDescription>
              Check the effective abilities for a role at a specific scope key before granting
              access.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              className="m-0 grid gap-4 sm:grid-cols-2"
              onSubmit={handlePreview}
              aria-busy={busy}
            >
              <Field label="Role" htmlFor="preview-role">
                <NativeSelect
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
                </NativeSelect>
              </Field>
              <Field
                label="Scope key"
                htmlFor="preview-scope"
                required
                hint="installation, branch-a, business-acme, assigned or self"
              >
                <Input
                  id="preview-scope"
                  name="previewScope"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={scopeKey}
                  onChange={(event) => setScopeKey(event.target.value)}
                  required
                />
              </Field>
              <div className="sm:col-span-2">
                <Button type="submit" disabled={busy}>
                  {busy ? "Checking…" : "Preview rights"}
                </Button>
              </div>
            </form>
            {preview ? (
              <div
                aria-live="polite"
                className="rounded-lg border border-border bg-background/40 p-4 text-sm"
              >
                <p className="my-0">
                  <strong>{preview.roleName}</strong> at <strong>{preview.scopeKey}</strong> can:
                </p>
                <ul className="my-2 grid list-disc gap-1 pl-5">
                  {preview.abilities.map((ability) => (
                    <li key={ability}>{ability}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="delegated-role-heading">
        <Card>
          <CardHeader>
            <CardTitle id="delegated-role-heading">Create or update a delegated role</CardTitle>
            <CardDescription>
              Rules combine an explicit ability with a scope: installation, business, location,
              branch, assigned or self. System roles cannot be changed.
            </CardDescription>
          </CardHeader>
          <form className="m-0 grid gap-4" onSubmit={saveRole} aria-busy={busy}>
            <CardContent className="grid gap-4">
              <Field label="Role name" htmlFor="role-name" required>
                <Input
                  id="role-name"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={roleNameInput}
                  onChange={(event) => setRoleNameInput(event.target.value)}
                  required
                />
              </Field>
              <Field
                label="Rules (one per line: ability:scope)"
                htmlFor="role-rules"
                required
                hint="For example records.read:business"
              >
                <Textarea
                  id="role-rules"
                  rows={4}
                  spellCheck={false}
                  value={roleRulesInput}
                  onChange={(event) => setRoleRulesInput(event.target.value)}
                  required
                />
              </Field>
            </CardContent>
            <CardFooter>
              <Button type="submit" disabled={busy}>
                {busy ? "Saving…" : "Save role"}
              </Button>
            </CardFooter>
          </form>
        </Card>
      </section>

      <section aria-labelledby="grant-heading">
        <Card>
          <CardHeader>
            <CardTitle id="grant-heading" className="flex items-center gap-2">
              <ShieldCheck aria-hidden="true" className="size-4 text-muted-foreground" />
              Grant or revoke access
            </CardTitle>
            <CardDescription>
              Owner protection: at least one owner grant must remain. To hand over the business,
              grant the owner role to another account before removing the current owner.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form id="grant-form" className="m-0 grid gap-4" aria-busy={busy}>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="User ID" htmlFor="grant-user" required>
                  <Input
                    id="grant-user"
                    name="userId"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    required
                  />
                </Field>
                <Field label="Role" htmlFor="grant-role">
                  <NativeSelect id="grant-role" name="role" defaultValue={selectedRole}>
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
                  </NativeSelect>
                </Field>
                <Field label="Scope key" htmlFor="grant-scope" required>
                  <Input
                    id="grant-scope"
                    name="scopeKey"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    defaultValue={scopeKey}
                    required
                  />
                </Field>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={busy} onClick={() => void submitGrant(true)}>
                  Grant access
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void submitGrant(false)}
                >
                  Revoke access
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
