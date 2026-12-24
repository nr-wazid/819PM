import type { BrandPreviewResponse } from "@sbp/contracts";
import {
  contrastRatio,
  DEFAULT_FONT_FALLBACK,
  GENERIC_FONT_FAMILIES,
  resolveBrandTokens,
} from "@sbp/core/brand";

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

export type PublicBrandPreviewLike = Pick<BrandPreviewResponse, "revision" | "fonts">;

const fallbackResolution = resolveBrandTokens({ tokens: {} });
if (!fallbackResolution.ok) {
  throw new Error("Default brand token resolution failed.");
}
const FALLBACK_COMPONENTS = fallbackResolution.components;

export const FALLBACK_PUBLIC_BRAND: PublicBrandTokens = {
  background: FALLBACK_COMPONENTS.body.background,
  text: FALLBACK_COMPONENTS.body.color,
  accent: FALLBACK_COMPONENTS.button.background,
  onAccent: FALLBACK_COMPONENTS.button.color,
  buttonBackground: FALLBACK_COMPONENTS.button.background,
  buttonColor: FALLBACK_COMPONENTS.button.color,
  bodyFont: FALLBACK_COMPONENTS.body.font ?? DEFAULT_FONT_FALLBACK,
  headingFont: FALLBACK_COMPONENTS.heading.font ?? DEFAULT_FONT_FALLBACK,
  headingColor: FALLBACK_COMPONENTS.heading.color,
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

function isValidHexColor(value: string): boolean {
  return contrastRatio(value, "#000000") !== null;
}

function safeColor(value: string | undefined, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return isValidHexColor(trimmed) ? trimmed : fallback;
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
  const trimmed = hex.trim();
  const againstWhite = contrastRatio(trimmed, "#ffffff");
  const againstBlack = contrastRatio(trimmed, "#000000");
  if (againstWhite === null || againstBlack === null) return false;
  return againstWhite > againstBlack;
}

const genericFontFamilies = new Set<string>(GENERIC_FONT_FAMILIES);

export function fontStack(family: string | null, fallback: string): string {
  if (!family) return fallback;
  const cleaned = family.replace(/["\\\r\n<>;{}]/g, "").trim();
  if (cleaned.length === 0) return fallback;
  if (genericFontFamilies.has(cleaned.toLowerCase())) return cleaned;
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
    "--font-operational-sans": fontStack(tokens.bodyFont, DEFAULT_FONT_FALLBACK),
    "--public-heading-font": fontStack(tokens.headingFont, DEFAULT_FONT_FALLBACK),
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
