"use client";

import { type FormEvent, useEffect, useState } from "react";

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fallback
  }
  return fallback;
}

export default function PortalAdminPage() {
  const [checked, setChecked] = useState(false);
  const [contactId, setContactId] = useState("");
  const [expiresInMinutes, setExpiresInMinutes] = useState("60");
  const [grantId, setGrantId] = useState("");
  const [linkId, setLinkId] = useState("");
  const [invite, setInvite] = useState<{
    grantId: string;
    contactId: string;
    actionToken: string;
    expiresAt: number;
  } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const response = await fetch("/api/auth/get-session", { credentials: "same-origin" });
        const session = (await response.json().catch(() => null)) as { user?: unknown } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
      } finally {
        if (!cancelled) setChecked(true);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  async function createInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const minutes = Number(expiresInMinutes);
      const response = await fetch("/api/v1/portal/links/invites", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contactId: contactId.trim(),
          ...(Number.isInteger(minutes) && minutes > 0 ? { expiresInMinutes: minutes } : {}),
        }),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Portal invite could not be created."));
        return;
      }
      const data = (await response.json()) as {
        grantId: string;
        contactId: string;
        actionToken: string;
        expiresAt: number;
      };
      setInvite(data);
      setGrantId(data.grantId);
      setMessage(`Single-purpose portal invite ${data.grantId} created.`);
    } catch {
      setError("Portal invite could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !grantId.trim()) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/portal/links/invites/${encodeURIComponent(grantId.trim())}/revoke`,
        { method: "POST", credentials: "same-origin" },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Portal invite could not be revoked."));
        return;
      }
      setMessage(`Portal invite ${grantId.trim()} revoked.`);
    } catch {
      setError("Portal invite could not be revoked.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !linkId.trim()) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/portal/links/${encodeURIComponent(linkId.trim())}/revoke`,
        { method: "POST", credentials: "same-origin" },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Portal link could not be revoked."));
        return;
      }
      setMessage(
        `Portal link ${linkId.trim()} revoked; its next read will require reauthentication.`,
      );
    } catch {
      setError("Portal link could not be revoked.");
    } finally {
      setBusy(false);
    }
  }

  if (!checked) {
    return (
      <>
        <h1>Customer portal links</h1>
        <p role="status">Loading…</p>
      </>
    );
  }

  return (
    <>
      <h1>Customer portal links</h1>
      <p>
        Issue a single-purpose action token for a CRM contact. The customer signs in with the
        matching email and claims the token to create a verified portal link. Tokens expire and
        cannot be reused; revoking a link requires the customer to reauthenticate. Profile edits,
        shared files, receipts and internal notes remain separate.
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/account">Account and devices</a> ·{" "}
        <a href="/admin/roles">Roles and access</a> · <a href="/portal">Customer portal</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <h2>Create a portal invite</h2>
      <form onSubmit={createInvite}>
        <label htmlFor="portal-contact">Contact ID</label>
        <input
          id="portal-contact"
          value={contactId}
          onChange={(event) => setContactId(event.target.value)}
          required
        />
        <label htmlFor="portal-expiry">Expires in minutes (1–1440)</label>
        <input
          id="portal-expiry"
          type="number"
          min={1}
          max={1440}
          value={expiresInMinutes}
          onChange={(event) => setExpiresInMinutes(event.target.value)}
        />
        <button type="submit" disabled={busy}>
          Create action token
        </button>
      </form>
      {invite ? (
        <section>
          <h2>Action link details</h2>
          <p>
            Grant {invite.grantId} for contact {invite.contactId}, expires{" "}
            {new Date(invite.expiresAt).toLocaleString()}.
          </p>
          <p>
            Action token: <code>{invite.actionToken}</code>
          </p>
          <p>Give this token to the customer after they sign in; it works once.</p>
        </section>
      ) : null}
      <h2>Revoke an unused invite</h2>
      <form onSubmit={revokeInvite}>
        <label htmlFor="portal-grant">Invite grant ID</label>
        <input
          id="portal-grant"
          value={grantId}
          onChange={(event) => setGrantId(event.target.value)}
          required
        />
        <button type="submit" disabled={busy}>
          Revoke invite
        </button>
      </form>
      <h2>Revoke a verified portal link</h2>
      <form onSubmit={revokeLink}>
        <label htmlFor="portal-link">Portal link ID</label>
        <input
          id="portal-link"
          value={linkId}
          onChange={(event) => setLinkId(event.target.value)}
          required
        />
        <button type="submit" disabled={busy}>
          Revoke link
        </button>
      </form>
    </>
  );
}
