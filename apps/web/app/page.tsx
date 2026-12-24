import { LinkButton } from "@/ui/link-button";
import { PageHeader } from "@/ui/page-header";
import { SectionDirectory } from "@/ui/section-directory";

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

      <section aria-labelledby="workspace-sections-heading" className="mt-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="max-w-2xl">
            <h2
              id="workspace-sections-heading"
              className="text-lg font-semibold tracking-tight text-foreground"
            >
              Workspace sections
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              Twelve sections map to their owning pages. The same sections stay available in the
              sidebar and mobile navigation on every page.
            </p>
          </div>
          <LinkButton href="/admin" variant="outline" size="sm">
            Open workspace overview
          </LinkButton>
        </div>
        <SectionDirectory />
      </section>
    </>
  );
}
