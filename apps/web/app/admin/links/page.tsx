"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

interface LinkRecord {
  id: string;
  slug: string;
  target: string;
  utm: Record<string, string>;
  expiresAt: number | null;
  enabled: boolean;
  revision: number;
  updatedAt: number;
}

interface QrRecord {
  id: string;
  linkId: string;
  format: string;
  version: number;
}

interface LinkView {
  link: LinkRecord;
  qr: QrRecord;
  url: string;
  path: string;
  destination: string;
  finalUrl: string;
  status: "active" | "disabled" | "expired";
  plainText: string;
  printWarning: string | null;
  touchCount: number;
}

interface UtmFields {
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_term: string;
  utm_content: string;
}

const EMPTY_UTM: UtmFields = {
  utm_source: "",
  utm_medium: "",
  utm_campaign: "",
  utm_term: "",
  utm_content: "",
};

function utmObject(fields: UtmFields): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value.trim().length > 0) result[key] = value.trim();
  }
  return result;
}

function utmFieldsFrom(utm: Record<string, string>): UtmFields {
  return {
    utm_source: utm.utm_source ?? "",
    utm_medium: utm.utm_medium ?? "",
    utm_campaign: utm.utm_campaign ?? "",
    utm_term: utm.utm_term ?? "",
    utm_content: utm.utm_content ?? "",
  };
}

function parseExpiry(input: string): number | null | "invalid" {
  const trimmed = input.trim();
  if (trimmed.length === 0) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value <= 0) return "invalid";
  return value;
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // use fallback
  }
  return fallback;
}

