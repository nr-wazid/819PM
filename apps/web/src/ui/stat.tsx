import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn";

export interface StatProps {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  className?: string;
}

export function Stat({ label, value, hint, icon: Icon, className }: StatProps) {
  return (
    <div
      data-slot="stat"
      className={cn(
        "flex flex-col gap-1.5 rounded-xl border border-border bg-surface p-4 text-surface-foreground",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="my-0 text-xs font-medium text-muted-foreground">{label}</p>
        {Icon ? (
          <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        ) : null}
      </div>
      <p className="my-0 font-mono text-2xl font-semibold leading-none tracking-tight text-foreground tabular-nums">
        {value}
      </p>
      {hint ? <p className="my-0 text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
