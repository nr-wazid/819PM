"use client";

import type { CmsField } from "@sbp/contracts";
import { type FormEvent, useCallback, useEffect, useState } from "react";

interface CmsSchema {
  id: string;
  collectionKey: string;
  number: number;
  fields: CmsField[];
}

interface CmsCollection {
  key: string;
  activeSchema: CmsSchema | null;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

interface CmsMigration {
  id: string;
  fromSchemaId: string;
  state: "planned" | "promoted" | "failed";
  promotedSchemaId: string | null;
  report: {
    canPromote: boolean;
    toSchemaNumber: number;
    summary: {
      fieldsTypeChanged: number;
      latestRevisions: number;
      convertedRevisions: number;
      failedRevisions: number;
    };
    failures: Array<{
      entryId: string;
      revisionId: string;
      locale: string;
      fieldKey: string;
      message: string;
    }>;
  };
}

interface ImportReport {
  format: "csv" | "json";
  dryRun: boolean;
  totalRows: number;
  acceptedRows: number;
  rejectedRows: number;
  rows: Array<{
    row: number;
    action: "created" | "accepted" | "rejected";
    entryId: string | null;
    locale: string | null;
    issues: Array<{ fieldKey: string; message: string }>;
  }>;
}

interface CmsBinding {
  id: string;
  collectionKey: string;
  fieldId: string;
  consumer: string;
  createdAt: number;
}

interface CmsEntrySummary {
  entryId: string;
  revisionId: string;
  schemaId: string;
  locale: string;
  status: string;
  fields: Record<string, unknown>;
  createdAt: number;
}

interface CmsEntryRevision {
  id: string;
  entryId: string;
  schemaId: string;
  locale: string;
  data: Record<string, unknown>;
  fields: Record<string, unknown>;
  status: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
}

interface CmsEntryDetail {
  entry: { id: string; collectionKey: string; headRevisionId: string | null };
  headRevision: CmsEntryRevision | null;
  revisions: CmsEntryRevision[];
}

async function responseError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // use fallback
  }
  return fallback;
}

