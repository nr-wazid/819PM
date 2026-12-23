export type FieldMaskMode = "omit" | "redact";

export interface ContactFieldMaskRule {
  readonly fieldKey: string;
  readonly mode: FieldMaskMode;
  readonly requiredAbility?: string;
}

export interface MaskableContactShape {
  readonly display: string;
  readonly fields: Record<string, unknown>;
}

export interface MaskableChannelShape {
  readonly kind: string;
  readonly normalized: string;
}

export interface ContactMaskOptions {
  /** Exports, search snippets and events always omit masked values. */
  readonly alwaysOmit?: boolean;
}

export interface ContactMaskResult<T extends MaskableContactShape, C extends MaskableChannelShape> {
  readonly contact: T;
  readonly channels: readonly C[];
  readonly maskedFields: readonly string[];
}

export function applyContactFieldMasks<
  T extends MaskableContactShape,
  C extends MaskableChannelShape,
>(
  contact: T,
  channels: readonly C[],
  masks: readonly ContactFieldMaskRule[],
  options: ContactMaskOptions = {},
): ContactMaskResult<T, C> {
  const fields: Record<string, unknown> = { ...contact.fields };
  let display = contact.display;
  let nextChannels: C[] = [...channels];
  const maskedFields = new Set<string>();
  const alwaysOmit = options.alwaysOmit === true;

  const redact = (key: string): string => {
    if (alwaysOmit || key === "omit") return "[redacted]";
    return "[redacted]";
  };

  for (const mask of masks) {
    const fieldKey = mask.fieldKey;
    if (fieldKey === "display") {
      display = redact(mask.mode);
      maskedFields.add("contact:display");
      continue;
    }
    if (fieldKey.startsWith("fields.")) {
      const key = fieldKey.slice("fields.".length);
      if (Object.hasOwn(fields, key)) {
        maskedFields.add(`contact:${fieldKey}`);
        if (alwaysOmit || mask.mode === "omit") {
          delete fields[key];
        } else {
          fields[key] = "[redacted]";
        }
      }
      continue;
    }
    if (fieldKey.startsWith("channel.")) {
      const kind = fieldKey.slice("channel.".length);
      const matched = nextChannels.filter((channel) => channel.kind === kind);
      if (matched.length === 0) continue;
      maskedFields.add(`contact:${fieldKey}`);
      if (alwaysOmit || mask.mode === "omit") {
        nextChannels = nextChannels.filter((channel) => channel.kind !== kind);
      } else {
        nextChannels = nextChannels.map((channel) =>
          channel.kind === kind ? { ...channel, normalized: "[redacted]" } : channel,
        );
      }
      continue;
    }
    if (Object.hasOwn(fields, fieldKey)) {
      maskedFields.add(`contact:fields.${fieldKey}`);
      if (alwaysOmit || mask.mode === "omit") {
        delete fields[fieldKey];
      } else {
        fields[fieldKey] = "[redacted]";
      }
    }
  }

  return {
    contact: { ...contact, display, fields },
    channels: nextChannels,
    maskedFields: [...maskedFields].sort(),
  };
}

function scalarText(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "number" || typeof value === "boolean") return [String(value)];
  if (Array.isArray(value)) return value.flatMap(scalarText);
  if (value !== null && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap(scalarText);
  }
  return [];
}

export function contactSearchProjection(input: {
  readonly contact: {
    readonly id: string;
    readonly display: string;
    readonly fields: Record<string, unknown>;
  };
  readonly channels: readonly {
    readonly kind: string;
    readonly normalized: string;
    readonly verifiedAt: number | null;
  }[];
  readonly locale: string;
}): Record<string, unknown> {
  return {
    kind: "contact",
    resourceType: "contact",
    resourceId: input.contact.id,
    path: `/admin/crm?contact=${encodeURIComponent(input.contact.id)}`,
    title: input.contact.display,
    display: input.contact.display,
    fields: input.contact.fields,
    channels: input.channels.map((channel) => ({
      kind: channel.kind,
      normalized: channel.normalized,
      verifiedAt: channel.verifiedAt,
    })),
    locale: input.locale,
  };
}

export function contactSearchText(input: {
  readonly title: string;
  readonly fields: Record<string, unknown>;
  readonly channels: readonly { readonly kind: string; readonly normalized: string }[];
}): string {
  return [
    input.title,
    ...scalarText(input.fields),
    ...input.channels.flatMap((channel) => [channel.kind, channel.normalized]),
  ]
    .filter((entry) => entry.length > 0)
    .join(" ");
}
