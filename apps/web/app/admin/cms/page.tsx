"use client";

import type { CmsField } from "@sbp/contracts";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Checkbox } from "@/ui/checkbox";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { LinkButton } from "@/ui/link-button";
import { NativeSelect } from "@/ui/native-select";
import { PageHeader } from "@/ui/page-header";
import { StatusMessage } from "@/ui/status-message";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/ui/table";
import { Textarea } from "@/ui/textarea";
import { FieldsBuilder, RepeaterInput } from "./fields-builder";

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
      <div className="mx-auto max-w-5xl space-y-6">
        <PageHeader
          title="CMS collections"
          description="Structured collections, schema versions, field bindings, draft entries and import/export."
        />
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading CMS collections, entries, CSV/JSON transfers and schema migrations…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="CMS collections"
        description={
          <>
            Signed in as <strong>{email}</strong>. Manage collections, schema versions, field
            bindings, draft entries and CSV/JSON transfers without database migrations.
          </>
        }
        actions={
          <LinkButton href="/account" variant="outline">
            Back to account
          </LinkButton>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>CMS action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <StatusMessage tone="success" title="CMS updated">
          {message}
        </StatusMessage>
      ) : null}

      <section aria-labelledby="collections-heading">
        <Card>
          <CardHeader>
            <CardTitle id="collections-heading">Collections</CardTitle>
            <CardDescription>
              Open a collection to manage its schema, bindings and entries.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {collections.length === 0 ? (
              <p className="my-0 text-sm text-muted-foreground">No collections yet.</p>
            ) : (
              <ul className="m-0 grid list-none gap-2 p-0">
                {collections.map((collection) => (
                  <li
                    key={collection.key}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 p-3 text-sm"
                  >
                    <span>
                      <strong>{collection.key}</strong> · schema v
                      {collection.activeSchema?.number ?? 0} ·{" "}
                      {collection.activeSchema?.fields.length ?? 0} fields
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11 sm:min-h-9"
                      onClick={() => {
                        setFilter("");
                        setLocale("en");
                        setCursor(null);
                        setSelectedKey(collection.key);
                      }}
                    >
                      Open collection
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <div className="space-y-3 border-t border-border pt-5">
              <h3 className="m-0 text-base font-semibold">
                Create a collection (Blog preset or custom fields, no database migration)
              </h3>
              <form className="m-0 grid gap-4" onSubmit={createCollection} aria-busy={busy}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Collection key" htmlFor="cms-collection-key" required>
                    <Input
                      id="cms-collection-key"
                      type="text"
                      value={newCollection.key}
                      onChange={(event) =>
                        setNewCollection((current) => ({ ...current, key: event.target.value }))
                      }
                      required
                    />
                  </Field>
                  <Field label="Preset (optional)" htmlFor="cms-preset">
                    <NativeSelect
                      id="cms-preset"
                      value={newCollection.preset}
                      onChange={(event) =>
                        setNewCollection((current) => ({
                          ...current,
                          preset: event.target.value,
                        }))
                      }
                    >
                      <option value="">Custom fields JSON</option>
                      <option value="blog">Blog preset</option>
                    </NativeSelect>
                  </Field>
                </div>
                {newCollection.preset ? null : (
                  <FieldsBuilder
                    idPrefix="cms-new"
                    json={newCollection.fieldsJson}
                    onChange={(fieldsJson) =>
                      setNewCollection((current) => ({ ...current, fieldsJson }))
                    }
                    advancedTextareaId="cms-fields-json"
                    advancedLabel="Fields JSON"
                    addLabel="Add custom field"
                  />
                )}
                <div>
                  <Button type="submit" disabled={busy}>
                    {busy ? "Creating…" : "Create collection"}
                  </Button>
                </div>
              </form>
            </div>
          </CardContent>
        </Card>
      </section>

      {selected ? (
        <section aria-labelledby="schema-heading">
          <Card>
            <CardHeader>
              <CardTitle id="schema-heading">Schema for {selected.key}</CardTitle>
              <CardDescription>
                {selected.activeSchema
                  ? `Active schema ${selected.activeSchema.id} (v${selected.activeSchema.number})`
                  : "No active schema yet."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <form className="m-0 grid gap-4" onSubmit={updateSchema} aria-busy={busy}>
                <FieldsBuilder
                  idPrefix={`cms-schema-${selected.key}`}
                  json={schemaJson}
                  onChange={setSchemaJson}
                  advancedTextareaId="cms-schema-json"
                  advancedLabel="Fields JSON (keep field IDs when renaming; remove fields to test affected consumers)"
                  addLabel="Add schema field"
                />
                <div>
                  <Button type="submit" disabled={busy}>
                    {busy ? "Saving…" : "Save schema version"}
                  </Button>
                </div>
              </form>

              <div className="space-y-3 border-t border-border pt-5">
                <h3 className="m-0 text-base font-semibold">Field bindings</h3>
                {bindings.length === 0 ? (
                  <p className="my-0 text-sm text-muted-foreground">No field bindings yet.</p>
                ) : (
                  <ul className="m-0 grid list-none gap-1 p-0 text-sm">
                    {bindings.map((binding) => (
                      <li key={binding.id}>
                        field {binding.fieldId} → consumer {binding.consumer}
                      </li>
                    ))}
                  </ul>
                )}
                <form
                  className="m-0 grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
                  onSubmit={createBinding}
                  aria-busy={busy}
                >
                  <Field label="Field" htmlFor="cms-binding-field" required>
                    <NativeSelect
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
                    </NativeSelect>
                  </Field>
                  <Field label="Consumer" htmlFor="cms-binding-consumer" required>
                    <Input
                      id="cms-binding-consumer"
                      type="text"
                      value={newBinding.consumer}
                      onChange={(event) =>
                        setNewBinding((current) => ({
                          ...current,
                          consumer: event.target.value,
                        }))
                      }
                      required
                    />
                  </Field>
                  <Button type="submit" disabled={busy}>
                    Bind consumer
                  </Button>
                </form>
              </div>
            </CardContent>
          </Card>
        </section>
      ) : null}

      {selected?.activeSchema ? (
        <section aria-labelledby="entries-heading">
          <Card>
            <CardHeader>
              <CardTitle id="entries-heading">Entries in {selected.key}</CardTitle>
              <CardDescription>
                Filter saved entries, open a draft revision or create a new draft.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <form
                className="m-0 grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end"
                onSubmit={applyFilter}
                aria-busy={busy}
              >
                <Field
                  label="Filter (field:op:value)"
                  htmlFor="cms-filter"
                  hint="For example price:gte:100"
                >
                  <Input
                    id="cms-filter"
                    type="text"
                    placeholder="price:gte:100"
                    value={filter}
                    onChange={(event) => setFilter(event.target.value)}
                  />
                </Field>
                <Field label="Locale" htmlFor="cms-locale">
                  <Input
                    id="cms-locale"
                    type="text"
                    value={locale}
                    onChange={(event) => setLocale(event.target.value)}
                  />
                </Field>
                <div className="flex flex-wrap gap-2 sm:col-span-3">
                  <Button type="submit" disabled={busy}>
                    Filter entries
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!nextCursor || busy}
                    onClick={() => {
                      if (!nextCursor) return;
                      setCursor(nextCursor);
                      void loadEntries(selected.key, filter, locale, nextCursor);
                    }}
                  >
                    Next page
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={cursor === null}
                    onClick={() => {
                      setCursor(null);
                      void loadEntries(selected.key, filter, locale, null);
                    }}
                  >
                    First page
                  </Button>
                </div>
              </form>

              {entries.length === 0 ? (
                <p className="my-0 text-sm text-muted-foreground">No entries match.</p>
              ) : (
                <Table label="CMS entries">
                  <TableCaption>
                    {entries.length} entries shown{cursor ? " from the current cursor page" : ""}.
                  </TableCaption>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Entry</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Locale</TableHead>
                      <TableHead>Fields</TableHead>
                      <TableHead>
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {entries.map((entry) => (
                      <TableRow key={entry.entryId}>
                        <TableCell className="font-mono text-xs">{entry.entryId}</TableCell>
                        <TableCell>
                          <Badge variant={entry.status === "published" ? "success" : "secondary"}>
                            {entry.status}
                          </Badge>
                        </TableCell>
                        <TableCell>{entry.locale}</TableCell>
                        <TableCell>
                          <code className="block max-w-md break-all text-xs text-muted-foreground">
                            {JSON.stringify(entry.fields)}
                          </code>
                        </TableCell>
                        <TableCell>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-11 sm:min-h-9"
                            onClick={() => void openEntry(entry.entryId)}
                          >
                            Reopen draft
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}

              <div className="space-y-3 border-t border-border pt-5">
                <h3 className="m-0 text-base font-semibold">Create draft entry</h3>
                <form className="m-0 grid gap-4" onSubmit={createEntry} aria-busy={busy}>
                  {selected.activeSchema.fields.map((field) => {
                    const labelText = `${field.label}${field.required ? " *" : ""}${field.unique ? " (unique)" : ""}`;
                    if (field.type === "computed") {
                      return (
                        <div key={field.id} className="space-y-1">
                          <p className="my-0 text-sm font-medium text-foreground">{labelText}</p>
                          <p className="my-0 text-xs text-muted-foreground">
                            Computed values are derived on read from the formula.
                          </p>
                        </div>
                      );
                    }
                    if (field.type === "repeater") {
                      return (
                        <RepeaterInput
                          key={field.id}
                          id={`entry-${field.key}`}
                          label={labelText}
                          subfields={field.subfields ?? []}
                          value={String(entryValues[field.key] ?? "")}
                          onChange={(value) =>
                            setEntryValues((current) => ({ ...current, [field.key]: value }))
                          }
                        />
                      );
                    }
                    if (field.type === "boolean") {
                      return (
                        <Field key={field.id} label={labelText} htmlFor={`entry-${field.key}`}>
                          <Checkbox
                            id={`entry-${field.key}`}
                            checked={Boolean(entryValues[field.key])}
                            onChange={(event) =>
                              setEntryValues((current) => ({
                                ...current,
                                [field.key]: event.target.checked,
                              }))
                            }
                          />
                        </Field>
                      );
                    }
                    if (field.type === "select") {
                      return (
                        <Field key={field.id} label={labelText} htmlFor={`entry-${field.key}`}>
                          <NativeSelect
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
                          </NativeSelect>
                        </Field>
                      );
                    }
                    if (field.type === "rich_text") {
                      return (
                        <Field key={field.id} label={labelText} htmlFor={`entry-${field.key}`}>
                          <Textarea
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
                        </Field>
                      );
                    }
                    return (
                      <Field
                        key={field.id}
                        label={labelText}
                        htmlFor={`entry-${field.key}`}
                        hint={
                          field.subfields && field.subfields.length > 0
                            ? `Repeater subfields: ${field.subfields
                                .map((subfield) => `${subfield.key} (${subfield.type})`)
                                .join(", ")}`
                            : field.type === "media"
                              ? "Asset version ID"
                              : field.type === "relation"
                                ? field.multiple
                                  ? "Entry IDs separated by commas"
                                  : "Related entry ID"
                                : undefined
                        }
                      >
                        <Input
                          id={`entry-${field.key}`}
                          type={field.type === "number" ? "number" : "text"}
                          value={String(entryValues[field.key] ?? "")}
                          onChange={(event) =>
                            setEntryValues((current) => ({
                              ...current,
                              [field.key]: event.target.value,
                            }))
                          }
                        />
                      </Field>
                    );
                  })}
                  <div>
                    <Button type="submit" disabled={busy}>
                      {busy ? "Saving…" : "Save draft"}
                    </Button>
                  </div>
                </form>

                {openedEntry ? (
                  <div
                    aria-live="polite"
                    className="space-y-2 rounded-lg border border-border bg-background/40 p-4"
                  >
                    <h3 className="m-0 text-base font-semibold">
                      Opened draft {openedEntry.entry.id}
                    </h3>
                    <p className="my-0 text-sm">
                      Status: {openedEntry.headRevision?.status ?? "none"}
                    </p>
                    <ul className="m-0 grid list-none gap-2 p-0 text-sm">
                      {openedEntry.revisions.map((revision) => (
                        <li
                          key={revision.id}
                          className="rounded-md border border-border bg-surface p-2 font-mono text-xs"
                        >
                          revision {revision.id} ({revision.status}, {revision.locale}):{" "}
                          {JSON.stringify(revision.fields)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>

              <div className="space-y-4 border-t border-border pt-5">
                <h2 id="transfer-heading" className="m-0 text-lg font-semibold">
                  Import, export and schema migrations
                </h2>
                <p className="my-0 text-sm leading-relaxed text-muted-foreground">
                  Export JSON or CSV for the active schema, preview/import rows with per-row
                  rejections, and dry-run type changes before promoting a migration. Failed
                  migration dry runs keep the old schema active and its entries readable.
                </p>
                <p className="my-0 text-sm">
                  Export:{" "}
                  <Link
                    href={`/api/v1/collections/${encodeURIComponent(selected.key)}/entries/export?format=json${locale ? `&locale=${encodeURIComponent(locale)}` : ""}`}
                    className="inline-flex min-h-11 items-center underline underline-offset-4"
                  >
                    JSON
                  </Link>{" "}
                  ·{" "}
                  <Link
                    href={`/api/v1/collections/${encodeURIComponent(selected.key)}/entries/export?format=csv${locale ? `&locale=${encodeURIComponent(locale)}` : ""}`}
                    className="inline-flex min-h-11 items-center underline underline-offset-4"
                  >
                    CSV
                  </Link>
                </p>
                <form
                  className="m-0 grid gap-3 rounded-lg border border-border bg-background/40 p-4"
                  onSubmit={dryRunMigration}
                  aria-busy={busy}
                >
                  <p className="my-0 text-sm">
                    Dry-run a proposed schema (edit the schema JSON above; existing field IDs
                    preserve rename/type-change identity) before promotion.
                  </p>
                  <div>
                    <Button type="submit" variant="outline" disabled={busy}>
                      Dry-run schema migration
                    </Button>
                  </div>
                </form>
                {migrations.length === 0 ? (
                  <p className="my-0 text-sm text-muted-foreground">No schema migrations yet.</p>
                ) : (
                  <ul className="m-0 grid list-none gap-2 p-0 text-sm">
                    {migrations.map((migration) => (
                      <li
                        key={migration.id}
                        className="rounded-lg border border-border bg-background/40 p-3"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="font-mono">{migration.id}</strong>
                          <Badge
                            variant={
                              migration.state === "promoted"
                                ? "success"
                                : migration.state === "failed"
                                  ? "danger"
                                  : "warning"
                            }
                          >
                            {migration.state}
                          </Badge>
                          <span className="text-muted-foreground">
                            target schema v{migration.report.toSchemaNumber} · converted{" "}
                            {migration.report.summary.convertedRevisions} / failed{" "}
                            {migration.report.summary.failedRevisions}
                          </span>
                        </div>
                        {migration.report.failures.length > 0 ? (
                          <ul className="my-2 grid list-disc gap-1 pl-5 text-xs text-muted-foreground">
                            {migration.report.failures.map((failure) => (
                              <li key={`${failure.revisionId}-${failure.fieldKey}`}>
                                {failure.locale} · {failure.fieldKey}: {failure.message}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {migration.state === "planned" ? (
                          <div className="mt-2">
                            <Button
                              type="button"
                              size="sm"
                              className="min-h-11 sm:min-h-9"
                              disabled={busy}
                              onClick={() => void promoteMigration(migration.id)}
                            >
                              Promote migration
                            </Button>
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}

                <form
                  className="m-0 grid gap-4 rounded-lg border border-border bg-background/40 p-4"
                  onSubmit={runImport}
                  aria-busy={busy}
                >
                  <h3 className="m-0 text-base font-semibold">Import entries</h3>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Format" htmlFor="cms-import-format">
                      <NativeSelect
                        id="cms-import-format"
                        value={importFormat}
                        onChange={(event) =>
                          setImportFormat(event.target.value === "csv" ? "csv" : "json")
                        }
                      >
                        <option value="json">JSON</option>
                        <option value="csv">CSV</option>
                      </NativeSelect>
                    </Field>
                    <Field label="Default locale (optional)" htmlFor="cms-import-locale">
                      <Input
                        id="cms-import-locale"
                        value={importLocale}
                        onChange={(event) => setImportLocale(event.target.value)}
                        placeholder="en"
                      />
                    </Field>
                  </div>
                  <label
                    htmlFor="cms-import-dry-run"
                    className="flex min-h-11 items-center gap-2 text-sm font-medium"
                  >
                    <Checkbox
                      id="cms-import-dry-run"
                      checked={importDryRun}
                      onChange={(event) => setImportDryRun(event.target.checked)}
                    />
                    Dry-run preview (no entries written)
                  </label>
                  <Field
                    label="Import data"
                    htmlFor="cms-import-data"
                    hint="Paste JSON or CSV rows matching the active schema."
                  >
                    <Textarea
                      id="cms-import-data"
                      value={importData}
                      onChange={(event) => setImportData(event.target.value)}
                      rows={6}
                      className="font-mono text-xs"
                    />
                  </Field>
                  <div>
                    <Button type="submit" disabled={busy || importData.trim().length === 0}>
                      {busy ? "Importing…" : "Run import"}
                    </Button>
                  </div>
                </form>
                {importReport ? (
                  <div className="rounded-lg border border-border bg-background/40 p-4">
                    <h3 className="m-0 text-base font-semibold">
                      Import report ({importReport.format},{" "}
                      {importReport.dryRun ? "dry-run" : "committed"})
                    </h3>
                    <p className="my-1 text-sm">
                      Accepted {importReport.acceptedRows}/{importReport.totalRows} · rejected{" "}
                      {importReport.rejectedRows}
                    </p>
                    <ul className="m-0 grid list-disc gap-1 pl-5 text-sm">
                      {importReport.rows.map((row) => (
                        <li key={row.row}>
                          Row {row.row}: {row.action}
                          {row.locale ? ` (${row.locale})` : ""}
                          {row.entryId ? ` · entry ${row.entryId}` : ""}
                          {row.issues
                            .map((issue) => ` · ${issue.fieldKey}: ${issue.message}`)
                            .join("")}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>
        </section>
      ) : null}
    </div>
  );
}
