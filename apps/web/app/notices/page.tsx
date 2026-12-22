"use client";

import type { NoticeListResponse } from "@sbp/contracts";
import { useCallback, useEffect, useState } from "react";

export default function NoticesPage() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<NoticeListResponse>({ notices: [], unreadCount: 0 });
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState("");

  const load = useCallback(async (selected: "all" | "unread") => {
    const response = await fetch(`/api/v1/notices?state=${selected}`, {
      credentials: "same-origin",
    });
    if (response.status === 401) {
      window.location.assign("/sign-in");
      return;
    }
    if (!response.ok) {
      setError("Notifications are unavailable right now.");
      return;
    }
    setData((await response.json()) as NoticeListResponse);
    setError("");
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        if (!cancelled) await load(filter);
      } catch {
        if (!cancelled)
          setError("Notifications could not be loaded. Check the connection and reload.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    const timer = setInterval(() => {
      void load(filter).catch(() => undefined);
    }, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [filter, load]);

  async function markRead(id: string) {
    if (busyId) return;
    setBusyId(id);
    setMessage("");
    try {
      const response = await fetch(`/api/v1/notices/${encodeURIComponent(id)}/read`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: "{}",
      });
      if (!response.ok) {
        setMessage("That notice could not be marked read. Refresh and try again.");
        return;
      }
      await load(filter);
    } catch {
      setMessage("That notice could not be marked read. Check the connection and try again.");
    } finally {
      setBusyId("");
    }
  }

  if (loading) {
    return (
      <>
        <h1>Notifications</h1>
        <p role="status">Loading notifications…</p>
      </>
    );
  }

  return (
    <>
      <h1>Notifications</h1>
      <p>
        Unread: <strong>{data.unreadCount}</strong>
      </p>
      <p>
        <a href="/">Back to home</a> · <a href="/account">Account and devices</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <div>
        <label htmlFor="notice-filter">Filter</label>
        <select
          id="notice-filter"
          value={filter}
          onChange={(event) => {
            const next = event.target.value === "unread" ? "unread" : "all";
            setFilter(next);
            void load(next);
          }}
        >
          <option value="all">All notices</option>
          <option value="unread">Unread only</option>
        </select>
      </div>
      <section aria-labelledby="notices-heading">
        <h2 id="notices-heading">Inbox</h2>
        {data.notices.length === 0 ? <p>No notices match this view.</p> : null}
        <ul className="session-list">
          {data.notices.map((notice) => (
            <li key={notice.id}>
              <strong>{notice.kind}</strong> — <strong>{notice.severity}</strong>
              {notice.readAt === null ? " · unread" : " · read"}
              <div>Source: {notice.sourceKey}</div>
              <div>Created: {new Date(notice.createdAt).toLocaleString()}</div>
              {notice.readAt !== null ? (
                <div>Read: {new Date(notice.readAt).toLocaleString()}</div>
              ) : null}
              <div>
                Next action:{" "}
                {notice.accessible && notice.target ? (
                  <a href={notice.target}>Open {notice.target}</a>
                ) : (
                  "Target unavailable with your current permissions"
                )}
              </div>
              {notice.readAt === null ? (
                <button
                  type="button"
                  disabled={busyId === notice.id}
                  onClick={() => void markRead(notice.id)}
                >
                  Mark read
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
