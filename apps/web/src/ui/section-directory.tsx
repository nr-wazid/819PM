import Link from "next/link";
import type { ReactNode } from "react";
import { NAV_SECTIONS } from "./nav";
import { SECTION_ICONS } from "./nav-icons";

export interface SectionDirectoryProps {
  /** Optional content shown in the Analytics row instead of a fallback link. */
  readonly analyticsNote?: ReactNode;
  readonly className?: string;
}

export function SectionDirectory({ analyticsNote, className }: SectionDirectoryProps) {
  return (
    <ol
      data-slot="section-directory"
      className={
        className ??
        "m-0 mt-4 list-none divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface p-0"
      }
    >
      {NAV_SECTIONS.map((section) => {
        const Icon = SECTION_ICONS[section.id];
        const hasAnalyticsNote = section.id === "analytics" && analyticsNote !== undefined;
        return (
          <li
            key={section.id}
            id={section.id}
            data-nav-section={section.id}
            className="grid gap-3 p-4 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-5"
          >
            <div className="flex items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                <Icon aria-hidden="true" className="size-4" />
              </span>
              <div className="min-w-0">
                <h3 className="m-0 text-sm font-semibold leading-snug text-foreground">
                  <Link
                    href={section.href}
                    className="rounded-sm underline-offset-4 hover:underline"
                  >
                    {section.label}
                  </Link>
                </h3>
                <p className="my-0 mt-1 text-xs leading-relaxed text-muted-foreground">
                  {section.summary}
                </p>
              </div>
            </div>
            <div className="min-w-0">
              {section.links.length > 0 ? (
                <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0">
                  {section.links.map((link) => (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        className="inline-flex min-h-11 items-center text-sm text-foreground underline decoration-border underline-offset-4 transition-colors duration-150 hover:text-primary hover:decoration-primary motion-reduce:transition-none"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
              {hasAnalyticsNote ? <div className="mt-1">{analyticsNote}</div> : null}
              {section.links.length === 0 && !hasAnalyticsNote ? (
                <Link
                  href={section.href}
                  className="inline-flex min-h-11 items-center text-sm text-foreground underline decoration-border underline-offset-4 transition-colors duration-150 hover:text-primary hover:decoration-primary motion-reduce:transition-none"
                >
                  Open {section.label}
                </Link>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
