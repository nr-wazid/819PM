"use client";

import { type FormEvent, useEffect, useState } from "react";

type SetupStatus = "loading" | "unclaimed" | "claimed" | "in_progress" | "unavailable";

interface SetupState {
  claimed: boolean;
  claimInProgress: boolean;
}

export default function SetupPage() {
  const [status, setStatus] = useState<SetupStatus>("loading");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showCredential, setShowCredential] = useState(false);
  const [showProof, setShowProof] = useState(false);
  const [created, setCreated] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function loadStatus() {
      try {
        const response = await fetch("/api/v1/setup/status", { credentials: "same-origin" });
        if (!response.ok) {
          throw new Error("status unavailable");
        }
        const data = (await response.json()) as SetupState;
        if (cancelled) return;
        if (data.claimed) setStatus("claimed");
        else if (data.claimInProgress) setStatus("in_progress");
        else setStatus("unclaimed");
      } catch {
        if (!cancelled) setStatus("unavailable");
      }
    }
    void loadStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/v1/setup/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          email: String(form.get("email") ?? ""),
          credential: String(form.get("credential") ?? ""),
          claimProof: String(form.get("claimProof") ?? ""),
        }),
      });
      const data = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) {
        setError(data?.message ?? "Setup could not be completed. Try again.");
        return;
      }
      setCreated(true);
      setStatus("claimed");
    } catch {
      setError("Setup could not be completed. Check the connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <h1>First-time setup</h1>
      {status === "loading" ? <p role="status">Checking installation status…</p> : null}
      {status === "unavailable" ? (
        <p className="error" role="alert">
          Installation status is unavailable right now. Reload to try again.
        </p>
      ) : null}
      {status === "claimed" ? (
        <section aria-live="polite">
          <p>
            {created
              ? "The owner account was created. Sign in to continue."
              : "This installation already has an owner."}
          </p>
          <p>
            <a href="/sign-in">Continue to sign in</a>
          </p>
        </section>
      ) : null}
      {status === "in_progress" ? (
        <p role="status">
          Setup is already in progress. Wait a moment, then <a href="/setup">check again</a>.
        </p>
      ) : null}
      {status === "unclaimed" ? (
        <form onSubmit={handleSubmit} aria-busy={submitting}>
          <p>
            Claim this installation with the local setup token. Only one owner account can be
            created.
          </p>
          <div>
            <label htmlFor="email">Owner email</label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              required
            />
          </div>
          <div>
            <label htmlFor="credential">Password (at least 12 characters)</label>
            <input
              id="credential"
              name="credential"
              type={showCredential ? "text" : "password"}
              autoComplete="new-password"
              minLength={12}
              required
            />
            <button
              type="button"
              className="secondary"
              aria-pressed={showCredential}
              onClick={() => setShowCredential((visible) => !visible)}
            >
              {showCredential ? "Hide password" : "Show password"}
            </button>
          </div>
          <div>
            <label htmlFor="claimProof">Local setup token</label>
            <input
              id="claimProof"
              name="claimProof"
              type={showProof ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              required
            />
            <button
              type="button"
              className="secondary"
              aria-pressed={showProof}
              onClick={() => setShowProof((visible) => !visible)}
            >
              {showProof ? "Hide setup token" : "Show setup token"}
            </button>
          </div>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" disabled={submitting}>
            {submitting ? "Creating owner…" : "Claim installation"}
          </button>
        </form>
      ) : null}
    </>
  );
}
