"use client";

import { useCallback, useEffect, useState } from "react";

interface PresetPage {
  pageKey: string;
  title: string;
  templateKeys: string[];
}

interface PresetTemplate {
  key: string;
  title: string;
  purpose: string;
  industry: string;
  rights: string;
}

interface AdvertisedPath {
  key: string;
  module: string;
  label: string;
  path: string;
  kind: "public" | "admin" | "portal";
}

interface PresetSummary {
  key: string;
  number: number;
  title: string;
  description: string;
  modules: {
    required: string[];
    setupQuestions?: Array<{ key: string; question: string }>;
  };
  vocabulary: Record<string, string | null>;
  templates: PresetTemplate[];
  pages: PresetPage[];
  defaults: {
    booking: { enabled: boolean; hidden: boolean };
    vocabulary: Record<string, string | null>;
    collections?: Array<{ key: string; fields: Array<{ key: string }> }>;
    paths?: string[];
  };
  conflicts: Array<{
    key: string;
    kind: "page" | "template" | "collection";
    label: string;
    modified?: boolean;
    stale?: boolean;
  }>;
  advertisedPaths: AdvertisedPath[];
  missingModules: string[];
  materialized?: boolean;
}

interface ApplyDiff {
  presetKey: string;
  version: number;
  modules: { activated: string[]; alreadyActive: string[] };
  collections: { created: string[]; preserved: string[]; updated?: string[] };
  templates: {
    created: string[];
    preserved: string[];
    replaced: string[];
    skipped: string[];
  };
  pages: Array<{
    pageKey: string;
    designId: string | null;
    status: string;
    revisionIds: string[];
    templateKeys: string[];
  }>;
  conflicts: Array<{
    key: string;
    kind: string;
    resolution: string;
    modified?: boolean;
    stale?: boolean;
    outcome?: string;
  }>;
  booking: { enabled: boolean; hidden: boolean };
  vocabulary: Record<string, string | null>;
  brandPreserved: { revisionId: string | null; logoVersionId: string | null };
  preserved?: {
    appointments: { count: number; unchanged: boolean };
    contacts: { count: number; unchanged: boolean };
    services: { count: number; unchanged: boolean };
    cmsEntries: { count: number; unchanged: boolean };
    business: { present: boolean; unchanged: boolean };
  };
}

function defaultConflictChoice(conflict: {
  modified?: boolean;
  stale?: boolean;
}): "keep" | "replace" | "skip" {
  return conflict.modified === false && conflict.stale === true ? "replace" : "keep";
}

function optionLabel(preset: PresetSummary, kind: string): string {
  const materialized =
    preset.materialized === undefined ? "" : preset.materialized ? " · applied" : " · new";
  return `${preset.title} v${preset.number} (${preset.key}) · ${kind}${materialized}`;
}

