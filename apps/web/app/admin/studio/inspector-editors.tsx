"use client";

import { Plus, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Button } from "@/ui/button";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { NativeSelect } from "@/ui/native-select";
import {
  convertPropertyRowType,
  createPropertyRowId,
  type PropertyRow,
  type PropertyValueType,
  parseJsonObject,
  propertiesFromValue,
  serializeProperties,
} from "@/ui/property-editor-model";

export interface LayoutEditorProps {
  readonly idPrefix: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly hint?: ReactNode;
}

/** Structured editor for Studio layout tokens (direction, columns, gap, visible). */
export function LayoutEditor({ idPrefix, value, onChange, hint }: LayoutEditorProps) {
  const { object, error } = parseJsonObject(value);
  const layout = object ?? {};

  function update(key: string, raw: string) {
    const next: Record<string, unknown> = { ...layout };
    if (raw === "") {
      delete next[key];
    } else if (key === "columns") {
      next.columns = Number(raw);
    } else if (key === "visible") {
      next.visible = raw === "true";
    } else {
      next[key] = raw;
    }
    onChange(JSON.stringify(next, null, 2));
  }

  const direction = typeof layout.direction === "string" ? layout.direction : "";
  const columns = layout.columns === undefined ? "" : String(layout.columns);
  const gap = typeof layout.gap === "string" ? layout.gap : "";
  const visible = layout.visible === undefined ? "" : String(Boolean(layout.visible));

  return (
    <div className="space-y-3">
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Layout controls unavailable</AlertTitle>
          <AlertDescription>{error} Fix the object in Advanced JSON.</AlertDescription>
        </Alert>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Direction" htmlFor={`${idPrefix}-direction`}>
          <NativeSelect
            id={`${idPrefix}-direction`}
            value={direction}
            disabled={Boolean(error)}
            onChange={(event) => update("direction", event.target.value)}
          >
            <option value="">Not set</option>
            <option value="row">row</option>
            <option value="column">column</option>
            {direction && !["row", "column"].includes(direction) ? (
              <option value={direction}>{direction}</option>
            ) : null}
          </NativeSelect>
        </Field>
        <Field label="Columns (1–12)" htmlFor={`${idPrefix}-columns`}>
          <NativeSelect
            id={`${idPrefix}-columns`}
            value={columns}
            disabled={Boolean(error)}
            onChange={(event) => update("columns", event.target.value)}
          >
            <option value="">Not set</option>
            {Array.from({ length: 12 }, (_, index) => index + 1).map((count) => (
              <option key={count} value={String(count)}>
                {count}
              </option>
            ))}
            {columns &&
            !Array.from({ length: 12 }, (_, index) => String(index + 1)).includes(columns) ? (
              <option value={columns}>{columns}</option>
            ) : null}
          </NativeSelect>
        </Field>
        <Field label="Gap" htmlFor={`${idPrefix}-gap`}>
          <NativeSelect
            id={`${idPrefix}-gap`}
            value={gap}
            disabled={Boolean(error)}
            onChange={(event) => update("gap", event.target.value)}
          >
            <option value="">Not set</option>
            <option value="none">none</option>
            <option value="sm">sm</option>
            <option value="md">md</option>
            <option value="lg">lg</option>
            {gap && !["none", "sm", "md", "lg"].includes(gap) ? (
              <option value={gap}>{gap}</option>
            ) : null}
          </NativeSelect>
        </Field>
        <Field label="Visible" htmlFor={`${idPrefix}-visible`}>
          <NativeSelect
            id={`${idPrefix}-visible`}
            value={visible}
            disabled={Boolean(error)}
            onChange={(event) => update("visible", event.target.value)}
          >
            <option value="">Not set</option>
            <option value="true">true</option>
            <option value="false">false</option>
          </NativeSelect>
        </Field>
      </div>
      {hint ? <p className="my-0 text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export interface PropertyEditorProps {
  readonly idPrefix: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly itemLabel?: string;
}

const PROPERTY_TYPE_OPTIONS: ReadonlyArray<readonly [PropertyValueType, string]> = [
  ["string", "Text"],
  ["number", "Number"],
  ["boolean", "Boolean"],
  ["json", "JSON"],
  ["null", "Null"],
];

/** Structured key/value rows for component props with exact JSON value types preserved. */
export function PropertyEditor({
  idPrefix,
  value,
  onChange,
  itemLabel = "property",
}: PropertyEditorProps) {
  const initial = propertiesFromValue(value, idPrefix);
  const [rows, setRows] = useState<PropertyRow[]>(initial.rows);
  const [error, setError] = useState(initial.error);
  const lastEmitted = useRef(value);

  useEffect(() => {
    if (value === lastEmitted.current) return;
    const parsed = propertiesFromValue(value, idPrefix);
    lastEmitted.current = value;
    setRows(parsed.rows);
    setError(parsed.error);
  }, [value, idPrefix]);

  function commit(nextRows: PropertyRow[]) {
    setRows(nextRows);
    setError("");
    const serialized = serializeProperties(nextRows);
    lastEmitted.current = serialized;
    onChange(serialized);
  }

  return (
    <div className="space-y-3">
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Structured {itemLabel} controls unavailable</AlertTitle>
          <AlertDescription>{error} Fix the object in Advanced JSON.</AlertDescription>
        </Alert>
      ) : null}
      {rows.length === 0 ? (
        <p className="my-0 text-sm text-muted-foreground">No {itemLabel}s set.</p>
      ) : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {rows.map((row, index) => (
            <li
              key={row.id}
              className="grid gap-2 rounded-lg border border-border bg-background/40 p-3 sm:grid-cols-[minmax(0,10rem)_7.5rem_minmax(0,1fr)_auto] sm:items-end"
            >
              <div className="grid gap-1.5 text-sm">
                <span className="font-medium">
                  {itemLabel.charAt(0).toUpperCase()}
                  {itemLabel.slice(1)} {index + 1} name
                </span>
                <Input
                  aria-label={`${itemLabel} ${index + 1} name`}
                  value={row.key}
                  onChange={(event) =>
                    commit(
                      rows.map((entry, rowIndex) =>
                        rowIndex === index ? { ...entry, key: event.target.value } : entry,
                      ),
                    )
                  }
                />
              </div>
              <div className="grid gap-1.5 text-sm">
                <span className="font-medium">Type</span>
                <NativeSelect
                  aria-label={`${itemLabel} ${index + 1} type`}
                  value={row.valueType}
                  onChange={(event) => {
                    const nextType = event.target.value as PropertyValueType;
                    commit(
                      rows.map((entry, rowIndex) =>
                        rowIndex === index ? convertPropertyRowType(entry, nextType) : entry,
                      ),
                    );
                  }}
                >
                  {PROPERTY_TYPE_OPTIONS.map(([type, label]) => (
                    <option key={type} value={type}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="grid gap-1.5 text-sm">
                <span className="font-medium">
                  {itemLabel.charAt(0).toUpperCase()}
                  {itemLabel.slice(1)} {index + 1} value
                </span>
                {row.valueType === "boolean" ? (
                  <NativeSelect
                    aria-label={`${itemLabel} ${index + 1} value`}
                    value={row.valueText === "true" ? "true" : "false"}
                    onChange={(event) =>
                      commit(
                        rows.map((entry, rowIndex) =>
                          rowIndex === index ? { ...entry, valueText: event.target.value } : entry,
                        ),
                      )
                    }
                  >
                    <option value="true">true</option>
                    <option value="false">false</option>
                  </NativeSelect>
                ) : row.valueType === "null" ? (
                  <Input
                    aria-label={`${itemLabel} ${index + 1} value`}
                    value="null"
                    disabled
                    readOnly
                  />
                ) : (
                  <Input
                    aria-label={`${itemLabel} ${index + 1} value`}
                    type={row.valueType === "number" ? "number" : "text"}
                    step={row.valueType === "number" ? "any" : undefined}
                    value={row.valueText}
                    placeholder={row.valueType === "json" ? '["a"] or {"a":1}' : undefined}
                    onChange={(event) =>
                      commit(
                        rows.map((entry, rowIndex) =>
                          rowIndex === index ? { ...entry, valueText: event.target.value } : entry,
                        ),
                      )
                    }
                  />
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-9"
                onClick={() => commit(rows.filter((_, rowIndex) => rowIndex !== index))}
              >
                <Trash2 aria-hidden="true" className="size-3.5" />
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="my-0 text-xs text-muted-foreground">
        Text values stay plain strings; choose Number, Boolean, JSON or Null explicitly to change a
        value&apos;s type.
      </p>
      <Button
        type="button"
        variant="outline"
        onClick={() =>
          commit([
            ...rows,
            {
              id: createPropertyRowId(idPrefix),
              key: "",
              valueType: "string",
              valueText: "",
            },
          ])
        }
      >
        <Plus aria-hidden="true" className="size-4" />
        Add {itemLabel}
      </Button>
    </div>
  );
}

interface BindingRow {
  readonly id: string;
  readonly prop: string;
  readonly fieldId: string;
  readonly sourceKey: string;
  readonly subfield: string;
}

function bindingsFromValue(value: string, idPrefix: string): { rows: BindingRow[]; error: string } {
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) {
      return { rows: [], error: "Bindings must be a JSON array." };
    }
    const rows: BindingRow[] = [];
    for (const item of parsed) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) {
        return { rows: [], error: "Every binding must be a JSON object." };
      }
      const record = item as Record<string, unknown>;
      rows.push({
        id: createPropertyRowId(`${idPrefix}-binding`),
        prop: typeof record.prop === "string" ? record.prop : "",
        fieldId: typeof record.fieldId === "string" ? record.fieldId : "",
        sourceKey: typeof record.sourceKey === "string" ? record.sourceKey : "",
        subfield: typeof record.subfield === "string" ? record.subfield : "",
      });
    }
    return { rows, error: "" };
  } catch {
    return { rows: [], error: "Bindings JSON is not valid JSON." };
  }
}

function serializeBindings(rows: readonly BindingRow[]): string {
  return JSON.stringify(
    rows
      .filter((row) => row.prop || row.fieldId || row.sourceKey || row.subfield)
      .map((row) => ({
        prop: row.prop.trim(),
        fieldId: row.fieldId.trim(),
        sourceKey: row.sourceKey.trim(),
        ...(row.subfield.trim().length > 0 ? { subfield: row.subfield.trim() } : {}),
      })),
    null,
    2,
  );
}

export interface BindingsEditorProps {
  readonly idPrefix: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** Structured rows for Studio CMS bindings (prop, fieldId, sourceKey, optional subfield). */
export function BindingsEditor({ idPrefix, value, onChange }: BindingsEditorProps) {
  const initial = bindingsFromValue(value, idPrefix);
  const [rows, setRows] = useState<BindingRow[]>(initial.rows);
  const [error, setError] = useState(initial.error);
  const lastEmitted = useRef(value);

  useEffect(() => {
    if (value === lastEmitted.current) return;
    const parsed = bindingsFromValue(value, idPrefix);
    lastEmitted.current = value;
    setRows(parsed.rows);
    setError(parsed.error);
  }, [value, idPrefix]);

  function commit(nextRows: BindingRow[]) {
    setRows(nextRows);
    setError("");
    const serialized = serializeBindings(nextRows);
    lastEmitted.current = serialized;
    onChange(serialized);
  }

  function update(rowIndex: number, patch: Partial<BindingRow>) {
    commit(rows.map((row, index) => (index === rowIndex ? { ...row, ...patch } : row)));
  }

  return (
    <div className="space-y-3">
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Binding controls unavailable</AlertTitle>
          <AlertDescription>{error} Fix the array in Advanced JSON.</AlertDescription>
        </Alert>
      ) : null}
      {rows.length === 0 ? (
        <p className="my-0 text-sm text-muted-foreground">No bindings set.</p>
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0">
          {rows.map((row, index) => (
            <li key={row.id} className="rounded-lg border border-border bg-background/40 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="my-0 text-xs font-medium text-muted-foreground">
                  Binding {index + 1}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11 sm:min-h-9"
                  onClick={() => commit(rows.filter((_, rowIndex) => rowIndex !== index))}
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                  Remove binding
                </Button>
              </div>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5 text-sm">
                  <span className="font-medium">Prop</span>
                  <Input
                    aria-label={`Binding ${index + 1} prop`}
                    value={row.prop}
                    onChange={(event) => update(index, { prop: event.target.value })}
                  />
                </div>
                <div className="grid gap-1.5 text-sm">
                  <span className="font-medium">Field ID</span>
                  <Input
                    aria-label={`Binding ${index + 1} field ID`}
                    value={row.fieldId}
                    onChange={(event) => update(index, { fieldId: event.target.value })}
                  />
                </div>
                <div className="grid gap-1.5 text-sm">
                  <span className="font-medium">Source key</span>
                  <Input
                    aria-label={`Binding ${index + 1} source key`}
                    value={row.sourceKey}
                    onChange={(event) => update(index, { sourceKey: event.target.value })}
                  />
                </div>
                <div className="grid gap-1.5 text-sm">
                  <span className="font-medium">Subfield (optional)</span>
                  <Input
                    aria-label={`Binding ${index + 1} subfield`}
                    value={row.subfield}
                    onChange={(event) => update(index, { subfield: event.target.value })}
                  />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Button
        type="button"
        variant="outline"
        onClick={() =>
          commit([
            ...rows,
            {
              id: createPropertyRowId(`${idPrefix}-binding`),
              prop: "",
              fieldId: "",
              sourceKey: "",
              subfield: "",
            },
          ])
        }
      >
        <Plus aria-hidden="true" className="size-4" />
        Add binding
      </Button>
    </div>
  );
}
