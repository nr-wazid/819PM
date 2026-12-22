"use client";

import { type FormEvent, useEffect, useState } from "react";

interface Enrollment {
  totpURI: string;
  backupCodes: string[];
}

function secretFromUri(uri: string): string {
  try {
    return new URL(uri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

export default function MfaPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        const response = await fetch("/api/auth/get-session", { credentials: "same-origin" });
        const session = (await response.json().catch(() => null)) as {
          user?: { email?: string; twoFactorEnabled?: boolean };
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        setEmail(session.user.email ?? "");
        setEnabled(Boolean(session.user.twoFactorEnabled));
      } catch {
        setError("Two-factor settings could not be loaded. Check the connection and reload.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  async function startEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/two-factor/enable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ password: String(form.get("password") ?? ""), method: "totp" }),
      });
      if (!response.ok) {
        setError("Your password could not be verified. Check it and try again.");
        return;
      }
      const data = (await response.json()) as { totpURI?: string; backupCodes?: string[] };
      if (!data.totpURI || !Array.isArray(data.backupCodes)) {
        setError("Authenticator setup could not be started. Try again.");
        return;
      }
      setEnrollment({ totpURI: data.totpURI, backupCodes: data.backupCodes });
      setRecoveryCodes(data.backupCodes);
    } catch {
      setError("Authenticator setup could not be started. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/two-factor/verify-totp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ code: String(form.get("code") ?? "").trim() }),
      });
      if (!response.ok) {
        setError("That code was not accepted. Check the code and try again.");
        return;
      }
      setEnabled(true);
      setEnrollment(null);
      setMessage("Two-factor authentication is on. Save your recovery codes now.");
    } catch {
      setError("Verification could not be completed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function disableMfa(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/two-factor/disable", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ password: String(form.get("password") ?? "") }),
      });
      if (!response.ok) {
        setError("Your password could not be verified. Check it and try again.");
        return;
      }
      setEnabled(false);
      setEnrollment(null);
      setRecoveryCodes([]);
      setMessage("Two-factor authentication is off.");
    } catch {
      setError(
        "Two-factor authentication could not be changed. Check the connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Two-factor authentication</h1>
        <p role="status">Loading two-factor settings…</p>
      </>
    );
  }

  const secret = enrollment ? secretFromUri(enrollment.totpURI) : "";

  return (
    <>
      <h1>Two-factor authentication</h1>
      <p>
        Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      {!enabled ? (
        <section aria-labelledby="enable-heading">
          <h2 id="enable-heading">
            {enrollment ? "Confirm your authenticator" : "Set up an authenticator app"}
          </h2>
          {!enrollment ? (
            <>
              <p>
                Add a second step to sign-in using an authenticator app and one-time recovery codes.
              </p>
              <form onSubmit={startEnrollment} aria-busy={busy}>
                <div>
                  <label htmlFor="mfa-password">Current password</label>
                  <input
                    id="mfa-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                  />
                  <button
                    type="button"
                    className="secondary"
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((visible) => !visible)}
                  >
                    {showPassword ? "Hide password" : "Show password"}
                  </button>
                </div>
                <button type="submit" disabled={busy}>
                  {busy ? "Preparing…" : "Set up authenticator"}
                </button>
              </form>
            </>
          ) : (
            <>
              <p>
                Add this key to your authenticator app, or open the setup link on a device with an
                authenticator app installed.
              </p>
              <p>
                Setup key: <code>{secret}</code>
              </p>
              <p>
                <a href={enrollment.totpURI}>Open in authenticator app</a>
              </p>
              <section aria-labelledby="recovery-codes-heading">
                <h3 id="recovery-codes-heading">Recovery codes</h3>
                <p>
                  Save these codes somewhere safe. Each code works once, and they will not be shown
                  again after you leave this page.
                </p>
                <ul>
                  {enrollment.backupCodes.map((code) => (
                    <li key={code}>
                      <code>{code}</code>
                    </li>
                  ))}
                </ul>
              </section>
              <form onSubmit={confirmEnrollment} aria-busy={busy}>
                <div>
                  <label htmlFor="enrollment-code">Authenticator code</label>
                  <input
                    id="enrollment-code"
                    name="code"
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    autoComplete="one-time-code"
                    spellCheck={false}
                    required
                  />
                </div>
                <button type="submit" disabled={busy}>
                  {busy ? "Verifying…" : "Confirm and enable MFA"}
                </button>
              </form>
            </>
          )}
        </section>
      ) : (
        <section aria-labelledby="disable-heading">
          <h2 id="disable-heading">Two-factor authentication is on</h2>
          {recoveryCodes.length > 0 ? (
            <section aria-labelledby="new-codes-heading">
              <h3 id="new-codes-heading">Your recovery codes</h3>
              <p>
                Save these codes somewhere safe. Each code works once, and they will not be shown
                again.
              </p>
              <ul>
                {recoveryCodes.map((code) => (
                  <li key={code}>
                    <code>{code}</code>
                  </li>
                ))}
              </ul>
              <button type="button" className="secondary" onClick={() => setRecoveryCodes([])}>
                I have saved these codes
              </button>
            </section>
          ) : null}
          <p>
            Signing in with your password now requires an authenticator code or a one-time recovery
            code.
          </p>
          <form onSubmit={disableMfa} aria-busy={busy}>
            <div>
              <label htmlFor="disable-password">Current password to turn off MFA</label>
              <input
                id="disable-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="secondary"
                aria-pressed={showPassword}
                onClick={() => setShowPassword((visible) => !visible)}
              >
                {showPassword ? "Hide password" : "Show password"}
              </button>
            </div>
            <button type="submit" disabled={busy}>
              {busy ? "Turning off…" : "Turn off two-factor authentication"}
            </button>
          </form>
        </section>
      )}
      <p>
        <a href="/account">Back to account</a>
      </p>
    </>
  );
}