export default function PresetsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [presets, setPresets] = useState<PresetSummary[]>([]);
  const [configurations, setConfigurations] = useState<PresetSummary[]>([]);
  const [revisions, setRevisions] = useState<PresetSummary[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [choices, setChoices] = useState<Record<string, "keep" | "replace" | "skip">>({});
  const [runKey, setRunKey] = useState("");
  const [result, setResult] = useState<{ runId: string; diff: ApplyDiff } | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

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
      const response = await fetch("/api/v1/presets", { credentials: "same-origin" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Presets could not be loaded.");
        return;
      }
      const data = (await response.json()) as {
        presets: PresetSummary[];
        configurations: PresetSummary[];
        revisions?: PresetSummary[];
      };
      setPresets(data.presets);
      setConfigurations(data.configurations);
      setRevisions(data.revisions ?? []);
      const first = data.configurations[0] ?? data.presets[0];
      setSelectedId((current) => current || `${first?.key ?? ""}:${first?.number ?? ""}`);
    } catch {
      setError("Presets could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const configurationIds = new Set(configurations.map((entry) => `${entry.key}:${entry.number}`));
  const revisionIds = new Set(revisions.map((entry) => `${entry.key}:${entry.number}`));
  const extraPresets = presets.filter(
    (entry) =>
      !configurationIds.has(`${entry.key}:${entry.number}`) &&
      !revisionIds.has(`${entry.key}:${entry.number}`),
  );
  const allOptions: Array<{
    preset: PresetSummary;
    kind: "configuration" | "revision" | "preset";
  }> = [
    ...configurations.map((preset) => ({ preset, kind: "configuration" as const })),
    ...revisions.map((preset) => ({ preset, kind: "revision" as const })),
    ...extraPresets.map((preset) => ({ preset, kind: "preset" as const })),
  ];
  const selectedEntry =
    allOptions.find(({ preset }) => `${preset.key}:${preset.number}` === selectedId) ??
    allOptions[0] ??
    null;
  const selected = selectedEntry?.preset ?? null;

  async function applyPreset() {
    if (busy || !selected) return;
    setBusy(true);
    setError("");
    setMessage("");
    setResult(null);
    try {
      const conflictChoices: Record<string, "keep" | "replace" | "skip"> = {};
      for (const conflict of selected.conflicts) {
        conflictChoices[conflict.key] = choices[conflict.key] ?? defaultConflictChoice(conflict);
      }
      const body: {
        version: number;
        choices: { conflicts: Record<string, "keep" | "replace" | "skip">; runKey?: string };
      } = {
        version: selected.number,
        choices: { conflicts: conflictChoices },
      };
      if (runKey.trim().length > 0) body.choices.runKey = runKey.trim();
      const response = await fetch(`/api/v1/presets/${encodeURIComponent(selected.key)}/apply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Preset could not be applied.");
        return;
      }
      const data = (await response.json()) as { runId: string; diff: ApplyDiff };
      setResult(data);
      setMessage(
        `Preset ${data.diff.presetKey} v${data.diff.version} applied as run ${data.runId}. Booking is ${
          data.diff.booking.hidden ? "hidden" : "enabled"
        }.`,
      );
      setChoices({});
      await load();
    } catch {
      setError("Preset could not be applied. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Industry presets</h1>
      <p>
        Compare presets by resulting pages, setup questions and enabled features. Show keep, replace
        or skip on individual conflicts. Custom setup can start with a blank editable design. Preset
        application activates allowed module dependencies and creates drafts only; it never sends
        external messages or seeds fictional people. Revised presets apply only missing or
        still-unmodified defaults, record conflicts, and preserve appointments, contacts and edited
        content.
      </p>
      {loading ? (
        <p role="status">Loading presets…</p>
      ) : (
        <>
          <p>
            Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a> ·{" "}
            <a href="/admin/templates">Template library</a> · <a href="/admin/modules">Modules</a>
          </p>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          {message ? <p role="status">{message}</p> : null}

          <section aria-labelledby="preset-list-heading">
            <h2 id="preset-list-heading">Compare presets</h2>
            <label htmlFor="preset-select">Preset or configuration</label>
            <select
              id="preset-select"
              value={selected ? `${selected.key}:${selected.number}` : ""}
              onChange={(event) => {
                setSelectedId(event.target.value);
                setChoices({});
                setResult(null);
              }}
            >
              {allOptions.map(({ preset, kind }) => (
                <option
                  key={`${kind}:${preset.key}:${preset.number}`}
                  value={`${preset.key}:${preset.number}`}
                >
                  {optionLabel(preset, kind)}
                </option>
              ))}
            </select>
          </section>

          {selected && selectedEntry ? (
            <section aria-labelledby="preset-preview-heading">
              <h2 id="preset-preview-heading">
                {selected.title} v{selected.number}
              </h2>
              <p>{selected.description}</p>
              <p>
                Booking: {selected.defaults.booking.hidden ? "initially hidden" : "visible"} ·
                enabled: {selected.defaults.booking.enabled ? "yes" : "no"} · required modules:{" "}
                {selected.modules.required.join(", ")}
              </p>
              <p>
                {selected.missingModules.length === 0
                  ? "All required modules are installed."
                  : `Unavailable requirements before applying: ${selected.missingModules.join(", ")}`}
              </p>
              <h3>Advertised functional paths</h3>
              {selected.advertisedPaths.length === 0 ? (
                <p>No functional module paths are advertised for this configuration.</p>
              ) : (
                <ul>
                  {selected.advertisedPaths.map((entry) => (
                    <li key={entry.key}>
                      {entry.label} · {entry.path} · module {entry.module} · {entry.kind}
                    </li>
                  ))}
                </ul>
              )}
              <p>
                Headline: {selected.vocabulary.headline ?? "none"} · primary action:{" "}
                {selected.vocabulary.primaryAction ?? "none"} · booking action:{" "}
                {selected.vocabulary.bookingAction ?? "omitted"}
              </p>
              <h3>Resulting pages</h3>
              <ul>
                {selected.pages.map((page) => (
                  <li key={page.pageKey}>
                    {page.pageKey} — {page.title}
                    {page.templateKeys.length > 0
                      ? ` · templates: ${page.templateKeys.join(", ")}`
                      : " · blank editable design"}
                  </li>
                ))}
              </ul>
              <h3>Setup questions</h3>
              <ul>
                {(selected.modules.setupQuestions ?? []).map((question) => (
                  <li key={question.key}>
                    {question.question} ({question.key})
                  </li>
                ))}
              </ul>
              <h3>Included section templates</h3>
              {selected.templates.length === 0 ? (
                <p>No section templates — start from the blank editable design.</p>
              ) : (
                <ul>
                  {selected.templates.map((template) => (
                    <li key={template.key}>
                      {template.title} · {template.key} · {template.purpose}/{template.industry} ·{" "}
                      {template.rights}
                    </li>
                  ))}
                </ul>
              )}
              <h3>Conflicts</h3>
              {selected.conflicts.length === 0 ? (
                <p>No conflicting pages, templates or collections.</p>
              ) : (
                <ul>
                  {selected.conflicts.map((conflict) => (
                    <li key={conflict.key}>
                      <label htmlFor={`conflict-${conflict.key}`}>
                        {conflict.kind}: {conflict.label} ({conflict.key}) ·{" "}
                        {conflict.modified === true
                          ? "edited content — keep preserves it"
                          : conflict.stale === true
                            ? "unmodified default — replace applies the revision"
                            : "matches current preset defaults"}
                      </label>
                      <select
                        id={`conflict-${conflict.key}`}
                        value={choices[conflict.key] ?? defaultConflictChoice(conflict)}
                        onChange={(event) =>
                          setChoices((current) => ({
                            ...current,
                            [conflict.key]:
                              event.target.value === "replace"
                                ? "replace"
                                : event.target.value === "skip"
                                  ? "skip"
                                  : "keep",
                          }))
                        }
                      >
                        <option value="keep">keep existing</option>
                        <option value="replace">replace with preset</option>
                        <option value="skip">skip preset item</option>
                      </select>
                    </li>
                  ))}
                </ul>
              )}
              <label htmlFor="preset-run-key">Run key (optional idempotency key)</label>
              <input
                id="preset-run-key"
                type="text"
                value={runKey}
                onChange={(event) => setRunKey(event.target.value)}
              />
              <button
                type="button"
                disabled={busy || selected.missingModules.length > 0}
                onClick={() => void applyPreset()}
              >
                Apply preset
              </button>
              {result ? (
                <div role="status">
                  <h3>Import report</h3>
                  <p>Run: {result.runId}</p>
                  <p>
                    Modules activated: {result.diff.modules.activated.join(", ") || "none"} ·
                    already active: {result.diff.modules.alreadyActive.join(", ") || "none"}
                  </p>
                  <p>
                    Pages:{" "}
                    {result.diff.pages.map((page) => `${page.pageKey}=${page.status}`).join(", ") ||
                      "none"}
                  </p>
                  <p>
                    Templates created: {result.diff.templates.created.join(", ") || "none"} ·
                    preserved: {result.diff.templates.preserved.join(", ") || "none"} · replaced:{" "}
                    {result.diff.templates.replaced.join(", ") || "none"}
                  </p>
                  <p>
                    Collections created: {result.diff.collections.created.join(", ") || "none"} ·
                    preserved: {result.diff.collections.preserved.join(", ") || "none"} · updated:{" "}
                    {(result.diff.collections.updated ?? []).join(", ") || "none"}
                  </p>
                  {result.diff.conflicts.length > 0 ? (
                    <p>
                      Conflicts:{" "}
                      {result.diff.conflicts
                        .map(
                          (conflict) =>
                            `${conflict.key}=${conflict.resolution}/${conflict.outcome ?? "recorded"}${conflict.modified ? " (edited)" : ""}`,
                        )
                        .join(", ")}
                    </p>
                  ) : null}
                  {result.diff.preserved ? (
                    <p>
                      Preserved: appointments {result.diff.preserved.appointments.count} · contacts{" "}
                      {result.diff.preserved.contacts.count} · services{" "}
                      {result.diff.preserved.services.count} · CMS entries{" "}
                      {result.diff.preserved.cmsEntries.count} · business{" "}
                      {result.diff.preserved.business.present ? "present" : "none"}
                    </p>
                  ) : null}
                  <p>
                    Booking hidden: {result.diff.booking.hidden ? "yes" : "no"} · brand preserved:{" "}
                    {result.diff.brandPreserved.revisionId ?? "none"} (logo{" "}
                    {result.diff.brandPreserved.logoVersionId ?? "none"})
                  </p>
                </div>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </>
  );
}
