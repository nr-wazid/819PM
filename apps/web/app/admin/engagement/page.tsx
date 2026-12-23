"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";

type PlacementKind =
  | "banner"
  | "inline"
  | "modal"
  | "fullscreen"
  | "slide_in"
  | "sidebar"
  | "floating"
  | "sticky_mobile";

interface Creative {
  id: string;
  placementId: string;
  name: string;
  content: { title: string; body: string; ctaLabel?: string };
  trigger: Record<string, unknown>;
  audience: Record<string, unknown>;
  caps: Record<string, unknown>;
  action: Record<string, unknown>;
  schedule: {
    start: string;
    end: string;
    zone: string;
    startAt: number;
    endAt: number;
  } | null;
  state: string;
  revision: number;
}

interface Placement {
  id: string;
  name: string;
  kind: PlacementKind;
  slot: string;
  priority: number;
  groupKey: string;
  state: string;
  creatives: Creative[];
}

interface Preview {
  preview: {
    creativeId: string;
    kind: PlacementKind;
    name: string;
    content: { title: string; body: string; ctaLabel?: string };
    wouldShow: boolean;
    reasons: string[];
    actionUrl: string | null;
  };
}

const KINDS: PlacementKind[] = [
  "banner",
  "inline",
  "modal",
  "fullscreen",
  "slide_in",
  "sidebar",
  "floating",
  "sticky_mobile",
];

async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // fallback
  }
  return fallback;
}

function parseUtmRules(input: string): Record<string, string[]> {
  const rules: Record<string, string[]> = {};
  for (const line of input.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const values = trimmed
      .slice(eq + 1)
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    if (key.startsWith("utm_") && values.length > 0) rules[key] = values;
  }
  return rules;
}

