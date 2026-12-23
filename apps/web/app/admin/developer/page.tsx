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
    componentCount: number;
    adminPageCount: number;
    widgetCount: number;
    actionCount: number;
    providerCount: number;
    permissionCount: number;
    subscriberCount: number;
    registrationCount: number;
  };
  pendingJobs: number;
}

interface DeveloperSdk {
  contractVersion: string;
  apiMajor: number;
  kinds: string[];
  contracts: Record<string, { schema: Record<string, unknown>; example: Record<string, unknown> }>;
  installed: Array<{
    extensionKey: string;
    version: string;
    trust: string;
    state: string;
    declarations: Record<string, string[]>;
  }>;
  rules: Record<string, boolean>;
}

interface ApiCredentialSummary {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  state: "active" | "revoked";
  expiresAt: number | null;
  createdAt: number;
  rotatedAt: number | null;
  revokedAt: number | null;
  updatedAt: number;
  revision: number;
}

interface ConnectionSummary {
  id: string;
  kind: string;
  provider: string;
  label: string;
  state: string;
}

interface OutboundSubscription {
  id: string;
  connectionId: string;
  url: string;
  eventTypes: string[];
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

interface DeliveryDisposition {
  eventId: string;
  disposition: string;
  jobState: string | null;
  attempts: Array<{ attempt: number; status: string; at: number }>;
}

const API_SCOPES = [
  "connections.read",
  "deliveries.read",
  "subscriptions.read",
  "subscriptions.manage",
  "deliveries.retry",
] as const;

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
  const [sdk, setSdk] = useState<DeveloperSdk | null>(null);
  const [traceQuery, setTraceQuery] = useState("");
  const [traceResult, setTraceResult] = useState<unknown>(null);
  const [manifestText, setManifestText] = useState(EXAMPLE_MANIFEST);
  const [trust, setTrust] = useState<"untrusted" | "trusted">("untrusted");
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [confirmInstall, setConfirmInstall] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [credentials, setCredentials] = useState<ApiCredentialSummary[]>([]);
  const [connections, setConnections] = useState<ConnectionSummary[]>([]);
  const [selectedConnectionId, setSelectedConnectionId] = useState("");
  const [subscription, setSubscription] = useState<OutboundSubscription | null>(null);
  const [credentialName, setCredentialName] = useState("Integration operator");
  const [credentialScopes, setCredentialScopes] = useState<string[]>([
    "connections.read",
    "deliveries.read",
  ]);
  const [issuedToken, setIssuedToken] = useState("");
  const [subscriptionUrl, setSubscriptionUrl] = useState("");
  const [subscriptionEvents, setSubscriptionEvents] = useState("integration.checked");
  const [reretryEventId, setReretryEventId] = useState("");
  const [retryDisposition, setRetryDisposition] = useState<DeliveryDisposition | null>(null);

