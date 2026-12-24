"use client";

import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { LinkButton } from "@/ui/link-button";
import { NativeSelect } from "@/ui/native-select";
import { PageHeader } from "@/ui/page-header";
import { StatusMessage } from "@/ui/status-message";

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
      <div className="mx-auto max-w-5xl space-y-6">
        <PageHeader
          title="Media library"
          description="Assets, folders, tags, uploads, bulk retry and variant inspection."
        />
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading media assets, folders, tags, video and file handling, bulk upload and retry…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Media library"
        description={
          <>
            Signed in as <strong>{email}</strong>. Organize folders, tags, uploads and variants.
          </>
        }
        actions={
          <>
            <LinkButton href="/account" variant="outline">
              Back to account
            </LinkButton>
            <LinkButton href="/media" variant="outline">
              Public media
            </LinkButton>
          </>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Media action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <StatusMessage tone="success" title="Media updated">
          {message}
        </StatusMessage>
      ) : null}

      <section aria-labelledby="folders-heading">
        <Card>
          <CardHeader>
            <CardTitle id="folders-heading">Folders and tags</CardTitle>
            <CardDescription>Create and reorganize folders for uploaded assets.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {folders.length === 0 ? (
              <p className="my-0 text-sm text-muted-foreground">No folders yet.</p>
            ) : (
              <ul className="m-0 grid list-none gap-2 p-0">
                {folders.map((folder) => (
                  <li
                    key={folder.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 p-3 text-sm"
                  >
                    <span>
                      <strong>{folder.name}</strong> ·{" "}
                      {folder.parentId
                        ? `inside ${folders.find((entry) => entry.id === folder.parentId)?.name ?? folder.parentId}`
                        : "top level"}{" "}
                      · rev {folder.revision}
                    </span>
                    <span className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 sm:min-h-9"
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
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 sm:min-h-9"
                        disabled={busy}
                        onClick={() => void deleteFolder(folder.id)}
                      >
                        Delete empty folder
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <form className="m-0 grid gap-4 border-t border-border pt-4" onSubmit={createFolder}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Folder name" htmlFor="media-folder-name" required>
                  <Input
                    id="media-folder-name"
                    value={folderForm.name}
                    onChange={(event) => setFolderForm({ ...folderForm, name: event.target.value })}
                    required
                  />
                </Field>
                <Field label="Parent folder" htmlFor="media-folder-parent">
                  <NativeSelect
                    id="media-folder-parent"
                    value={folderForm.parentId}
                    onChange={(event) =>
                      setFolderForm({ ...folderForm, parentId: event.target.value })
                    }
                  >
                    <option value="">Top level</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              </div>
              <div>
                <Button type="submit" disabled={busy || folderForm.name.trim().length === 0}>
                  Create folder
                </Button>
              </div>
            </form>

            {folderEdit.id ? (
              <form
                className="m-0 grid gap-4 rounded-lg border border-border bg-background/40 p-4"
                onSubmit={updateFolder}
              >
                <h3 className="m-0 text-base font-semibold">Edit folder</h3>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Folder to edit" htmlFor="media-edit-folder">
                    <NativeSelect
                      id="media-edit-folder"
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
                    </NativeSelect>
                  </Field>
                  <Field label="New folder name" htmlFor="media-edit-folder-name">
                    <Input
                      id="media-edit-folder-name"
                      value={folderEdit.name}
                      onChange={(event) =>
                        setFolderEdit({ ...folderEdit, name: event.target.value })
                      }
                    />
                  </Field>
                  <Field label="New parent" htmlFor="media-edit-folder-parent">
                    <NativeSelect
                      id="media-edit-folder-parent"
                      value={folderEdit.parentId}
                      onChange={(event) =>
                        setFolderEdit({ ...folderEdit, parentId: event.target.value })
                      }
                    >
                      <option value="">Top level</option>
                      {folders
                        .filter((entry) => entry.id !== folderEdit.id)
                        .map((folder) => (
                          <option key={folder.id} value={folder.id}>
                            {folder.name}
                          </option>
                        ))}
                    </NativeSelect>
                  </Field>
                </div>
                <div>
                  <Button type="submit" disabled={busy}>
                    Save folder changes
                  </Button>
                </div>
              </form>
            ) : null}
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="assets-heading">
        <Card>
          <CardHeader>
            <CardTitle id="assets-heading">Assets and filters</CardTitle>
            <CardDescription>
              Filter the library, then open an asset to upload versions or inspect variants.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              className="m-0 grid gap-4 rounded-lg border border-border bg-background/40 p-4"
              onSubmit={(event) => {
                event.preventDefault();
                void loadAssets(filters);
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Folder" htmlFor="media-filter-folder">
                  <NativeSelect
                    id="media-filter-folder"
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
                  </NativeSelect>
                </Field>
                <Field label="Tag" htmlFor="media-filter-tag">
                  <Input
                    id="media-filter-tag"
                    value={filters.tag}
                    onChange={(event) => setFilters({ ...filters, tag: event.target.value })}
                  />
                </Field>
                <Field label="Kind" htmlFor="media-filter-kind">
                  <NativeSelect
                    id="media-filter-kind"
                    value={filters.kind}
                    onChange={(event) => setFilters({ ...filters, kind: event.target.value })}
                  >
                    <option value="">Any kind</option>
                    <option value="image">image</option>
                    <option value="video">video</option>
                    <option value="file">file</option>
                  </NativeSelect>
                </Field>
                <Field label="Search title" htmlFor="media-filter-q">
                  <Input
                    id="media-filter-q"
                    value={filters.q}
                    onChange={(event) => setFilters({ ...filters, q: event.target.value })}
                  />
                </Field>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy}>
                  Apply filters
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    const cleared = { folderId: "any", tag: "", kind: "", q: "" };
                    setFilters(cleared);
                    void loadAssets(cleared);
                  }}
                >
                  Clear filters
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => void load()}>
                  Refresh assets
                </Button>
              </div>
            </form>

            {assets.length === 0 ? (
              <EmptyState
                title="No assets match the current filters"
                description="Adjust the folder, tag, kind or title filter, or create an asset below."
              />
            ) : (
              <ul className="m-0 grid list-none gap-3 p-0">
                {assets.map((asset) => (
                  <li
                    key={asset.id}
                    className="rounded-lg border border-border bg-background/40 p-4 text-sm"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>{asset.title}</strong>
                      <Badge variant="outline">{asset.kind}</Badge>
                      <Badge variant="secondary">{asset.visibility}</Badge>
                      <Badge
                        variant={
                          asset.state === "ready"
                            ? "success"
                            : asset.state === "failed"
                              ? "danger"
                              : "warning"
                        }
                      >
                        {asset.state}
                      </Badge>
                    </div>
                    <p className="my-1 text-muted-foreground">
                      Folder{" "}
                      {folders.find((folder) => folder.id === asset.folderId)?.name ?? "unfiled"} ·
                      Tags {asset.tags.length > 0 ? asset.tags.join(", ") : "none"}
                    </p>
                    <p className="my-1 text-muted-foreground">Alt: {asset.alt || "none"}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setSelectedId(asset.id);
                          void loadDetail(asset.id);
                        }}
                      >
                        Open asset
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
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
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {editing.id ? (
              <form
                className="m-0 grid gap-4 rounded-lg border border-border bg-background/40 p-4"
                onSubmit={updateAsset}
              >
                <h3 className="m-0 text-base font-semibold">Edit asset metadata</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Title" htmlFor="media-edit-title">
                    <Input
                      id="media-edit-title"
                      value={editing.title}
                      onChange={(event) => setEditing({ ...editing, title: event.target.value })}
                    />
                  </Field>
                  <Field label="Alt text" htmlFor="media-edit-alt">
                    <Input
                      id="media-edit-alt"
                      value={editing.alt}
                      onChange={(event) => setEditing({ ...editing, alt: event.target.value })}
                    />
                  </Field>
                  <Field label="Tags (comma separated)" htmlFor="media-edit-tags">
                    <Input
                      id="media-edit-tags"
                      value={editing.tags}
                      onChange={(event) => setEditing({ ...editing, tags: event.target.value })}
                    />
                  </Field>
                  <Field label="Folder" htmlFor="media-edit-folder-id">
                    <NativeSelect
                      id="media-edit-folder-id"
                      value={editing.folderId}
                      onChange={(event) => setEditing({ ...editing, folderId: event.target.value })}
                    >
                      <option value="">Unfiled</option>
                      {folders.map((folder) => (
                        <option key={folder.id} value={folder.id}>
                          {folder.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={busy}>
                    Save metadata
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      setEditing({ id: "", title: "", alt: "", tags: "", folderId: "" })
                    }
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : null}

            <div className="space-y-3 border-t border-border pt-4">
              <h3 className="m-0 text-base font-semibold">Create an asset</h3>
              <form className="m-0 grid gap-4" onSubmit={createAsset} aria-busy={busy}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Title" htmlFor="asset-title" required>
                    <Input id="asset-title" name="title" type="text" required />
                  </Field>
                  <Field label="Kind" htmlFor="asset-kind">
                    <NativeSelect id="asset-kind" name="kind" defaultValue="image">
                      <option value="image">image</option>
                      <option value="video">video</option>
                      <option value="file">file</option>
                    </NativeSelect>
                  </Field>
                  <Field label="Folder" htmlFor="asset-folder">
                    <NativeSelect id="asset-folder" name="folderId" defaultValue="">
                      <option value="">Unfiled</option>
                      {folders.map((folder) => (
                        <option key={folder.id} value={folder.id}>
                          {folder.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field label="Default alt text" htmlFor="asset-alt">
                    <Input id="asset-alt" name="alt" type="text" />
                  </Field>
                  <Field label="Tags (comma separated)" htmlFor="asset-tags">
                    <Input id="asset-tags" name="tags" type="text" />
                  </Field>
                  <Field label="Visibility class" htmlFor="asset-visibility">
                    <NativeSelect id="asset-visibility" name="visibility" defaultValue="public">
                      <option value="public">public</option>
                      <option value="restricted">restricted</option>
                    </NativeSelect>
                  </Field>
                </div>
                <div>
                  <Button type="submit" disabled={busy}>
                    Create asset
                  </Button>
                </div>
              </form>
            </div>
          </CardContent>
        </Card>
      </section>

      {selectedId ? (
        <section aria-labelledby="upload-heading">
          <Card>
            <CardHeader>
              <CardTitle id="upload-heading">Upload media</CardTitle>
              <CardDescription>
                Upload a finalized file for the selected asset and wait for inspection.
              </CardDescription>
            </CardHeader>
            <form className="m-0 grid gap-4" onSubmit={uploadImage} aria-busy={busy}>
              <CardContent className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Media file matching the asset kind (PNG, JPEG, WebP, MP4, WebM, PDF, text, ZIP or font)"
                  htmlFor="media-file"
                  required
                >
                  <Input
                    id="media-file"
                    name="file"
                    type="file"
                    accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,application/pdf,text/plain,application/zip,font/woff2,font/woff,font/ttf,.mp4,.webm,.pdf,.txt,.zip,.woff2,.woff,.ttf"
                    required
                  />
                </Field>
                <Field label="Alt text" htmlFor="upload-alt">
                  <Input id="upload-alt" name="uploadAlt" type="text" />
                </Field>
              </CardContent>
              <CardFooter>
                <Button type="submit" disabled={busy}>
                  {busy ? "Uploading…" : "Upload and finalize"}
                </Button>
              </CardFooter>
            </form>
          </Card>
        </section>
      ) : null}

      <section aria-labelledby="bulk-heading">
        <Card>
          <CardHeader>
            <CardTitle id="bulk-heading">Bulk upload and retry</CardTitle>
            <CardDescription>
              Upload several files in one batch and retry individual rejected items.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form className="m-0 grid gap-4" onSubmit={bulkUpload} aria-busy={busy}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Files for one batch" htmlFor="media-batch-files" required>
                  <Input
                    id="media-batch-files"
                    name="files"
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,application/pdf,text/plain,application/zip,font/woff2,font/woff,font/ttf,.mp4,.webm,.pdf,.txt,.zip,.woff2,.woff,.ttf"
                    required
                  />
                </Field>
                <Field label="Batch folder" htmlFor="media-batch-folder">
                  <NativeSelect id="media-batch-folder" name="batchFolder" defaultValue="">
                    <option value="">Unfiled</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              </div>
              <div>
                <Button type="submit" disabled={busy}>
                  {busy ? "Uploading…" : "Upload batch"}
                </Button>
              </div>
            </form>
            {batch ? (
              <div className="space-y-3 border-t border-border pt-4">
                <h3 className="m-0 text-base font-semibold">Batch {batch.id}</h3>
                <ul className="m-0 grid list-none gap-2 p-0">
                  {batchItems.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 p-3 text-sm"
                    >
                      <span>
                        {item.filename} · {item.contentType} · {item.state}
                        {item.errorCode ? ` (${item.errorCode})` : ""} · retries {item.retryCount}
                      </span>
                      {item.state === "rejected" || item.state === "expired" ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 sm:min-h-9"
                          disabled={busy}
                          onClick={() => void retryBatchItem(item)}
                        >
                          Retry this file
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </section>

      {detail ? (
        <section aria-labelledby="detail-heading">
          <Card>
            <CardHeader>
              <CardTitle id="detail-heading">{detail.asset.title}</CardTitle>
              <CardDescription>
                Kind {detail.asset.kind} · State: {detail.asset.state} · Visibility:{" "}
                {detail.asset.visibility} · Folder:{" "}
                {folders.find((folder) => folder.id === detail.asset.folderId)?.name ?? "unfiled"} ·
                Tags: {detail.asset.tags.length > 0 ? detail.asset.tags.join(", ") : "none"} · Alt:{" "}
                {detail.asset.alt || "none"} · Current version:{" "}
                {detail.asset.currentVersionId ?? "none"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {detail.versions.length === 0 ? (
                <p className="my-0 text-sm text-muted-foreground">No finalized versions yet.</p>
              ) : null}
              {detail.versions.map((version) => (
                <article
                  key={version.id}
                  className="rounded-lg border border-border bg-background/40 p-4"
                >
                  <h3 className="m-0 font-mono text-sm font-semibold">
                    Version {version.id} · digest {version.digest.slice(0, 16)}…
                  </h3>
                  <p className="my-1 font-mono text-xs text-muted-foreground">
                    Focus: {JSON.stringify(version.focus)}
                  </p>
                  {version.contentAvailable ? (
                    <p className="my-1">
                      <Link
                        href={`/api/v1/assets/${encodeURIComponent(detail.asset.id)}/content?versionId=${encodeURIComponent(version.id)}`}
                        className="inline-flex min-h-11 items-center underline underline-offset-4"
                      >
                        Open original content
                      </Link>
                    </p>
                  ) : (
                    <p className="my-1 text-sm text-muted-foreground">
                      Quarantined until inspection completes. Quarantined content has no public URL
                      or preview.
                    </p>
                  )}
                  {version.contentAvailable &&
                  detail.asset.kind === "image" &&
                  version.variants.length === 0 ? (
                    <p className="my-1 text-sm text-muted-foreground">No variants generated yet.</p>
                  ) : null}
                  {version.contentAvailable &&
                  detail.asset.kind !== "image" &&
                  version.variants.length === 0 ? (
                    <p className="my-1 text-sm text-muted-foreground">
                      Video and file versions are stored as verified originals without image
                      thumbnails.
                    </p>
                  ) : null}
                  {version.contentAvailable
                    ? version.variants.map((variant) => (
                        <figure key={variant.id} className="my-3 space-y-1">
                          <img
                            className="max-w-full rounded-lg border border-border"
                            src={`/api/v1/assets/${encodeURIComponent(detail.asset.id)}/variants/${encodeURIComponent(variant.recipe)}/content?versionId=${encodeURIComponent(version.id)}`}
                            alt={detail.asset.alt || detail.asset.title}
                            width={variant.width ?? undefined}
                            height={variant.height ?? undefined}
                          />
                          <figcaption className="text-xs text-muted-foreground">
                            {variant.recipe} · {variant.contentType} · {variant.width ?? "?"}×
                            {variant.height ?? "?"} · {variant.size} bytes
                          </figcaption>
                        </figure>
                      ))
                    : null}
                </article>
              ))}
            </CardContent>
          </Card>
        </section>
      ) : null}
    </div>
  );
}
