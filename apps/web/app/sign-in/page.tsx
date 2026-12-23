"use client";

import { type FormEvent, useState } from "react";

type Step = "password" | "challenge";

export default function SignInPage() {
  const [step, setStep] = useState<Step>("password");
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [magicEmail, setMagicEmail] = useState("");
  const [magicMessage, setMagicMessage] = useState("");
  const [magicError, setMagicError] = useState("");
  const [magicSubmitting, setMagicSubmitting] = useState(false);

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          email: String(form.get("email") ?? ""),
          password: String(form.get("password") ?? ""),
        }),
      });
      if (!response.ok) {
        setError("Sign in failed. Check your email and password and try again.");
        return;
      }
      const data = (await response.json().catch(() => null)) as {
        twoFactorRedirect?: boolean;
      } | null;
      if (data?.twoFactorRedirect) {
        setStep("challenge");
        return;
      }
      window.location.assign("/account");
    } catch {
      setError("Sign in could not be completed. Check the connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMagicSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (magicSubmitting) return;
    setMagicError("");
    setMagicMessage("");
    setMagicSubmitting(true);
    try {
      const response = await fetch("/api/auth/sign-in/magic-link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email: magicEmail.trim(), callbackURL: "/portal" }),
      });
      if (response.status === 429) {
        setMagicError("Too many requests. Wait a moment and try again.");
        return;
      }
      if (!response.ok) {
        setMagicError("That email could not be accepted. Check the address and try again.");
        return;
      }
      setMagicMessage(
        "If an account exists for that email, a single-use passwordless link has been sent. Open it before it expires; reused links fail.",
      );
    } catch {
      setMagicError(
        "Passwordless sign-in could not be started. Check the connection and try again.",
      );
    } finally {
      setMagicSubmitting(false);
    }
  }

  async function handleChallengeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    const form = new FormData(event.currentTarget);
    const code = String(form.get("code") ?? "").trim();
    try {
      const response = await fetch(
        recoveryMode
          ? "/api/auth/two-factor/verify-backup-code"
          : "/api/auth/two-factor/verify-totp",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ code }),
        },
      );
      if (response.ok) {
        window.location.assign("/account");
        return;
      }
      const body = (await response.json().catch(() => null)) as { code?: string } | null;
      if (body?.code === "CODE_ALREADY_USED") {
        setError(
          "That verification code has already been used. Wait for a new code and try again.",
        );
      } else if (body?.code === "INVALID_BACKUP_CODE") {
        setError(
          "That recovery code was not accepted. Check the code or use an authenticator code.",
        );
      } else if (body?.code === "INVALID_CODE") {
        setError("That verification code was not accepted. Check the code and try again.");
      } else if (response.status === 429) {
        setError("Too many attempts. Wait a moment and try again.");
      } else {
        setError("Verification could not be completed. Sign in again and try a fresh code.");
      }
    } catch {
      setError("Verification could not be completed. Check the connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <h1>Sign in</h1>
      {step === "password" ? (
        <form onSubmit={handlePasswordSubmit} aria-busy={submitting}>
          <div>
            <label htmlFor="email">Email</label>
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
            <label htmlFor="current-password">Password</label>
            <input
              id="current-password"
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
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" disabled={submitting}>
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>
      ) : (
        <form onSubmit={handleChallengeSubmit} aria-busy={submitting}>
          <p>
            Two-factor authentication is required. Enter the code from your authenticator app
            {recoveryMode ? " or one of your recovery codes." : "."}
          </p>
          {recoveryMode ? (
            <div>
              <label htmlFor="recovery-code">Recovery code</label>
              <input
                id="recovery-code"
                name="code"
                type="text"
                autoComplete="off"
                placeholder="XXXXX-XXXXX"
                spellCheck={false}
                required
              />
            </div>
          ) : (
            <div>
              <label htmlFor="totp-code">Authenticator code</label>
              <input
                id="totp-code"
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
          )}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" disabled={submitting}>
            {submitting ? "Verifying…" : recoveryMode ? "Use recovery code" : "Verify code"}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setRecoveryMode((enabled) => !enabled);
              setError("");
            }}
          >
            {recoveryMode ? "Use authenticator code instead" : "Use a recovery code"}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setStep("password");
              setRecoveryMode(false);
              setError("");
            }}
          >
            Start over
          </button>
        </form>
      )}
      <section>
        <h2>Passwordless sign-in</h2>
        <p>
          Portal customers can receive a single-use sign-in link by email without a password. It
          expires quickly and cannot be reused.
        </p>
        <form onSubmit={handleMagicSubmit} aria-busy={magicSubmitting}>
          <label htmlFor="magic-email">Email for passwordless link</label>
          <input
            id="magic-email"
            name="magic-email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            value={magicEmail}
            onChange={(event) => setMagicEmail(event.target.value)}
            required
          />
          {magicError ? (
            <p className="error" role="alert">
              {magicError}
            </p>
          ) : null}
          {magicMessage ? <p role="status">{magicMessage}</p> : null}
          <button type="submit" disabled={magicSubmitting}>
            {magicSubmitting ? "Sending link…" : "Email me a passwordless link"}
          </button>
        </form>
        <p>
          After signing in, <a href="/portal">open the customer portal</a>.
        </p>
      </section>
      <p>
        <a href="/setup">First-time setup</a> · <a href="/reset-password">Reset password</a>
      </p>
    </>
  );
}
