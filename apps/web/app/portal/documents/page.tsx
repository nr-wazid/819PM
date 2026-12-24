"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { EmptyState } from "@/ui/empty-state";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { PageHeader } from "@/ui/page-header";
import { StatusMessage } from "@/ui/status-message";

interface PortalSignature {
  id: string;
  versionId: string;
  signerSubject: string;
  signerUserId: string;
  digest: string;
  statement: string;
  evidence: Record<string, unknown>;
  signedAt: number;
  createdAt: number;
}
interface PortalVersion {
  id: string;
  number: number;
  filename: string;
  contentType: string;
  size: number;
  digest: string;
  state: string;
  reviewReason: string | null;
  canDownload: boolean;
  canSign: boolean;
  signature: PortalSignature | null;
  createdAt: number;
}
interface PortalItem {
  id: string;
  label: string;
  required: boolean;
  allowedTypes: string[];
  state: string;
  canUpload: boolean;
  versions: PortalVersion[];
}
interface PortalChecklist {
  id: string;
  state: string;
  dueAt: number | null;
  items: PortalItem[];
}
interface SharedDocument {
  grantId: string;
  versionId: string;
  checklistId: string;
  itemLabel: string;
  version: {
    filename: string;
    contentType: string;
    state: string;
  };
  grant: {
    expiresAt: number;
    scope: string;
    note: string | null;
    revokedAt: number | null;
  };
  canDownload: boolean;
}

const DEFAULT_SIGNATURE_STATEMENT =
  "I have reviewed this exact document version and intend to sign it.";

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // use fallback
  }
  return fallback;
}

interface PortalSearchResult {
  items: Array<{
    subject: string;
    audience: string;
    locale: string;
    path: string;
    title: string;
    snippet: string;
  }>;
}

