"use client";

import { useCallback, useEffect, useState } from "react";
import SiteAdminPanels from "./site-admin-panels";
import SiteDiagnosticsPanel from "./site-diagnostics-panel";

interface SitePage {
  key: string;
  access: "public" | "protected" | "password";
  layoutKey: string;
  hasPassword: boolean;
  revision: number;
}

interface SiteErrorEntry {
  status: 401 | 403 | 404 | 500;
  title: string;
  message: string;
  layoutKey: string;
  revision: number;
}

interface SiteRelease {
  id: string;
  baseReleaseId: string | null;
  digest: string;
  state: "preparing" | "ready" | "active" | "superseded" | "failed";
  generation: number | null;
  effectiveAt: number | null;
  failureCode: string | null;
  failureDetail: Record<string, unknown> | null;
  createdAt: number;
  updatedAt: number;
  activatedAt: number | null;
}

interface SiteManifest {
  pages: Array<{
    pageKey: string;
    locale: string;
    path: string;
    designRevisionId: string;
    access: string;
    layoutKey: string;
    layouts: string[];
  }>;
  menus: Array<{
    menuKey: string;
    locale: string;
    revisionId: string;
    layout: string;
    targets: Array<{ nodeId: string; subject: string; kind: string; destination: string | null }>;
  }>;
  routes: Array<{ locale: string; path: string; kind: string; targetKey: string }>;
  assets: Array<{ assetVersionId: string; blobKey: string; digest: string }>;
  dependencies: Array<{ sourceKey: string; consumer: string }>;
  brand: {
    revision: {
      id: string;
      resolvedTokens: Record<string, unknown>;
      components: { button: { background: string; color: string } };
    };
    logo: { versionId: string; assetId: string } | null;
    fonts: Array<unknown>;
    icons: Array<unknown>;
  } | null;
}

interface SiteSchedule {
  id: string;
  action: "publish" | "unpublish" | "expire";
  scope: "page" | "site";
  pageKey: string | null;
  locale: string | null;
  releaseId: string | null;
  baseGeneration: number;
  baseReleaseId: string | null;
  scheduledAt: number;
  state: "scheduled" | "applied" | "cancelled" | "missed" | "failed";
  failureCode: string | null;
  failureDetail: Record<string, unknown> | null;
  appliedGeneration: number | null;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

interface StudioRevisionOption {
  id: string;
  pageKey: string;
  locale: string;
  status: string;
  createdAt: number;
}

export default function SiteAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [liveGeneration, setLiveGeneration] = useState(0);
  const [liveReleaseId, setLiveReleaseId] = useState<string | null>(null);
  const [pages, setPages] = useState<SitePage[]>([]);
  const [errors, setErrors] = useState<SiteErrorEntry[]>([]);
  const [releases, setReleases] = useState<SiteRelease[]>([]);
  const [schedules, setSchedules] = useState<SiteSchedule[]>([]);
  const [scheduleForm, setScheduleForm] = useState({
    action: "publish" as "publish" | "unpublish" | "expire",
    scope: "site" as "site" | "page",
    pageKey: "home",
    locale: "en",
    scheduledAt: "",
  });
  const [revisionOptions, setRevisionOptions] = useState<StudioRevisionOption[]>([]);
  const [selectedRevisions, setSelectedRevisions] = useState<string[]>([]);
  const [baseGeneration, setBaseGeneration] = useState(0);
  const [pageForm, setPageForm] = useState({
    key: "home",
    access: "public" as "public" | "protected" | "password",
    layoutKey: "default",
  });
  const [pagePassword, setPagePassword] = useState("");
  const [errorForm, setErrorForm] = useState({
    status: "404" as "401" | "403" | "404" | "500",
    title: "",
    message: "",
    layoutKey: "default",
  });
  const [detailReleaseId, setDetailReleaseId] = useState("");
  const [detailManifest, setDetailManifest] = useState<SiteManifest | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [policyRevision, setPolicyRevision] = useState(1);
  const [maintenanceActive, setMaintenanceActive] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState("");
  const [maintenanceRetryAt, setMaintenanceRetryAt] = useState("");

