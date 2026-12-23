export const BRAND_SEMANTIC_GROUPS = new Set([
  "color",
  "font",
  "space",
  "size",
  "radius",
  "shadow",
  "motion",
]);
export const DEFAULT_FONT_FALLBACK = "sans-serif";
export const GENERIC_FONT_FAMILIES = ["system-ui", "sans-serif", "serif", "monospace"] as const;

export type BrandTokenType = "color" | "font" | "dimension" | "number" | "alias";

export interface BrandIssue {
  readonly code: string;
  readonly severity: "warning" | "error";
  readonly token: string;
  readonly relatedToken: string | null;
  readonly source: readonly string[];
  readonly fallback: string | null;
  readonly ratio: number | null;
  readonly message: string;
}

export interface BrandComponents {
  readonly button: { readonly background: string; readonly color: string };
  readonly body: {
    readonly background: string;
    readonly color: string;
    readonly font: string | null;
  };
  readonly heading: { readonly color: string; readonly font: string | null };
}

export type BrandResolution =
  | {
      readonly ok: true;
      readonly resolvedTokens: Record<string, unknown>;
      readonly issues: readonly BrandIssue[];
      readonly components: BrandComponents;
    }
  | {
      readonly ok: false;
      readonly code: "token_cycle";
      readonly cycle: readonly string[];
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly code: "invalid_token" | "unknown_alias";
      readonly token: string;
      readonly message: string;
    };

const COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const DIMENSION_PATTERN = /^\d+(?:\.\d+)?(?:px|rem|em|%)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hexToRgb(hex: string): [number, number, number] | null {
  if (!COLOR_PATTERN.test(hex)) return null;
  const raw = hex.slice(1);
  const expanded =
    raw.length === 3
      ? raw
          .split("")
          .map((part) => part + part)
          .join("")
      : raw;
  const red = Number.parseInt(expanded.slice(0, 2), 16);
  const green = Number.parseInt(expanded.slice(2, 4), 16);
  const blue = Number.parseInt(expanded.slice(4, 6), 16);
  if (!Number.isFinite(red) || !Number.isFinite(green) || !Number.isFinite(blue)) return null;
  return [red, green, blue];
}

function relativeLuminance(hex: string): number | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const channels = rgb.map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

export function contrastRatio(foreground: string, background: string): number | null {
  const foregroundLum = relativeLuminance(foreground);
  const backgroundLum = relativeLuminance(background);
  if (foregroundLum === null || backgroundLum === null) return null;
  const lighter = Math.max(foregroundLum, backgroundLum);
  const darker = Math.min(foregroundLum, backgroundLum);
  return (lighter + 0.05) / (darker + 0.05);
}

function semanticFirstOrder(tokens: Record<string, unknown>): string[] {
  const semantic: string[] = [];
  const component: string[] = [];
  for (const key of Object.keys(tokens)) {
    const group = key.split(".")[0] ?? "";
    if (BRAND_SEMANTIC_GROUPS.has(group)) semantic.push(key);
    else component.push(key);
  }
  semantic.sort();
  component.sort();
  return [...semantic, ...component];
}

