"use client";

import * as LabelPrimitive from "@radix-ui/react-label";
import { CircleExclamationPoint } from "lucide-react";
import {
  Children,
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useId,
} from "react";
import { cn } from "./cn";

export interface FieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  "aria-required"?: boolean;
}

export interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  optional?: boolean;
  className?: string;
  children: ReactNode | ((control: FieldControlProps) => ReactNode);
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  required = false,
  optional = false,
  className,
  children,
}: FieldProps) {
  const generatedId = useId();
  const childElement =
    typeof children !== "function" && isValidElement(children)
      ? (Children.only(children) as ReactElement<Record<string, unknown>>)
      : null;
  const childId = typeof childElement?.props.id === "string" ? childElement.props.id : undefined;
  const controlId = htmlFor ?? childId ?? `field-${generatedId}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  const control: FieldControlProps = {
    id: controlId,
    ...(describedBy ? { "aria-describedby": describedBy } : {}),
    ...(error ? { "aria-invalid": true } : {}),
    ...(required ? { "aria-required": true } : {}),
  };

  let content: ReactNode;
  if (typeof children === "function") {
    content = children(control);
  } else if (childElement) {
    const existingDescribedBy =
      typeof childElement.props["aria-describedby"] === "string" &&
      childElement.props["aria-describedby"]
        ? `${childElement.props["aria-describedby"]} ${describedBy ?? ""}`.trim()
        : describedBy;
    content = cloneElement(childElement, {
      ...control,
      ...(existingDescribedBy ? { "aria-describedby": existingDescribedBy } : {}),
    });
  } else {
    content = children;
  }

  return (
    <div data-slot="field" className={cn("mt-0 grid gap-1.5", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <LabelPrimitive.Root
          htmlFor={controlId}
          className="block text-sm font-medium leading-none text-foreground"
        >
          {label}
          {required ? (
            <span aria-hidden="true" className="ml-0.5 text-destructive">
              *
            </span>
          ) : null}
        </LabelPrimitive.Root>
        {optional ? <span className="text-xs text-muted-foreground">Optional</span> : null}
      </div>
      {content}
      {hint ? (
        <p id={hintId} className="my-0 text-xs leading-relaxed text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="my-0 flex items-start gap-1.5 text-xs font-medium leading-relaxed text-destructive"
        >
          <CircleExclamationPoint aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
