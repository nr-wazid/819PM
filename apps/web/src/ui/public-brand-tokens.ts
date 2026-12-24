export interface PublicBrandFont {
  readonly family: string;
  readonly weight: number;
  readonly url: string;
}

export interface PublicBrandTokens {
  readonly background: string;
  readonly text: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly buttonBackground: string;
  readonly buttonColor: string;
  readonly bodyFont: string | null;
  readonly headingFont: string | null;
  readonly headingColor: string;
  readonly fonts: readonly PublicBrandFont[];
}

export interface PublicBrandPreviewLike {
  readonly revision: {
    readonly resolvedTokens: Record<string, unknown>;
    readonly components: {
      readonly button: { readonly background: string; readonly color: string };
      readonly body: {
        readonly background: string;
        readonly color: string;
        readonly font: string | null;
      };
      readonly heading: { readonly color: string; readonly font: string | null };
    };
  };
  readonly fonts: ReadonlyArray<{
    readonly id: string;
    readonly family: string;
    readonly weight: number;
  }>;
}

export const FALLBACK_PUBLIC_BRAND: PublicBrandTokens = {
  background: "#ffffff",
  text: "#111111",
  accent: "#2563eb",
  onAccent: "#ffffff",
  buttonBackground: "#2563eb",
  buttonColor: "#ffffff",
  bodyFont: "sans-serif",
  headingFont: "sans-serif",
  headingColor: "#111111",
  fonts: [],
};

function readTokenString(tokens: Record<string, unknown>, key: string): string | null {
  const raw = tokens[key];
  if (typeof raw === "string" && raw.trim().length > 0) return raw.trim();
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const value = (raw as { value?: unknown }).value;
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return null;
}

function safeColor(value: string | undefined, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/.test(value.trim())
    ? value.trim()
    : fallback;
}

export function brandTokensFromPreview(preview: PublicBrandPreviewLike): PublicBrandTokens {
  const components = preview.revision.components;
  const resolved = preview.revision.resolvedTokens;
  const accent = safeColor(
    readTokenString(resolved, "color.accent") ?? components.button.background,
    FALLBACK_PUBLIC_BRAND.accent,
  );
  const onAccent = safeColor(
    readTokenString(resolved, "color.onAccent") ?? components.button.color,
    FALLBACK_PUBLIC_BRAND.onAccent,
  );
  const bodyFont = components.body.font?.trim() || null;
  const headingFont = components.heading.font?.trim() || bodyFont;
  return {
    background: safeColor(components.body.background, FALLBACK_PUBLIC_BRAND.background),
    text: safeColor(components.body.color, FALLBACK_PUBLIC_BRAND.text),
    accent,
    onAccent,
    buttonBackground: safeColor(components.button.background, accent),
    buttonColor: safeColor(components.button.color, onAccent),
    bodyFont,
    headingFont,
    headingColor: safeColor(components.heading.color, FALLBACK_PUBLIC_BRAND.headingColor),
    fonts: preview.fonts.map((font) => ({
      family: font.family,
      weight: font.weight,
      url: `/api/v1/public/brand/fonts/${encodeURIComponent(font.id)}/content`,
    })),
  };
}

export function isDarkHexColor(hex: string): boolean {
  const raw = hex.replace("#", "");
  const expanded =
    raw.length === 3
      ? raw
          .split("")
          .map((part) => part + part)
          .join("")
      : raw;
  if (expanded.length !== 6) return false;
  const channels = [0, 2, 4].map(
    (offset) => Number.parseInt(expanded.slice(offset, offset + 2), 16) / 255,
  );
  const linear = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  const luminance =
    0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
  return luminance < 0.4;
}

const GENERIC_FONT_FAMILIES = new Set(["system-ui", "sans-serif", "serif", "monospace"]);

export function fontStack(family: string | null, fallback: string): string {
  if (!family) return fallback;
  const cleaned = family.replace(/["\\\r\n<>;{}]/g, "").trim();
  if (cleaned.length === 0) return fallback;
  if (GENERIC_FONT_FAMILIES.has(cleaned.toLowerCase())) return cleaned;
  return `"${cleaned}", ${fallback}`;
}

export function publicBrandStyle(tokens: PublicBrandTokens): Record<string, string> {
  const background = tokens.background;
  const foreground = tokens.text;
  const mix = (percentage: number): string =>
    `color-mix(in srgb, ${foreground} ${percentage}%, ${background})`;
  return {
    "--background": background,
    "--foreground": foreground,
    "--surface": mix(5),
    "--surface-foreground": foreground,
    "--popover": mix(5),
    "--popover-foreground": foreground,
    "--muted": mix(10),
    "--muted-foreground": mix(86),
    "--accent": mix(14),
    "--accent-foreground": foreground,
    "--primary": tokens.accent,
    "--primary-foreground": tokens.onAccent,
    "--secondary": mix(10),
    "--secondary-foreground": foreground,
    "--border": mix(22),
    "--input": mix(45),
    "--ring": tokens.accent,
    "--sidebar": mix(6),
    "--sidebar-foreground": foreground,
    "--sidebar-border": mix(22),
    "--sidebar-accent": mix(12),
    "--sidebar-accent-foreground": foreground,
    "--font-operational-sans": fontStack(tokens.bodyFont, "sans-serif"),
    "--public-heading-font": fontStack(tokens.headingFont, "sans-serif"),
    "--public-heading-color": tokens.headingColor,
    "--public-button-bg": tokens.buttonBackground,
    "--public-button-color": tokens.buttonColor,
    colorScheme: isDarkHexColor(background) ? "dark" : "light",
  };
}

export function publicBrandFontFaceCss(tokens: PublicBrandTokens): string {
  return tokens.fonts
    .map((font) => {
      const family = font.family.replace(/["\\\r\n<>;{}]/g, "").trim();
      if (family.length === 0) return "";
      const weight = Number.isFinite(font.weight) ? Math.max(100, Math.min(900, font.weight)) : 400;
      return `@font-face{font-family:"${family}";src:url("${font.url}");font-weight:${weight};font-display:swap;}`;
    })
    .filter((rule) => rule.length > 0)
    .join("\n");
}