export default function CmsAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [collections, setCollections] = useState<CmsCollection[]>([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [bindings, setBindings] = useState<CmsBinding[]>([]);
  const [entries, setEntries] = useState<CmsEntrySummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [locale, setLocale] = useState("en");
  const [schemaJson, setSchemaJson] = useState("[]");
  const [entryValues, setEntryValues] = useState<Record<string, string | boolean>>({});
  const [openedEntry, setOpenedEntry] = useState<CmsEntryDetail | null>(null);
  const [newCollection, setNewCollection] = useState({
    key: "treatments",
    preset: "",
    fieldsJson:
      '[\n  {"key":"title","label":"Title","type":"text","required":true,"unique":false},\n  {"key":"slug","label":"Slug","type":"text","required":true,"unique":true},\n  {"key":"price","label":"Price","type":"number","required":true,"unique":false}\n]',
  });
  const [newBinding, setNewBinding] = useState({ fieldId: "", consumer: "" });
  const [migrations, setMigrations] = useState<CmsMigration[]>([]);
  const [importFormat, setImportFormat] = useState<"csv" | "json">("json");
  const [importData, setImportData] = useState("");
  const [importLocale, setImportLocale] = useState("");
  const [importDryRun, setImportDryRun] = useState(true);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const selected = collections.find((collection) => collection.key === selectedKey) ?? null;

  const resetEntryFields = useCallback((collection: CmsCollection | null) => {
    const values: Record<string, string | boolean> = {};
    for (const field of collection?.activeSchema?.fields ?? []) {
      values[field.key] = field.type === "boolean" ? false : "";
    }
    setEntryValues(values);
    setSchemaJson(JSON.stringify(collection?.activeSchema?.fields ?? [], null, 2));
  }, []);

  const loadCollections = useCallback(async (preferredKey?: string) => {
    const response = await fetch("/api/v1/collections", { credentials: "same-origin" });
    if (!response.ok) {
      setError(await responseError(response, "Collections could not be loaded."));
      return;
    }
    const data = (await response.json()) as { collections: CmsCollection[] };
    setCollections(data.collections);
    setSelectedKey((current) => {
      const target =
        preferredKey && data.collections.some((item) => item.key === preferredKey)
          ? preferredKey
          : current && data.collections.some((item) => item.key === current)
            ? current
            : (data.collections[0]?.key ?? "");
      return target;
    });
  }, []);

  const loadEntries = useCallback(
    async (key: string, filterText: string, localeTag: string, cursorValue: string | null) => {
      if (!key) {
        setEntries([]);
        setNextCursor(null);
        return;
      }
      const query = new URLSearchParams();
      if (filterText.trim()) query.set("filter", filterText.trim());
      if (localeTag.trim()) query.set("locale", localeTag.trim());
      if (cursorValue) query.set("cursor", cursorValue);
      const response = await fetch(
        `/api/v1/collections/${encodeURIComponent(key)}/entries?${query.toString()}`,
        { credentials: "same-origin" },
      );
      if (!response.ok) {
        setError(await responseError(response, "Entries could not be loaded."));
        return;
      }
      const data = (await response.json()) as {
        entries: CmsEntrySummary[];
        nextCursor: string | null;
      };
      setEntries(data.entries);
      setNextCursor(data.nextCursor);
    },
    [],
  );

  const loadBindings = useCallback(async (key: string) => {
    if (!key) {
      setBindings([]);
      return;
    }
    const response = await fetch(`/api/v1/collections/${encodeURIComponent(key)}/bindings`, {
      credentials: "same-origin",
    });
    if (!response.ok) {
      setBindings([]);
      return;
    }
    const data = (await response.json()) as { bindings: CmsBinding[] };
    setBindings(data.bindings);
  }, []);

  const loadMigrations = useCallback(async (key: string) => {
    if (!key) {
      setMigrations([]);
      return;
    }
    const response = await fetch(
      `/api/v1/collections/${encodeURIComponent(key)}/schema/migrations`,
      { credentials: "same-origin" },
    );
    if (!response.ok) {
      setMigrations([]);
      return;
    }
    const data = (await response.json()) as { migrations: CmsMigration[] };
    setMigrations(data.migrations);
  }, []);

  useEffect(() => {
    async function load() {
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
        await loadCollections();
      } catch {
        setError("CMS data could not be loaded. Check the connection and reload.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, [loadCollections]);

  useEffect(() => {
    const collection = collections.find((item) => item.key === selectedKey) ?? null;
    resetEntryFields(collection);
    void loadBindings(selectedKey);
    void loadMigrations(selectedKey);
    setOpenedEntry(null);
    setCursor(null);
  }, [selectedKey, collections, resetEntryFields, loadBindings, loadMigrations]);

  useEffect(() => {
    if (!selectedKey) {
      setEntries([]);
      setNextCursor(null);
      return;
    }
    void loadEntries(selectedKey, "", "en", null);
  }, [selectedKey, loadEntries]);

  async function createCollection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    let body: Record<string, unknown>;
    if (newCollection.preset) {
      body = { key: newCollection.key.trim(), preset: newCollection.preset };
    } else {
      try {
        const fields = JSON.parse(newCollection.fieldsJson);
        if (!Array.isArray(fields)) throw new Error("fields must be an array");
        body = { key: newCollection.key.trim(), fields };
      } catch {
        setError("Fields must be a JSON array of field definitions.");
        setBusy(false);
        return;
      }
    }
    try {
      const response = await fetch("/api/v1/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        setError(await responseError(response, "Collection could not be created."));
        return;
      }
      const created = (await response.json()) as { collection: CmsCollection };
      setMessage(
        `Collection ${created.collection.key} created with schema v${created.collection.activeSchema?.number ?? 1}.`,
      );
      await loadCollections(created.collection.key);
    } catch {
      setError("Collection could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function updateSchema(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selectedKey) return;
    setBusy(true);
    setError("");
    setMessage("");
    let fields: unknown;
    try {
      fields = JSON.parse(schemaJson);
      if (!Array.isArray(fields)) throw new Error("not array");
    } catch {
      setError("Schema fields must be valid JSON array text.");
      setBusy(false);
      return;
    }
    try {
      const response = await fetch(
        `/api/v1/collections/${encodeURIComponent(selectedKey)}/schema`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ fields }),
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Schema could not be updated."));
        return;
      }
      const data = (await response.json()) as {
        schema: CmsSchema;
        changed: boolean;
      };
      setMessage(
        data.changed
          ? `Schema v${data.schema.number} saved; field IDs are stable across renames.`
          : "Schema unchanged.",
      );
      await loadCollections(selectedKey);
      resetEntryFields(
        collections.find((collection) => collection.key === selectedKey)
          ? {
              ...(collections.find(
                (collection) => collection.key === selectedKey,
              ) as CmsCollection),
              activeSchema: data.schema,
            }
          : null,
      );
      await loadEntries(selectedKey, filter, locale, null);
    } catch {
      setError("Schema could not be updated. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function createBinding(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selectedKey) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/collections/${encodeURIComponent(selectedKey)}/bindings`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(newBinding),
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Binding could not be created."));
        return;
      }
      setMessage("Field binding saved.");
      setNewBinding({ fieldId: "", consumer: "" });
      await loadBindings(selectedKey);
    } catch {
      setError("Binding could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function createEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selected || !selected.activeSchema) return;
    setBusy(true);
    setError("");
    setMessage("");
    const values: Record<string, unknown> = {};
    for (const field of selected.activeSchema.fields) {
      const raw = entryValues[field.key];
      if (field.type === "computed") continue;
      if (field.type === "boolean") {
        values[field.key] = Boolean(raw);
      } else if (field.type === "number") {
        if (typeof raw === "string" && raw.trim().length > 0) values[field.key] = Number(raw);
      } else if (field.type === "repeater") {
        if (typeof raw === "string" && raw.trim().length > 0) {
          try {
            values[field.key] = JSON.parse(raw);
          } catch {
            setError(`Field ${field.label} must be a valid JSON array for repeater items.`);
            setBusy(false);
            return;
          }
        }
      } else if (field.type === "relation" && field.multiple) {
        if (typeof raw === "string" && raw.trim().length > 0) {
          values[field.key] = raw
            .split(",")
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0);
        }
      } else if (typeof raw === "string" && raw.length > 0) {
        values[field.key] = field.type === "media" ? raw.trim() : raw;
      }
    }
    try {
      const response = await fetch(
        `/api/v1/collections/${encodeURIComponent(selected.key)}/entries`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            schemaId: selected.activeSchema.id,
            locale,
            values,
          }),
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Entry draft could not be saved."));
        return;
      }
      const created = (await response.json()) as { entryId: string; revisionId: string };
      setMessage(`Draft saved for entry ${created.entryId}.`);
      await openEntry(created.entryId);
      await loadEntries(selected.key, filter, locale, null);
    } catch {
      setError("Entry draft could not be saved. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function openEntry(entryId: string) {
    if (!selectedKey) return;
    const response = await fetch(
      `/api/v1/collections/${encodeURIComponent(selectedKey)}/entries/${encodeURIComponent(entryId)}`,
      { credentials: "same-origin" },
    );
    if (!response.ok) {
      setError(await responseError(response, "Entry could not be reopened."));
      return;
    }
    setOpenedEntry((await response.json()) as CmsEntryDetail);
  }

  async function dryRunMigration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selectedKey) return;
    setBusy(true);
    setError("");
    setMessage("");
    let fields: unknown;
    try {
      fields = JSON.parse(schemaJson);
      if (!Array.isArray(fields)) throw new Error("not array");
    } catch {
      setError("Migration fields must be valid JSON array text (edit the schema JSON above).");
      setBusy(false);
      return;
    }
    try {
      const response = await fetch(
        `/api/v1/collections/${encodeURIComponent(selectedKey)}/schema/migrations/dry-run`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ fields }),
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Migration dry run failed."));
        return;
      }
      const data = (await response.json()) as { migration: CmsMigration };
      setMessage(
        data.migration.report.canPromote
          ? `Migration dry run passed for v${data.migration.report.toSchemaNumber} (${data.migration.report.summary.convertedRevisions} revision(s) convertible).`
          : `Migration dry run found ${data.migration.report.failures.length} failure(s); the old schema remains active and readable.`,
      );
      await loadMigrations(selectedKey);
    } catch {
      setError("Migration dry run failed.");
    } finally {
      setBusy(false);
    }
  }

  async function promoteMigration(migrationId: string) {
    if (busy || !selectedKey) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/collections/${encodeURIComponent(selectedKey)}/schema/migrations/${encodeURIComponent(migrationId)}/promote`,
        { method: "POST", credentials: "same-origin" },
      );
      if (!response.ok) {
        setError(await responseError(response, "Migration could not be promoted."));
        await loadMigrations(selectedKey);
        return;
      }
      const data = (await response.json()) as { schema: CmsSchema };
      setMessage(`Migration promoted to schema v${data.schema.number}.`);
      await loadCollections(selectedKey);
      await loadEntries(selectedKey, filter, locale, null);
      await loadMigrations(selectedKey);
    } catch {
      setError("Migration could not be promoted.");
    } finally {
      setBusy(false);
    }
  }

  async function runImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selectedKey) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/collections/${encodeURIComponent(selectedKey)}/entries/import`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            format: importFormat,
            data: importData,
            ...(importLocale.trim().length > 0 ? { locale: importLocale.trim() } : {}),
            dryRun: importDryRun,
          }),
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Import failed."));
        return;
      }
      const data = (await response.json()) as { report: ImportReport };
      setImportReport(data.report);
      setMessage(
        data.report.dryRun
          ? `Import preview accepted ${data.report.acceptedRows}/${data.report.totalRows} rows.`
          : `Imported ${data.report.acceptedRows}/${data.report.totalRows} rows; ${data.report.rejectedRows} rejected individually.`,
      );
      if (!data.report.dryRun) {
        await loadEntries(selectedKey, filter, locale, null);
      }
    } catch {
      setError("Import failed. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function applyFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedKey) return;
    setError("");
    setCursor(null);
    await loadEntries(selectedKey, filter, locale, null);
  }

  if (loading) {
    return (
      <>
        <h1>CMS collections</h1>
        <p role="status">
          Loading CMS collections, entries, CSV/JSON transfers and schema migrations…
        </p>
      </>
    );
  }

  return (
    <>
      <h1>CMS collections</h1>
      <p>
        Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a>
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}

      <section aria-labelledby="collections-heading">
        <h2 id="collections-heading">Collections</h2>
        <ul className="session-list">
          {collections.map((collection) => (
            <li key={collection.key}>
              <strong>{collection.key}</strong> · schema v{collection.activeSchema?.number ?? 0} ·{" "}
              {collection.activeSchema?.fields.length ?? 0} fields
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setFilter("");
                  setLocale("en");
                  setCursor(null);
                  setSelectedKey(collection.key);
                }}
              >
                Open collection
              </button>
            </li>
          ))}
        </ul>
        <h3>Create a collection (Blog preset or custom fields, no database migration)</h3>
        <form onSubmit={createCollection} aria-busy={busy}>
          <div>
            <label htmlFor="cms-collection-key">Collection key</label>
            <input
              id="cms-collection-key"
              type="text"
              value={newCollection.key}
              onChange={(event) =>
                setNewCollection((current) => ({ ...current, key: event.target.value }))
              }
              required
            />
          </div>
          <div>
            <label htmlFor="cms-preset">Preset (optional)</label>
            <select
              id="cms-preset"
              value={newCollection.preset}
              onChange={(event) =>
                setNewCollection((current) => ({ ...current, preset: event.target.value }))
              }
            >
              <option value="">Custom fields JSON</option>
              <option value="blog">Blog preset</option>
            </select>
          </div>
          {newCollection.preset ? null : (
            <div>
              <label htmlFor="cms-fields-json">Fields JSON</label>
              <textarea
                id="cms-fields-json"
                rows={6}
                value={newCollection.fieldsJson}
                onChange={(event) =>
                  setNewCollection((current) => ({ ...current, fieldsJson: event.target.value }))
                }
              />
            </div>
          )}
          <button type="submit" disabled={busy}>
            Create collection
          </button>
        </form>
      </section>

      {selected ? (
        <section aria-labelledby="schema-heading">
          <h2 id="schema-heading">Schema for {selected.key}</h2>
          {selected.activeSchema ? (
            <p>
              Active schema {selected.activeSchema.id} (v{selected.activeSchema.number})
            </p>
          ) : null}
          <form onSubmit={updateSchema} aria-busy={busy}>
            <div>
              <label htmlFor="cms-schema-json">
                Fields JSON (keep field IDs when renaming; remove fields to test affected consumers)
              </label>
              <textarea
                id="cms-schema-json"
                rows={10}
                value={schemaJson}
                onChange={(event) => setSchemaJson(event.target.value)}
              />
            </div>
            <button type="submit" disabled={busy}>
              Save schema version
            </button>
          </form>

          <h3>Field bindings</h3>
          <ul>
            {bindings.map((binding) => (
              <li key={binding.id}>
                field {binding.fieldId} → consumer {binding.consumer}
              </li>
            ))}
          </ul>
          <form onSubmit={createBinding} aria-busy={busy}>
            <div>
              <label htmlFor="cms-binding-field">Field</label>
              <select
                id="cms-binding-field"
                value={newBinding.fieldId}
                onChange={(event) =>
                  setNewBinding((current) => ({ ...current, fieldId: event.target.value }))
                }
                required
              >
                <option value="">Select field</option>
                {(selected.activeSchema?.fields ?? []).map((field) => (
                  <option key={field.id} value={field.id}>
                    {field.key} ({field.id})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="cms-binding-consumer">Consumer</label>
              <input
                id="cms-binding-consumer"
                type="text"
                value={newBinding.consumer}
                onChange={(event) =>
                  setNewBinding((current) => ({ ...current, consumer: event.target.value }))
                }
                required
              />
            </div>
            <button type="submit" disabled={busy}>
              Bind consumer
            </button>
          </form>
        </section>
      ) : null}

      {selected?.activeSchema ? (
        <section aria-labelledby="entries-heading">
          <h2 id="entries-heading">Entries in {selected.key}</h2>
          <form onSubmit={applyFilter} aria-busy={busy}>
            <div>
              <label htmlFor="cms-filter">Filter (field:op:value)</label>
              <input
                id="cms-filter"
                type="text"
                placeholder="price:gte:100"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="cms-locale">Locale</label>
              <input
                id="cms-locale"
                type="text"
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
              />
            </div>
            <button type="submit" disabled={busy}>
              Filter entries
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={!nextCursor || busy}
              onClick={() => {
                if (!nextCursor) return;
                setCursor(nextCursor);
                void loadEntries(selected.key, filter, locale, nextCursor);
              }}
            >
              Next page
            </button>{" "}
            <button
              type="button"
              className="secondary"
              disabled={cursor === null}
              onClick={() => {
                setCursor(null);
                void loadEntries(selected.key, filter, locale, null);
              }}
            >
              First page
            </button>
          </form>
          {entries.length === 0 ? <p>No entries match.</p> : null}
          <ul className="session-list">
            {entries.map((entry) => (
              <li key={entry.entryId}>
                <strong>{entry.entryId}</strong> · {entry.status} · {entry.locale}
                <div>{JSON.stringify(entry.fields)}</div>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => void openEntry(entry.entryId)}
                >
                  Reopen draft
                </button>
              </li>
            ))}
          </ul>

          <h3>Create draft entry</h3>
          <form onSubmit={createEntry} aria-busy={busy}>
            {selected.activeSchema.fields.map((field) => (
              <div key={field.id}>
                <label htmlFor={`entry-${field.key}`}>
                  {field.label}
                  {field.required ? " *" : ""}
                  {field.unique ? " (unique)" : ""}
                </label>
                {field.type === "computed" ? (
                  <p>Computed values are derived on read from the formula.</p>
                ) : field.type === "boolean" ? (
                  <input
                    id={`entry-${field.key}`}
                    type="checkbox"
                    checked={Boolean(entryValues[field.key])}
                    onChange={(event) =>
                      setEntryValues((current) => ({
                        ...current,
                        [field.key]: event.target.checked,
                      }))
                    }
                  />
                ) : field.type === "select" ? (
                  <select
                    id={`entry-${field.key}`}
                    value={String(entryValues[field.key] ?? "")}
                    onChange={(event) =>
                      setEntryValues((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                  >
                    <option value="">Select</option>
                    {(field.options ?? []).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : field.type === "repeater" ? (
                  <textarea
                    id={`entry-${field.key}`}
                    rows={3}
                    placeholder='[{"name":"Example","price":10}]'
                    value={String(entryValues[field.key] ?? "")}
                    onChange={(event) =>
                      setEntryValues((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                  />
                ) : field.type === "rich_text" ? (
                  <textarea
                    id={`entry-${field.key}`}
                    rows={3}
                    value={String(entryValues[field.key] ?? "")}
                    onChange={(event) =>
                      setEntryValues((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                  />
                ) : (
                  <input
                    id={`entry-${field.key}`}
                    type={field.type === "number" ? "number" : "text"}
                    placeholder={
                      field.type === "media"
                        ? "Asset version ID"
                        : field.type === "relation"
                          ? field.multiple
                            ? "Entry IDs separated by commas"
                            : "Related entry ID"
                          : undefined
                    }
                    value={String(entryValues[field.key] ?? "")}
                    onChange={(event) =>
                      setEntryValues((current) => ({
                        ...current,
                        [field.key]: event.target.value,
                      }))
                    }
                  />
                )}
                {field.subfields && field.subfields.length > 0 ? (
                  <p>
                    Repeater subfields:{" "}
                    {field.subfields
                      .map((subfield) => `${subfield.key} (${subfield.type})`)
                      .join(", ")}
                  </p>
                ) : null}
              </div>
            ))}
            <button type="submit" disabled={busy}>
              Save draft
            </button>
          </form>

          {openedEntry ? (
            <div aria-live="polite">
              <h3>Opened draft {openedEntry.entry.id}</h3>
              <p>Status: {openedEntry.headRevision?.status ?? "none"}</p>
              <ul>
                {openedEntry.revisions.map((revision) => (
                  <li key={revision.id}>
                    revision {revision.id} ({revision.status}, {revision.locale}):{" "}
                    {JSON.stringify(revision.fields)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <section aria-labelledby="transfer-heading">
            <h2 id="transfer-heading">Import, export and schema migrations</h2>
            <p>
              Export JSON or CSV for the active schema, preview/import rows with per-row rejections,
              and dry-run type changes before promoting a migration. Failed migration dry runs keep
              the old schema active and its entries readable.
            </p>
            <p>
              Export:{" "}
              <a
                href={`/api/v1/collections/${encodeURIComponent(selected.key)}/entries/export?format=json${locale ? `&locale=${encodeURIComponent(locale)}` : ""}`}
              >
                JSON
              </a>{" "}
              ·{" "}
              <a
                href={`/api/v1/collections/${encodeURIComponent(selected.key)}/entries/export?format=csv${locale ? `&locale=${encodeURIComponent(locale)}` : ""}`}
              >
                CSV
              </a>
            </p>
            <form onSubmit={dryRunMigration} aria-busy={busy}>
              <p>
                Dry-run a proposed schema (edit the schema JSON above; existing field IDs preserve
                rename/type-change identity) before promotion.
              </p>
              <button type="submit" disabled={busy}>
                Dry-run schema migration
              </button>
            </form>
            {migrations.length === 0 ? <p>No schema migrations yet.</p> : null}
            <ul>
              {migrations.map((migration) => (
                <li key={migration.id}>
                  <strong>{migration.id}</strong> · {migration.state} · target schema v
                  {migration.report.toSchemaNumber} · converted{" "}
                  {migration.report.summary.convertedRevisions} / failed{" "}
                  {migration.report.summary.failedRevisions}
                  {migration.report.failures.length > 0 ? (
                    <ul>
                      {migration.report.failures.map((failure) => (
                        <li key={`${failure.revisionId}-${failure.fieldKey}`}>
                          {failure.locale} · {failure.fieldKey}: {failure.message}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {migration.state === "planned" ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void promoteMigration(migration.id)}
                      >
                        Promote migration
                      </button>
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
            <form onSubmit={runImport} aria-busy={busy}>
              <h3>Import entries</h3>
              <label>
                Format
                <select
                  value={importFormat}
                  onChange={(event) =>
                    setImportFormat(event.target.value === "csv" ? "csv" : "json")
                  }
                >
                  <option value="json">JSON</option>
                  <option value="csv">CSV</option>
                </select>
              </label>{" "}
              <label>
                Default locale (optional)
                <input
                  value={importLocale}
                  onChange={(event) => setImportLocale(event.target.value)}
                  placeholder="en"
                />
              </label>{" "}
              <label>
                <input
                  type="checkbox"
                  checked={importDryRun}
                  onChange={(event) => setImportDryRun(event.target.checked)}
                />
                Dry-run preview (no entries written)
              </label>
              <label>
                Import data
                <textarea
                  value={importData}
                  onChange={(event) => setImportData(event.target.value)}
                  rows={6}
                />
              </label>
              <button type="submit" disabled={busy || importData.trim().length === 0}>
                Run import
              </button>
            </form>
            {importReport ? (
              <div>
                <h3>
                  Import report ({importReport.format},{" "}
                  {importReport.dryRun ? "dry-run" : "committed"})
                </h3>
                <p>
                  Accepted {importReport.acceptedRows}/{importReport.totalRows} · rejected{" "}
                  {importReport.rejectedRows}
                </p>
                <ul>
                  {importReport.rows.map((row) => (
                    <li key={row.row}>
                      Row {row.row}: {row.action}
                      {row.locale ? ` (${row.locale})` : ""}
                      {row.entryId ? ` · entry ${row.entryId}` : ""}
                      {row.issues.map((issue) => ` · ${issue.fieldKey}: ${issue.message}`).join("")}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
        </section>
      ) : null}
    </>
  );
}
