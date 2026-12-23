"use client";

import { useCallback, useEffect, useState } from "react";

interface ModuleLiveAction {
  action: string;
  nodeId: string | null;
  pageKey: string;
  locale: string;
  path: string;
  releaseId: string;
}

interface ModuleSummary {
  key: string;
  version: string;
  requires: Array<{ key: string; version: string }>;
  provides: Record<string, unknown>;
  activation: {
    state: "inactive" | "active" | "failed";
    generation: number;
    config: Record<string, unknown>;
  };
  dependencies: string[];
  dependants: string[];
  blockedBy: string[];
  liveActions: ModuleLiveAction[];
  source: "builtin" | "third-party";
  extensionKey: string | null;
}

interface ModuleListResponse {
  modules: ModuleSummary[];
  registeredRoutes: string[];
  registeredSearch: string[];
  policyRevision: number;
}

function routesOf(module: ModuleSummary): string[] {
  const routes = module.provides.routes;
  return Array.isArray(routes)
    ? routes.filter((route): route is string => typeof route === "string")
    : [];
}

export default function ModulesPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [modules, setModules] = useState<ModuleSummary[]>([]);
  const [routes, setRoutes] = useState<string[]>([]);
  const [search, setSearch] = useState<string[]>([]);
  const [policyRevision, setPolicyRevision] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/modules", { credentials: "same-origin" });
    if (response.status === 401) {
      window.location.assign("/sign-in");
      return;
    }
    if (!response.ok) {
      setError("You do not have access to manage modules for this installation.");
      return;
    }
    const data = (await response.json()) as ModuleListResponse;
    setModules(data.modules);
    setRoutes(data.registeredRoutes);
    setSearch(data.registeredSearch);
    setPolicyRevision(data.policyRevision);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json()) as { user?: { email?: string } } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (cancelled) return;
        setEmail(session.user.email ?? "");
        await load();
      } catch {
        if (!cancelled) setError("Modules could not be loaded. Check the connection and reload.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function transition(module: ModuleSummary, target: "active" | "inactive") {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/modules/${encodeURIComponent(module.key)}/transition`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ target, generation: module.activation.generation }),
      });
      const data = (await response.json().catch(() => null)) as {
        state?: string;
        generation?: number;
        message?: string;
      } | null;
      if (!response.ok) {
        if (response.status === 401) {
          window.location.assign("/sign-in");
          return;
        }
        setError(
          data?.message ?? "The module transition failed. Refresh to review the current state.",
        );
        return;
      }
      setMessage(
        `${module.key} is now ${data?.state ?? target} at generation ${data?.generation ?? "?"}.`,
      );
      await load();
    } catch {
      setError("The module transition failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Modules</h1>
        <p role="status">Loading modules…</p>
      </>
    );
  }

  return (
    <>
      <h1>Modules</h1>
      <p>
        Signed in as <strong>{email}</strong>. Policy revision: {policyRevision ?? "unknown"}.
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
      <section aria-labelledby="registered-heading">
        <h2 id="registered-heading">Registered routes</h2>
        <ul>
          {routes.map((route) => (
            <li key={route}>{route}</li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="registered-search-heading">
        <h2 id="registered-search-heading">Registered search</h2>
        <ul>
          {search.map((entry) => (
            <li key={entry}>{entry}</li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="modules-heading">
        <h2 id="modules-heading">Installed modules</h2>
        <ul className="session-list">
          {modules.map((module) => (
            <li key={module.key}>
              <strong>{module.key}</strong> v{module.version} —{" "}
              <strong>{module.activation.state}</strong> · generation {module.activation.generation}{" "}
              · source {module.source}
              {module.extensionKey ? ` (${module.extensionKey})` : ""}
              <div>Dependencies: {module.dependencies.join(", ") || "none"}</div>
              <div>Dependants: {module.dependants.join(", ") || "none"}</div>
              {module.blockedBy.length > 0 ? (
                <div>Active dependants blocking disable: {module.blockedBy.join(", ")}</div>
              ) : null}
              <div>Routes: {routesOf(module).join(", ") || "none"}</div>
              <div>
                Search registrations:
                {Array.isArray(module.provides.searchRegistrations)
                  ? ` ${(module.provides.searchRegistrations as string[]).join(", ")}`
                  : " none"}
              </div>
              {module.liveActions.length > 0 ? (
                <div>
                  Published actions:{" "}
                  {module.liveActions
                    .map((action) => `${action.action} (${action.pageKey} ${action.path})`)
                    .join(", ")}
                </div>
              ) : null}
              <div>Config: {JSON.stringify(module.activation.config)}</div>
              {module.activation.state === "active" ? (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void transition(module, "inactive")}
                >
                  Disable {module.key}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void transition(module, "active")}
                >
                  Enable {module.key}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
