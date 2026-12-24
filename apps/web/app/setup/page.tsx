"use client";

import { CircleCheck, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { LinkButton } from "@/ui/link-button";
import { PageHeader } from "@/ui/page-header";
import { Skeleton } from "@/ui/skeleton";
import { StatusMessage } from "@/ui/status-message";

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
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="First-time setup"
        description="Claim this installation with the local setup token and create the single owner account."
      />

      {status === "loading" ? (
        <Card>
          <CardContent className="space-y-3 p-5">
            <p role="status" className="my-0 flex items-center gap-2 text-sm text-muted-foreground">
              <ShieldCheck aria-hidden="true" className="size-4" />
              Checking installation status…
            </p>
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      ) : null}

      {status === "unavailable" ? (
        <Alert variant="destructive">
          <AlertTitle>Installation status unavailable</AlertTitle>
          <AlertDescription>
            Installation status is unavailable right now. Reload to try again.
          </AlertDescription>
        </Alert>
      ) : null}

      {status === "claimed" ? (
        <Card aria-live="polite">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CircleCheck aria-hidden="true" className="size-4 text-primary" />
              {created ? "Owner account created" : "Installation already claimed"}
            </CardTitle>
            <CardDescription>
              {created
                ? "The owner account was created. Sign in to continue."
                : "This installation already has an owner."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <LinkButton href="/sign-in">Continue to sign in</LinkButton>
          </CardContent>
        </Card>
      ) : null}

      {status === "in_progress" ? (
        <StatusMessage tone="warning" title="Setup already in progress">
          Setup is already in progress. Wait a moment, then{" "}
          <Link
            href="/setup"
            className="inline-flex min-h-11 items-center underline underline-offset-4"
          >
            check again
          </Link>
          .
        </StatusMessage>
      ) : null}

      {status === "unclaimed" ? (
        <Card>
          <CardHeader>
            <CardTitle>Claim this installation</CardTitle>
            <CardDescription>
              Claim this installation with the local setup token. Only one owner account can be
              created.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="m-0 grid gap-4" onSubmit={handleSubmit} aria-busy={submitting}>
              <Field label="Owner email" htmlFor="email" required>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  spellCheck={false}
                  required
                />
              </Field>
              <Field
                label="Password (at least 12 characters)"
                htmlFor="credential"
                required
                hint="Use at least 12 characters. Store it safely; it secures the owner account."
              >
                <Input
                  id="credential"
                  name="credential"
                  type={showCredential ? "text" : "password"}
                  autoComplete="new-password"
                  minLength={12}
                  required
                />
              </Field>
              <Button
                type="button"
                variant="outline"
                className="justify-self-start"
                aria-pressed={showCredential}
                onClick={() => setShowCredential((visible) => !visible)}
              >
                {showCredential ? "Hide password" : "Show password"}
              </Button>
              <Field
                label="Local setup token"
                htmlFor="claimProof"
                required
                hint="Provided by your operator environment as INSTALL_CLAIM_TOKEN."
              >
                <Input
                  id="claimProof"
                  name="claimProof"
                  type={showProof ? "text" : "password"}
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </Field>
              <Button
                type="button"
                variant="outline"
                className="justify-self-start"
                aria-pressed={showProof}
                onClick={() => setShowProof((visible) => !visible)}
              >
                {showProof ? "Hide setup token" : "Show setup token"}
              </Button>
              {error ? (
                <Alert variant="destructive">
                  <AlertTitle>Setup could not be completed</AlertTitle>
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              <Button type="submit" disabled={submitting}>
                {submitting ? "Creating owner…" : "Claim installation"}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
