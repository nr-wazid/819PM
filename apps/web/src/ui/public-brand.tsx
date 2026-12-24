"use client";

import { type CSSProperties, type ReactNode, useEffect, useMemo, useState } from "react";
import { cn } from "./cn";
import {
  brandTokensFromPreview,
  FALLBACK_PUBLIC_BRAND,
  isDarkHexColor,
  type PublicBrandPreviewLike,
  type PublicBrandTokens,
  publicBrandFontFaceCss,
  publicBrandStyle,
} from "./public-brand-tokens";

export interface PublicBrandScopeProps {
  readonly initialBrand?: PublicBrandTokens | null;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * Applies the business's published brand tokens only inside this page-level scope.
 * Operational `:root` tokens remain untouched for admin/portal surfaces.
 */
export function PublicBrandScope({ initialBrand, className, children }: PublicBrandScopeProps) {
  const [brand, setBrand] = useState<PublicBrandTokens>(initialBrand ?? FALLBACK_PUBLIC_BRAND);
  const [published, setPublished] = useState(Boolean(initialBrand));

  useEffect(() => {
    if (initialBrand) return;
    let cancelled = false;
    async function load() {
      try {
        const response = await fetch("/api/v1/public/brand", { credentials: "same-origin" });
        if (!response.ok) return;
        const preview = (await response.json()) as PublicBrandPreviewLike;
        if (cancelled) return;
        setBrand(brandTokensFromPreview(preview));
        setPublished(true);
      } catch {
        // Keep the safe neutral fallback; the page remains readable without a published brand.
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [initialBrand]);

  const style = useMemo(() => publicBrandStyle(brand) as CSSProperties, [brand]);
  const fontFaces = useMemo(() => publicBrandFontFaceCss(brand), [brand]);

  return (
    <div
      data-slot="public-brand-scope"
      data-public-brand={published ? "published" : "fallback"}
      data-public-color-scheme={isDarkHexColor(brand.background) ? "dark" : "light"}
      className={cn(
        "public-brand-scope rounded-2xl border border-border px-4 py-6 shadow-xs sm:px-8 sm:py-8",
        className,
      )}
      style={style}
    >
      {fontFaces.length > 0 ? <style>{fontFaces}</style> : null}
      {children}
    </div>
  );
}
