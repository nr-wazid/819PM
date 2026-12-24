import { CircleCheck, CircleHelp, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { LinkButton } from "@/ui/link-button";
import { PageHeader } from "@/ui/page-header";
import { SectionDirectory } from "@/ui/section-directory";

const START_STEPS = [
  {
    icon: ShieldCheck,
    title: "1 · Claim the installation",
    body: "Create the single owner account with the local setup token. Only one owner can be claimed.",
    action: { label: "First-time setup", href: "/setup" },
  },
  {
    icon: CircleCheck,
    title: "2 · Sign in and configure",
    body: "Set the business profile, hours, services, brand and website releases from the workspace.",
    action: { label: "Sign in", href: "/sign-in" },
  },
  {
    icon: CircleHelp,
    title: "3 · Find the right workspace",
    body: "Every owning page is reachable from the twelve sections below, on desktop and mobile.",
    action: { label: "Open workspace overview", href: "/admin" },
  },
] as const;

export default function HomePage() {
  return (
    <>
      <PageHeader
        title="Service Business Platform"
        description="Set up this installation or sign in to manage your business."
        actions={
          <>
            <LinkButton href="/setup">First-time setup</LinkButton>
            <LinkButton href="/sign-in" variant="outline">
              Sign in
            </LinkButton>
            <LinkButton href="/account" variant="ghost">
              Account and devices
            </LinkButton>
          </>
        }
      />

      <section aria-label="Getting started" className="mt-6">
        <div className="grid gap-4 md:grid-cols-3">
          {START_STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <Card key={step.title}>
                <CardHeader>
                  <span className="flex size-9 items-center justify-center rounded-lg bg-muted text-foreground">
                    <Icon aria-hidden="true" className="size-4" />
                  </span>
                  <CardTitle>{step.title}</CardTitle>
                  <CardDescription>{step.body}</CardDescription>
                </CardHeader>
                <CardContent>
                  <Link
                    href={step.action.href}
                    className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline underline-offset-4"
                  >
                    {step.action.label}
                  </Link>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="workspace-sections-heading" className="mt-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="max-w-2xl">
            <h2
              id="workspace-sections-heading"
              className="m-0 text-lg font-semibold tracking-tight text-foreground"
            >
              Workspace sections
            </h2>
            <p className="my-1 text-sm leading-relaxed text-muted-foreground">
              Twelve sections map to their owning pages. The same sections stay available in the
              sidebar and mobile navigation on every page.
            </p>
          </div>
          <LinkButton href="/admin" variant="outline">
            Open workspace overview
          </LinkButton>
        </div>
        <SectionDirectory className="m-0 mt-4 list-none divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface p-0" />
      </section>
    </>
  );
}
