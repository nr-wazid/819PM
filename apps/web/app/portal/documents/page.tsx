"use client";

import { useCallback, useEffect, useState } from "react";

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
      <h2 id="portal-document-search-heading">Search your documents</h2>
      <p>
        Portal search only returns metadata for your linked contact&apos;s own document checklist.
        It never expands into staff destinations, other contacts or internal staff records.
      </p>
      <p>
        Zero-result searches are counted only when you opt in to analytics in{" "}
        <a href="/preferences">privacy preferences</a>, without storing your search terms.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void runPortalSearch();
        }}
      >
        <label htmlFor="portal-search-query">Document term</label>
        <input
          id="portal-search-query"
          type="search"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
        <label htmlFor="portal-search-locale">Locale</label>
        <input
          id="portal-search-locale"
          value={searchLocale}
          onChange={(event) => setSearchLocale(event.target.value)}
        />
        <button type="submit" disabled={searchBusy}>
          {searchBusy ? "Searching…" : "Search documents"}
        </button>
      </form>
      {searchError ? (
        <p className="error" role="alert">
          {searchError}
        </p>
      ) : null}
      {searchResults ? (
        <div role="status">
          {searchResults.items.length === 0 ? (
            <p>No document metadata matches that search.</p>
          ) : (
            <ul>
              {searchResults.items.map((item) => (
                <li key={`${item.subject}-${item.locale}`}>
                  <a href={item.path}>{item.title}</a>
                  <p>{item.snippet}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );

  if (loading) {
    return (
      <>
        <h1>Document checklist</h1>
        {portalSearchSection}
        <p role="status">Loading your documents…</p>
      </>
    );
  }

  return (
    <>
      <h1>Document checklist</h1>
      <p>
        Only your linked contact&apos;s document requests are shown. Internal staff notes and other
        customers&apos; files are never shown here.
      </p>
      <p>
        <a href="/portal">Back to portal</a> · <a href="/">Home</a>
      </p>
      {portalSearchSection}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {checklists.length === 0 && !error ? <p>No document requests yet.</p> : null}
      {checklists.map((checklist) => (
        <section key={checklist.id} aria-label={`Document checklist ${checklist.id}`}>
          <h2>Checklist · {checklist.state}</h2>
          {checklist.items.map((item) => (
            <article key={item.id}>
              <h3>
                {item.label} · {item.state}
              </h3>
              <p>
                Allowed types: {item.allowedTypes.join(", ")} ·{" "}
                {item.required ? "Required" : "Optional"}
              </p>
              {item.versions.length === 0 ? <p>Waiting for your upload.</p> : null}
              {item.versions.map((version) => (
                <div key={version.id}>
                  <p>
                    Version {version.number} · {version.filename} · {version.state}
                    {version.reviewReason
                      ? ` · Staff requested a correction: ${version.reviewReason}`
                      : ""}
                  </p>
                  {version.canDownload ? (
                    <p>
                      <a
                        href={`/api/v1/portal/document-versions/${encodeURIComponent(version.id)}/download`}
                      >
                        Download {version.filename}
                      </a>
                    </p>
                  ) : version.state === "quarantined" ? (
                    <p>Quarantined until inspection completes; no preview or public URL exists.</p>
                  ) : null}
                  {version.signature ? (
                    <div>
                      <p>
                        <strong>Signed</strong> by {version.signature.signerSubject} at{" "}
                        {new Date(version.signature.signedAt).toLocaleString()} · assurance{" "}
                        {String(version.signature.evidence.assurance ?? "standard")}
                      </p>
                      <p>
                        Statement: {version.signature.statement} · immutable digest{" "}
                        {version.signature.digest} · evidence digest{" "}
                        {String(version.signature.evidence.evidenceDigest ?? "not recorded")}
                      </p>
                    </div>
                  ) : null}
                  {version.canSign ? (
                    <div>
                      <p>
                        Exact immutable version {version.number} ({version.filename}, {version.size}{" "}
                        bytes) · SHA-256 {version.digest}
                      </p>
                      <label>
                        Signature statement for version {version.number} ({version.filename})
                        <input
                          value={signStatements[version.id] ?? DEFAULT_SIGNATURE_STATEMENT}
                          onChange={(event) =>
                            setSignStatements({
                              ...signStatements,
                              [version.id]: event.target.value,
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        disabled={signingVersion === version.id}
                        onClick={() => void signVersion(version)}
                      >
                        {signingVersion === version.id
                          ? "Recording signature…"
                          : `Sign version ${version.number}`}
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
              {item.canUpload ? (
                <div>
                  <label>
                    Upload replacement for {item.label}
                    <input
                      type="file"
                      accept={item.allowedTypes.join(",")}
                      onChange={(event) =>
                        setFiles({ ...files, [item.id]: event.target.files?.[0] ?? null })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busyItem === item.id}
                    onClick={() => void upload(item.id)}
                  >
                    {busyItem === item.id ? "Uploading…" : "Upload file"}
                  </button>
                </div>
              ) : (
                <p>This item is already accepted.</p>
              )}
            </article>
          ))}
        </section>
      ))}
      <section aria-labelledby="shared-documents-heading">
        <h2 id="shared-documents-heading">Documents shared with you</h2>
        <p>
          These expiring, scoped grants come from another customer&apos;s checklist. Revocation or
          expiry takes effect on the next download attempt.
        </p>
        {sharedDocuments.length === 0 ? <p>No documents have been shared with you.</p> : null}
        {sharedDocuments.map((shared) => (
          <article key={shared.grantId}>
            <h3>
              {shared.itemLabel} · {shared.version.filename} · {shared.version.state}
            </h3>
            <p>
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
              <p>
                <a
                  href={`/api/v1/portal/document-versions/${encodeURIComponent(shared.versionId)}/download`}
                >
                  Download {shared.version.filename}
                </a>
              </p>
            ) : null}
          </article>
        ))}
      </section>
    </>
  );
}