  const load = useCallback(async () => {
    try {
      const [operationsRes, extensionsRes, sdkRes, credentialsRes, connectionsRes] =
        await Promise.all([
          fetch("/api/v1/developer/operations", { credentials: "same-origin" }),
          fetch("/api/v1/developer/extensions", { credentials: "same-origin" }),
          fetch("/api/v1/developer/sdk", { credentials: "same-origin" }),
          fetch("/api/v1/api-credentials", { credentials: "same-origin" }),
          fetch("/api/v1/connections", { credentials: "same-origin" }),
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
      if (sdkRes.ok) {
        setSdk((await sdkRes.json()) as DeveloperSdk);
      }
      if (credentialsRes.ok) {
        const data = (await credentialsRes.json()) as {
          credentials: ApiCredentialSummary[];
        };
        setCredentials(data.credentials);
      }
      if (connectionsRes.ok) {
        const data = (await connectionsRes.json()) as {
          connections: ConnectionSummary[];
        };
        setConnections(data.connections);
        if (data.connections.length > 0) {
          setSelectedConnectionId((current) => current || data.connections[0]?.id || "");
        }
      }
    } catch {
      setError("Developer operations could not be loaded.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadSubscription = useCallback(async (connectionId: string) => {
    if (!connectionId) {
      setSubscription(null);
      return;
    }
    const response = await fetch(
      `/api/v1/connections/${encodeURIComponent(connectionId)}/subscription`,
      { credentials: "same-origin" },
    );
    if (!response.ok) {
      setSubscription(null);
      return;
    }
    const data = (await response.json()) as { subscription: OutboundSubscription };
    setSubscription(data.subscription);
    setSubscriptionUrl(data.subscription.url);
    setSubscriptionEvents(data.subscription.eventTypes.join(", "));
  }, []);

  useEffect(() => {
    void loadSubscription(selectedConnectionId);
  }, [loadSubscription, selectedConnectionId]);

  async function createCredential() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/api-credentials", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          name: credentialName.trim(),
          scopes: credentialScopes,
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        token?: string;
        credential?: ApiCredentialSummary;
        message?: string;
      } | null;
      if (!response.ok) {
        setError(data?.message ?? "Scoped API key could not be created.");
        return;
      }
      setIssuedToken(data?.token ?? "");
      setMessage("Scoped API key created. Copy the token now; it is shown only once.");
      setCredentialName("");
      await load();
    } catch {
      setError("Scoped API key could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function rotateCredential(id: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/api-credentials/${encodeURIComponent(id)}/rotate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({}),
      });
      const data = (await response.json().catch(() => null)) as {
        token?: string;
        message?: string;
      } | null;
      if (!response.ok) {
        setError(data?.message ?? "Scoped API key could not be rotated.");
        return;
      }
      setIssuedToken(data?.token ?? "");
      setMessage("Scoped API key rotated; the previous token is invalid immediately.");
      await load();
    } catch {
      setError("Scoped API key could not be rotated.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeCredential(id: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/api-credentials/${encodeURIComponent(id)}/revoke`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        setError("Scoped API key could not be revoked.");
        return;
      }
      setMessage("Scoped API key revoked; the client stops immediately.");
      setIssuedToken("");
      await load();
    } catch {
      setError("Scoped API key could not be revoked.");
    } finally {
      setBusy(false);
    }
  }

