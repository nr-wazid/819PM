import { CircleCheck, CircleExclamationPoint, Info, TriangleExclamationPoint } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn";

export type StatusTone = "info" | "success" | "warning" | "error";

const STATUS_ICONS = {
  info: Info,
  success: CircleCheck,
  warning: TriangleExclamationPoint,
  error: CircleExclamationPoint,
} as const;

const STATUS_STYLES: Record<StatusTone, string> = {
  info: "border-info/30 bg-info-subtle text-info-subtle-foreground",
  success: "border-success/30 bg-success-subtle text-success-subtle-foreground",
  warning: "border-warning/30 bg-warning-subtle text-warning-subtle-foreground",
  error: "border-destructive/30 bg-destructive-subtle text-destructive-subtle-foreground",
};

export interface StatusMessageProps {
  tone?: StatusTone;
  title?: string;
  children: ReactNode;
  live?: "polite" | "assertive";
  className?: string;
}

export function StatusMessage({
  tone = "info",
  title,
  children,
  live,
  className,
}: StatusMessageProps) {
  const Icon = STATUS_ICONS[tone];
  const assertive = live === "assertive" || tone === "error" || tone === "warning";
  return (
    <div
      data-slot="status-message"
      data-tone={tone}
      role={assertive ? "alert" : "status"}
      aria-live={live ?? (assertive ? "assertive" : "polite")}
      aria-atomic="true"
      className={cn(
        "flex items-start gap-3 rounded-lg border px-4 py-3 text-sm leading-relaxed",
        STATUS_STYLES[tone],
        className,
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title ? <p className="my-0 font-semibold leading-snug">{title}</p> : null}
        <div>{children}</div>
      </div>
    </div>
  );
}
