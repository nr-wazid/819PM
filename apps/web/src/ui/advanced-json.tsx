import type { ReactNode } from "react";
import { cn } from "./cn";

export interface AdvancedJsonProps {
  readonly title?: string;
  readonly defaultOpen?: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}

/** Optional disclosure for raw JSON/developer editing; never the primary editor where structured controls exist. */
export function AdvancedJson({
  title,
  defaultOpen = false,
  className,
  children,
}: AdvancedJsonProps) {
  return (
    <details
      data-slot="advanced-json"
      open={defaultOpen}
      className={cn("group rounded-lg border border-border bg-muted/40 px-3 py-2", className)}
    >
      <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        <span
          aria-hidden="true"
          className="text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
        >
          ▸
        </span>
        Advanced JSON{title ? `: ${title}` : ""}
      </summary>
      <div className="mt-2 space-y-3 border-t border-border pt-3">{children}</div>
    </details>
  );
}