  async function saveSubscription() {
    if (busy || !selectedConnectionId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const eventTypes = subscriptionEvents
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      const response = await fetch(
        `/api/v1/connections/${encodeURIComponent(selectedConnectionId)}/subscription`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ url: subscriptionUrl.trim(), eventTypes }),
        },
      );
      const data = (await response.json().catch(() => null)) as {
        secret?: string;
        message?: string;
      } | null;
      if (!response.ok) {
        setError(data?.message ?? "Subscription could not be saved.");
        return;
      }
      if (data?.secret) setIssuedToken(data.secret);
      setMessage(
        data?.secret
          ? "Subscription saved. The signing secret is shown only once; rotate it to issue a new one."
          : "Subscription updated; the existing signing secret was preserved.",
      );
      await loadSubscription(selectedConnectionId);
    } catch {
      setError("Subscription could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function rotateSubscriptionSecret() {
    if (busy || !selectedConnectionId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/connections/${encodeURIComponent(selectedConnectionId)}/subscription/rotate-secret`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({}),
        },
      );
      const data = (await response.json().catch(() => null)) as {
        secret?: string;
        message?: string;
      } | null;
      if (!response.ok) {
        setError(data?.message ?? "Signing secret could not be rotated.");
        return;
      }
      setIssuedToken(data?.secret ?? "");
      setMessage("Signing secret rotated; retries use the new secret and the old one is deleted.");
      await loadSubscription(selectedConnectionId);
    } catch {
      setError("Signing secret could not be rotated.");
    } finally {
      setBusy(false);
    }
  }

  async function disableSubscription() {
    if (busy || !selectedConnectionId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/connections/${encodeURIComponent(selectedConnectionId)}/subscription`,
        { method: "DELETE", credentials: "same-origin" },
      );
      if (!response.ok) {
        setError("Subscription could not be disabled.");
        return;
      }
      setMessage("Subscription disabled and signing secret deleted.");
      await loadSubscription(selectedConnectionId);
    } catch {
      setError("Subscription could not be disabled.");
    } finally {
      setBusy(false);
    }
  }

  async function retryDelivery() {
    if (busy || !selectedConnectionId || reretryEventId.trim().length === 0) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/connections/${encodeURIComponent(selectedConnectionId)}/outbound-deliveries/${encodeURIComponent(reretryEventId.trim())}/retry`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({}),
        },
      );
      const data = (await response.json().catch(() => null)) as {
        jobId?: string;
        state?: string;
        message?: string;
      } | null;
      if (!response.ok) {
        setError(data?.message ?? "Delivery could not be retried.");
        return;
      }
      setMessage(
        `Delivery job ${data?.jobId ?? ""} explicitly retried (${data?.state ?? "pending"}); the same event ID and job are reused.`,
      );
      const dispositionRes = await fetch(
        `/api/v1/connections/${encodeURIComponent(selectedConnectionId)}/outbound-deliveries/${encodeURIComponent(reretryEventId.trim())}`,
        { credentials: "same-origin" },
      );
      if (dispositionRes.ok) {
        setRetryDisposition((await dispositionRes.json()) as DeliveryDisposition);
      }
    } catch {
      setError("Delivery could not be retried.");
    } finally {
      setBusy(false);
    }
  }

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

      <section aria-labelledby="sdk-heading">
        <h2 id="sdk-heading">SDK contracts and registrations</h2>
        <p>
          Published contracts for components, routes, admin pages, widgets, actions, providers,
          permissions and subscribers. Undeclared registrations fail before installation.
        </p>
        {sdk ? (
          <>
            <p>
              Contract {sdk.contractVersion} · API major {sdk.apiMajor} · kinds{" "}
              {sdk.kinds.join(", ")} · trusted required for registrations:{" "}
              {sdk.rules.trustedRequiredForRegistrations ? "yes" : "no"} · undeclared rejected:{" "}
              {sdk.rules.undeclaredRegistrationsRejected ? "yes" : "no"} · partial install rollback:{" "}
              {sdk.rules.partialInstallRollback ? "yes" : "no"}
            </p>
            <ul>
              {sdk.kinds.map((kind) => (
                <li key={kind}>
                  <strong>{kind}</strong>
                  <details>
                    <summary>Contract schema and example</summary>
                    <pre>{JSON.stringify(sdk.contracts[kind]?.schema)}</pre>
                    <p>Example only:</p>
                    <pre>{JSON.stringify(sdk.contracts[kind]?.example)}</pre>
                  </details>
                </li>
              ))}
            </ul>
            <h3>Installed declarations</h3>
            {sdk.installed.length === 0 ? (
              <p>No installed extensions declare SDK registrations.</p>
            ) : null}
            <ul>
              {sdk.installed.map((entry) => (
                <li key={`${entry.extensionKey}-${entry.version}`}>
                  {entry.extensionKey} v{entry.version} ({entry.trust}, {entry.state}):{" "}
                  {Object.entries(entry.declarations)
                    .map(([kind, keys]) => `${kind}: ${keys.join(", ") || "none"}`)
                    .join(" · ")}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>Loading SDK contracts…</p>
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
              {preview.changes.jobCount} jobs · {preview.changes.componentCount} components ·{" "}
              {preview.changes.adminPageCount} admin pages · {preview.changes.widgetCount} widgets ·{" "}
              {preview.changes.actionCount} actions · {preview.changes.providerCount} providers ·{" "}
              {preview.changes.permissionCount} permissions · {preview.changes.subscriberCount}{" "}
              subscribers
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

      <section aria-labelledby="scoped-keys-heading">
        <h2 id="scoped-keys-heading">Scoped keys, subscriptions and failed delivery retry</h2>
        {issuedToken ? (
          <p className="notice">
            Secret shown once: <code>{issuedToken}</code> — store it separately; it will not be
            displayed again.
          </p>
        ) : null}
        <h3>Scoped API keys</h3>
        <ul>
          {credentials.map((credential) => (
            <li key={credential.id}>
              <strong>{credential.name}</strong> · {credential.keyPrefix}… · {credential.state} ·
              scopes {credential.scopes.join(", ")} · revision {credential.revision}{" "}
              <button
                type="button"
                disabled={busy || credential.state !== "active"}
                onClick={() => void rotateCredential(credential.id)}
              >
                Rotate key
              </button>{" "}
              <button
                type="button"
                disabled={busy || credential.state === "revoked"}
                onClick={() => void revokeCredential(credential.id)}
              >
                Revoke key
              </button>
            </li>
          ))}
        </ul>
        <label>
          New key name
          <input
            value={credentialName}
            onChange={(event) => setCredentialName(event.target.value)}
          />
        </label>
        <fieldset>
          <legend>Scopes</legend>
          {API_SCOPES.map((scope) => (
            <label key={scope}>
              <input
                type="checkbox"
                checked={credentialScopes.includes(scope)}
                onChange={(event) =>
                  setCredentialScopes((current) =>
                    event.target.checked
                      ? [...current, scope]
                      : current.filter((entry) => entry !== scope),
                  )
                }
              />{" "}
              {scope}
            </label>
          ))}
        </fieldset>
        <button
          type="button"
          disabled={busy || credentialName.trim().length === 0 || credentialScopes.length === 0}
          onClick={() => void createCredential()}
        >
          Create scoped key
        </button>
        <h3>Outbound subscriptions</h3>
        <label>
          Connection
          <select
            value={selectedConnectionId}
            onChange={(event) => setSelectedConnectionId(event.target.value)}
          >
            {connections.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.label} ({connection.state})
              </option>
            ))}
          </select>
        </label>
        {connections.length === 0 ? <p>No webhook connections configured yet.</p> : null}
        {subscription ? (
          <p>
            Subscription {subscription.enabled ? "enabled" : "disabled"} · {subscription.url} ·
            events {subscription.eventTypes.join(", ")} · revision {subscription.revision}
          </p>
        ) : (
          <p>No outbound subscription for the selected connection.</p>
        )}
        <label>
          Subscription URL
          <input
            value={subscriptionUrl}
            onChange={(event) => setSubscriptionUrl(event.target.value)}
            placeholder="https://example.test/hook"
          />
        </label>{" "}
        <label>
          Event types (comma-separated)
          <input
            value={subscriptionEvents}
            onChange={(event) => setSubscriptionEvents(event.target.value)}
          />
        </label>{" "}
        <button
          type="button"
          disabled={busy || !selectedConnectionId}
          onClick={() => void saveSubscription()}
        >
          Save subscription
        </button>{" "}
        <button
          type="button"
          disabled={busy || !selectedConnectionId || !subscription}
          onClick={() => void rotateSubscriptionSecret()}
        >
          Rotate signing secret
        </button>{" "}
        <button
          type="button"
          disabled={busy || !selectedConnectionId || !subscription}
          onClick={() => void disableSubscription()}
        >
          Disable subscription
        </button>
        <h3>Explicit failed-delivery retry</h3>
        <p>
          Only permanently failed deliveries can be retried. The same job and event ID are reused;
          the saved signing secret is rechecked by the worker. Revoked keys stop immediately.
        </p>
        <label>
          Failed event ID
          <input
            value={reretryEventId}
            onChange={(event) => setReretryEventId(event.target.value)}
            placeholder="evt-failed"
          />
        </label>{" "}
        <button
          type="button"
          disabled={busy || !selectedConnectionId || reretryEventId.trim().length === 0}
          onClick={() => void retryDelivery()}
        >
          Retry failed delivery
        </button>
        {retryDisposition ? (
          <p role="status">
            Disposition: {retryDisposition.disposition} · job {retryDisposition.jobState ?? "none"}{" "}
            · attempts{" "}
            {retryDisposition.attempts
              .map((attempt) => `${attempt.attempt}:${attempt.status}`)
              .join(", ")}
          </p>
        ) : null}
      </section>
    </>
  );
}