function splitList(input: string): string[] {
  return input
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

export default function EngagementAdminPage() {
  const [loading, setLoading] = useState(true);
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [placementForm, setPlacementForm] = useState({
    name: "",
    kind: "banner" as PlacementKind,
    slot: "top",
    priority: "10",
    groupKey: "home",
  });
  const [creativeForm, setCreativeForm] = useState({
    placementId: "",
    name: "",
    title: "",
    body: "",
    ctaLabel: "",
    triggerType: "immediate",
    delayMs: "1500",
    percent: "50",
    idleMs: "10000",
    selector: ".cta",
    pages: "landing",
    devices: "mobile,tablet,desktop",
    referrers: "",
    utmRules: "",
    requireConsent: false,
    maxShown: "3",
    window: "day",
    scope: "session",
    cooldownMinutes: "0",
    dismissMinutes: "1440",
    actionType: "dismiss",
    formKey: "",
    slug: "",
    phone: "",
    locationId: "",
    serviceId: "",
  });
  const [scheduleForms, setScheduleForms] = useState<
    Record<string, { start: string; end: string; zone: string }>
  >({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewContext, setPreviewContext] = useState({
    pageKey: "landing",
    path: "/landing",
    device: "mobile",
    referrer: "",
    consent: true,
  });

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/engagement/placements", {
      credentials: "same-origin",
    });
    if (!response.ok) {
      setError(await errorMessage(response, "Engagement placements could not be loaded."));
      setPlacements([]);
      return;
    }
    const data = (await response.json()) as { placements: Placement[] };
    setPlacements(data.placements);
    setCreativeForm((current) =>
      current.placementId || data.placements.length === 0
        ? current
        : { ...current, placementId: data.placements[0]?.id ?? "" },
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const session = (await (
          await fetch("/api/auth/get-session", { credentials: "same-origin" })
        )
          .json()
          .catch(() => null)) as { user?: unknown } | null;
        if (!session?.user) {
          window.location.assign("/sign-in");
          return;
        }
        if (!cancelled) await load();
      } catch {
        if (!cancelled) setError("Engagement placements could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function postJson(url: string, body: unknown, method = "POST") {
    return fetch(url, {
      method,
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function createPlacement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await postJson("/api/v1/engagement/placements", {
        name: placementForm.name.trim(),
        kind: placementForm.kind,
        slot: placementForm.slot.trim(),
        priority: Number(placementForm.priority),
        groupKey: placementForm.groupKey.trim(),
      });
      if (!response.ok) {
        setError(await errorMessage(response, "Placement could not be created."));
        return;
      }
      setMessage("Placement created in draft state.");
      setPlacementForm({ ...placementForm, name: "" });
      await load();
    } catch {
      setError("Placement could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function placementState(id: string, action: "activate" | "pause" | "archive") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await postJson(
        `/api/v1/engagement/placements/${encodeURIComponent(id)}/state`,
        { action },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Placement state could not be changed."));
        return;
      }
      setMessage(`Placement ${action}d.`);
      await load();
    } catch {
      setError("Placement state could not be changed.");
    } finally {
      setBusy(false);
    }
  }

  async function createCreative(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !creativeForm.placementId) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const trigger: Record<string, unknown> = { type: creativeForm.triggerType };
      if (creativeForm.triggerType === "delay") trigger.delayMs = Number(creativeForm.delayMs);
      if (creativeForm.triggerType === "scroll") trigger.percent = Number(creativeForm.percent);
      if (creativeForm.triggerType === "inactivity") trigger.idleMs = Number(creativeForm.idleMs);
      if (creativeForm.triggerType === "click") trigger.selector = creativeForm.selector.trim();
      const pages = splitList(creativeForm.pages);
      const devices = splitList(creativeForm.devices);
      const referrers = splitList(creativeForm.referrers);
      const utm = parseUtmRules(creativeForm.utmRules);
      const action: Record<string, unknown> = { type: creativeForm.actionType };
      if (creativeForm.actionType === "form") action.formKey = creativeForm.formKey.trim();
      if (creativeForm.actionType === "link") action.slug = creativeForm.slug.trim();
      if (creativeForm.actionType === "phone") action.phone = creativeForm.phone.trim();
      if (creativeForm.actionType === "booking") {
        if (creativeForm.locationId.trim()) action.locationId = creativeForm.locationId.trim();
        if (creativeForm.serviceId.trim()) action.serviceId = creativeForm.serviceId.trim();
      }
      const response = await postJson(
        `/api/v1/engagement/placements/${encodeURIComponent(creativeForm.placementId)}/creatives`,
        {
          name: creativeForm.name.trim(),
          content: {
            title: creativeForm.title.trim(),
            body: creativeForm.body.trim(),
            ...(creativeForm.ctaLabel.trim() ? { ctaLabel: creativeForm.ctaLabel.trim() } : {}),
          },
          trigger,
          audience: {
            ...(pages.length > 0 ? { pages } : {}),
            ...(devices.length > 0 ? { devices } : {}),
            ...(referrers.length > 0 ? { referrers } : {}),
            ...(Object.keys(utm).length > 0 ? { utm } : {}),
            requireConsent: creativeForm.requireConsent,
          },
          caps: {
            maxShown: Number(creativeForm.maxShown),
            window: creativeForm.window,
            scope: creativeForm.scope,
            cooldownMinutes: Number(creativeForm.cooldownMinutes),
            dismissMinutes: Number(creativeForm.dismissMinutes),
          },
          action,
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Creative could not be created."));
        return;
      }
      setMessage("Creative created in draft state.");
      setCreativeForm({ ...creativeForm, name: "", title: "", body: "", ctaLabel: "" });
      await load();
    } catch {
      setError("Creative could not be created.");
    } finally {
      setBusy(false);
    }
  }

  async function scheduleCreative(placementId: string, creativeId: string) {
    if (busy) return;
    const form = scheduleForms[creativeId] ?? {
      start: "",
      end: "",
      zone: "UTC",
    };
    setBusy(true);
    setError("");
    try {
      const response = await postJson(
        `/api/v1/engagement/placements/${encodeURIComponent(placementId)}/schedule`,
        {
          creativeId,
          window: { start: form.start, end: form.end },
          zone: form.zone.trim() || "UTC",
        },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Creative could not be scheduled."));
        return;
      }
      setMessage(`Creative ${creativeId} scheduled.`);
      await load();
    } catch {
      setError("Creative could not be scheduled.");
    } finally {
      setBusy(false);
    }
  }

  async function creativeState(id: string, action: "activate" | "pause" | "expire" | "archive") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await postJson(
        `/api/v1/engagement/creatives/${encodeURIComponent(id)}/state`,
        { action },
      );
      if (!response.ok) {
        setError(await errorMessage(response, "Creative state could not be changed."));
        return;
      }
      setMessage(`Creative ${action}d.`);
      await load();
    } catch {
      setError("Creative state could not be changed.");
    } finally {
      setBusy(false);
    }
  }

  async function runPreview(creativeId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await postJson(
        `/api/v1/engagement/creatives/${encodeURIComponent(creativeId)}/preview`,
        {
          context: {
            pageKey: previewContext.pageKey.trim(),
            path: previewContext.path.trim(),
            device: previewContext.device,
            ...(previewContext.referrer.trim() ? { referrer: previewContext.referrer.trim() } : {}),
            consent: previewContext.consent,
          },
        },
      );
      if (!response.ok) {
        setPreview(null);
        setError(await errorMessage(response, "Preview could not be generated."));
        return;
      }
      setPreview((await response.json()) as Preview);
      setMessage("Preview generated; no impression was recorded.");
    } catch {
      setError("Preview could not be generated.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <main>
        <h1>Engagement placements</h1>
        <p>Loading engagement placements…</p>
      </main>
    );
  }

  return (
    <main>
      <h1>Engagement placements</h1>
      <p>
        Schedule targeted banners, modals and other placements without opening Studio. Public
        delivery enforces local windows, audience rules, one modal at a time, atomic frequency caps,
        dismissal and visibility-only exposure counting.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {message ? <p role="status">{message}</p> : null}

      <section>
        <h2>Placements</h2>
        {placements.length === 0 ? <p>No placements configured.</p> : null}
        {placements.map((placement) => (
          <article key={placement.id}>
            <h3>
              {placement.name} · {placement.kind} · slot {placement.slot} · priority{" "}
              {placement.priority} · group {placement.groupKey} · {placement.state}
            </h3>
            <p>ID: {placement.id}</p>
            <div>
              {placement.state !== "active" && placement.state !== "archived" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void placementState(placement.id, "activate")}
                >
                  Activate placement
                </button>
              ) : null}
              {placement.state === "active" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void placementState(placement.id, "pause")}
                >
                  Pause placement
                </button>
              ) : null}
              {placement.state !== "archived" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void placementState(placement.id, "archive")}
                >
                  Archive placement
                </button>
              ) : null}
            </div>
            {placement.creatives.length === 0 ? <p>No creatives on this placement.</p> : null}
            {placement.creatives.map((creative) => {
              const scheduleForm = scheduleForms[creative.id] ?? {
                start: "",
                end: "",
                zone: "UTC",
              };
              return (
                <div key={creative.id}>
                  <h4>
                    {creative.name} · {creative.state}
                  </h4>
                  <p>
                    Content: {creative.content.title} — {creative.content.body}
                    {creative.content.ctaLabel ? ` [${creative.content.ctaLabel}]` : ""}
                  </p>
                  <p>
                    Schedule:{" "}
                    {creative.schedule
                      ? `${creative.schedule.start} → ${creative.schedule.end} (${creative.schedule.zone})`
                      : "not scheduled"}
                  </p>
                  <label>
                    Start (YYYY-MM-DDTHH:MM)
                    <input
                      value={scheduleForm.start}
                      onChange={(event) =>
                        setScheduleForms({
                          ...scheduleForms,
                          [creative.id]: { ...scheduleForm, start: event.target.value },
                        })
                      }
                    />
                  </label>
                  <label>
                    End
                    <input
                      value={scheduleForm.end}
                      onChange={(event) =>
                        setScheduleForms({
                          ...scheduleForms,
                          [creative.id]: { ...scheduleForm, end: event.target.value },
                        })
                      }
                    />
                  </label>
                  <label>
                    Zone
                    <input
                      value={scheduleForm.zone}
                      onChange={(event) =>
                        setScheduleForms({
                          ...scheduleForms,
                          [creative.id]: { ...scheduleForm, zone: event.target.value },
                        })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || placement.state !== "active"}
                    onClick={() => void scheduleCreative(placement.id, creative.id)}
                  >
                    Schedule creative
                  </button>{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void creativeState(creative.id, "activate")}
                  >
                    Activate
                  </button>{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void creativeState(creative.id, "pause")}
                  >
                    Pause
                  </button>{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void creativeState(creative.id, "expire")}
                  >
                    Expire
                  </button>{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void creativeState(creative.id, "archive")}
                  >
                    Archive
                  </button>{" "}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runPreview(creative.id)}
                  >
                    Preview
                  </button>
                </div>
              );
            })}
          </article>
        ))}
      </section>

      <section>
        <h2>Create placement</h2>
        <form onSubmit={createPlacement}>
          <label htmlFor="engagement-placement-name">Name</label>
          <input
            id="engagement-placement-name"
            value={placementForm.name}
            onChange={(event) => setPlacementForm({ ...placementForm, name: event.target.value })}
            required
          />
          <label htmlFor="engagement-placement-kind">Kind</label>
          <select
            id="engagement-placement-kind"
            value={placementForm.kind}
            onChange={(event) =>
              setPlacementForm({ ...placementForm, kind: event.target.value as PlacementKind })
            }
          >
            {KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {kind}
              </option>
            ))}
          </select>
          <label htmlFor="engagement-placement-slot">Slot</label>
          <input
            id="engagement-placement-slot"
            value={placementForm.slot}
            onChange={(event) => setPlacementForm({ ...placementForm, slot: event.target.value })}
            required
          />
          <label htmlFor="engagement-placement-priority">Priority</label>
          <input
            id="engagement-placement-priority"
            type="number"
            value={placementForm.priority}
            onChange={(event) =>
              setPlacementForm({ ...placementForm, priority: event.target.value })
            }
          />
          <label htmlFor="engagement-placement-group">Group key</label>
          <input
            id="engagement-placement-group"
            value={placementForm.groupKey}
            onChange={(event) =>
              setPlacementForm({ ...placementForm, groupKey: event.target.value })
            }
            required
          />
          <button type="submit" disabled={busy}>
            Create draft placement
          </button>
        </form>
      </section>

      <section>
        <h2>Create creative</h2>
        <form onSubmit={createCreative}>
          <label htmlFor="engagement-creative-placement">Placement</label>
          <select
            id="engagement-creative-placement"
            value={creativeForm.placementId}
            onChange={(event) =>
              setCreativeForm({ ...creativeForm, placementId: event.target.value })
            }
            required
          >
            <option value="">Select placement</option>
            {placements.map((placement) => (
              <option key={placement.id} value={placement.id}>
                {placement.name} ({placement.kind})
              </option>
            ))}
          </select>
          <label htmlFor="engagement-creative-name">Name</label>
          <input
            id="engagement-creative-name"
            value={creativeForm.name}
            onChange={(event) => setCreativeForm({ ...creativeForm, name: event.target.value })}
            required
          />
          <label htmlFor="engagement-creative-title">Title</label>
          <input
            id="engagement-creative-title"
            value={creativeForm.title}
            onChange={(event) => setCreativeForm({ ...creativeForm, title: event.target.value })}
            required
          />
          <label htmlFor="engagement-creative-body">Body</label>
          <textarea
            id="engagement-creative-body"
            value={creativeForm.body}
            onChange={(event) => setCreativeForm({ ...creativeForm, body: event.target.value })}
            required
          />
          <label htmlFor="engagement-creative-cta">CTA label (optional)</label>
          <input
            id="engagement-creative-cta"
            value={creativeForm.ctaLabel}
            onChange={(event) => setCreativeForm({ ...creativeForm, ctaLabel: event.target.value })}
          />
          <label htmlFor="engagement-trigger-type">Trigger</label>
          <select
            id="engagement-trigger-type"
            value={creativeForm.triggerType}
            onChange={(event) =>
              setCreativeForm({ ...creativeForm, triggerType: event.target.value })
            }
          >
            {["immediate", "load", "delay", "scroll", "inactivity", "click", "exit"].map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
          {creativeForm.triggerType === "delay" ? (
            <label htmlFor="engagement-delay">
              Delay ms
              <input
                id="engagement-delay"
                type="number"
                value={creativeForm.delayMs}
                onChange={(event) =>
                  setCreativeForm({ ...creativeForm, delayMs: event.target.value })
                }
              />
            </label>
          ) : null}
          {creativeForm.triggerType === "scroll" ? (
            <label htmlFor="engagement-percent">
              Scroll percent
              <input
                id="engagement-percent"
                type="number"
                value={creativeForm.percent}
                onChange={(event) =>
                  setCreativeForm({ ...creativeForm, percent: event.target.value })
                }
              />
            </label>
          ) : null}
          {creativeForm.triggerType === "inactivity" ? (
            <label htmlFor="engagement-idle">
              Inactivity ms
              <input
                id="engagement-idle"
                type="number"
                value={creativeForm.idleMs}
                onChange={(event) =>
                  setCreativeForm({ ...creativeForm, idleMs: event.target.value })
                }
              />
            </label>
          ) : null}
          {creativeForm.triggerType === "click" ? (
            <label htmlFor="engagement-selector">
              Click selector
              <input
                id="engagement-selector"
                value={creativeForm.selector}
                onChange={(event) =>
                  setCreativeForm({ ...creativeForm, selector: event.target.value })
                }
              />
            </label>
          ) : null}
          <label htmlFor="engagement-pages">Targeted page keys or paths (comma separated)</label>
          <input
            id="engagement-pages"
            value={creativeForm.pages}
            onChange={(event) => setCreativeForm({ ...creativeForm, pages: event.target.value })}
          />
          <label htmlFor="engagement-devices">Devices (comma separated)</label>
          <input
            id="engagement-devices"
            value={creativeForm.devices}
            onChange={(event) => setCreativeForm({ ...creativeForm, devices: event.target.value })}
          />
          <label htmlFor="engagement-referrers">Referrers (comma separated origins)</label>
          <input
            id="engagement-referrers"
            value={creativeForm.referrers}
            onChange={(event) =>
              setCreativeForm({ ...creativeForm, referrers: event.target.value })
            }
          />
          <label htmlFor="engagement-utm">
            UTM rules (one per line: utm_source=newsletter,ads)
          </label>
          <textarea
            id="engagement-utm"
            value={creativeForm.utmRules}
            onChange={(event) => setCreativeForm({ ...creativeForm, utmRules: event.target.value })}
          />
          <label>
            <input
              type="checkbox"
              checked={creativeForm.requireConsent}
              onChange={(event) =>
                setCreativeForm({ ...creativeForm, requireConsent: event.target.checked })
              }
            />
            Require analytics consent
          </label>
          <label htmlFor="engagement-max-shown">Max shown</label>
          <input
            id="engagement-max-shown"
            type="number"
            value={creativeForm.maxShown}
            onChange={(event) => setCreativeForm({ ...creativeForm, maxShown: event.target.value })}
          />
          <label htmlFor="engagement-window">Cap window</label>
          <select
            id="engagement-window"
            value={creativeForm.window}
            onChange={(event) => setCreativeForm({ ...creativeForm, window: event.target.value })}
          >
            <option value="session">session</option>
            <option value="day">day</option>
            <option value="week">week</option>
          </select>
          <label htmlFor="engagement-scope">Cap scope</label>
          <select
            id="engagement-scope"
            value={creativeForm.scope}
            onChange={(event) => setCreativeForm({ ...creativeForm, scope: event.target.value })}
          >
            <option value="session">session</option>
            <option value="visitor">visitor (persistent; needs analytics consent)</option>
          </select>
          <label htmlFor="engagement-cooldown">Cooldown minutes</label>
          <input
            id="engagement-cooldown"
            type="number"
            value={creativeForm.cooldownMinutes}
            onChange={(event) =>
              setCreativeForm({ ...creativeForm, cooldownMinutes: event.target.value })
            }
          />
          <label htmlFor="engagement-dismiss">Dismiss minutes</label>
          <input
            id="engagement-dismiss"
            type="number"
            value={creativeForm.dismissMinutes}
            onChange={(event) =>
              setCreativeForm({ ...creativeForm, dismissMinutes: event.target.value })
            }
          />
          <label htmlFor="engagement-action-type">Action</label>
          <select
            id="engagement-action-type"
            value={creativeForm.actionType}
            onChange={(event) =>
              setCreativeForm({ ...creativeForm, actionType: event.target.value })
            }
          >
            {["dismiss", "form", "booking", "link", "phone", "offer"].map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
          {creativeForm.actionType === "form" ? (
            <label htmlFor="engagement-action-form">
              Form key
              <input
                id="engagement-action-form"
                value={creativeForm.formKey}
                onChange={(event) =>
                  setCreativeForm({ ...creativeForm, formKey: event.target.value })
                }
              />
            </label>
          ) : null}
          {creativeForm.actionType === "link" ? (
            <label htmlFor="engagement-action-slug">
              Tracking link slug
              <input
                id="engagement-action-slug"
                value={creativeForm.slug}
                onChange={(event) => setCreativeForm({ ...creativeForm, slug: event.target.value })}
              />
            </label>
          ) : null}
          {creativeForm.actionType === "phone" ? (
            <label htmlFor="engagement-action-phone">
              Phone number
              <input
                id="engagement-action-phone"
                value={creativeForm.phone}
                onChange={(event) =>
                  setCreativeForm({ ...creativeForm, phone: event.target.value })
                }
              />
            </label>
          ) : null}
          {creativeForm.actionType === "booking" ? (
            <>
              <label htmlFor="engagement-action-location">
                Location ID (optional)
                <input
                  id="engagement-action-location"
                  value={creativeForm.locationId}
                  onChange={(event) =>
                    setCreativeForm({ ...creativeForm, locationId: event.target.value })
                  }
                />
              </label>
              <label htmlFor="engagement-action-service">
                Service ID (optional)
                <input
                  id="engagement-action-service"
                  value={creativeForm.serviceId}
                  onChange={(event) =>
                    setCreativeForm({ ...creativeForm, serviceId: event.target.value })
                  }
                />
              </label>
            </>
          ) : null}
          <button type="submit" disabled={busy}>
            Create draft creative
          </button>
        </form>
      </section>

      <section>
        <h2>Preview context</h2>
        <label htmlFor="engagement-preview-page">Page key</label>
        <input
          id="engagement-preview-page"
          value={previewContext.pageKey}
          onChange={(event) =>
            setPreviewContext({ ...previewContext, pageKey: event.target.value })
          }
        />
        <label htmlFor="engagement-preview-path">Path</label>
        <input
          id="engagement-preview-path"
          value={previewContext.path}
          onChange={(event) => setPreviewContext({ ...previewContext, path: event.target.value })}
        />
        <label htmlFor="engagement-preview-device">Device</label>
        <select
          id="engagement-preview-device"
          value={previewContext.device}
          onChange={(event) => setPreviewContext({ ...previewContext, device: event.target.value })}
        >
          <option value="mobile">mobile</option>
          <option value="tablet">tablet</option>
          <option value="desktop">desktop</option>
        </select>
        <label htmlFor="engagement-preview-referrer">Referrer (optional)</label>
        <input
          id="engagement-preview-referrer"
          value={previewContext.referrer}
          onChange={(event) =>
            setPreviewContext({ ...previewContext, referrer: event.target.value })
          }
        />
        <label>
          <input
            type="checkbox"
            checked={previewContext.consent}
            onChange={(event) =>
              setPreviewContext({ ...previewContext, consent: event.target.checked })
            }
          />
          Simulate analytics consent granted
        </label>
        {preview ? (
          <div>
            <h3>
              Preview: {preview.preview.kind} · {preview.preview.name} ·{" "}
              {preview.preview.wouldShow ? "would show" : "would not show"}
            </h3>
            <div
              {...(preview.preview.kind === "modal" || preview.preview.kind === "fullscreen"
                ? {
                    role: "dialog",
                    "aria-modal": true,
                    "aria-label": `Preview ${preview.preview.name}`,
                  }
                : {
                    role: "region",
                    "aria-label": `Preview ${preview.preview.name}`,
                  })}
            >
              <h4>{preview.preview.content.title}</h4>
              <p>{preview.preview.content.body}</p>
              {preview.preview.actionUrl ? (
                <p>
                  Action link: {preview.preview.content.ctaLabel ?? "Open"} →{" "}
                  {preview.preview.actionUrl}
                </p>
              ) : (
                <p>{preview.preview.content.ctaLabel ?? "Dismiss"}</p>
              )}
            </div>
            {preview.preview.reasons.length > 0 ? (
              <p>Reasons: {preview.preview.reasons.join(", ")}</p>
            ) : (
              <p>No blocking reasons for this preview context.</p>
            )}
            <p>Preview records no impression.</p>
          </div>
        ) : (
          <p>Select Preview on a creative to inspect its content and blocking reasons.</p>
        )}
      </section>
    </main>
  );
}
