"use client";

import { useCallback, useEffect, useState } from "react";

interface SetupStep {
  key: string;
  label: string;
  required: boolean;
  status: "complete" | "pending" | "skipped";
  why: string;
  fix: string;
  href: string | null;
}

interface SetupIssue {
  step: string;
  severity: "blocking" | "warning";
  why: string;
  fix: string;
  href: string | null;
}

interface SetupOverview {
  setup: {
    presetKey: string | null;
    presetNumber: number | null;
    step: string;
    version: number;
    completed: boolean;
    completedAt: number | null;
  };
  steps: SetupStep[];
  next: SetupStep | null;
  blocking: SetupIssue[];
  warnings: SetupIssue[];
  domains: Array<{ hostname: string; verifiedAt: number }>;
  siteAddress: string;
  live: { active: boolean; releaseId: string | null; generation: number };
}

interface CheckResult {
  blocking: SetupIssue[];
  warnings: SetupIssue[];
  next: SetupStep | null;
}

export default function SetupAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [overview, setOverview] = useState<SetupOverview | null>(null);
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);
  const [checkTarget, setCheckTarget] = useState("");
  const [hostname, setHostname] = useState("");
  const [challenge, setChallenge] = useState<{
    hostname: string;
    recordName: string;
    recordValue: string;
  } | null>(null);
  const [proofValue, setProofValue] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/setup/overview", { credentials: "same-origin" });
    if (!response.ok) {
      if (response.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      const failure = (await response.json().catch(() => null)) as { message?: string } | null;
      setError(failure?.message ?? "Setup overview could not be loaded.");
      return;
    }
    setOverview((await response.json()) as SetupOverview);
  }, []);

  const initial = useCallback(async () => {
    try {
      const sessionResponse = await fetch("/api/auth/get-session", {
        credentials: "same-origin",
      });
      const session = (await sessionResponse.json().catch(() => null)) as {
        user?: { email?: string };
      } | null;
      if (!session?.user) {
        window.location.assign("/sign-in");
        return;
      }
      setEmail(session.user.email ?? "");
      await load();
    } catch {
      setError("Setup overview could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    void initial();
  }, [initial]);

  async function runCheck(target: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/setup/checks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ target }),
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Setup check could not be completed.");
        return;
      }
      const data = (await response.json()) as CheckResult;
      setCheckResult(data);
      setCheckTarget(target);
      setMessage(
        data.blocking.length === 0
          ? `Check ${target} passed${data.warnings.length > 0 ? ` with ${data.warnings.length} optional warning(s)` : ""}.`
          : `Check ${target} reported ${data.blocking.length} blocker(s).`,
      );
      await load();
    } catch {
      setError("Setup check could not be completed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function skipOptional(step: SetupStep) {
    if (busy || step.required) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/setup/skip", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ step: step.key }),
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Optional step could not be skipped.");
        return;
      }
      setOverview((await response.json()) as SetupOverview);
      setMessage(`Skipped optional step ${step.key}.`);
    } catch {
      setError("Optional step could not be skipped. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function requestChallenge() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    setChallenge(null);
    try {
      const response = await fetch("/api/v1/setup/domains/challenge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ hostname: hostname.trim() }),
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Domain challenge could not be created.");
        return;
      }
      const data = (await response.json()) as {
        hostname: string;
        recordName: string;
        recordValue: string;
      };
      setChallenge(data);
      setProofValue("");
    } catch {
      setError("Domain challenge could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyDomain() {
    if (busy || !challenge) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/setup/domains/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          hostname: challenge.hostname,
          recordValue: proofValue.trim(),
        }),
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Domain proof was not verified.");
        return;
      }
      const data = (await response.json()) as {
        domain: { hostname: string; verifiedAt: number };
        address: string;
      };
      setMessage(`Verified ${data.domain.hostname}. Site address: ${data.address}.`);
      setChallenge(null);
      await load();
    } catch {
      setError("Domain proof could not be verified. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Setup and readiness</h1>
      <p>
        Resume the first unmet requirement. Optional mail, payments and other provider connections
        are distinguished from required setup; a live badge appears only after an active release is
        verified. Unverified hostnames cannot be associated with the site.
      </p>
      {loading ? (
        <p role="status">Loading setup readiness…</p>
      ) : (
        <>
          <p>
            Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a>
          </p>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          {message ? <p role="status">{message}</p> : null}
          {overview ? (
            <>
              <section aria-labelledby="setup-status-heading">
                <h2 id="setup-status-heading">Installation status</h2>
                <p>
                  Actual site address: <strong>{overview.siteAddress}</strong>
                </p>
                <p>
                  Preset:{" "}
                  {overview.setup.presetKey
                    ? `${overview.setup.presetKey} v${overview.setup.presetNumber ?? "?"}`
                    : "none applied"}{" "}
                  · setup version {overview.setup.version} ·{" "}
                  {overview.setup.completed ? "setup complete" : "setup in progress"}
                </p>
                {overview.live.active ? (
                  <p role="status">
                    Live release active: {overview.live.releaseId} (generation{" "}
                    {overview.live.generation}).
                  </p>
                ) : (
                  <p>
                    Not live yet: no active public release is serving (generation{" "}
                    {overview.live.generation}).
                  </p>
                )}
                {overview.next ? (
                  <p>
                    Next required step: <strong>{overview.next.label}</strong> — {overview.next.fix}
                  </p>
                ) : (
                  <p>No required setup steps remain.</p>
                )}
                <button type="button" disabled={busy} onClick={() => void runCheck("publish")}>
                  Recheck publish blockers
                </button>{" "}
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void runCheck("preview")}
                >
                  Run preview check
                </button>
              </section>

              {checkResult ? (
                <section aria-labelledby="check-result-heading">
                  <h2 id="check-result-heading">Check result: {checkTarget}</h2>
                  {checkResult.blocking.length > 0 ? (
                    <ul>
                      {checkResult.blocking.map((issue) => (
                        <li key={`${issue.step}-${issue.why}`}>
                          [blocking] {issue.step}: {issue.why} — {issue.fix}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>No blocking issues for this check.</p>
                  )}
                  {checkResult.warnings.length > 0 ? (
                    <ul>
                      {checkResult.warnings.map((issue) => (
                        <li key={`${issue.step}-${issue.why}`}>
                          [optional warning] {issue.step}: {issue.why} — {issue.fix}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ) : null}

              <section aria-labelledby="steps-heading">
                <h2 id="steps-heading">Setup steps</h2>
                <ul>
                  {overview.steps.map((step) => (
                    <li key={step.key}>
                      <strong>{step.label}</strong> ({step.key}) ·{" "}
                      {step.required ? "required" : "optional"} · status {step.status}
                      <p>{step.why}</p>
                      <p>{step.fix}</p>
                      {step.href ? <a href={step.href}>Open {step.key}</a> : null}{" "}
                      {!step.required && step.status === "pending" ? (
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => void skipOptional(step)}
                        >
                          Skip optional {step.key}
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>

              <section aria-labelledby="domains-heading">
                <h2 id="domains-heading">Custom domain control</h2>
                <p>
                  Unverified hostnames cannot be associated with the site. Add the challenge record
                  to demonstrate control before verifying.
                </p>
                <ul>
                  {overview.domains.length === 0 ? (
                    <li>No verified custom domains; using the installation address.</li>
                  ) : (
                    overview.domains.map((domain) => (
                      <li key={domain.hostname}>
                        {domain.hostname} · verified {new Date(domain.verifiedAt).toLocaleString()}
                      </li>
                    ))
                  )}
                </ul>
                <label htmlFor="setup-hostname">Hostname</label>
                <input
                  id="setup-hostname"
                  type="text"
                  value={hostname}
                  onChange={(event) => setHostname(event.target.value)}
                />
                <button
                  type="button"
                  disabled={busy || hostname.trim().length === 0}
                  onClick={() => void requestChallenge()}
                >
                  Create domain challenge
                </button>
                {challenge ? (
                  <div>
                    <p>
                      Record name: <code>{challenge.recordName}</code>
                    </p>
                    <p>
                      Record value: <code>{challenge.recordValue}</code>
                    </p>
                    <label htmlFor="setup-proof">TXT record value proof</label>
                    <input
                      id="setup-proof"
                      type="text"
                      value={proofValue}
                      onChange={(event) => setProofValue(event.target.value)}
                    />
                    <button type="button" disabled={busy} onClick={() => void verifyDomain()}>
                      Verify and associate domain
                    </button>
                  </div>
                ) : null}
              </section>
            </>
          ) : null}
        </>
      )}
    </>
  );
}