  const loadDetail = useCallback(async (releaseId: string) => {
    if (!releaseId) {
      setDetailManifest(null);
      return;
    }
    const response = await fetch(`/api/v1/site/releases/${encodeURIComponent(releaseId)}`, {
      credentials: "same-origin",
    });
    if (!response.ok) {
      setDetailManifest(null);
      return;
    }
    const data = (await response.json()) as { manifest: SiteManifest | null };
    setDetailManifest(data.manifest);
  }, []);

  const load = useCallback(async () => {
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
      setEmail(session.user.email ?? "");
      const [
        liveResponse,
        pagesResponse,
        releasesResponse,
        schedulesResponse,
        errorsResponse,
        designsResponse,
        maintenanceResponse,
      ] = await Promise.all([
        fetch("/api/v1/site", { credentials: "same-origin" }),
        fetch("/api/v1/site/pages", { credentials: "same-origin" }),
        fetch("/api/v1/site/releases", { credentials: "same-origin" }),
        fetch("/api/v1/site/schedules", { credentials: "same-origin" }),
        fetch("/api/v1/site/errors", { credentials: "same-origin" }),
        fetch("/api/v1/designs", { credentials: "same-origin" }),
        fetch("/api/v1/site/maintenance", { credentials: "same-origin" }),
      ]);
      if (
        !liveResponse.ok ||
        !pagesResponse.ok ||
        !releasesResponse.ok ||
        !schedulesResponse.ok ||
        !errorsResponse.ok ||
        !maintenanceResponse.ok
      ) {
        setError("You do not have access to publish or configure the site.");
        return;
      }
      const maintenanceData = (await maintenanceResponse.json()) as {
        policy: {
          revision: number;
          maintenance: boolean;
          message: string;
          retryAt: number | null;
        };
      };
      setPolicyRevision(maintenanceData.policy.revision);
      setMaintenanceActive(maintenanceData.policy.maintenance);
      setMaintenanceMessage(maintenanceData.policy.message);
      setMaintenanceRetryAt(
        maintenanceData.policy.retryAt === null ? "" : String(maintenanceData.policy.retryAt),
      );
      const liveData = (await liveResponse.json()) as {
        generation: number;
        releaseId: string | null;
      };
      const pageData = (await pagesResponse.json()) as { pages: SitePage[] };
      const releaseData = (await releasesResponse.json()) as {
        releases: SiteRelease[];
        live: { releaseId: string | null; generation: number };
      };
      const scheduleData = (await schedulesResponse.json()) as { schedules: SiteSchedule[] };
      setSchedules(scheduleData.schedules);
      const errorData = (await errorsResponse.json()) as { errors: SiteErrorEntry[] };
      setErrors(errorData.errors);
      setLiveGeneration(liveData.generation);
      setLiveReleaseId(liveData.releaseId);
      setPages(pageData.pages);
      setReleases(releaseData.releases);
      setBaseGeneration(liveData.generation);
      if (designsResponse.ok) {
        const designData = (await designsResponse.json()) as {
          designs: Array<{ id: string; pageKey: string; locale: string }>;
        };
        const options: StudioRevisionOption[] = [];
        for (const design of designData.designs) {
          const detailResponse = await fetch(`/api/v1/designs/${encodeURIComponent(design.id)}`, {
            credentials: "same-origin",
          });
          if (!detailResponse.ok) continue;
          const detail = (await detailResponse.json()) as {
            revisions: Array<{ id: string; status: string; createdAt: number }>;
          };
          for (const revision of detail.revisions) {
            options.push({
              id: revision.id,
              pageKey: design.pageKey,
              locale: design.locale,
              status: revision.status,
              createdAt: revision.createdAt,
            });
          }
        }
        setRevisionOptions(options.reverse());
      }
    } catch {
      setError("Site data could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function savePage() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/site/pages/${encodeURIComponent(pageForm.key.trim())}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            access: pageForm.access,
            layoutKey: pageForm.layoutKey,
            ...(pagePassword.trim().length > 0 ? { password: pagePassword } : {}),
          }),
        },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Page configuration could not be saved.");
        return;
      }
      setMessage(`Page ${pageForm.key} saved (${pageForm.access}, layout ${pageForm.layoutKey}).`);
      setPagePassword("");
      await load();
    } catch {
      setError("Page configuration could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveMaintenance(active: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const body: { active: boolean; message?: string; retryAt?: number | null } = { active };
      const trimmedMessage = maintenanceMessage.trim();
      if (trimmedMessage.length > 0) body.message = trimmedMessage;
      const retryText = maintenanceRetryAt.trim();
      if (retryText.length > 0) {
        const retryAt = Number(retryText);
        if (!Number.isInteger(retryAt) || retryAt <= 0) {
          setError("Retry time must be a positive epoch millisecond timestamp.");
          return;
        }
        body.retryAt = retryAt;
      }
      const response = await fetch("/api/v1/site/maintenance", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Maintenance policy could not be saved.");
        return;
      }
      const data = (await response.json()) as { version: number };
      setMessage(
        active
          ? `Maintenance enabled at policy revision ${data.version}. Public pages now return 503 with retry guidance.`
          : `Maintenance turned off at policy revision ${data.version}. Previous live release remains published.`,
      );
      await load();
    } catch {
      setError("Maintenance policy could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function publishRelease() {
    if (busy) return;
    if (selectedRevisions.length === 0) {
      setError("Select at least one released design revision.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/site/releases", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          baseGeneration: Number(baseGeneration),
          revisionIds: selectedRevisions,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Site release could not be created.");
        return;
      }
      const data = (await response.json()) as { releaseId: string; state: string };
      setMessage(
        data.state === "active"
          ? `Release ${data.releaseId} promoted to live generation ${liveGeneration + 1}.`
          : `Release ${data.releaseId} preparation failed (${data.state}); live site unchanged.`,
      );
      await load();
      await loadDetail(data.releaseId);
      setDetailReleaseId(data.releaseId);
    } catch {
      setError("Site release could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function activateRelease(releaseId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/site/releases/${encodeURIComponent(releaseId)}/activate`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ baseGeneration: Number(baseGeneration) }),
        },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Release could not be activated.");
        return;
      }
      const data = (await response.json()) as { generation: number };
      setMessage(`Release ${releaseId} activated at generation ${data.generation}.`);
      await load();
    } catch {
      setError("Release could not be activated. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function scheduleAction() {
    if (busy) return;
    const scheduledAt = Number(scheduleForm.scheduledAt);
    if (!Number.isInteger(scheduledAt) || scheduledAt <= 0) {
      setError("Scheduled time must be a positive epoch millisecond timestamp.");
      return;
    }
    if (scheduleForm.action === "publish" && selectedRevisions.length === 0) {
      setError("Select at least one released design revision for a publish schedule.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const body: Record<string, unknown> = {
        action: scheduleForm.action,
        scope: scheduleForm.scope,
        baseGeneration: Number(baseGeneration),
        scheduledAt,
      };
      if (scheduleForm.action === "publish") body.revisionIds = selectedRevisions;
      if (scheduleForm.scope === "page") {
        body.pageKey = scheduleForm.pageKey.trim();
        if (scheduleForm.locale.trim().length > 0) body.locale = scheduleForm.locale.trim();
      }
      const response = await fetch("/api/v1/site/schedules", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => null)) as {
        schedule?: SiteSchedule;
        message?: string;
      } | null;
      if (!response.ok || !data?.schedule) {
        setError(data?.message ?? "Site schedule could not be created.");
        return;
      }
      setMessage(
        `Scheduled ${data.schedule.action} (${data.schedule.scope}) for generation ${data.schedule.baseGeneration} at ${data.schedule.scheduledAt}; release ${data.schedule.releaseId ?? "none"}.`,
      );
      await load();
    } catch {
      setError("Site schedule could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function cancelSchedule(scheduleId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/site/schedules/${encodeURIComponent(scheduleId)}/cancel`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({}),
        },
      );
      const data = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) {
        setError(data?.message ?? "Site schedule could not be cancelled.");
        return;
      }
      setMessage(`Schedule ${scheduleId} cancelled.`);
      await load();
    } catch {
      setError("Site schedule could not be cancelled. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveCustomError() {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/site/errors/${errorForm.status}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          title: errorForm.title.trim(),
          message: errorForm.message.trim(),
          layoutKey: errorForm.layoutKey,
        }),
      });
      const data = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) {
        setError(data?.message ?? "Custom error could not be saved.");
        return;
      }
      setMessage(`Custom ${errorForm.status} error saved with layout ${errorForm.layoutKey}.`);
      await load();
    } catch {
      setError("Custom error could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <>
        <h1>Website releases</h1>
        <SiteAdminPanels />
        <SiteDiagnosticsPanel />
        <p role="status">Loading website releases…</p>
      </>
    );
  }

  return (
    <>
      <h1>Website releases</h1>
      <SiteAdminPanels />
      <SiteDiagnosticsPanel />
      <p>
        Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a> ·{" "}
        <a href="/admin/seo">SEO metadata</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="live-heading">
        <h2 id="live-heading">Live site</h2>
        <p>
          Last live generation: <strong>{liveGeneration}</strong> · release:{" "}
          {liveReleaseId ?? "none"}
        </p>
        <button type="button" className="secondary" disabled={busy} onClick={() => void load()}>
          Refresh site state
        </button>
      </section>

      <section aria-labelledby="maintenance-heading">
        <h2 id="maintenance-heading">Maintenance mode</h2>
        <p>
          Policy revision <strong>{policyRevision}</strong> ·{" "}
          {maintenanceActive ? "maintenance active" : "public site open"}
        </p>
        {maintenanceActive ? (
          <p className="error" role="alert">
            Maintenance preview: public site pages return 503 with retry guidance while
            authenticated administration, policy and account paths remain available.
          </p>
        ) : null}
        <div>
          <label htmlFor="maintenance-message">Maintenance message</label>
          <textarea
            id="maintenance-message"
            maxLength={500}
            rows={3}
            value={maintenanceMessage}
            onChange={(event) => setMaintenanceMessage(event.target.value)}
          />
          <label htmlFor="maintenance-retry">Retry after (epoch ms, optional)</label>
          <input
            id="maintenance-retry"
            type="number"
            min={1}
            value={maintenanceRetryAt}
            onChange={(event) => setMaintenanceRetryAt(event.target.value)}
          />
          <button
            type="button"
            disabled={busy || maintenanceMessage.trim().length === 0}
            onClick={() => void saveMaintenance(true)}
          >
            Preview and enable maintenance
          </button>{" "}
          <button
            type="button"
            className="secondary"
            disabled={busy || !maintenanceActive}
            onClick={() => void saveMaintenance(false)}
          >
            Turn maintenance off
          </button>{" "}
          <a href="/maintenance">Open maintenance status page</a>
        </div>
      </section>

      <section aria-labelledby="pages-heading">
        <h2 id="pages-heading">Page access and layout</h2>
        <ul>
          {pages.map((page) => (
            <li key={page.key}>
              {page.key}: {page.access}
              {page.access === "password"
                ? ` (password ${page.hasPassword ? "set" : "missing"})`
                : ""}
              , layout {page.layoutKey} (rev {page.revision})
            </li>
          ))}
        </ul>
        <div>
          <label htmlFor="site-page-key">Page key</label>
          <input
            id="site-page-key"
            type="text"
            value={pageForm.key}
            onChange={(event) =>
              setPageForm((current) => ({ ...current, key: event.target.value }))
            }
          />
          <label htmlFor="site-page-access">Access</label>
          <select
            id="site-page-access"
            value={pageForm.access}
            onChange={(event) =>
              setPageForm((current) => ({
                ...current,
                access:
                  event.target.value === "protected" || event.target.value === "password"
                    ? event.target.value
                    : "public",
              }))
            }
          >
            <option value="public">public</option>
            <option value="protected">protected</option>
            <option value="password">password</option>
          </select>
          {pageForm.access === "password" ? (
            <>
              <label htmlFor="site-page-password">
                Page password (leave empty to keep existing)
              </label>
              <input
                id="site-page-password"
                type="password"
                autoComplete="new-password"
                value={pagePassword}
                onChange={(event) => setPagePassword(event.target.value)}
              />
            </>
          ) : null}
          <label htmlFor="site-page-layout">Layout</label>
          <select
            id="site-page-layout"
            value={pageForm.layoutKey}
            onChange={(event) =>
              setPageForm((current) => ({ ...current, layoutKey: event.target.value }))
            }
          >
            <option value="default">default</option>
            <option value="default/wide">default/wide</option>
            <option value="default/wide/full">default/wide/full</option>
            <option value="minimal">minimal</option>
          </select>
          <button type="button" disabled={busy} onClick={() => void savePage()}>
            Save page configuration
          </button>
        </div>
      </section>

      <section aria-labelledby="release-heading">
        <h2 id="release-heading">Create release</h2>
        <p>
          Select released Studio design revisions to merge into the candidate manifest built from
          live generation {liveGeneration}.
        </p>
        <ul>
          {revisionOptions.map((option) => (
            <li key={option.id}>
              <label htmlFor={`rev-${option.id}`}>
                <input
                  id={`rev-${option.id}`}
                  type="checkbox"
                  checked={selectedRevisions.includes(option.id)}
                  onChange={(event) =>
                    setSelectedRevisions((current) =>
                      event.target.checked
                        ? [...current, option.id]
                        : current.filter((id) => id !== option.id),
                    )
                  }
                />{" "}
                {option.pageKey} ({option.locale}) · {option.status} · {option.id}
              </label>
            </li>
          ))}
        </ul>
        <div>
          <label htmlFor="site-base-generation">Expected base generation</label>
          <input
            id="site-base-generation"
            type="number"
            min={0}
            value={baseGeneration}
            onChange={(event) => setBaseGeneration(Number(event.target.value))}
          />
          <button type="button" disabled={busy} onClick={() => void publishRelease()}>
            Build and promote release
          </button>
        </div>
      </section>

      <section aria-labelledby="custom-errors-heading">
        <h2 id="custom-errors-heading">Custom error and missing-page layouts</h2>
        <ul>
          {errors.map((entry) => (
            <li key={entry.status}>
              {entry.status}: {entry.title} · layout {entry.layoutKey} · rev {entry.revision}
            </li>
          ))}
        </ul>
        <div>
          <label htmlFor="error-status">Status</label>
          <select
            id="error-status"
            value={errorForm.status}
            onChange={(event) =>
              setErrorForm((current) => ({
                ...current,
                status:
                  event.target.value === "401" ||
                  event.target.value === "403" ||
                  event.target.value === "500"
                    ? event.target.value
                    : "404",
              }))
            }
          >
            <option value="401">401</option>
            <option value="403">403</option>
            <option value="404">404</option>
            <option value="500">500</option>
          </select>
          <label htmlFor="error-title">Title</label>
          <input
            id="error-title"
            type="text"
            value={errorForm.title}
            onChange={(event) =>
              setErrorForm((current) => ({ ...current, title: event.target.value }))
            }
          />
          <label htmlFor="error-message">Message</label>
          <textarea
            id="error-message"
            rows={2}
            value={errorForm.message}
            onChange={(event) =>
              setErrorForm((current) => ({ ...current, message: event.target.value }))
            }
          />
          <label htmlFor="error-layout">Layout</label>
          <select
            id="error-layout"
            value={errorForm.layoutKey}
            onChange={(event) =>
              setErrorForm((current) => ({ ...current, layoutKey: event.target.value }))
            }
          >
            <option value="default">default</option>
            <option value="default/wide">default/wide</option>
            <option value="minimal">minimal</option>
          </select>
          <button type="button" disabled={busy} onClick={() => void saveCustomError()}>
            Save custom error
          </button>
        </div>
      </section>

      <section aria-labelledby="schedules-heading">
        <h2 id="schedules-heading">Scheduled publishing, unpublishing and expiration</h2>
        <p>
          Schedules prepare an immutable ready release against base generation {liveGeneration}. At
          the scheduled time the worker rechecks that base; if another release advanced the live
          site, the schedule is marked missed instead of overwriting newer content.
        </p>
        <div>
          <label htmlFor="schedule-action">Action</label>
          <select
            id="schedule-action"
            value={scheduleForm.action}
            onChange={(event) =>
              setScheduleForm((current) => ({
                ...current,
                action:
                  event.target.value === "unpublish" || event.target.value === "expire"
                    ? event.target.value
                    : "publish",
              }))
            }
          >
            <option value="publish">publish</option>
            <option value="unpublish">unpublish</option>
            <option value="expire">expire</option>
          </select>
          <label htmlFor="schedule-scope">Scope</label>
          <select
            id="schedule-scope"
            value={scheduleForm.scope}
            onChange={(event) =>
              setScheduleForm((current) => ({
                ...current,
                scope: event.target.value === "page" ? "page" : "site",
              }))
            }
          >
            <option value="site">whole site</option>
            <option value="page">single page</option>
          </select>
          {scheduleForm.scope === "page" ? (
            <>
              <label htmlFor="schedule-page-key">Page key</label>
              <input
                id="schedule-page-key"
                type="text"
                value={scheduleForm.pageKey}
                onChange={(event) =>
                  setScheduleForm((current) => ({ ...current, pageKey: event.target.value }))
                }
              />
              <label htmlFor="schedule-locale">Locale (optional)</label>
              <input
                id="schedule-locale"
                type="text"
                value={scheduleForm.locale}
                onChange={(event) =>
                  setScheduleForm((current) => ({ ...current, locale: event.target.value }))
                }
              />
            </>
          ) : null}
          <label htmlFor="schedule-at">Scheduled at (epoch ms)</label>
          <input
            id="schedule-at"
            type="number"
            min={1}
            value={scheduleForm.scheduledAt}
            onChange={(event) =>
              setScheduleForm((current) => ({ ...current, scheduledAt: event.target.value }))
            }
          />
          <button type="button" disabled={busy} onClick={() => void scheduleAction()}>
            Schedule site action
          </button>
        </div>
        <ul className="session-list">
          {schedules.map((schedule) => (
            <li key={schedule.id}>
              <strong>{schedule.action}</strong> · {schedule.scope}
              {schedule.scope === "page"
                ? ` ${schedule.pageKey ?? "?"}${schedule.locale ? ` (${schedule.locale})` : ""}`
                : ""}{" "}
              · state <strong>{schedule.state}</strong> · gen{" "}
              {schedule.appliedGeneration ?? "pending"} · base gen {schedule.baseGeneration} · due{" "}
              {schedule.scheduledAt} · release {schedule.releaseId ?? "none"}
              {schedule.failureCode ? <> · failure {schedule.failureCode}</> : null}
              {schedule.state === "scheduled" ? (
                <>
                  {" "}
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void cancelSchedule(schedule.id)}
                  >
                    Cancel schedule
                  </button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="releases-heading">
        <h2 id="releases-heading">Releases and rollback</h2>
        <ul className="session-list">
          {releases.map((release) => (
            <li key={release.id}>
              <strong>{release.id}</strong> · {release.state} · gen {release.generation ?? "none"} ·
              base release {release.baseReleaseId ?? "none"} · digest {release.digest.slice(0, 12)}…
              {release.failureCode ? <> · failed: {release.failureCode}</> : null}
              <div>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setDetailReleaseId(release.id);
                    void loadDetail(release.id);
                  }}
                >
                  Show diff / manifest
                </button>{" "}
                {release.state !== "failed" ? (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy || release.id === liveReleaseId}
                    onClick={() => void activateRelease(release.id)}
                  >
                    Activate / rollback to this release
                  </button>
                ) : null}
              </div>
              {detailReleaseId === release.id && detailManifest ? (
                <div>
                  <p>
                    Pages:{" "}
                    {detailManifest.pages
                      .map(
                        (page) =>
                          `${page.pageKey} (${page.locale}) ${page.path} rev ${page.designRevisionId} [${page.access}, ${page.layouts.join(" > ")}]`,
                      )
                      .join(" · ")}
                  </p>
                  <p>
                    Menus: {detailManifest.menus.length} · routes: {detailManifest.routes.length} ·
                    assets: {detailManifest.assets.length} · dependencies:{" "}
                    {detailManifest.dependencies.length}
                  </p>
                  <p>
                    Menu targets:{" "}
                    {detailManifest.menus
                      .flatMap((menu) =>
                        menu.targets.map(
                          (target) =>
                            `${menu.menuKey}:${menu.locale}:${target.nodeId} → ${target.destination ?? "unresolved"}`,
                        ),
                      )
                      .join(" · ") || "none"}
                  </p>
                  <p>
                    Brand snapshot:{" "}
                    {detailManifest.brand
                      ? `${detailManifest.brand.revision.id} · logo ${detailManifest.brand.logo?.versionId ?? "none"} · fonts ${detailManifest.brand.fonts.length} · icons ${detailManifest.brand.icons.length}`
                      : "none"}
                  </p>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        <p>
          Failed preparation releases are retained with their failure code/detail and never replace
          the live site. Rollback activates an older immutable release at the next generation; the
          latest Studio draft stays untouched.
        </p>
      </section>
    </>
  );
}
