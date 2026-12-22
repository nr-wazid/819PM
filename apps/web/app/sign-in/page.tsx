"use client";

import { type FormEvent, useState } from "react";

export default function SignInPage() {
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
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
      window.location.assign("/account");
    } catch {
      setError("Sign in could not be completed. Check the connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <h1>Sign in</h1>
      <form onSubmit={handleSubmit} aria-busy={submitting}>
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
      <p>
        <a href="/setup">First-time setup</a> · <a href="/reset-password">Reset password</a>
      </p>
    </>
  );
}
