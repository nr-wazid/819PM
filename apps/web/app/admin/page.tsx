import { ChartColumn } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { LinkButton } from "@/ui/link-button";
import { NAV_SECTIONS } from "@/ui/nav";
import { PageHeader } from "@/ui/page-header";
import { SectionDirectory } from "@/ui/section-directory";
import { Stat } from "@/ui/stat";

export const metadata: Metadata = {
  title: "Workspace overview",
};

const QUICK_LINKS = [
  { label: "Setup and readiness", href: "/admin/setup", hint: "Installation steps and blockers" },
  { label: "Roles and access", href: "/admin/roles", hint: "Team roles and permissions" },
  { label: "Account and devices", href: "/account", hint: "Sessions and two-factor access" },
  { label: "System health", href: "/admin/health", hint: "Readiness checks and diagnostics" },
] as const;

const LINKED_DESTINATIONS = new Set(
  NAV_SECTIONS.flatMap((section) => [
    section.href.split("#")[0] ?? section.href,
    ...section.links.map((link) => link.href.split("#")[0] ?? link.href),
  ]),
).size;

export default function AdminOverviewPage() {
  return (
    <>
      <PageHeader
        title="Workspace overview"
        description="Operational entry point for setup, website, customers and business records. Access follows the current role."
        actions={
          <>
            <LinkButton href="/admin/setup">Setup and readiness</LinkButton>
            <LinkButton href="/admin/help" variant="outline">
              Help center
            </LinkButton>
          </>
        }
      />

      <div className="mt-6 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <Card>
          <CardHeader>
            <CardTitle>Start here</CardTitle>
            <CardDescription>
              Common installation and account tasks; the shell keeps search, help, alerts and
              account links in reach.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border text-sm">
              {QUICK_LINKS.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="flex min-h-11 items-center justify-between gap-3 rounded-md px-2 py-2 text-foreground underline-offset-4 transition-colors duration-150 hover:bg-muted hover:text-primary hover:underline motion-reduce:transition-none"
                  >
                    <span className="font-medium">{item.label}</span>
                    <span className="text-right text-xs text-muted-foreground">{item.hint}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Navigation coverage</CardTitle>
            <CardDescription>
              Measured from the shared navigation map; no placeholder metrics.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-3">
            <Stat
              label="Sections"
              value={NAV_SECTIONS.length}
              hint="Rendered in desktop and mobile navigation."
            />
            <Stat
              label="Linked routes"
              value={LINKED_DESTINATIONS}
              hint="Distinct destinations wired to the shell."
            />
          </CardContent>
        </Card>
      </div>

      <section aria-labelledby="sections-heading" className="mt-8">
        <div className="max-w-3xl">
          <h2
            id="sections-heading"
            className="m-0 text-lg font-semibold tracking-tight text-foreground"
          >
            All sections
          </h2>
          <p className="my-1 text-sm leading-relaxed text-muted-foreground">
            The twelve workspace sections and their owning pages. Unavailable capabilities stay
            marked in place instead of showing placeholder records.
          </p>
        </div>
        <SectionDirectory
          analyticsNote={
            <EmptyState
              icon={ChartColumn}
              title="Outcomes reporting is not yet available"
              description="Analytics and consented behavior reporting are not part of this build. Operational diagnostics remain available under System health."
              action={
                <LinkButton href="/admin/health" variant="outline" size="sm">
                  Open system health
                </LinkButton>
              }
              className="items-start gap-2 px-4 py-5 text-left sm:flex-row sm:items-center"
            />
          }
        />
      </section>
    </>
  );
}
