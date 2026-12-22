"use client";

import type { PreferencesListResponse } from "@sbp/contracts";
import { useCallback, useEffect, useState } from "react";

interface PolicyView {
  purpose: string;
  version: number;
  textRef: string;
  channels: string[];
}

export default function PreferencesPage() {
  const [loading, setLoading] = useState(true);
  const [policies, setPolicies] = useState<PolicyView[]>([]);
  const [preferences, setPreferences] = useState<PreferencesListResponse["preferences"]>([]);
  const [channels, setChannels] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/preferences", { credentials: "same-origin" });
    if (!response.ok) {
      setError("Privacy preferences are unavailable right now. Reload to try again.");
      return;
    }
    const data = (await response.json()) as PreferencesListResponse;
    setPolicies(data.policies);
    setPreferences(data.preferences);
    setChannels((current) => {
      const next = { ...current };
      for (const policy of data.policies) {
        if (!next[policy.purpose]) {
          next[policy.purpose] = policy.channels[0] ?? "web";
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        if (!cancelled) await load();
      } catch {
        if (!cancelled)
          setError("Privacy preferences are unavailable. Check the connection and reload.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function choose(policy: PolicyView, choice: "granted" | "denied") {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const channel = channels[policy.purpose] ?? policy.channels[0] ?? "web";
      const response = await fetch(`/api/v1/preferences/${encodeURIComponent(policy.purpose)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ channel, choice, policyVersion: policy.version }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(data?.message ?? "That preference could not be saved. Reload and try again.");
        return;
      }
      setMessage(`Saved ${choice === "granted" ? "accept" : "reject"} for ${policy.purpose}.`);
      await load();
    } catch {
      setError("That preference could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function effectiveFor(purpose: string, channel: string): string {
    return (
      preferences.find((pref) => pref.purpose === purpose && pref.channel === channel)?.effective ??
      "denied"
    );
  }

  if (loading) {
    return (
      <>
        <h1>Privacy preferences</h1>
        <p role="status">Loading privacy preferences…</p>
      </>
    );
  }

  return (
    <>
      <h1>Privacy preferences</h1>
      <p>
        Choose whether this business may use your information for each optional purpose. Accept and
        reject options are equally available.
      </p>
      <p>
        <a href="/">Back to home</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <ul className="session-list">
        {policies.map((policy) => {
          const channel = channels[policy.purpose] ?? policy.channels[0] ?? "web";
          return (
            <li key={policy.purpose}>
              <h2>{policy.purpose}</h2>
              <p>
                Policy version {policy.version} · <span>{policy.textRef}</span> · Current choice:{" "}
                <strong>{effectiveFor(policy.purpose, channel)}</strong>
              </p>
              <div>
                <label htmlFor={`channel-${policy.purpose}`}>Channel for {policy.purpose}</label>
                <select
                  id={`channel-${policy.purpose}`}
                  value={channel}
                  onChange={(event) =>
                    setChannels((current) => ({ ...current, [policy.purpose]: event.target.value }))
                  }
                >
                  {policy.channels.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void choose(policy, "granted")}
                >
                  Accept {policy.purpose}
                </button>{" "}
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void choose(policy, "denied")}
                >
                  Reject {policy.purpose}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
