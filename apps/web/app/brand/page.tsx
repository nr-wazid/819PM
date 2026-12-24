"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Card, CardContent } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { PageHeader } from "@/ui/page-header";
import { PublicBrandScope } from "@/ui/public-brand";
import { Skeleton } from "@/ui/skeleton";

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
      <PublicBrandScope className="space-y-6">
        <PageHeader
          title="Brand preview"
          description="Resolved published brand tokens in context."
        />
        <Card>
          <CardContent className="space-y-3 p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading published brand…
            </p>
            <Skeleton className="h-11 w-2/3" />
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      </PublicBrandScope>
    );
  }

  return (
    <PublicBrandScope className="space-y-6">
      <PageHeader
        title="Brand preview"
        description="This page renders the currently published business brand tokens at page scope."
        actions={
          <>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Home
            </Link>
            <Link
              href="/admin/brand"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Brand management
            </Link>
            <Link
              href="/account"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Account
            </Link>
          </>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Published brand unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {!brand ? (
        <EmptyState title="No published brand" description="No published brand revision yet." />
      ) : null}
      {brand ? (
        <section
          aria-labelledby="published-brand-heading"
          className="space-y-4 rounded-xl border border-border bg-surface p-4 text-surface-foreground sm:p-6"
          style={{
            background: brand.revision.components.body.background,
            color: brand.revision.components.body.color,
            fontFamily: brand.revision.components.body.font ?? undefined,
          }}
        >
          <h2
            id="published-brand-heading"
            className="m-0 text-xl font-semibold"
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
            <p className="my-0">No published logo.</p>
          )}
          <p className="my-0">
            Body text with published tokens. Accent:{" "}
            {String(brand.revision.resolvedTokens["color.accent"] ?? "unset")}
          </p>
          <span
            className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium"
            style={{
              background: brand.revision.components.button.background,
              color: brand.revision.components.button.color,
            }}
          >
            Published action
          </span>
          <p className="my-0">
            Approved fonts:{" "}
            {brand.fonts.length > 0
              ? brand.fonts.map((font) => (
                  <Link
                    key={font.id}
                    href={`/api/v1/public/brand/fonts/${encodeURIComponent(font.id)}/content`}
                    className="mr-2 underline underline-offset-4"
                  >
                    {font.family} {font.weight}{" "}
                  </Link>
                ))
              : "none"}
          </p>
          <p className="my-0">
            Icons:{" "}
            {brand.icons.length > 0
              ? brand.icons.map((icon) => (
                  <span key={icon.key} className="mr-2 inline-flex items-center gap-1">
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
            <Alert variant="warning">
              <AlertTitle>Issues to review</AlertTitle>
              <AlertDescription>
                <ul className="my-1 grid list-disc gap-1 pl-5">
                  {brand.revision.issues.map((issue) => (
                    <li key={issue.code}>{issue.message}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : null}
        </section>
      ) : null}
    </PublicBrandScope>
  );
}
