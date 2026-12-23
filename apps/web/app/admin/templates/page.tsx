"use client";

import { useCallback, useEffect, useState } from "react";

interface TemplateVersion {
  id: string;
  templateId: string;
  number: number;
  rights: string;
  content: { schemaVersion: number; node: Record<string, unknown> };
  requires: Record<string, unknown>;
}

interface TemplateSummary {
  id: string;
  key: string;
  kind: "section";
  title: string;
  purpose: string;
  industry: string;
  revision: number;
  versionCount: number;
  latestVersion: TemplateVersion | null;
}

interface MissingDependency {
  kind: "component" | "schema" | "asset";
  path: string;
  key: string;
}

interface Preview {
  template: TemplateSummary;
  version: TemplateVersion;
  brand: {
    revisionId: string | null;
    resolvedTokens: Record<string, unknown>;
    components: Record<string, unknown> | null;
  };
  missing: MissingDependency[];
  modes: { copy: string; linked: string };
  valid: boolean;
}

interface ApplyResult {
  draftIds: string[];
  report: {
    templateKey: string;
    versionNumber: number;
    mode: string;
    designId: string;
    revisionId: string;
    copiedNodeCount: number;
    nodeIds: string[];
    linkedNodeIds: string[];
    dependencies: { components: number; collections: number; assets: number };
    runId: string;
  };
}

const DEFAULT_CONTENT = JSON.stringify(
  {
    schemaVersion: 1,
    node: {
      id: "tpl-section",
      type: "section",
      props: { title: "Reusable section", note: "Jump to @node:tpl-heading" },
      children: [
        { id: "tpl-heading", type: "heading", props: { title: "Hello", level: 2 }, children: [] },
        {
          id: "tpl-text",
          type: "text",
          props: { text: "Reusable template paragraph" },
          children: [],
        },
      ],
    },
  },
  null,
  2,
);

const DEFAULT_REQUIRES = JSON.stringify(
  { schemaVersion: 1, components: ["section", "heading", "text"] },
  null,
  2,
);

