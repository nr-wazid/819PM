"use client";

import { useEffect, useState } from "react";

interface BrandPreview {
  revision: {
    id: string;
    state: string;
    resolvedTokens: Record<string, unknown>;
    issues: Array<{ code: string; message: string }>;
    components: {
      button: { background: string; color: string };
      body: { background: string; color: string; font: string | null };
      heading: { color: string; font: string | null };
    };
  };
  logo: {
    versionId: string;
    assetId: string;
    title: string;
    alt: string;
    recipe: string;
  } | null;
  fonts: Array<{
    id: string;
    family: string;
    weight: number;
    assetVersionId: string;
    assetId: string;
  }>;
  icons: Array<{
    key: string;
    assetVersionId: string;
    assetId: string;
    title: string;
    alt: string;
  }>;
}

export default function PublicBrandPage() {
  const [loading, setLoading] = useState(true);
  const [brand, setBrand] = useState<BrandPreview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const response = await fetch("/api/v1/public/brand");
        if (response.status === 404) {
          setBrand(null);
          return;
        }
        if (!response.ok) {
          setError("Published brand is unavailable.");
          return;
        }
        setBrand((await response.json()) as BrandPreview);
      } catch {
        setError("Published brand could not be loaded.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  if (loading) {
    return (
      <>
        <h1>Brand preview</h1>
        <p role="status">Loading published brand…</p>
      </>
    );
  }

  return (
    <>
      <h1>Brand preview</h1>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {!brand ? <p>No published brand revision yet.</p> : null}
      {brand ? (
        <section
          aria-labelledby="published-brand-heading"
          style={{
            background: brand.revision.components.body.background,
            color: brand.revision.components.body.color,
            fontFamily: brand.revision.components.body.font ?? undefined,
            padding: "1rem",
            border: "1px solid #cbd5e1",
          }}
        >
          <h2
            id="published-brand-heading"
            style={{
              color: brand.revision.components.heading.color,
              fontFamily: brand.revision.components.heading.font ?? undefined,
            }}
          >
            Published brand {brand.revision.id.slice(0, 8)}
          </h2>
          {brand.logo ? (
            <img
              src={`/api/v1/public/assets/${encodeURIComponent(brand.logo.assetId)}/variants/${encodeURIComponent(brand.logo.recipe)}/content`}
              alt={brand.logo.alt || brand.logo.title}
              width={160}
            />
          ) : (
            <p>No published logo.</p>
          )}
          <p>
            Body text with published tokens. Accent:{" "}
            {String(brand.revision.resolvedTokens["color.accent"] ?? "unset")}
          </p>
          <button
            type="button"
            style={{
              background: brand.revision.components.button.background,
              color: brand.revision.components.button.color,
            }}
          >
            Published action
          </button>
          <p>
            Approved fonts:{" "}
            {brand.fonts.length > 0
              ? brand.fonts.map((font) => (
                  <a
                    key={font.id}
                    href={`/api/v1/public/brand/fonts/${encodeURIComponent(font.id)}/content`}
                  >
                    {font.family} {font.weight}{" "}
                  </a>
                ))
              : "none"}
          </p>
          <p>
            Icons:{" "}
            {brand.icons.length > 0
              ? brand.icons.map((icon) => (
                  <span key={icon.key}>
                    <img
                      src={`/api/v1/public/brand/icons/${encodeURIComponent(icon.key)}/content`}
                      alt={icon.alt || icon.title}
                      width={24}
                      height={24}
                    />{" "}
                    {icon.key}{" "}
                  </span>
                ))
              : "none"}
          </p>
          {brand.revision.issues.length > 0 ? (
            <ul>
              {brand.revision.issues.map((issue) => (
                <li key={issue.code}>{issue.message}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      <p>
        <a href="/">Home</a> · <a href="/admin/brand">Brand management</a> ·{" "}
        <a href="/account">Account</a>
      </p>
    </>
  );
}
