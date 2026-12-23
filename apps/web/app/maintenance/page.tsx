"use client";

import { useEffect, useState } from "react";

interface Status {
  maintenance: boolean;
  message: string;
  retryAt: number | null;
  releaseId: string | null;
  generation: number;
}

export default function MaintenanceStatusPage() {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const response = await fetch("/api/v1/public/site/status");
        if (!response.ok) {
          setError("Maintenance status is unavailable.");
          return;
        }
        setStatus((await response.json()) as Status);
      } catch {
        setError("Maintenance status could not be loaded.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  if (loading) {
    return (
      <>
        <h1>Maintenance status</h1>
        <p role="status">Loading maintenance status…</p>
      </>
    );
  }

  return (
    <>
      <h1>Maintenance status</h1>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {status?.maintenance ? (
        <section role="alert" aria-labelledby="maintenance-banner">
          <h2 id="maintenance-banner">Site under maintenance</h2>
          <p>{status.message}</p>
          <p>
            {status.retryAt
              ? `Please retry after ${new Date(status.retryAt).toLocaleString()}.`
              : "Please retry shortly."}
          </p>
        </section>
      ) : (
        <p>The public site is open (live generation {status?.generation ?? 0}).</p>
      )}
      <p>
        <a href="/">Home</a> · <a href="/account">Account</a>
      </p>
    </>
  );
}
