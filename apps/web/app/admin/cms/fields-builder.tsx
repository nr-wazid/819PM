"use client";

import type { CmsSubfield } from "@sbp/contracts";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AdvancedJson } from "@/ui/advanced-json";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { formatCommaSeparatedOptions, parseCommaSeparatedOptions } from "@/ui/cms-field-options";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { NativeSelect } from "@/ui/native-select";
import { Textarea } from "@/ui/textarea";

const FIELD_TYPES = [
  "text",
  "rich_text",
  "number",
  "boolean",
  "select",
  "media",
  "repeater",
  "relation",
  "computed",
] as const;

interface FieldDraft {
  readonly [key: string]: unknown;
  id?: string;
  key: string;
  label?: string;
  type: string;
  required?: boolean;
  unique?: boolean;
  options?: string[];
  subfields?: CmsSubfield[];
  targetCollection?: string;
  multiple?: boolean;
  formula?: string;
}

function parseFieldList(json: string): { fields: FieldDraft[]; error: string } {
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) {
      return { fields: [], error: "Fields must be a JSON array of field definitions." };
    }
    const fields: FieldDraft[] = [];
    for (const item of parsed) {
      if (item === null || typeof item !== "object" || Array.isArray(item)) {
        return { fields: [], error: "Every field definition must be a JSON object." };
      }
      const record = item as Record<string, unknown>;
      if (typeof record.key !== "string" || typeof record.type !== "string") {
        return { fields: [], error: "Every field needs a string key and type." };
      }
      fields.push(record as FieldDraft);
    }
    return { fields, error: "" };
  } catch {
    return { fields: [], error: "Fields JSON is not valid JSON." };
  }
}

function serializeFields(fields: readonly FieldDraft[]): string {
  return JSON.stringify(fields, null, 2);
}

const UNIQUE_BLOCKED_TYPES = new Set(["rich_text", "media", "repeater", "relation", "computed"]);

export interface FieldsBuilderProps {
  readonly idPrefix: string;
  readonly json: string;
  readonly onChange: (json: string) => void;
  readonly advancedTextareaId: string;
  readonly advancedLabel?: string;
  readonly advancedHint?: string;
  readonly addLabel?: string;
}