export default function LinksAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [links, setLinks] = useState<LinkView[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [createForm, setCreateForm] = useState({
    slug: "",
    target: "",
    expiresAt: "",
    utm: { ...EMPTY_UTM },
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    target: "",
    enabled: true,
    expiresAt: "",
    utm: { ...EMPTY_UTM },
  });

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/links", { credentials: "same-origin" });
    if (!response.ok) {
      setError(await errorMessage(response, "Tracking links could not be loaded."));
      setLinks([]);
      return;
    }
    const data = (await response.json()) as { links: LinkView[] };
    setLinks(data.links);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function initial() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json().catch(() => null)) as {
          user?: { email?: string };
        } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (cancelled) return;
        setEmail(session.user.email ?? "");
        await load();
      } catch {
        if (!cancelled) setError("Tracking links could not be loaded. Check the connection.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void initial();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function createLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    const expiresAt = parseExpiry(createForm.expiresAt);
    if (expiresAt === "invalid") {
      setError("Expiry must be a positive epoch millisecond timestamp or blank.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/v1/links", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          slug: createForm.slug,
          target: createForm.target,
          utm: utmObject(createForm.utm),
          ...(expiresAt !== null ? { expiresAt } : {}),
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Short link could not be created."));
        return;
      }
      const data = (await response.json()) as { url: string; link: LinkRecord };
      setMessage(`Created ${data.url}. The QR code encodes this stable address.`);
      setCreateForm({ slug: "", target: "", expiresAt: "", utm: { ...EMPTY_UTM } });
      await load();
    } catch {
      setError("Short link could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(view: LinkView) {
    setEditingId(view.link.id);
    setEditForm({
      target: view.link.target,
      enabled: view.link.enabled,
      expiresAt: view.link.expiresAt === null ? "" : String(view.link.expiresAt),
      utm: utmFieldsFrom(view.link.utm),
    });
  }

  async function updateLink(event: FormEvent<HTMLFormElement>, linkId: string) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    const expiresAt = parseExpiry(editForm.expiresAt);
    if (expiresAt === "invalid") {
      setError("Expiry must be a positive epoch millisecond timestamp or blank.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/links/${linkId}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          target: editForm.target,
          utm: utmObject(editForm.utm),
          expiresAt,
          enabled: editForm.enabled,
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Short link could not be updated."));
        return;
      }
      const data = (await response.json()) as {
        changed: string[];
        warning: string | null;
      };
      setMessage(
        data.changed.length === 0
          ? "No changes were needed."
          : `${data.warning ?? `Updated ${data.changed.join(", ")}. Existing printed QR codes still point to the same short address.`}`,
      );
      setEditingId(null);
      await load();
    } catch {
      setError("Short link could not be updated. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function quickToggle(view: LinkView) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/links/${view.link.id}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ enabled: view.status !== "active" }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Short link state could not be changed."));
        return;
      }
      setMessage(view.status === "active" ? "Short link disabled." : "Short link enabled.");
      await load();
    } catch {
      setError("Short link state could not be changed.");
    } finally {
      setBusy(false);
    }
  }

  async function scanTest(view: LinkView) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/links/${view.link.id}/scan-test`, {
        method: "POST",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Scan test could not run."));
        return;
      }
      const data = (await response.json()) as {
        status: string;
        destination: string;
        redirectable: boolean;
        message: string;
      };
      setMessage(
        `${data.message} Status ${data.status}; destination ${data.destination}; redirectable ${data.redirectable ? "yes" : "no"}.`,
      );
    } catch {
      setError("Scan test could not run.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Tracking links and QR codes</h1>
        <p role="status">Loading tracking links…</p>
      </>
    );
  }

  return (
    <>
      <h1>Tracking links and QR codes</h1>
      <p>
        One stable short address per printed QR code. Change a destination without replacing the
        print. Signed in as <strong>{email}</strong>.
      </p>
      <p className="notice">
        Changing a link destination changes where every printed QR code for that short address
        leads. Keep the short address and printed code unchanged.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="status" role="status">
          {message}
        </p>
      ) : null}

      <section aria-labelledby="create-link-heading">
        <h2 id="create-link-heading">Create a short link</h2>
        <form onSubmit={createLink}>
          <label>
            Slug
            <input
              value={createForm.slug}
              onChange={(event) =>
                setCreateForm((current) => ({ ...current, slug: event.target.value }))
              }
              placeholder="menu"
            />
          </label>{" "}
          <label>
            Destination path
            <input
              value={createForm.target}
              onChange={(event) =>
                setCreateForm((current) => ({ ...current, target: event.target.value }))
              }
              placeholder="/catalog"
            />
          </label>
          <fieldset>
            <legend>Approved campaign parameters (optional)</legend>
            {Object.keys(EMPTY_UTM).map((key) => (
              <label key={key}>
                {key}
                <input
                  value={createForm.utm[key as keyof UtmFields]}
                  onChange={(event) =>
                    setCreateForm((current) => ({
                      ...current,
                      utm: { ...current.utm, [key]: event.target.value },
                    }))
                  }
                />
              </label>
            ))}
          </fieldset>
          <label>
            Expires at (epoch ms, optional)
            <input
              value={createForm.expiresAt}
              onChange={(event) =>
                setCreateForm((current) => ({ ...current, expiresAt: event.target.value }))
              }
            />
          </label>{" "}
          <button type="submit" disabled={busy}>
            Create short link
          </button>
        </form>
      </section>

      <section aria-labelledby="links-heading">
        <h2 id="links-heading">Links and printable QR codes</h2>
        {links.length === 0 ? <p>No tracking links yet.</p> : null}
        {links.map((view) => (
          <article key={view.link.id} aria-label={`Short link ${view.link.slug}`}>
            <h3>
              /r/{view.link.slug} · {view.status}
            </h3>
            <p>
              Plain text link: <code>{view.plainText}</code>
            </p>
            <p>
              Destination: <code>{view.finalUrl}</code> (target {view.destination}) · touches{" "}
              {view.touchCount} · revision {view.link.revision}
              {view.link.expiresAt !== null
                ? ` · expires at ${new Date(view.link.expiresAt).toISOString()}`
                : ""}
            </p>
            {view.status === "expired" ? (
              <p className="error" role="alert">
                This printed code now shows an explicit expired notice instead of redirecting.
              </p>
            ) : null}
            {view.status === "disabled" ? (
              <p className="error" role="alert">
                This short link is disabled; existing prints show a disabled notice.
              </p>
            ) : null}
            <img
              src={`/api/v1/links/${view.link.id}/qr.svg?v=${view.qr.version}`}
              alt={`Printable QR code for ${view.url}`}
              width={160}
              height={160}
            />
            <p>
              QR format {view.qr.format}, version {view.qr.version}. Printed QR payload:{" "}
              <code>{view.url}</code>
            </p>
            <div>
              <button type="button" disabled={busy} onClick={() => void scanTest(view)}>
                Test scan
              </button>{" "}
              <button type="button" disabled={busy} onClick={() => void quickToggle(view)}>
                {view.status === "active" ? "Disable link" : "Enable link"}
              </button>{" "}
              <button type="button" disabled={busy} onClick={() => startEdit(view)}>
                Edit destination
              </button>{" "}
              <button type="button" disabled={busy} onClick={() => window.print()}>
                Print QR sheet
              </button>
            </div>
            {editingId === view.link.id ? (
              <form onSubmit={(event) => void updateLink(event, view.link.id)}>
                <p className="notice">
                  Changing this destination updates the existing print; the QR payload stays{" "}
                  <code>{view.url}</code>.
                </p>
                <label>
                  Destination path
                  <input
                    value={editForm.target}
                    onChange={(event) =>
                      setEditForm((current) => ({ ...current, target: event.target.value }))
                    }
                  />
                </label>
                <fieldset>
                  <legend>Approved campaign parameters</legend>
                  {Object.keys(EMPTY_UTM).map((key) => (
                    <label key={key}>
                      {key}
                      <input
                        value={editForm.utm[key as keyof UtmFields]}
                        onChange={(event) =>
                          setEditForm((current) => ({
                            ...current,
                            utm: { ...current.utm, [key]: event.target.value },
                          }))
                        }
                      />
                    </label>
                  ))}
                </fieldset>
                <label>
                  Expires at (epoch ms, blank for never)
                  <input
                    value={editForm.expiresAt}
                    onChange={(event) =>
                      setEditForm((current) => ({ ...current, expiresAt: event.target.value }))
                    }
                  />
                </label>{" "}
                <label>
                  <input
                    type="checkbox"
                    checked={editForm.enabled}
                    onChange={(event) =>
                      setEditForm((current) => ({ ...current, enabled: event.target.checked }))
                    }
                  />
                  Enabled
                </label>{" "}
                <button type="submit" disabled={busy}>
                  Save link changes
                </button>{" "}
                <button type="button" disabled={busy} onClick={() => setEditingId(null)}>
                  Cancel
                </button>
              </form>
            ) : null}
          </article>
        ))}
      </section>
    </>
  );
}
