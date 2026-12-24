import Link from "next/link";
import type { ComponentProps } from "react";
import { type ButtonSize, type ButtonVariant, buttonVariants } from "./button";
import { cn } from "./cn";

export interface LinkButtonProps extends Omit<ComponentProps<"a">, "className"> {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
}

export function LinkButton({
  href,
  variant = "default",
  size = "default",
  className,
  ...props
}: LinkButtonProps) {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (/^(https?:|mailto:|tel:)/.test(href)) {
    return (
      <a
        data-slot="link-button"
        data-variant={variant}
        href={href}
        className={classes}
        {...props}
      />
    );
  }
  return (
    <Link
      data-slot="link-button"
      data-variant={variant}
      href={href}
      className={classes}
      {...props}
    />
  );
}