export default function PortalDocumentsPage() {
  const [loading, setLoading] = useState(true);
  const [checklists, setChecklists] = useState<PortalChecklist[]>([]);
  const [sharedDocuments, setSharedDocuments] = useState<SharedDocument[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyItem, setBusyItem] = useState("");
  const [signingVersion, setSigningVersion] = useState("");
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [signStatements, setSignStatements] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [searchLocale, setSearchLocale] = useState("en");
  const [searchResults, setSearchResults] = useState<PortalSearchResult | null>(null);
  const [searchError, setSearchError] = useState("");
  const [searchBusy, setSearchBusy] = useState(false);

  async function runPortalSearch() {
    if (searchQuery.trim().length === 0) {
      setSearchError("Enter a search term for your documents.");
      return;
    }
    setSearchBusy(true);
    setSearchError("");
    try {
      const params = new URLSearchParams({
        q: searchQuery.trim(),
        locale: searchLocale.trim() || "en",
        scope: "portal",
        limit: "10",
      });
      const response = await fetch(`/api/v1/search?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        setSearchError(await errorMessage(response, "Your documents could not be searched."));
        return;
      }
      setSearchResults((await response.json()) as PortalSearchResult);
    } catch {
      setSearchError("Your documents could not be searched. Retry keeps your sign-in.");
    } finally {
      setSearchBusy(false);
    }
  }

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/portal/documents", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Your document checklist could not be loaded."));
      return;
    }
    const body = (await response.json()) as { checklists: PortalChecklist[] };
    setChecklists(body.checklists);
    const sharedResponse = await fetch("/api/v1/portal/shared-documents", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (sharedResponse.ok) {
      const sharedBody = (await sharedResponse.json()) as { documents: SharedDocument[] };
      setSharedDocuments(sharedBody.documents);
    }
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        await load();
      } catch {
        if (!cancelled) setError("Your document checklist could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function upload(itemId: string) {
    const file = files[itemId];
    if (!file) {
      setError("Choose a file before uploading.");
      return;
    }
    setBusyItem(itemId);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/portal/document-items/${encodeURIComponent(itemId)}/versions`,
        {
          method: "PUT",
          credentials: "same-origin",
          headers: {
            "content-type": file.type || "application/octet-stream",
            "x-document-filename": encodeURIComponent(file.name),
          },
          body: file,
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "The upload failed."));
        return;
      }
      setMessage("File uploaded and queued for inspection.");
      setFiles({ ...files, [itemId]: null });
      await load();
    } catch {
      setError("The upload failed. Retry keeps your sign-in.");
    } finally {
      setBusyItem("");
    }
  }

  async function signVersion(version: PortalVersion) {
    const statement = (signStatements[version.id] ?? DEFAULT_SIGNATURE_STATEMENT).trim();
    if (statement.length < 3) {
      setError("Write a signature statement before signing.");
      return;
    }
    setSigningVersion(version.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/portal/document-versions/${encodeURIComponent(version.id)}/signatures`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            versionNumber: version.number,
            digest: version.digest,
            intent: "sign_document",
            statement,
          }),
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "The document could not be signed."));
        return;
      }
      setMessage("Signature evidence recorded for this exact document version.");
      await load();
    } catch {
      setError("The document could not be signed. Retry keeps your sign-in and statement.");
    } finally {
      setSigningVersion("");
    }
  }

  const portalSearchSection = (
    <section aria-labelledby="portal-document-search-heading">
      <Card>
        <CardHeader>
          <CardTitle id="portal-document-search-heading">Search your documents</CardTitle>
          <CardDescription>
            Portal search only returns metadata for your linked contact&apos;s own document
            checklist. It never expands into staff destinations, other contacts or internal staff
            records.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="my-0 text-xs text-muted-foreground">
            Zero-result searches are counted only when you opt in to analytics in{" "}
            <Link href="/preferences" className="underline underline-offset-4">
              privacy preferences
            </Link>
            , without storing your search terms.
          </p>
          <form
            className="m-0 grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              void runPortalSearch();
            }}
          >
            <Field label="Document term" htmlFor="portal-search-query" required>
              <Input
                id="portal-search-query"
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </Field>
            <Field label="Locale" htmlFor="portal-search-locale">
              <Input
                id="portal-search-locale"
                value={searchLocale}
                onChange={(event) => setSearchLocale(event.target.value)}
              />
            </Field>
            <Button type="submit" disabled={searchBusy}>
              {searchBusy ? "Searching…" : "Search documents"}
            </Button>
          </form>
          {searchError ? (
            <Alert variant="destructive">
              <AlertTitle>Document search failed</AlertTitle>
              <AlertDescription>{searchError}</AlertDescription>
            </Alert>
          ) : null}
          {searchResults ? (
            <div role="status" className="space-y-2">
              {searchResults.items.length === 0 ? (
                <p className="my-0 text-sm text-muted-foreground">
                  No document metadata matches that search.
                </p>
              ) : (
                <ul className="m-0 grid list-none gap-2 p-0">
                  {searchResults.items.map((item) => (
                    <li
                      key={`${item.subject}-${item.locale}`}
                      className="rounded-lg border border-border bg-background/40 p-3"
                    >
                      <Link
                        href={item.path}
                        className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                      >
                        {item.title}
                      </Link>
                      <p className="my-0 text-sm text-muted-foreground">{item.snippet}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          title="Document checklist"
          description="Upload requested documents, review versions and sign exact document versions."
        />
        {portalSearchSection}
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading your documents…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Document checklist"
        description="Only your linked contact's document requests are shown. Internal staff notes and other customers' files are never shown here."
        actions={
          <>
            <Link
              href="/portal"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Back to portal
            </Link>
            <Link
              href="/"
              className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Home
            </Link>
          </>
        }
      />

      {portalSearchSection}
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Document action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <StatusMessage tone="success" title="Documents updated">
          {message}
        </StatusMessage>
      ) : null}
      {checklists.length === 0 && !error ? (
        <EmptyState title="No document requests" description="No document requests yet." />
      ) : null}

      {checklists.map((checklist) => (
        <section key={checklist.id} aria-label={`Document checklist ${checklist.id}`}>
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Checklist · {checklist.state}</CardTitle>
                <Badge
                  variant={
                    checklist.state === "complete" || checklist.state === "accepted"
                      ? "success"
                      : checklist.state === "overdue"
                        ? "danger"
                        : "secondary"
                  }
                >
                  {checklist.state}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {checklist.items.map((item) => (
                <article
                  key={item.id}
                  className="rounded-lg border border-border bg-background/40 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="m-0 text-base font-semibold">
                      {item.label} · {item.state}
                    </h3>
                    <Badge variant={item.required ? "warning" : "outline"}>
                      {item.required ? "Required" : "Optional"}
                    </Badge>
                  </div>
                  <p className="my-1 text-xs text-muted-foreground">
                    Allowed types: {item.allowedTypes.join(", ")} ·{" "}
                    {item.required ? "Required" : "Optional"}
                  </p>
                  {item.versions.length === 0 ? (
                    <p className="my-1 text-sm text-muted-foreground">Waiting for your upload.</p>
                  ) : null}
                  {item.versions.map((version) => (
                    <div
                      key={version.id}
                      className="mt-3 space-y-3 rounded-lg border border-border bg-surface p-3 text-sm"
                    >
                      <p className="my-0">
                        Version {version.number} · {version.filename} · {version.state}
                        {version.reviewReason
                          ? ` · Staff requested a correction: ${version.reviewReason}`
                          : ""}
                      </p>
                      {version.canDownload ? (
                        <Link
                          href={`/api/v1/portal/document-versions/${encodeURIComponent(version.id)}/download`}
                          className="inline-flex min-h-11 items-center underline underline-offset-4"
                        >
                          Download {version.filename}
                        </Link>
                      ) : version.state === "quarantined" ? (
                        <p className="my-0 text-warning-subtle-foreground">
                          Quarantined until inspection completes; no preview or public URL exists.
                        </p>
                      ) : null}
                      {version.signature ? (
                        <div className="space-y-1 rounded-md border border-success/40 bg-success-subtle p-2 text-success-subtle-foreground">
                          <p className="my-0">
                            <strong>Signed</strong> by {version.signature.signerSubject} at{" "}
                            {new Date(version.signature.signedAt).toLocaleString()} · assurance{" "}
                            {String(version.signature.evidence.assurance ?? "standard")}
                          </p>
                          <p className="my-0 text-xs">
                            Statement: {version.signature.statement} · immutable digest{" "}
                            {version.signature.digest} · evidence digest{" "}
                            {String(version.signature.evidence.evidenceDigest ?? "not recorded")}
                          </p>
                        </div>
                      ) : null}
                      {version.canSign ? (
                        <div className="space-y-3">
                          <p className="my-0 text-xs text-muted-foreground">
                            Exact immutable version {version.number} ({version.filename},{" "}
                            {version.size} bytes) · SHA-256 {version.digest}
                          </p>
                          <Field
                            label={`Signature statement for version ${version.number} (${version.filename})`}
                            htmlFor={`sign-statement-${version.id}`}
                          >
                            <Input
                              id={`sign-statement-${version.id}`}
                              value={signStatements[version.id] ?? DEFAULT_SIGNATURE_STATEMENT}
                              onChange={(event) =>
                                setSignStatements({
                                  ...signStatements,
                                  [version.id]: event.target.value,
                                })
                              }
                            />
                          </Field>
                          <Button
                            type="button"
                            disabled={signingVersion === version.id}
                            onClick={() => void signVersion(version)}
                          >
                            {signingVersion === version.id
                              ? "Recording signature…"
                              : `Sign version ${version.number}`}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                  {item.canUpload ? (
                    <div className="mt-3 grid gap-3 border-t border-border pt-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                      <Field
                        label={`Upload replacement for ${item.label}`}
                        htmlFor={`upload-file-${item.id}`}
                      >
                        <Input
                          id={`upload-file-${item.id}`}
                          type="file"
                          accept={item.allowedTypes.join(",")}
                          onChange={(event) =>
                            setFiles({ ...files, [item.id]: event.target.files?.[0] ?? null })
                          }
                        />
                      </Field>
                      <Button
                        type="button"
                        disabled={busyItem === item.id}
                        onClick={() => void upload(item.id)}
                      >
                        {busyItem === item.id ? "Uploading…" : "Upload file"}
                      </Button>
                    </div>
                  ) : (
                    <p className="my-1 text-sm text-muted-foreground">
                      This item is already accepted.
                    </p>
                  )}
                </article>
              ))}
            </CardContent>
          </Card>
        </section>
      ))}

      <section aria-labelledby="shared-documents-heading">
        <Card>
          <CardHeader>
            <CardTitle id="shared-documents-heading">Documents shared with you</CardTitle>
            <CardDescription>
              These expiring, scoped grants come from another customer&apos;s checklist. Revocation
              or expiry takes effect on the next download attempt.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {sharedDocuments.length === 0 ? (
              <p className="my-0 text-sm text-muted-foreground">
                No documents have been shared with you.
              </p>
            ) : (
              sharedDocuments.map((shared) => (
                <article
                  key={shared.grantId}
                  className="rounded-lg border border-border bg-background/40 p-4 text-sm"
                >
                  <h3 className="m-0 text-base font-semibold">
                    {shared.itemLabel} · {shared.version.filename} · {shared.version.state}
                  </h3>
                  <p className="my-1 text-muted-foreground">
                    Scope {shared.grant.scope} · expires{" "}
                    {new Date(shared.grant.expiresAt).toLocaleString()}
                    {shared.grant.revokedAt !== null
                      ? " · revoked"
                      : shared.canDownload
                        ? " · active"
                        : " · unavailable"}
                    {shared.grant.note ? ` · ${shared.grant.note}` : ""}
                  </p>
                  {shared.canDownload ? (
                    <Link
                      href={`/api/v1/portal/document-versions/${encodeURIComponent(shared.versionId)}/download`}
                      className="inline-flex min-h-11 items-center underline underline-offset-4"
                    >
                      Download {shared.version.filename}
                    </Link>
                  ) : null}
                </article>
              ))
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
