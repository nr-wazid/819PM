"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface Folder {
  id: string;
  parentId: string | null;
  name: string;
  revision: number;
}

interface Asset {
  id: string;
  folderId: string | null;
  kind: "image" | "video" | "file";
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
  contentAvailable: boolean;
  createdAt: number;
  variants: Variant[];
}

interface AssetDetail {
  asset: Asset;
  versions: AssetVersion[];
}

interface BatchItem {
  id: string;
  batchId: string;
  itemIndex: number;
  assetId: string;
  uploadId: string;
  filename: string;
  contentType: string;
  declaredSize: number;
  state: string;
  errorCode: string | null;
  retryCount: number;
  revision: number;
}

interface Batch {
  id: string;
  batchKey: string | null;
  folderId: string | null;
  visibility: "public" | "restricted";
  revision: number;
}

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  mp4: "video/mp4",
  webm: "video/webm",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/plain",
  zip: "application/zip",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
};

function mediaTypeForFile(file: File): string {
  if (file.type.length > 0) return file.type;
  const extension = file.name.includes(".")
    ? file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase()
    : "";
  return CONTENT_TYPE_BY_EXTENSION[extension] ?? "";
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
  const [folders, setFolders] = useState<Folder[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<AssetDetail | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState({ folderId: "any", tag: "", kind: "", q: "" });
  const [folderForm, setFolderForm] = useState({ name: "", parentId: "" });
  const [folderEdit, setFolderEdit] = useState({ id: "", name: "", parentId: "" });
  const [editing, setEditing] = useState({
    id: "",
    title: "",
    alt: "",
    tags: "",
    folderId: "",
  });
  const [batch, setBatch] = useState<Batch | null>(null);
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [batchFiles, setBatchFiles] = useState<Record<string, File>>({});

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

  const loadAssets = useCallback(
    async (queryFilters?: { folderId: string; tag: string; kind: string; q: string }) => {
      const active = queryFilters ?? filters;
      const params = new URLSearchParams();
      if (active.folderId === "none") params.set("folderId", "none");
      else if (active.folderId !== "any" && active.folderId.length > 0) {
        params.set("folderId", active.folderId);
      }
      if (active.tag.trim().length > 0) params.set("tag", active.tag.trim());
      if (active.kind.length > 0) params.set("kind", active.kind);
      if (active.q.trim().length > 0) params.set("q", active.q.trim());
      const response = await fetch(`/api/v1/assets${params.size > 0 ? `?${params}` : ""}`, {
        credentials: "same-origin",
      });
      if (response.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!response.ok) {
        setError(await readError(response, "Media assets could not be loaded."));
        return;
      }
      const data = (await response.json()) as { assets: Asset[] };
      setAssets(data.assets);
    },
    [filters],
  );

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
      const foldersResponse = await fetch("/api/v1/folders", { credentials: "same-origin" });
      if (foldersResponse.ok) {
        const data = (await foldersResponse.json()) as { folders: Folder[] };
        setFolders(data.folders);
      }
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

  async function refreshBatch(batchId: string) {
    const response = await fetch(`/api/v1/asset-batches/${encodeURIComponent(batchId)}`, {
      credentials: "same-origin",
    });
    if (response.ok) {
      const data = (await response.json()) as { batch: Batch; items: BatchItem[] };
      setBatch(data.batch);
      setBatchItems(data.items);
    }
  }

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
    const folderId = String(form.get("folderId") ?? "");
    try {
      const response = await fetch("/api/v1/assets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          title: String(form.get("title") ?? ""),
          alt: String(form.get("alt") ?? ""),
          visibility: String(form.get("visibility") ?? "public"),
          kind: String(form.get("kind") ?? "image"),
          folderId: folderId.length > 0 ? folderId : null,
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

  async function updateAsset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || editing.id.length === 0) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/assets/${encodeURIComponent(editing.id)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          title: editing.title,
          alt: editing.alt,
          tags: editing.tags
            .split(",")
            .map((tag) => tag.trim())
            .filter((tag) => tag.length > 0),
          folderId: editing.folderId.length > 0 ? editing.folderId : null,
        }),
      });
      if (!response.ok) {
        setError(await readError(response, "Asset metadata could not be updated."));
        return;
      }
      setMessage("Asset title, alt text, tags or folder updated.");
      setEditing({ id: "", title: "", alt: "", tags: "", folderId: "" });
      await loadAssets();
      if (selectedId) await loadDetail(selectedId);
    } catch {
      setError("Asset metadata could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/folders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          name: folderForm.name,
          parentId: folderForm.parentId.length > 0 ? folderForm.parentId : null,
        }),
      });
      if (!response.ok) {
        setError(await readError(response, "Folder could not be created."));
        return;
      }
      setMessage("Media folder created.");
      setFolderForm({ name: "", parentId: folderForm.parentId });
      await load();
    } catch {
      setError("Folder could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function updateFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || folderEdit.id.length === 0) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/folders/${encodeURIComponent(folderEdit.id)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          name: folderEdit.name,
          parentId: folderEdit.parentId.length > 0 ? folderEdit.parentId : null,
        }),
      });
      if (!response.ok) {
        setError(await readError(response, "Folder could not be updated."));
        return;
      }
      setMessage("Folder updated.");
      setFolderEdit({ id: "", name: "", parentId: "" });
      await load();
    } catch {
      setError("Folder could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteFolder(folderId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/folders/${encodeURIComponent(folderId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(await readError(response, "Folder could not be deleted."));
        return;
      }
      setMessage("Empty folder deleted.");
      await load();
    } catch {
      setError("Folder could not be deleted.");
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
      setError("Choose a non-empty media file.");
      setBusy(false);
      return;
    }
    const contentType = mediaTypeForFile(file);
    if (contentType.length === 0) {
      setError("Choose PNG, JPEG, WebP, MP4, WebM, PDF, text, ZIP or font media.");
      setBusy(false);
      return;
    }
    const alt = String(form.get("uploadAlt") ?? "");
    try {
      const reservation = await fetch(`/api/v1/assets/${encodeURIComponent(selectedId)}/uploads`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ filename: file.name, contentType, size: file.size }),
      });
      if (!reservation.ok) {
        setError(await readError(reservation, "Upload reservation failed."));
        return;
      }
      const upload = ((await reservation.json()) as { upload: { id: string } }).upload;
      const bytes = await file.arrayBuffer();
      const uploaded = await fetch(`/api/v1/uploads/${encodeURIComponent(upload.id)}/content`, {
        method: "PUT",
        headers: { "content-type": contentType },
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
      await loadDetail(selectedId);
    } catch {
      setError("Upload failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function sendBatchItem(item: BatchItem, file: File): Promise<boolean> {
    const uploaded = await fetch(`/api/v1/uploads/${encodeURIComponent(item.uploadId)}/content`, {
      method: "PUT",
      headers: { "content-type": item.contentType },
      credentials: "same-origin",
      body: await file.arrayBuffer(),
    });
    if (!uploaded.ok) return false;
    const finalized = await fetch(`/api/v1/assets/${encodeURIComponent(item.assetId)}/finalize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ uploadId: item.uploadId, alt: "" }),
    });
    return finalized.ok;
  }

  async function bulkUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const files = form
      .getAll("files")
      .filter((entry): entry is File => entry instanceof File && entry.size > 0);
    if (files.length === 0) {
      setError("Choose one or more files for the bulk upload.");
      return;
    }
    const folderId = String(form.get("batchFolder") ?? "");
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/asset-batches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          folderId: folderId.length > 0 ? folderId : null,
          visibility: "public",
          files: files.map((file) => ({
            filename: file.name,
            contentType: mediaTypeForFile(file),
            size: file.size,
          })),
        }),
      });
      if (!response.ok) {
        setError(await readError(response, "Bulk upload could not be reserved."));
        return;
      }
      const data = (await response.json()) as { batch: Batch; items: BatchItem[] };
      setBatch(data.batch);
      setBatchItems(data.items);
      const fileMap: Record<string, File> = {};
      data.items.forEach((item, index) => {
        const file = files[index];
        if (file) fileMap[item.id] = file;
      });
      setBatchFiles(fileMap);
      let succeeded = 0;
      for (const item of data.items) {
        const file = fileMap[item.id];
        if (file && (await sendBatchItem(item, file))) succeeded += 1;
      }
      await refreshBatch(data.batch.id);
      await loadAssets();
      setMessage(
        `Bulk upload sent ${succeeded} of ${data.items.length} file(s); failed items can be retried without duplicating successful peers.`,
      );
    } catch {
      setError("Bulk upload failed. Check the connection and retry.");
    } finally {
      setBusy(false);
    }
  }

  async function retryBatchItem(item: BatchItem) {
    if (busy || !batch) return;
    const file = batchFiles[item.id];
    if (!file) {
      setError("Choose this file again in a new bulk upload to retry its content.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/asset-batches/${encodeURIComponent(batch.id)}/items/${encodeURIComponent(item.id)}/retry`,
        { method: "POST", credentials: "same-origin" },
      );
      if (!response.ok) {
        setError(await readError(response, "Batch item could not be retried."));
        return;
      }
      const data = (await response.json()) as { item: BatchItem };
      const ok = await sendBatchItem(data.item, file);
      await refreshBatch(batch.id);
      await loadAssets();
      if (selectedId) await loadDetail(selectedId);
      setMessage(
        ok
          ? `Retried ${item.filename}; successful peers were left unchanged.`
          : `Retry for ${item.filename} was rejected again; other items were unchanged.`,
      );
    } catch {
      setError("Batch item could not be retried.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Media library</h1>
        <p role="status">
          Loading media assets, folders, tags, video and file handling, bulk upload and retry…
        </p>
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

      <section aria-labelledby="folders-heading">
        <h2 id="folders-heading">Folders and tags</h2>
        {folders.length === 0 ? <p>No folders yet.</p> : null}
        <ul>
          {folders.map((folder) => (
            <li key={folder.id}>
              <strong>{folder.name}</strong> ·{" "}
              {folder.parentId
                ? `inside ${folders.find((entry) => entry.id === folder.parentId)?.name ?? folder.parentId}`
                : "top level"}{" "}
              · rev {folder.revision}{" "}
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  setFolderEdit({
                    id: folder.id,
                    name: folder.name,
                    parentId: folder.parentId ?? "",
                  })
                }
              >
                Edit folder
              </button>{" "}
              <button type="button" disabled={busy} onClick={() => void deleteFolder(folder.id)}>
                Delete empty folder
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={createFolder}>
          <label>
            Folder name
            <input
              value={folderForm.name}
              onChange={(event) => setFolderForm({ ...folderForm, name: event.target.value })}
              required
            />
          </label>{" "}
          <label>
            Parent folder
            <select
              value={folderForm.parentId}
              onChange={(event) => setFolderForm({ ...folderForm, parentId: event.target.value })}
            >
              <option value="">Top level</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </label>{" "}
          <button type="submit" disabled={busy || folderForm.name.trim().length === 0}>
            Create folder
          </button>
        </form>
        {folderEdit.id ? (
          <form onSubmit={updateFolder}>
            <label>
              Folder to edit
              <select
                value={folderEdit.id}
                onChange={(event) => {
                  const folder = folders.find((entry) => entry.id === event.target.value);
                  setFolderEdit({
                    id: folder?.id ?? "",
                    name: folder?.name ?? "",
                    parentId: folder?.parentId ?? "",
                  });
                }}
              >
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </label>{" "}
            <label>
              New folder name
              <input
                value={folderEdit.name}
                onChange={(event) => setFolderEdit({ ...folderEdit, name: event.target.value })}
              />
            </label>{" "}
            <label>
              New parent
              <select
                value={folderEdit.parentId}
                onChange={(event) => setFolderEdit({ ...folderEdit, parentId: event.target.value })}
              >
                <option value="">Top level</option>
                {folders
                  .filter((entry) => entry.id !== folderEdit.id)
                  .map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                    </option>
                  ))}
              </select>
            </label>{" "}
            <button type="submit" disabled={busy}>
              Save folder changes
            </button>
          </form>
        ) : null}
      </section>

      <section aria-labelledby="assets-heading">
        <h2 id="assets-heading">Assets and filters</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void loadAssets(filters);
          }}
        >
          <label>
            Folder
            <select
              value={filters.folderId}
              onChange={(event) => setFilters({ ...filters, folderId: event.target.value })}
            >
              <option value="any">Any folder</option>
              <option value="none">Unfiled</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </label>{" "}
          <label>
            Tag
            <input
              value={filters.tag}
              onChange={(event) => setFilters({ ...filters, tag: event.target.value })}
            />
          </label>{" "}
          <label>
            Kind
            <select
              value={filters.kind}
              onChange={(event) => setFilters({ ...filters, kind: event.target.value })}
            >
              <option value="">Any kind</option>
              <option value="image">image</option>
              <option value="video">video</option>
              <option value="file">file</option>
            </select>
          </label>{" "}
          <label>
            Search title
            <input
              value={filters.q}
              onChange={(event) => setFilters({ ...filters, q: event.target.value })}
            />
          </label>{" "}
          <button type="submit" disabled={busy}>
            Apply filters
          </button>{" "}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const cleared = { folderId: "any", tag: "", kind: "", q: "" };
              setFilters(cleared);
              void loadAssets(cleared);
            }}
          >
            Clear filters
          </button>{" "}
          <button type="button" disabled={busy} onClick={() => void load()}>
            Refresh assets
          </button>
        </form>
        {assets.length === 0 ? <p>No assets match the current filters.</p> : null}
        <ul className="session-list">
          {assets.map((asset) => (
            <li key={asset.id}>
              <strong>{asset.title}</strong> · {asset.kind} · {asset.visibility} · {asset.state}
              <div>
                Folder {folders.find((folder) => folder.id === asset.folderId)?.name ?? "unfiled"} ·
                Tags {asset.tags.length > 0 ? asset.tags.join(", ") : "none"}
              </div>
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
              </button>{" "}
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  setEditing({
                    id: asset.id,
                    title: asset.title,
                    alt: asset.alt,
                    tags: asset.tags.join(", "),
                    folderId: asset.folderId ?? "",
                  })
                }
              >
                Edit metadata
              </button>
            </li>
          ))}
        </ul>
        {editing.id ? (
          <form onSubmit={updateAsset}>
            <h3>Edit asset metadata</h3>
            <label>
              Title
              <input
                value={editing.title}
                onChange={(event) => setEditing({ ...editing, title: event.target.value })}
              />
            </label>{" "}
            <label>
              Alt text
              <input
                value={editing.alt}
                onChange={(event) => setEditing({ ...editing, alt: event.target.value })}
              />
            </label>{" "}
            <label>
              Tags (comma separated)
              <input
                value={editing.tags}
                onChange={(event) => setEditing({ ...editing, tags: event.target.value })}
              />
            </label>{" "}
            <label>
              Folder
              <select
                value={editing.folderId}
                onChange={(event) => setEditing({ ...editing, folderId: event.target.value })}
              >
                <option value="">Unfiled</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </label>{" "}
            <button type="submit" disabled={busy}>
              Save metadata
            </button>{" "}
            <button
              type="button"
              disabled={busy}
              onClick={() => setEditing({ id: "", title: "", alt: "", tags: "", folderId: "" })}
            >
              Cancel
            </button>
          </form>
        ) : null}
        <h3>Create an asset</h3>
        <form onSubmit={createAsset} aria-busy={busy}>
          <div>
            <label htmlFor="asset-title">Title</label>
            <input id="asset-title" name="title" type="text" required />
          </div>
          <div>
            <label htmlFor="asset-kind">Kind</label>
            <select id="asset-kind" name="kind" defaultValue="image">
              <option value="image">image</option>
              <option value="video">video</option>
              <option value="file">file</option>
            </select>
          </div>
          <div>
            <label htmlFor="asset-folder">Folder</label>
            <select id="asset-folder" name="folderId" defaultValue="">
              <option value="">Unfiled</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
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
          <h2 id="upload-heading">Upload media</h2>
          <form onSubmit={uploadImage} aria-busy={busy}>
            <div>
              <label htmlFor="media-file">
                Media file matching the asset kind (PNG, JPEG, WebP, MP4, WebM, PDF, text, ZIP or
                font)
              </label>
              <input
                id="media-file"
                name="file"
                type="file"
                accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,application/pdf,text/plain,application/zip,font/woff2,font/woff,font/ttf,.mp4,.webm,.pdf,.txt,.zip,.woff2,.woff,.ttf"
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

      <section aria-labelledby="bulk-heading">
        <h2 id="bulk-heading">Bulk upload and retry</h2>
        <form onSubmit={bulkUpload} aria-busy={busy}>
          <label>
            Files for one batch
            <input
              name="files"
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,application/pdf,text/plain,application/zip,font/woff2,font/woff,font/ttf,.mp4,.webm,.pdf,.txt,.zip,.woff2,.woff,.ttf"
              required
            />
          </label>{" "}
          <label>
            Batch folder
            <select name="batchFolder" defaultValue="">
              <option value="">Unfiled</option>
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </label>{" "}
          <button type="submit" disabled={busy}>
            Upload batch
          </button>
        </form>
        {batch ? (
          <div>
            <h3>Batch {batch.id}</h3>
            <ul>
              {batchItems.map((item) => (
                <li key={item.id}>
                  {item.filename} · {item.contentType} · {item.state}
                  {item.errorCode ? ` (${item.errorCode})` : ""} · retries {item.retryCount}
                  {item.state === "rejected" || item.state === "expired" ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void retryBatchItem(item)}
                      >
                        Retry this file
                      </button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {detail ? (
        <section aria-labelledby="detail-heading">
          <h2 id="detail-heading">{detail.asset.title}</h2>
          <p>
            Kind {detail.asset.kind} · State: {detail.asset.state} · Visibility:{" "}
            {detail.asset.visibility} · Folder:{" "}
            {folders.find((folder) => folder.id === detail.asset.folderId)?.name ?? "unfiled"} ·
            Tags: {detail.asset.tags.length > 0 ? detail.asset.tags.join(", ") : "none"} · Alt:{" "}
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
              {version.contentAvailable ? (
                <p>
                  <a
                    href={`/api/v1/assets/${encodeURIComponent(detail.asset.id)}/content?versionId=${encodeURIComponent(version.id)}`}
                  >
                    Open original content
                  </a>
                </p>
              ) : (
                <p>
                  Quarantined until inspection completes. Quarantined content has no public URL or
                  preview.
                </p>
              )}
              {version.contentAvailable &&
              detail.asset.kind === "image" &&
              version.variants.length === 0 ? (
                <p>No variants generated yet.</p>
              ) : null}
              {version.contentAvailable &&
              detail.asset.kind !== "image" &&
              version.variants.length === 0 ? (
                <p>
                  Video and file versions are stored as verified originals without image thumbnails.
                </p>
              ) : null}
              {version.contentAvailable
                ? version.variants.map((variant) => (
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
                  ))
                : null}
            </article>
          ))}
        </section>
      ) : null}
    </>
  );
}