/** Structured field-definition editor with collapsible Advanced JSON for complex field options. */
export function FieldsBuilder({
  idPrefix,
  json,
  onChange,
  advancedTextareaId,
  advancedLabel = "Fields JSON",
  advancedHint = "Keep field IDs when renaming; remove fields to test affected consumers. Repeater subfields, relation targets, computed formulas and abilities stay editable here.",
  addLabel = "Add field",
}: FieldsBuilderProps) {
  const { fields, error } = parseFieldList(json);
  const rowKeysRef = useRef<string[]>([]);
  const rowKeyCounter = useRef(1);
  const lastEmitted = useRef(json);
  const [optionDrafts, setOptionDrafts] = useState<Record<string, string>>({});

  while (rowKeysRef.current.length < fields.length) {
    rowKeysRef.current.push(`row-${rowKeyCounter.current}`);
    rowKeyCounter.current += 1;
  }
  if (rowKeysRef.current.length > fields.length) {
    rowKeysRef.current = rowKeysRef.current.slice(0, fields.length);
  }

  useEffect(() => {
    if (json === lastEmitted.current) return;
    lastEmitted.current = json;
    setOptionDrafts({});
  }, [json]);

  function emit(nextFields: readonly FieldDraft[]) {
    const nextJson = serializeFields(nextFields);
    lastEmitted.current = nextJson;
    onChange(nextJson);
  }

  function updateField(index: number, patch: Partial<FieldDraft>) {
    emit(
      fields.map((field, fieldIndex) => (fieldIndex === index ? { ...field, ...patch } : field)),
    );
  }

  function removeField(index: number) {
    const rowKey = rowKeysRef.current[index];
    rowKeysRef.current.splice(index, 1);
    if (rowKey) {
      setOptionDrafts((current) => {
        if (!(rowKey in current)) return current;
        const next = { ...current };
        delete next[rowKey];
        return next;
      });
    }
    emit(fields.filter((_, fieldIndex) => fieldIndex !== index));
  }

  function addField() {
    let suffix = fields.length + 1;
    const existing = new Set(fields.map((field) => field.key.toLowerCase()));
    while (existing.has(`field${suffix}`)) suffix += 1;
    emit([
      ...fields,
      {
        key: `field${suffix}`,
        label: `Field ${suffix}`,
        type: "text",
        required: false,
        unique: false,
      },
    ]);
  }

  return (
    <div className="space-y-3">
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Structured fields unavailable</AlertTitle>
          <AlertDescription>{error} Open Advanced JSON to fix the array.</AlertDescription>
        </Alert>
      ) : null}
      {fields.length === 0 ? (
        <p className="my-0 text-sm text-muted-foreground">
          No fields defined yet. Add a field or use the Blog preset.
        </p>
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0">
          {fields.map((field, index) => {
            const rowKey = rowKeysRef.current[index] ?? `row-${index}`;
            const inputId = `${idPrefix}-${rowKey}`;
            const isSelect = field.type === "select";
            const canBeUnique = !UNIQUE_BLOCKED_TYPES.has(field.type);
            const optionsDraftKey = rowKey;
            const optionsValue =
              optionDrafts[optionsDraftKey] ?? formatCommaSeparatedOptions(field.options);
            return (
              <li
                key={rowKey}
                data-field-row="true"
                className="rounded-lg border border-border bg-background/40 p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="my-0 text-xs font-medium text-muted-foreground">
                    Field {index + 1}
                    {field.id ? <span className="ml-2 font-mono">id: {field.id}</span> : null}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 sm:min-h-9"
                    onClick={() => removeField(index)}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                    Remove field
                  </Button>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Field label="Key" htmlFor={`${inputId}-key`} required>
                    <Input
                      id={`${inputId}-key`}
                      value={field.key}
                      onChange={(event) => updateField(index, { key: event.target.value })}
                    />
                  </Field>
                  <Field label="Label" htmlFor={`${inputId}-label`}>
                    <Input
                      id={`${inputId}-label`}
                      value={field.label ?? ""}
                      onChange={(event) => updateField(index, { label: event.target.value })}
                    />
                  </Field>
                  <Field label="Type" htmlFor={`${inputId}-type`}>
                    <NativeSelect
                      id={`${inputId}-type`}
                      value={field.type}
                      onChange={(event) => {
                        const nextType = event.target.value;
                        const patch: Partial<FieldDraft> = { type: nextType };
                        if (
                          nextType === "select" &&
                          (!field.options || field.options.length === 0)
                        ) {
                          patch.options = ["Option 1"];
                        }
                        if (nextType !== "select") patch.options = undefined;
                        if (UNIQUE_BLOCKED_TYPES.has(nextType)) patch.unique = false;
                        if (nextType !== "select") {
                          setOptionDrafts((current) => {
                            if (!(optionsDraftKey in current)) return current;
                            const next = { ...current };
                            delete next[optionsDraftKey];
                            return next;
                          });
                        }
                        updateField(index, patch);
                      }}
                    >
                      {FIELD_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {type}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  {isSelect ? (
                    <Field
                      label="Options (comma separated)"
                      htmlFor={`${inputId}-options`}
                      required
                      hint="Separate options with commas, for example Red, Blue."
                    >
                      <Input
                        id={`${inputId}-options`}
                        value={optionsValue}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setOptionDrafts((current) => ({
                            ...current,
                            [optionsDraftKey]: raw,
                          }));
                          updateField(index, { options: parseCommaSeparatedOptions(raw) });
                        }}
                        onBlur={() => {
                          const raw = optionDrafts[optionsDraftKey];
                          if (raw === undefined) return;
                          updateField(index, { options: parseCommaSeparatedOptions(raw) });
                          setOptionDrafts((current) => {
                            if (!(optionsDraftKey in current)) return current;
                            const next = { ...current };
                            delete next[optionsDraftKey];
                            return next;
                          });
                        }}
                      />
                    </Field>
                  ) : (
                    <div className="flex items-end gap-4 pb-2 sm:pb-3">
                      <label
                        htmlFor={`${inputId}-required`}
                        className="flex min-h-11 items-center gap-2 text-sm font-medium"
                      >
                        <Checkbox
                          id={`${inputId}-required`}
                          checked={Boolean(field.required)}
                          onChange={(event) =>
                            updateField(index, { required: event.target.checked })
                          }
                        />
                        Required
                      </label>
                      <label
                        htmlFor={`${inputId}-unique`}
                        className="flex min-h-11 items-center gap-2 text-sm font-medium"
                      >
                        <Checkbox
                          id={`${inputId}-unique`}
                          checked={Boolean(field.unique)}
                          disabled={!canBeUnique}
                          onChange={(event) => updateField(index, { unique: event.target.checked })}
                        />
                        Unique
                      </label>
                    </div>
                  )}
                  {isSelect ? (
                    <div className="flex items-end gap-4 pb-2 sm:col-span-2">
                      <label
                        htmlFor={`${inputId}-required`}
                        className="flex min-h-11 items-center gap-2 text-sm font-medium"
                      >
                        <Checkbox
                          id={`${inputId}-required`}
                          checked={Boolean(field.required)}
                          onChange={(event) =>
                            updateField(index, { required: event.target.checked })
                          }
                        />
                        Required
                      </label>
                      <label
                        htmlFor={`${inputId}-unique`}
                        className="flex min-h-11 items-center gap-2 text-sm font-medium"
                      >
                        <Checkbox
                          id={`${inputId}-unique`}
                          checked={Boolean(field.unique)}
                          onChange={(event) => updateField(index, { unique: event.target.checked })}
                        />
                        Unique
                      </label>
                    </div>
                  ) : null}
                </div>
                {["repeater", "relation", "computed"].includes(field.type) ? (
                  <p className="my-2 text-xs leading-relaxed text-muted-foreground">
                    {field.type === "repeater"
                      ? "Repeater subfields are preserved and edited in Advanced JSON."
                      : field.type === "relation"
                        ? "Relation target collection and multiple mode are edited in Advanced JSON."
                        : "Computed formula is edited in Advanced JSON."}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <Button type="button" variant="outline" onClick={addField}>
        <Plus aria-hidden="true" className="size-4" />
        {addLabel}
      </Button>

      <AdvancedJson title="fields">
        <Field label={advancedLabel} htmlFor={advancedTextareaId} hint={advancedHint}>
          <Textarea
            id={advancedTextareaId}
            rows={8}
            className="font-mono text-xs"
            value={json}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      </AdvancedJson>
    </div>
  );
}

export interface RepeaterInputProps {
  readonly id: string;
  readonly label: string;
  readonly subfields: readonly CmsSubfield[];
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** Structured repeating rows backed by the same JSON string contract used by draft submission. */
export function RepeaterInput({ id, label, subfields, value, onChange }: RepeaterInputProps) {
  const rowKeys = useRef<string[]>([]);
  const rowKeyCounter = useRef(1);
  let rows: Array<Record<string, unknown>> = [];
  let parseError = "";
  if (value.trim().length > 0) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        rows = parsed.map((entry) =>
          entry !== null && typeof entry === "object" && !Array.isArray(entry)
            ? (entry as Record<string, unknown>)
            : {},
        );
      } else {
        parseError = "Repeater value must be a JSON array.";
      }
    } catch {
      parseError = "Repeater JSON is not valid.";
    }
  }

  while (rowKeys.current.length < rows.length) {
    rowKeys.current.push(`${id}-row-${rowKeyCounter.current}`);
    rowKeyCounter.current += 1;
  }
  if (rowKeys.current.length > rows.length) {
    rowKeys.current = rowKeys.current.slice(0, rows.length);
  }

  function commit(nextRows: Array<Record<string, unknown>>) {
    onChange(nextRows.length === 0 ? "" : JSON.stringify(nextRows, null, 2));
  }

  function setCell(rowIndex: number, key: string, cellValue: unknown) {
    commit(rows.map((row, index) => (index === rowIndex ? { ...row, [key]: cellValue } : row)));
  }

  return (
    <div className="space-y-2">
      <p className="my-0 text-sm font-medium text-foreground">{label}</p>
      {parseError ? (
        <Alert variant="destructive">
          <AlertTitle>Repeater rows unavailable</AlertTitle>
          <AlertDescription>{parseError} Fix the value in Advanced JSON.</AlertDescription>
        </Alert>
      ) : null}
      {rows.length === 0 && !parseError ? (
        <p className="my-0 text-xs text-muted-foreground">
          No rows yet. Add a row to fill the repeating items.
        </p>
      ) : null}
      <div className="grid gap-3">
        {rows.map((row, rowIndex) => (
          <div
            key={rowKeys.current[rowIndex] ?? `${id}-row-fallback`}
            className="rounded-lg border border-border bg-background/40 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="my-0 text-xs font-medium text-muted-foreground">Row {rowIndex + 1}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-9"
                onClick={() => commit(rows.filter((_, index) => index !== rowIndex))}
              >
                Remove row
              </Button>
            </div>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              {subfields.map((subfield) => {
                const cellId = `${id}-row-${rowIndex}-${subfield.key}`;
                const current = row[subfield.key];
                if (subfield.type === "boolean") {
                  return (
                    <label
                      key={subfield.key}
                      htmlFor={cellId}
                      className="flex min-h-11 items-center gap-2 text-sm font-medium"
                    >
                      <Checkbox
                        id={cellId}
                        checked={Boolean(current)}
                        onChange={(event) => setCell(rowIndex, subfield.key, event.target.checked)}
                      />
                      {subfield.label}
                    </label>
                  );
                }
                if (subfield.type === "select") {
                  return (
                    <Field key={subfield.key} label={subfield.label} htmlFor={cellId}>
                      <NativeSelect
                        id={cellId}
                        value={String(current ?? "")}
                        onChange={(event) => setCell(rowIndex, subfield.key, event.target.value)}
                      >
                        <option value="">Select</option>
                        {(subfield.options ?? []).map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                  );
                }
                if (subfield.type === "rich_text") {
                  return (
                    <Field
                      key={subfield.key}
                      label={subfield.label}
                      htmlFor={cellId}
                      className="sm:col-span-2"
                    >
                      <Textarea
                        id={cellId}
                        rows={2}
                        value={String(current ?? "")}
                        onChange={(event) => setCell(rowIndex, subfield.key, event.target.value)}
                      />
                    </Field>
                  );
                }
                return (
                  <Field key={subfield.key} label={subfield.label} htmlFor={cellId}>
                    <Input
                      id={cellId}
                      type={subfield.type === "number" ? "number" : "text"}
                      value={String(current ?? "")}
                      onChange={(event) =>
                        setCell(
                          rowIndex,
                          subfield.key,
                          subfield.type === "number"
                            ? Number(event.target.value)
                            : event.target.value,
                        )
                      }
                    />
                  </Field>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 sm:min-h-9"
          onClick={() => commit([...rows, {}])}
        >
          <Plus aria-hidden="true" className="size-3.5" />
          Add row
        </Button>
      </div>
      <AdvancedJson title="repeater JSON">
        <Field
          label={`${label} JSON`}
          htmlFor={`${id}-advanced`}
          hint="Optional raw JSON array for this repeater field."
        >
          <Textarea
            id={`${id}-advanced`}
            rows={4}
            className="font-mono text-xs"
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </Field>
      </AdvancedJson>
    </div>
  );
}