export default function TemplatesAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [purposeFilter, setPurposeFilter] = useState("");
  const [industryFilter, setIndustryFilter] = useState("");
  const [selectedTemplate, setSelectedTemplate] = useState<TemplateSummary | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [applyVersionId, setApplyVersionId] = useState("");
  const [target, setTarget] = useState("");
  const [mode, setMode] = useState<"copy" | "linked">("copy");
  const [idempotencyKey, setIdempotencyKey] = useState("");
  const [applyResult, setApplyResult] = useState<ApplyResult | null>(null);
  const [createForm, setCreateForm] = useState({
    key: "",
    title: "",
    purpose: "general",
    industry: "general",
    rights: "owned",
    contentText: DEFAULT_CONTENT,
    requiresText: DEFAULT_REQUIRES,
  });
  const [versionRights, setVersionRights] = useState("owned");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const loadPreview = useCallback(async (template: TemplateSummary, number?: number) => {
    const versionNumber = number ?? template.latestVersion?.number;
    if (!versionNumber) {
      setPreview(null);
      return;
    }
    const response = await fetch(
      `/api/v1/templates/${encodeURIComponent(template.id)}/versions/${versionNumber}/preview`,
      { credentials: "same-origin" },
    );
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      setError(body?.message ?? "Template preview could not be loaded.");
      return;
    }
    const data = (await response.json()) as Preview;
    setSelectedTemplate(template);
    setPreview(data);
    setApplyVersionId(data.version.id);
    setVersionRights(data.version.rights);
    setApplyResult(null);
  }, []);

  const loadTemplates = useCallback(
    async (preferredId?: string) => {
      const response = await fetch("/api/v1/templates", { credentials: "same-origin" });
      if (!response.ok) {
        if (response.status === 403) {
          setError("You do not have access to browse templates.");
          return;
        }
        setError("Templates could not be loaded.");
        return;
      }
      const data = (await response.json()) as { templates: TemplateSummary[] };
      setTemplates(data.templates);
      const targetTemplate =
        data.templates.find((template) => template.id === preferredId) ?? data.templates[0];
      if (targetTemplate) await loadPreview(targetTemplate);
    },
    [loadPreview],
  );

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
      await loadTemplates();
    } catch {
      setError("Template library could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [loadTemplates]);

  useEffect(() => {
    void load();
  }, [load]);

  async function createTemplate() {
    if (busy) return;
    let content: unknown;
    let requires: unknown;
    try {
      content = JSON.parse(createForm.contentText);
      requires = JSON.parse(createForm.requiresText);
    } catch {
      setError("Template content and requires must be valid JSON.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          key: createForm.key.trim(),
          kind: "section",
          title: createForm.title.trim(),
          purpose: createForm.purpose.trim(),
          industry: createForm.industry.trim(),
          rights: createForm.rights.trim(),
          content,
          requires,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Template could not be created.");
        return;
      }
      const data = (await response.json()) as {
        template: TemplateSummary;
        version: TemplateVersion;
      };
      setMessage(`Created template ${data.template.key} version ${data.version.number}.`);
      await loadTemplates(data.template.id);
    } catch {
      setError("Template could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function createVersion() {
    if (busy || !selectedTemplate || !preview) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const content = preview.version.content;
      const requires = preview.version.requires;
      const response = await fetch(
        `/api/v1/templates/${encodeURIComponent(selectedTemplate.id)}/versions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ rights: versionRights.trim(), content, requires }),
        },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(body?.message ?? "Template version could not be created.");
        return;
      }
      const data = (await response.json()) as { version: TemplateVersion };
      setMessage(`Immutable version ${data.version.number} created for ${selectedTemplate.key}.`);
      await loadTemplates(selectedTemplate.id);
    } catch {
      setError("Template version could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function applyTemplate() {
    if (busy || !applyVersionId) return;
    if (target.trim().length === 0) {
      setError("Enter the target Studio design id.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const body: { target: string; mode: "copy" | "linked"; idempotencyKey?: string } = {
        target: target.trim(),
        mode,
      };
      if (idempotencyKey.trim().length > 0) body.idempotencyKey = idempotencyKey.trim();
      const response = await fetch(
        `/api/v1/templates/${encodeURIComponent(applyVersionId)}/apply`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Template could not be applied.");
        return;
      }
      const data = (await response.json()) as ApplyResult;
      setApplyResult(data);
      setMessage(
        `Applied ${data.report.templateKey} v${data.report.versionNumber} (${data.report.mode}) to design ${data.report.designId} as draft revision ${data.report.revisionId}.`,
      );
    } catch {
      setError("Template could not be applied. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const filteredTemplates = templates.filter(
    (template) =>
      (purposeFilter.trim().length === 0 ||
        template.purpose.toLowerCase().includes(purposeFilter.trim().toLowerCase())) &&
      (industryFilter.trim().length === 0 ||
        template.industry.toLowerCase().includes(industryFilter.trim().toLowerCase())),
  );

  const swatches = preview
    ? Object.entries(preview.brand.resolvedTokens)
        .filter(([, value]) => typeof value === "string" && value.startsWith("#"))
        .slice(0, 8)
    : [];

  return (
    <>
      <h1>Template library</h1>
      <p>
        Browse by purpose and industry, preview with the current brand, list missing capabilities
        and choose copy vs linked behavior. New content opens as a draft with an import report and
        never activates downstream campaigns or workflows.
      </p>
      {loading ? (
        <p role="status">Loading templates…</p>
      ) : (
        <>
          <p>
            Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a> ·{" "}
            <a href="/admin/studio">Studio designs</a>
          </p>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          {message ? <p role="status">{message}</p> : null}

          <section aria-labelledby="browse-heading">
            <h2 id="browse-heading">Browse by purpose and industry</h2>
            <label htmlFor="template-purpose-filter">Purpose filter</label>
            <input
              id="template-purpose-filter"
              type="text"
              value={purposeFilter}
              onChange={(event) => setPurposeFilter(event.target.value)}
            />
            <label htmlFor="template-industry-filter">Industry filter</label>
            <input
              id="template-industry-filter"
              type="text"
              value={industryFilter}
              onChange={(event) => setIndustryFilter(event.target.value)}
            />
            <ul>
              {filteredTemplates.map((template) => (
                <li key={template.id}>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => void loadPreview(template)}
                  >
                    {template.title}
                  </button>{" "}
                  · {template.key} · {template.purpose} · {template.industry} · v
                  {template.latestVersion?.number ?? 0} ({template.versionCount} versions) ·{" "}
                  {template.latestVersion?.rights ?? "no rights"}
                </li>
              ))}
            </ul>
          </section>

          {preview ? (
            <section aria-labelledby="preview-heading">
              <h2 id="preview-heading">Preview with current brand</h2>
              <p>
                {preview.template.title} · version {preview.version.number} · brand revision{" "}
                {preview.brand.revisionId ?? "none published"} ·{" "}
                {preview.valid ? "ready to apply" : "missing dependencies"}
              </p>
              {swatches.length > 0 ? (
                <ul>
                  {swatches.map(([token, value]) => (
                    <li key={token}>
                      {token}:{" "}
                      <span
                        style={{
                          display: "inline-block",
                          width: "1rem",
                          height: "1rem",
                          background: String(value),
                        }}
                      />{" "}
                      {String(value)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No published brand colors available.</p>
              )}
              <p>
                <strong>Copy:</strong> {preview.modes.copy}
              </p>
              <p>
                <strong>Linked:</strong> {preview.modes.linked}
              </p>
              {preview.missing.length > 0 ? (
                <div>
                  <p>Missing capabilities:</p>
                  <ul>
                    {preview.missing.map((missing) => (
                      <li key={`${missing.kind}-${missing.path}-${missing.key}`}>
                        [{missing.kind}] {missing.path} = {missing.key}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p>No missing capabilities for this version.</p>
              )}
              <label htmlFor="template-version-rights">Rights for new immutable version</label>
              <input
                id="template-version-rights"
                type="text"
                value={versionRights}
                onChange={(event) => setVersionRights(event.target.value)}
              />
              <button
                type="button"
                className="secondary"
                disabled={busy || versionRights.trim().length === 0}
                onClick={() => void createVersion()}
              >
                Save current content as new immutable version
              </button>

              <h3>Apply version</h3>
              <label htmlFor="template-apply-target">Target Studio design id</label>
              <input
                id="template-apply-target"
                type="text"
                value={target}
                onChange={(event) => setTarget(event.target.value)}
              />
              <label htmlFor="template-apply-mode">Behavior</label>
              <select
                id="template-apply-mode"
                value={mode}
                onChange={(event) => setMode(event.target.value === "linked" ? "linked" : "copy")}
              >
                <option value="copy">Copy — editable independent section</option>
                <option value="linked">Linked — keeps template version marker</option>
              </select>
              <label htmlFor="template-idempotency">Idempotency key (optional retry key)</label>
              <input
                id="template-idempotency"
                type="text"
                value={idempotencyKey}
                onChange={(event) => setIdempotencyKey(event.target.value)}
              />
              <button
                type="button"
                disabled={busy || preview.missing.length > 0}
                onClick={() => void applyTemplate()}
              >
                Apply template as draft
              </button>
              {applyResult ? (
                <div role="status">
                  <p>
                    Draft ids: {applyResult.draftIds.join(", ")} · run {applyResult.report.runId}
                  </p>
                  <p>
                    Copied nodes: {applyResult.report.copiedNodeCount} · linked nodes:{" "}
                    {applyResult.report.linkedNodeIds.length} · dependencies: components{" "}
                    {applyResult.report.dependencies.components}, collections{" "}
                    {applyResult.report.dependencies.collections}, assets{" "}
                    {applyResult.report.dependencies.assets}
                  </p>
                  <p>Fresh node ids: {applyResult.report.nodeIds.join(", ")}</p>
                </div>
              ) : null}
            </section>
          ) : null}

          <section aria-labelledby="create-heading">
            <h2 id="create-heading">Create section template</h2>
            <label htmlFor="template-key">Key</label>
            <input
              id="template-key"
              type="text"
              value={createForm.key}
              onChange={(event) =>
                setCreateForm((current) => ({ ...current, key: event.target.value }))
              }
            />
            <label htmlFor="template-title">Title</label>
            <input
              id="template-title"
              type="text"
              value={createForm.title}
              onChange={(event) =>
                setCreateForm((current) => ({ ...current, title: event.target.value }))
              }
            />
            <label htmlFor="template-purpose">Purpose</label>
            <input
              id="template-purpose"
              type="text"
              value={createForm.purpose}
              onChange={(event) =>
                setCreateForm((current) => ({ ...current, purpose: event.target.value }))
              }
            />
            <label htmlFor="template-industry">Industry</label>
            <input
              id="template-industry"
              type="text"
              value={createForm.industry}
              onChange={(event) =>
                setCreateForm((current) => ({ ...current, industry: event.target.value }))
              }
            />
            <label htmlFor="template-rights">Rights</label>
            <input
              id="template-rights"
              type="text"
              value={createForm.rights}
              onChange={(event) =>
                setCreateForm((current) => ({ ...current, rights: event.target.value }))
              }
            />
            <label htmlFor="template-content">Content JSON (section node)</label>
            <textarea
              id="template-content"
              rows={10}
              value={createForm.contentText}
              onChange={(event) =>
                setCreateForm((current) => ({ ...current, contentText: event.target.value }))
              }
            />
            <label htmlFor="template-requires">
              Requires JSON (components, collections, assets)
            </label>
            <textarea
              id="template-requires"
              rows={5}
              value={createForm.requiresText}
              onChange={(event) =>
                setCreateForm((current) => ({ ...current, requiresText: event.target.value }))
              }
            />
            <button
              type="button"
              disabled={
                busy || createForm.key.trim().length === 0 || createForm.title.trim().length === 0
              }
              onClick={() => void createTemplate()}
            >
              Create template
            </button>
          </section>
        </>
      )}
    </>
  );
}
