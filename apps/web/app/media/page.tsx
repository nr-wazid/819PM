"use client";

import { useEffect, useState } from "react";

interface PublicAsset {
  id: string;
  kind: "image" | "video" | "file";
  title: string;
  alt: string;
  tags: string[];
  currentVersionId: string;
  contentPath: string;
  width: number | null;
  height: number | null;
  variants: Array<{
    recipe: string;
    contentPath: string;
    contentType: string;
    width: number | null;
    height: number | null;
    size: number;
  }>;
}

export default function PublicMediaPage() {
  const [assets, setAssets] = useState<PublicAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const response = await fetch("/api/v1/public/assets");
        if (!response.ok) {
          setError("Public media is unavailable.");
          return;
        }
        const data = (await response.json()) as { assets: PublicAsset[] };
        setAssets(data.assets);
      } catch {
        setError("Public media could not be loaded.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  if (loading) {
    return (
      <>
        <h1>Public media</h1>
        <p role="status">Loading public media…</p>
      </>
    );
  }

  return (
    <>
      <h1>Public media</h1>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {assets.length === 0 ? <p>No ready public assets are published.</p> : null}
      {assets.map((asset) => (
        <article key={asset.id}>
          <h2>{asset.title}</h2>
          <p>
            Alt: {asset.alt || "none"} · {asset.width ?? "?"}×{asset.height ?? "?"}
            {asset.tags.length > 0 ? ` · tags: ${asset.tags.join(", ")}` : ""}
          </p>
          {asset.kind === "video" ? (
            <p>
              <a href={asset.contentPath}>Open video {asset.title}</a>
            </p>
          ) : null}
          {asset.kind === "file" ? (
            <p>
              <a href={asset.contentPath}>Download {asset.title}</a>
            </p>
          ) : null}
          {asset.variants.map((variant) => (
            <figure key={variant.recipe}>
              <img
                src={variant.contentPath}
                alt={asset.alt || asset.title}
                width={variant.width ?? undefined}
                height={variant.height ?? undefined}
              />
              <figcaption>
                {variant.recipe} · {variant.width ?? "?"}×{variant.height ?? "?"} · {variant.size}{" "}
                bytes
              </figcaption>
            </figure>
          ))}
        </article>
      ))}
      <p>
        <a href="/">Home</a> · <a href="/account">Account</a>
      </p>
    </>
  );
}
