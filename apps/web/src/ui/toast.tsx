import {
  CircleCheck,
  CircleExclamationPoint,
  Info,
  TriangleExclamationPoint,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn";
import { IconButton } from "./icon-button";
import type { StatusTone } from "./status-message";

const TOAST_ICONS = {
  info: Info,
  success: CircleCheck,
  warning: TriangleExclamationPoint,
  error: CircleExclamationPoint,
} as const;

const TOAST_BORDER: Record<StatusTone, string> = {
  info: "border-info/40",
  success: "border-success/40",
  warning: "border-warning/40",
  error: "border-destructive/40",
};

export interface ToastProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  tone?: StatusTone;
  onDismiss?: () => void;
  className?: string;
}

export function Toast({
  open,
  title,
  description,
  tone = "info",
  onDismiss,
  className,
}: ToastProps) {
  const Icon = TOAST_ICONS[tone];
  return (
    <div
      aria-live={tone === "error" || tone === "warning" ? "assertive" : "polite"}
      aria-atomic="true"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-end p-4 sm:p-6"
    >
      {open ? (
        <div
          data-slot="toast"
          data-tone={tone}
          role={tone === "error" || tone === "warning" ? "alert" : "status"}
          className={cn(
            "pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border bg-surface p-4 text-sm text-surface-foreground shadow-lg",
            TOAST_BORDER[tone],
            className,
          )}
        >
          <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="my-0 font-semibold leading-snug">{title}</p>
            {description ? (
              <div className="leading-relaxed text-muted-foreground">{description}</div>
            ) : null}
          </div>
          {onDismiss ? (
            <IconButton
              label="Dismiss notification"
              variant="ghost"
              onClick={onDismiss}
              className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <X aria-hidden="true" className="size-4" />
            </IconButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
