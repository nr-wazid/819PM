import type { ComponentProps } from "react";
import { Button, type ButtonVariant } from "./button";

export interface IconButtonProps extends Omit<ComponentProps<"button">, "aria-label"> {
  /** Required accessible name for the icon-only control. */
  label: string;
  variant?: ButtonVariant;
}

export function IconButton({ label, variant = "ghost", className, ...props }: IconButtonProps) {
  return (
    <Button
      aria-label={label}
      title={props.title ?? label}
      variant={variant}
      size="icon"
      className={className}
      {...props}
    />
  );
}