export function resolveBrandTokens(input: {
  readonly tokens: Record<string, unknown>;
  readonly availableFonts?: readonly string[];
  readonly blockedFontFamilies?: readonly string[];
}): BrandResolution {
  const tokens = input.tokens;
  const availableFonts = new Set<string>([
    ...GENERIC_FONT_FAMILIES,
    ...(input.availableFonts ?? []),
  ]);
  const blockedFontFamilies = new Set<string>(input.blockedFontFamilies ?? []);
  const resolved: Record<string, unknown> = {};
  const issues: BrandIssue[] = [];
  const issueKeys = new Set<string>();

  type ResolveOne =
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false; readonly error: BrandResolution & { ok: false } };

  function resolveToken(key: string, stack: readonly string[]): ResolveOne {
    if (Object.hasOwn(resolved, key)) return { ok: true, value: resolved[key] };
    if (stack.includes(key)) {
      const start = stack.indexOf(key);
      const cycle = [...stack.slice(start), key];
      return {
        ok: false,
        error: {
          ok: false,
          code: "token_cycle",
          cycle,
          message: `Token alias cycle: ${cycle.join(" -> ")}.`,
        },
      };
    }
    const raw = tokens[key];
    if (!isRecord(raw)) {
      return {
        ok: false,
        error: {
          ok: false,
          code: "invalid_token",
          token: key,
          message: `Token ${key} must be an object with a type.`,
        },
      };
    }
    const type = raw.type;
    if (
      type !== "color" &&
      type !== "font" &&
      type !== "dimension" &&
      type !== "number" &&
      type !== "alias"
    ) {
      return {
        ok: false,
        error: {
          ok: false,
          code: "invalid_token",
          token: key,
          message: `Token ${key} has an unsupported type.`,
        },
      };
    }
    if (type === "alias") {
      const ref = raw.ref;
      if (typeof ref !== "string" || ref.trim().length === 0) {
        return {
          ok: false,
          error: {
            ok: false,
            code: "invalid_token",
            token: key,
            message: `Alias token ${key} requires a reference.`,
          },
        };
      }
      if (!Object.hasOwn(tokens, ref)) {
        return {
          ok: false,
          error: {
            ok: false,
            code: "unknown_alias",
            token: key,
            message: `Alias token ${key} references unknown token ${ref}.`,
          },
        };
      }
      const target = resolveToken(ref, [...stack, key]);
      if (!target.ok) return target;
      resolved[key] = target.value;
      return { ok: true, value: target.value };
    }
    const value = raw.value;
    if (type === "color") {
      if (typeof value !== "string" || !COLOR_PATTERN.test(value)) {
        return {
          ok: false,
          error: {
            ok: false,
            code: "invalid_token",
            token: key,
            message: `Color token ${key} must be #rgb or #rrggbb.`,
          },
        };
      }
      resolved[key] = value;
      return { ok: true, value };
    }
    if (type === "dimension") {
      if (typeof value !== "string" || !DIMENSION_PATTERN.test(value)) {
        return {
          ok: false,
          error: {
            ok: false,
            code: "invalid_token",
            token: key,
            message: `Dimension token ${key} must be a number with px, rem, em or %.`,
          },
        };
      }
      resolved[key] = value;
      return { ok: true, value };
    }
    if (type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return {
          ok: false,
          error: {
            ok: false,
            code: "invalid_token",
            token: key,
            message: `Number token ${key} must be a finite number.`,
          },
        };
      }
      resolved[key] = value;
      return { ok: true, value };
    }
    if (typeof value !== "string" || value.trim().length === 0) {
      return {
        ok: false,
        error: {
          ok: false,
          code: "invalid_token",
          token: key,
          message: `Font token ${key} must name a font family.`,
        },
      };
    }
    const family = value.trim();
    const fallbackRaw = raw.fallback;
    const fallback =
      typeof fallbackRaw === "string" && fallbackRaw.trim().length > 0
        ? fallbackRaw.trim()
        : DEFAULT_FONT_FALLBACK;
    if (availableFonts.has(family)) {
      resolved[key] = family;
      return { ok: true, value: family };
    }
    const blocked = blockedFontFamilies.has(family);
    const issueKey = `${blocked ? "font_unavailable" : "missing_font"}:${key}`;
    if (!issueKeys.has(issueKey)) {
      issueKeys.add(issueKey);
      issues.push({
        code: blocked ? "font_unavailable" : "missing_font",
        severity: blocked ? "error" : "warning",
        token: key,
        relatedToken: null,
        source: [key],
        fallback,
        ratio: null,
        message: blocked
          ? `Font ${family} for ${key} is disabled or unlicensed; publish is blocked. Using fallback ${fallback}.`
          : `Font ${family} for ${key} is unavailable; using fallback ${fallback}.`,
      });
    }
    resolved[key] = fallback;
    return { ok: true, value: fallback };
  }

  for (const key of semanticFirstOrder(tokens)) {
    const result = resolveToken(key, []);
    if (!result.ok) return result.error;
  }

  const resolvedColor = (key: string): string | null => {
    const value = resolved[key];
    return typeof value === "string" && COLOR_PATTERN.test(value) ? value : null;
  };
  const addContrastIssue = (input: {
    label: string;
    foregroundKey: string;
    backgroundKey: string;
    foregroundDefault: string;
    backgroundDefault: string;
    involved: boolean;
  }) => {
    if (!input.involved) return;
    const foreground = resolvedColor(input.foregroundKey) ?? input.foregroundDefault;
    const background = resolvedColor(input.backgroundKey) ?? input.backgroundDefault;
    const ratio = contrastRatio(foreground, background);
    if (ratio === null || ratio >= 4.5) return;
    const source = [input.foregroundKey, input.backgroundKey].filter((key) =>
      Object.hasOwn(tokens, key),
    );
    issues.push({
      code: "contrast_low",
      severity: "warning",
      token: input.foregroundKey,
      relatedToken: input.backgroundKey,
      source,
      fallback: null,
      ratio: Number(ratio.toFixed(2)),
      message: `${input.label} contrast between ${input.foregroundKey} and ${input.backgroundKey} is ${ratio.toFixed(2)}:1 (below 4.5:1).`,
    });
  };

  const buttonInvolved = [
    "button.background",
    "button.textColor",
    "color.accent",
    "color.onAccent",
  ].some((key) => Object.hasOwn(tokens, key));
  addContrastIssue({
    label: "Button",
    foregroundKey: "button.textColor",
    backgroundKey: "button.background",
    foregroundDefault: resolvedColor("color.onAccent") ?? "#ffffff",
    backgroundDefault: resolvedColor("color.accent") ?? "#2563eb",
    involved: buttonInvolved,
  });
  const bodyInvolved = ["color.background", "color.text"].some((key) => Object.hasOwn(tokens, key));
  addContrastIssue({
    label: "Body",
    foregroundKey: "color.text",
    backgroundKey: "color.background",
    foregroundDefault: "#111111",
    backgroundDefault: "#ffffff",
    involved: bodyInvolved,
  });

  const buttonBackground =
    resolvedColor("button.background") ?? resolvedColor("color.accent") ?? "#2563eb";
  const buttonColor =
    resolvedColor("button.textColor") ?? resolvedColor("color.onAccent") ?? "#ffffff";
  const bodyBackground = resolvedColor("color.background") ?? "#ffffff";
  const bodyColor = resolvedColor("color.text") ?? "#111111";
  const bodyFont = typeof resolved["font.body"] === "string" ? String(resolved["font.body"]) : null;
  const headingFont =
    typeof resolved["font.heading"] === "string" ? String(resolved["font.heading"]) : bodyFont;

  return {
    ok: true,
    resolvedTokens: resolved,
    issues,
    components: {
      button: { background: buttonBackground, color: buttonColor },
      body: { background: bodyBackground, color: bodyColor, font: bodyFont },
      heading: { color: bodyColor, font: headingFont },
    },
  };
}
