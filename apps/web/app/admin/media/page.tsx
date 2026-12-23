"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Asset {
  id: string;
  title: string;
  alt: string;
  tags: string[];
  visibility: "public" | "restricted";
  state: "draft" | "processing" | "ready" | "failed" | "archived";
  currentVersionId: string | null;
  revision: number;
}

interface Variant {
  id: string;
  recipe: string;
  contentType: string;
  width: number | null;
  height: number | null;
  size: number;
}

interface AssetVersion {
  id: string;
  digest: string;
  focus: Record<string, unknown>;
  createdAt: number;
  variants: Variant[];
}

interface AssetDetail {
  asset: Asset;
  versions: AssetVersion[];
}

async function readError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // use fallback
  }
  return fallback;
}

export default function MediaAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [assets, setAssets] = useState<Asset[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<AssetDetail | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const loadDetail = useCallback(async (assetId: string) => {
    if (!assetId) {
      setDetail(null);
      return;
    }
    try {
      const response = await fetch(`/api/v1/assets/${encodeURIComponent(assetId)}`, {
        credentials: "same-origin",
      });
      if (response.ok) {
        setDetail((await response.json()) as AssetDetail);
      } else {
        setDetail(null);
      }
    } catch {
      setDetail(null);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const sessionResponse = await fetch("/api/auth/get-session", { credentials: "same-origin" });
      const session = (await sessionResponse.json().catch(() => null)) as {
        user?: { email?: string };
      } | null;
      if (!session?.user) {
        window.location.assign("/sign-in");
        return;
      }
      setEmail(session.user.email ?? "");
      const response = await fetch("/api/v1/assets", { credentials: "same-origin" });
      if (response.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!response.ok) {
        setError("You do not have access to manage media.");
        return;
      }
      const data = (await response.json()) as { assets: Asset[] };
      setAssets(data.assets);
      setSelectedId((current) => {
        const next =
          current && data.assets.some((asset) => asset.id === current)
            ? current
            : (data.assets[0]?.id ?? "");
        if (next) void loadDetail(next);
        else setDetail(null);
        return next;
      });
    } catch {
      setError("Media library could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [loadDetail]);

  useEffect(() => {
    void load();
  }, [load]);

  async function createAsset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    const tags = String(form.get("tags") ?? "")
      .split(",")
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);
    try {
      const response = await fetch("/api/v1/assets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          title: String(form.get("title") ?? ""),
          alt: String(form.get("alt") ?? ""),
          visibility: String(form.get("visibility") ?? "public"),
          tags,
        }),
      });
      if (!response.ok) {
        setError(await readError(response, "Asset could not be created."));
        return;
      }
      const data = (await response.json()) as { asset: Asset };
      setAssets((current) => [data.asset, ...current]);
      setSelectedId(data.asset.id);
      setDetail({ asset: data.asset, versions: [] });
      setMessage(`Asset ${data.asset.title} created.`);
    } catch {
      setError("Asset could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadImage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selectedId) return;
    setBusy(true);
    setError("");
    setMessage("");
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || file.size <= 0) {
      setError("Choose a non-empty PNG, JPEG or WebP image.");
      setBusy(false);
      return;
    }
    const alt = String(form.get("uploadAlt") ?? "");
    try {
      const reservation = await fetch(`/api/v1/assets/${encodeURIComponent(selectedId)}/uploads`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          filename: file.name,
          contentType: file.type,
          size: file.size,
        }),
      });
      if (!reservation.ok) {
        setError(await readError(reservation, "Upload reservation failed."));
        return;
      }
      const upload = ((await reservation.json()) as { upload: { id: string } }).upload;
      const bytes = await file.arrayBuffer();
      const uploaded = await fetch(`/api/v1/uploads/${encodeURIComponent(upload.id)}/content`, {
        method: "PUT",
        headers: { "content-type": file.type },
        credentials: "same-origin",
        body: bytes,
      });
      if (!uploaded.ok) {
        setError(await readError(uploaded, "Upload content was rejected."));
        await load();
        return;
      }
      const finalized = await fetch(`/api/v1/assets/${encodeURIComponent(selectedId)}/finalize`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ uploadId: upload.id, alt }),
      });
      if (!finalized.ok) {
        setError(await readError(finalized, "Finalize failed."));
        return;
      }
      const result = (await finalized.json()) as { versionId: string; state: string };
      setMessage(
        `Upload queued as version ${result.versionId} (${result.state}). Refresh after the worker processes it.`,
      );
      await load();
    } catch {
      setError("Upload failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Media library</h1>
        <p role="status">Loading media assets…</p>
      </>
    );
  }

  return (
    <>
      <h1>Media library</h1>
      <p>
        Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a> ·{" "}
        <a href="/media">Public media</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="assets-heading">
        <h2 id="assets-heading">Assets</h2>
        <button type="button" className="secondary" disabled={busy} onClick={() => void load()}>
          Refresh assets
        </button>
        {assets.length === 0 ? <p>No assets yet.</p> : null}
        <ul className="session-list">
          {assets.map((asset) => (
            <li key={asset.id}>
              <strong>{asset.title}</strong> · {asset.visibility} · {asset.state}
              <div>Alt: {asset.alt || "none"}</div>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setSelectedId(asset.id);
                  void loadDetail(asset.id);
                }}
              >
                Open asset
              </button>
            </li>
          ))}
        </ul>
        <h3>Create an asset</h3>
        <form onSubmit={createAsset} aria-busy={busy}>
          <div>
            <label htmlFor="asset-title">Title</label>
            <input id="asset-title" name="title" type="text" required />
          </div>
          <div>
            <label htmlFor="asset-alt">Default alt text</label>
            <input id="asset-alt" name="alt" type="text" />
          </div>
          <div>
            <label htmlFor="asset-tags">Tags (comma separated)</label>
            <input id="asset-tags" name="tags" type="text" />
          </div>
          <div>
            <label htmlFor="asset-visibility">Visibility class</label>
            <select id="asset-visibility" name="visibility" defaultValue="public">
              <option value="public">public</option>
              <option value="restricted">restricted</option>
            </select>
          </div>
          <button type="submit" disabled={busy}>
            Create asset
          </button>
        </form>
      </section>

      {selectedId ? (
        <section aria-labelledby="upload-heading">
          <h2 id="upload-heading">Upload image</h2>
          <form onSubmit={uploadImage} aria-busy={busy}>
            <div>
              <label htmlFor="media-file">Image file (PNG, JPEG or WebP)</label>
              <input
                id="media-file"
                name="file"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                required
              />
            </div>
            <div>
              <label htmlFor="upload-alt">Alt text</label>
              <input id="upload-alt" name="uploadAlt" type="text" />
            </div>
            <button type="submit" disabled={busy}>
              Upload and finalize
            </button>
          </form>
        </section>
      ) : null}

      {detail ? (
        <section aria-labelledby="detail-heading">
          <h2 id="detail-heading">{detail.asset.title}</h2>
          <p>
            State: {detail.asset.state} · Visibility: {detail.asset.visibility} · Alt:{" "}
            {detail.asset.alt || "none"} · Current version:{" "}
            {detail.asset.currentVersionId ?? "none"}
          </p>
          {detail.versions.length === 0 ? <p>No finalized versions yet.</p> : null}
          {detail.versions.map((version) => (
            <article key={version.id}>
              <h3>
                Version {version.id} · digest {version.digest.slice(0, 16)}…
              </h3>
              <p>Focus: {JSON.stringify(version.focus)}</p>
              {version.variants.length === 0 ? <p>No variants generated yet.</p> : null}
              {version.variants.map((variant) => (
                <figure key={variant.id}>
                  <img
                    src={`/api/v1/assets/${encodeURIComponent(detail.asset.id)}/variants/${encodeURIComponent(variant.recipe)}/content?versionId=${encodeURIComponent(version.id)}`}
                    alt={detail.asset.alt || detail.asset.title}
                    width={variant.width ?? undefined}
                    height={variant.height ?? undefined}
                  />
                  <figcaption>
                    {variant.recipe} · {variant.contentType} · {variant.width ?? "?"}×
                    {variant.height ?? "?"} · {variant.size} bytes
                  </figcaption>
                </figure>
              ))}
            </article>
          ))}
        </section>
      ) : null}
    </>
  );
}
