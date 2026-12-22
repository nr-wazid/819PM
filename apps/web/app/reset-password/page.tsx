"use client";

import { type FormEvent, useEffect, useState } from "react";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setToken(params.get("token") ?? "");
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("newPassword") ?? "");
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ newPassword, token }),
      });
      if (!response.ok) {
        setError(
          "This recovery link is invalid or has expired. Request a new reset email and try again.",
        );
        return;
      }
      setMessage("Your password was updated. Sign in with the new password.");
    } catch {
      setError("Password reset could not be completed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Reset password</h1>
      {message ? (
        <p role="status">
          {message} <a href="/sign-in">Sign in</a>
        </p>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!message ? (
        <form onSubmit={handleSubmit} aria-busy={busy}>
          <div>
            <label htmlFor="new-password">New password (at least 12 characters)</label>
            <input
              id="new-password"
              name="newPassword"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              minLength={12}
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
            {busy ? "Saving…" : "Set new password"}
          </button>
        </form>
      ) : null}
      <p>
        <a href="/sign-in">Back to sign in</a>
      </p>
    </>
  );
}
