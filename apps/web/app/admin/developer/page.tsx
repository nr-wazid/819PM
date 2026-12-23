"use client";

import { useCallback, useEffect, useState } from "react";

interface Operation {
  id: string;
  method: string;
  path: string;
  summary: string;
  mutation: boolean;
  requiresIntent: boolean;
  requiresIdempotency: boolean;
  grant: { kind: string; key: string };
  requestSchema: Record<string, unknown>;
  responseSchema: Record<string, unknown>;
  examples: { request: unknown; response: unknown; markedAsExample: boolean };
}

interface ExtensionSummary {
  key: string;
  version: string;
  trust: string;
  state: string;
  revision: number;
  manifest: { displayName: string; scopes: string[]; permissions: string[] };
}

interface PreviewResult {
  compatible: boolean;
  issues: Array<{ code: string; field: string | null; message: string }>;
  requiredScopes: string[];
  requiredPermissions: string[];
  changes: {
    currentVersion: string | null;
    nextVersion: string;
    replaces: boolean;
    declarative: boolean;
    routeCount: number;
    jobCount: number;
  };
  pendingJobs: number;
}

const EXAMPLE_MANIFEST = JSON.stringify(
  {
    apiMajor: 1,
    key: "example-extension",
    version: "1.0.0",
    displayName: "Example extension",
    scopes: ["content.read"],
    permissions: ["content.read"],
  },
  null,
  2,
);

