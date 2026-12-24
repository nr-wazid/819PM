import type { ComponentProps } from "react";
import { cn } from "./cn";

export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        "mt-0 flex h-11 min-h-11 w-full rounded-lg border border-input bg-surface px-3 py-0 text-sm text-foreground transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}
