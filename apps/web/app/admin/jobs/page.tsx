"use client";

import { useCallback, useEffect, useState } from "react";

interface JobAttempt {
  number: number;
  startedAt: number;
  endedAt: number | null;
  result: string;
}

interface JobSummary {
  id: string;
  kind: string;
  dedupeKey: string;
  dueAt: number;
  priority: number;
  state: "pending" | "leased" | "completed" | "failed" | "cancelled";
  leaseUntil: number | null;
  fence: number;
  attempt: number;
  trace: string;
  timeoutMs: number | null;
  concurrencyKey: string | null;
  concurrencyLimit: number | null;
  createdAt: number;
  updatedAt: number;
  attempts: JobAttempt[];
  retryable: boolean;
  cancellable: boolean;
}

interface JobListResponse {
  jobs: JobSummary[];
}

interface ScheduleSummary {
  id: string;
  name: string;
  kind: string;
  rule: { type: "interval"; everyMs: number } | { type: "daily"; hour: number; minute: number };
  zone: string;
  catchUpPolicy: "skip" | "run_once";
  nextAt: number;
  enabled: boolean;
  lastTickAt: number | null;
  lastJobId: string | null;
}

export default function JobsPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [schedules, setSchedules] = useState<ScheduleSummary[]>([]);
  const [stateFilter, setStateFilter] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busyId, setBusyId] = useState("");

  const load = useCallback(async (filter: string) => {
    const response = await fetch(
      `/api/v1/jobs${filter ? `?state=${encodeURIComponent(filter)}` : ""}`,
      {
        credentials: "same-origin",
      },
    );
    if (response.status === 401) {
      window.location.assign("/sign-in");
      return;
    }
    if (!response.ok) {
      setError("You do not have access to inspect background jobs.");
      setJobs([]);
      return;
    }
    const data = (await response.json()) as JobListResponse;
    setJobs(data.jobs);
    const schedulesResponse = await fetch("/api/v1/schedules", { credentials: "same-origin" });
    if (schedulesResponse.ok) {
      const scheduleData = (await schedulesResponse.json()) as { schedules?: ScheduleSummary[] };
      setSchedules(scheduleData.schedules ?? []);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const sessionResponse = await fetch("/api/auth/get-session", {
          credentials: "same-origin",
        });
        const session = (await sessionResponse.json()) as { user?: { email?: string } } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (cancelled) return;
        setEmail(session.user.email ?? "");
        await load("");
      } catch {
        if (!cancelled) setError("Jobs could not be loaded. Check the connection and reload.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function retry(job: JobSummary) {
    if (busyId) return;
    setBusyId(job.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/jobs/${encodeURIComponent(job.id)}/retry`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ expectedAttempt: job.attempt }),
      });
      const data = (await response.json().catch(() => null)) as {
        state?: string;
        message?: string;
        code?: string;
      } | null;
      if (!response.ok) {
        setError(
          data?.message ?? "The job could not be retried. Refresh to review the current state.",
        );
        return;
      }
      setMessage(`Retry queued for the same effect (job resumed as ${data?.state ?? "pending"}).`);
      await load(stateFilter);
    } catch {
      setError("The job could not be retried. Check the connection and try again.");
    } finally {
      setBusyId("");
    }
  }

  async function cancelJob(job: JobSummary) {
    if (busyId) return;
    setBusyId(job.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/jobs/${encodeURIComponent(job.id)}/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(job.attempt > 0 ? { expectedAttempt: job.attempt } : {}),
      });
      const data = (await response.json().catch(() => null)) as {
        state?: string;
        message?: string;
      } | null;
      if (!response.ok) {
        setError(data?.message ?? "The job could not be cancelled. Refresh to review its state.");
        return;
      }
      setMessage(`Job cancelled (${data?.state ?? "cancelled"}); no future effect will run.`);
      await load(stateFilter);
    } catch {
      setError("The job could not be cancelled. Check the connection and try again.");
    } finally {
      setBusyId("");
    }
  }

  async function cancelSchedule(schedule: ScheduleSummary) {
    if (busyId) return;
    setBusyId(schedule.id);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/schedules/${encodeURIComponent(schedule.id)}/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: "{}",
      });
      if (!response.ok) {
        setError("The schedule could not be cancelled. Refresh and try again.");
        return;
      }
      setMessage(`Schedule ${schedule.name} cancelled.`);
      await load(stateFilter);
    } catch {
      setError("The schedule could not be cancelled. Check the connection and try again.");
    } finally {
      setBusyId("");
    }
  }

  if (loading) {
    return (
      <>
        <h1>Background jobs</h1>
        <p role="status">Loading jobs…</p>
      </>
    );
  }

  return (
    <>
      <h1>Background jobs</h1>
      <p>
        Signed in as <strong>{email}</strong>.
      </p>
      <p>
        <a href="/account">Back to account and devices</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      <div>
        <label htmlFor="job-state-filter">Filter by state</label>
        <select
          id="job-state-filter"
          value={stateFilter}
          onChange={(event) => {
            const next = event.target.value;
            setStateFilter(next);
            void load(next);
          }}
        >
          <option value="">All states</option>
          <option value="pending">Queued / pending</option>
          <option value="leased">Running / leased</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>
      <section aria-labelledby="schedules-heading">
        <h2 id="schedules-heading">Recurring schedules</h2>
        {schedules.length === 0 ? (
          <p>No recurring schedules configured.</p>
        ) : (
          <ul className="session-list">
            {schedules.map((schedule) => (
              <li key={schedule.id}>
                <strong>{schedule.name}</strong> — {schedule.kind} ·{" "}
                {schedule.enabled ? "enabled" : "cancelled"} · catch-up {schedule.catchUpPolicy}
                <div>
                  Rule:{" "}
                  {schedule.rule.type === "interval"
                    ? `every ${schedule.rule.everyMs} ms`
                    : `daily at ${String(schedule.rule.hour).padStart(2, "0")}:${String(schedule.rule.minute).padStart(2, "0")} (${schedule.zone})`}
                </div>
                <div>Next occurrence: {new Date(schedule.nextAt).toLocaleString()}</div>
                {schedule.lastTickAt !== null ? (
                  <div>Last tick: {new Date(schedule.lastTickAt).toLocaleString()}</div>
                ) : null}
                {schedule.enabled ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busyId === schedule.id}
                    onClick={() => void cancelSchedule(schedule)}
                  >
                    Cancel schedule
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="jobs-heading">
        <h2 id="jobs-heading">Jobs</h2>
        {jobs.length === 0 ? <p>No jobs match this view.</p> : null}
        <ul className="session-list">
          {jobs.map((job) => (
            <li key={job.id}>
              <strong>{job.kind}</strong> — <strong>{job.state}</strong> · attempt {job.attempt} ·
              fence {job.fence}
              <div>Due: {new Date(job.dueAt).toLocaleString()}</div>
              {job.leaseUntil !== null ? (
                <div>Lease until: {new Date(job.leaseUntil).toLocaleString()}</div>
              ) : null}
              <div>Dedupe key: {job.dedupeKey}</div>
              <div>Trace: {job.trace}</div>
              {job.timeoutMs !== null ? <div>Timeout: {job.timeoutMs} ms</div> : null}
              {job.concurrencyKey !== null ? (
                <div>
                  Concurrency: {job.concurrencyKey} (cap {job.concurrencyLimit ?? "unknown"})
                </div>
              ) : null}
              <div>
                Attempts:{" "}
                {job.attempts.length === 0
                  ? "none"
                  : job.attempts
                      .map(
                        (attempt) =>
                          `#${attempt.number} ${attempt.result} (${new Date(attempt.startedAt).toLocaleString()})`,
                      )
                      .join("; ")}
              </div>
              {job.retryable ? (
                <button type="button" disabled={busyId === job.id} onClick={() => void retry(job)}>
                  Retry same effect
                </button>
              ) : null}
              {job.cancellable ? (
                <button
                  type="button"
                  className="secondary"
                  disabled={busyId === job.id}
                  onClick={() => void cancelJob(job)}
                >
                  Cancel job
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
