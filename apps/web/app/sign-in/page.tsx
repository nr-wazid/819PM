"use client";

import { Eye, EyeOff, KeyRound, Mail } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/ui/card";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { PageHeader } from "@/ui/page-header";
import { StatusMessage } from "@/ui/status-message";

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
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Sign in"
        description="Access your workspace or customer portal. Use your password, a verification code, or a single-use email link."
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound aria-hidden="true" className="size-4 text-primary" />
            {step === "password" ? "Account sign in" : "Two-factor verification"}
          </CardTitle>
          <CardDescription>
            {step === "password"
              ? "Enter the email and password for your account."
              : "Confirm your identity with a second factor before continuing."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {step === "password" ? (
            <form className="m-0 grid gap-4" onSubmit={handlePasswordSubmit} aria-busy={submitting}>
              <Field label="Email" htmlFor="email" required>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  spellCheck={false}
                  required
                />
              </Field>
              <Field label="Password" htmlFor="current-password" required>
                <Input
                  id="current-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                />
              </Field>
              <Button
                type="button"
                variant="outline"
                className="justify-self-start"
                aria-pressed={showPassword}
                onClick={() => setShowPassword((visible) => !visible)}
              >
                {showPassword ? (
                  <EyeOff aria-hidden="true" className="size-4" />
                ) : (
                  <Eye aria-hidden="true" className="size-4" />
                )}
                {showPassword ? "Hide password" : "Show password"}
              </Button>
              {error ? (
                <Alert variant="destructive">
                  <AlertTitle>Sign in failed</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <Button type="submit" disabled={submitting}>
                {submitting ? "Signing in…" : "Sign in"}
              </Button>
            </form>
          ) : (
            <form
              className="m-0 grid gap-4"
              onSubmit={handleChallengeSubmit}
              aria-busy={submitting}
            >
              <p className="my-0 text-sm leading-relaxed text-muted-foreground">
                Two-factor authentication is required. Enter the code from your authenticator app
                {recoveryMode ? " or one of your recovery codes." : "."}
              </p>
              {recoveryMode ? (
                <Field label="Recovery code" htmlFor="recovery-code" required>
                  <Input
                    id="recovery-code"
                    name="code"
                    type="text"
                    autoComplete="off"
                    placeholder="XXXXX-XXXXX"
                    spellCheck={false}
                    required
                  />
                </Field>
              ) : (
                <Field
                  label="Authenticator code"
                  htmlFor="totp-code"
                  required
                  hint="Enter the 6-digit code shown in your authenticator app."
                >
                  <Input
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
                </Field>
              )}
              {error ? (
                <Alert variant="destructive">
                  <AlertTitle>Verification failed</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <Button type="submit" disabled={submitting}>
                {submitting ? "Verifying…" : recoveryMode ? "Use recovery code" : "Verify code"}
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setRecoveryMode((enabled) => !enabled);
                    setError("");
                  }}
                >
                  {recoveryMode ? "Use authenticator code instead" : "Use a recovery code"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setStep("password");
                    setRecoveryMode(false);
                    setError("");
                  }}
                >
                  Start over
                </Button>
              </div>
            </form>
          )}
        </CardContent>
        <CardFooter>
          <Link
            href="/setup"
            className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline underline-offset-4"
          >
            First-time setup
          </Link>
          <Link
            href="/reset-password"
            className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline underline-offset-4"
          >
            Reset password
          </Link>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mail aria-hidden="true" className="size-4 text-primary" />
            Passwordless sign-in
          </CardTitle>
          <CardDescription>
            Portal customers can receive a single-use sign-in link by email without a password. It
            expires quickly and cannot be reused.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form className="m-0 grid gap-4" onSubmit={handleMagicSubmit} aria-busy={magicSubmitting}>
            <Field label="Email for passwordless link" htmlFor="magic-email" required>
              <Input
                id="magic-email"
                name="magic-email"
                type="email"
                autoComplete="email"
                spellCheck={false}
                value={magicEmail}
                onChange={(event) => setMagicEmail(event.target.value)}
                required
              />
            </Field>
            {magicError ? (
              <Alert variant="destructive">
                <AlertTitle>Link not sent</AlertTitle>
                <AlertDescription>{magicError}</AlertDescription>
              </Alert>
            ) : null}
            {magicMessage ? (
              <StatusMessage tone="success" title="Check your inbox">
                {magicMessage}
              </StatusMessage>
            ) : null}
            <Button type="submit" disabled={magicSubmitting}>
              {magicSubmitting ? "Sending link…" : "Email me a passwordless link"}
            </Button>
          </form>
        </CardContent>
        <CardFooter>
          <p className="my-0 text-sm text-muted-foreground">
            After signing in,{" "}
            <Link href="/portal" className="font-medium underline underline-offset-4">
              open the customer portal
            </Link>
            .
          </p>
        </CardFooter>
      </Card>
    </div>
  );
}