export default function DeveloperToolsPage() {
  const [contractVersion, setContractVersion] = useState("");
  const [operations, setOperations] = useState<Operation[]>([]);
  const [extensions, setExtensions] = useState<ExtensionSummary[]>([]);
  const [traceQuery, setTraceQuery] = useState("");
  const [traceResult, setTraceResult] = useState<unknown>(null);
  const [manifestText, setManifestText] = useState(EXAMPLE_MANIFEST);
  const [trust, setTrust] = useState<"untrusted" | "trusted">("untrusted");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [confirmInstall, setConfirmInstall] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [operationsRes, extensionsRes] = await Promise.all([
        fetch("/api/v1/developer/operations", { credentials: "same-origin" }),
        fetch("/api/v1/developer/extensions", { credentials: "same-origin" }),
      ]);
      if (operationsRes.ok) {
        const data = (await operationsRes.json()) as {
          contractVersion: string;
          operations: Operation[];
        };
        setContractVersion(data.contractVersion);
        setOperations(data.operations);
      }
      if (extensionsRes.ok) {
        const data = (await extensionsRes.json()) as { extensions: ExtensionSummary[] };
        setExtensions(data.extensions);
      }
    } catch {
      setError("Developer operations could not be loaded.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function previewExtension() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      let manifest: unknown;
      try {
        manifest = JSON.parse(manifestText);
      } catch {
        setError("Manifest must be valid JSON.");
        return;
      }
      const response = await fetch("/api/v1/developer/extensions/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ manifest, trust }),
      });
      const data = (await response.json().catch(() => null)) as
        | PreviewResult
        | { message?: string }
        | null;
      if (!response.ok) {
        setError((data as { message?: string } | null)?.message ?? "Preview failed.");
        setPreview(null);
        return;
      }
      setPreview(data as PreviewResult);
    } catch {
      setError("Extension preview failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function installExtension() {
    if (busy || !preview?.compatible || !confirmInstall) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      let manifest: unknown;
      try {
        manifest = JSON.parse(manifestText);
      } catch {
        setError("Manifest must be valid JSON.");
        return;
      }
      const key =
        typeof crypto.randomUUID === "function"
          ? `ui-${crypto.randomUUID()}`
          : `ui-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const response = await fetch("/api/v1/developer/extensions/install", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-sbp-intent": "developer.extension.install",
          "idempotency-key": key,
        },
        credentials: "same-origin",
        body: JSON.stringify({ manifest, trust }),
      });
      const data = (await response.json().catch(() => null)) as
        | { extension?: { key: string; version: string } }
        | { message?: string }
        | null;
      if (!response.ok) {
        setError((data as { message?: string } | null)?.message ?? "Install failed.");
        return;
      }
      const installed = (data as { extension?: { key: string; version: string } }).extension;
      setMessage(`Installed ${installed?.key ?? "extension"} v${installed?.version ?? "?"}.`);
      setConfirmInstall(false);
      await load();
    } catch {
      setError("Extension install failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function inspectTrace() {
    if (busy || traceQuery.trim().length === 0) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/developer/traces/${encodeURIComponent(traceQuery.trim())}`,
        { credentials: "same-origin" },
      );
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setError((data as { message?: string } | null)?.message ?? "Trace lookup failed.");
        setTraceResult(null);
        return;
      }
      setTraceResult(data);
    } catch {
      setError("Trace lookup failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Developer tools</h1>
      <p>
        Explorer contract version {contractVersion || "unavailable"}. Schemas are generated from the
        shipping versioned contracts; example payloads are explicitly marked as examples and are
        never live secret values.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="explorer-heading">
        <h2 id="explorer-heading">API explorer</h2>
        <ul>
          {operations.map((operation) => (
            <li key={operation.id}>
              <strong>
                {operation.method} {operation.path}
              </strong>{" "}
              — {operation.summary} · grant {operation.grant.kind}:{operation.grant.key}
              {operation.mutation
                ? ` · mutation (intent ${operation.requiresIntent ? "required" : "optional"}, idempotency ${operation.requiresIdempotency ? "required" : "optional"})`
                : " · read"}
              <details>
                <summary>Request and response schemas</summary>
                <pre>{JSON.stringify(operation.requestSchema)}</pre>
                <pre>{JSON.stringify(operation.responseSchema)}</pre>
                <p>Example only (not a live response):</p>
                <pre>{JSON.stringify(operation.examples)}</pre>
              </details>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="trace-heading">
        <h2 id="trace-heading">Trace inspector</h2>
        <label htmlFor="trace-id">Correlation ID</label>
        <input
          id="trace-id"
          type="text"
          value={traceQuery}
          onChange={(event) => setTraceQuery(event.target.value)}
        />
        <button
          type="button"
          disabled={busy || traceQuery.trim().length === 0}
          onClick={() => void inspectTrace()}
        >
          Inspect trace
        </button>
        {traceResult ? (
          <pre>{JSON.stringify(traceResult, null, 2)}</pre>
        ) : (
          <p>
            Enter a correlation ID to inspect redacted operations, events and webhook deliveries.
          </p>
        )}
      </section>

      <section aria-labelledby="extensions-heading">
        <h2 id="extensions-heading">Extensions</h2>
        <ul>
          {extensions.map((extension) => (
            <li key={extension.key}>
              <strong>{extension.key}</strong> v{extension.version} · {extension.trust} ·{" "}
              {extension.state} · revision {extension.revision} · scopes{" "}
              {extension.manifest.scopes.join(", ") || "none"} · permissions{" "}
              {extension.manifest.permissions.join(", ") || "none"}
            </li>
          ))}
        </ul>
        <label htmlFor="extension-manifest">Manifest JSON</label>
        <textarea
          id="extension-manifest"
          rows={8}
          value={manifestText}
          onChange={(event) => setManifestText(event.target.value)}
        />
        <label htmlFor="extension-trust">Trust</label>
        <select
          id="extension-trust"
          value={trust}
          onChange={(event) => setTrust(event.target.value === "trusted" ? "trusted" : "untrusted")}
        >
          <option value="untrusted">untrusted (declarative only)</option>
          <option value="trusted">trusted</option>
        </select>
        <button type="button" disabled={busy} onClick={() => void previewExtension()}>
          Preview extension
        </button>
        {preview ? (
          <div>
            <p role="status">
              {preview.compatible ? "Compatible" : "Incompatible"} · required scopes{" "}
              {preview.requiredScopes.join(", ") || "none"} · required permissions{" "}
              {preview.requiredPermissions.join(", ") || "none"} · pending jobs{" "}
              {preview.pendingJobs}
            </p>
            <ul>
              {preview.issues.map((issue) => (
                <li key={`${issue.code}-${issue.field ?? "root"}`}>
                  {issue.field ?? "manifest"}: {issue.message}
                </li>
              ))}
            </ul>
            <p>
              Changes:{" "}
              {preview.changes.replaces
                ? `replace ${preview.changes.currentVersion} with `
                : "install "}
              {preview.changes.nextVersion} · declarative{" "}
              {preview.changes.declarative ? "yes" : "no"} · {preview.changes.routeCount} routes ·{" "}
              {preview.changes.jobCount} jobs
            </p>
            <label>
              <input
                type="checkbox"
                checked={confirmInstall}
                onChange={(event) => setConfirmInstall(event.target.checked)}
              />{" "}
              Confirm explicit extension install with idempotency key
            </label>
            <button
              type="button"
              disabled={busy || !preview.compatible || !confirmInstall}
              onClick={() => void installExtension()}
            >
              Install extension
            </button>
          </div>
        ) : null}
      </section>
    </>
  );
}
