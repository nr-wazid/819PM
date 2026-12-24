import { CircleCheck, CircleExclamationPoint, Info, TriangleExclamationPoint } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "./cn";

export type AlertVariant = "info" | "success" | "warning" | "destructive";

const ALERT_ICONS = {
  info: Info,
  success: CircleCheck,
  warning: TriangleExclamationPoint,
  destructive: CircleExclamationPoint,
} as const;

const ALERT_STYLES: Record<AlertVariant, string> = {
  info: "border-info/30 bg-info-subtle text-info-subtle-foreground",
  success: "border-success/30 bg-success-subtle text-success-subtle-foreground",
  warning: "border-warning/30 bg-warning-subtle text-warning-subtle-foreground",
  destructive: "border-destructive/30 bg-destructive-subtle text-destructive-subtle-foreground",
};

export interface AlertProps extends Omit<ComponentProps<"div">, "role"> {
  variant?: AlertVariant;
  role?: "alert" | "status" | "note";
}

export function Alert({ className, variant = "info", role, children, ...props }: AlertProps) {
  const Icon = ALERT_ICONS[variant];
  const resolvedRole =
    role ?? (variant === "warning" || variant === "destructive" ? "alert" : "status");
  return (
    <div
      data-slot="alert"
      data-variant={variant}
      role={resolvedRole}
      className={cn(
        "flex gap-3 rounded-lg border px-4 py-3 text-sm leading-relaxed",
        ALERT_STYLES[variant],
        className,
      )}
      {...props}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">{children}</div>
    </div>
  );
}

export function AlertTitle({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      data-slot="alert-title"
      className={cn("my-0 font-semibold leading-snug", className)}
      {...props}
    />
  );
}

export function AlertDescription({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn("text-sm leading-relaxed opacity-95", className)}
      {...props}
    />
  );
}
