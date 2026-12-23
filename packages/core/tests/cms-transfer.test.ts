import { describe, expect, it } from "vitest";
import {
  convertCmsMigrationValue,
  parseCsvCmsValue,
  parseCsvTable,
  stringifyCsvTable,
} from "../src/index";

const textField = {
  id: "f1",
  key: "title",
  label: "Title",
  type: "text" as const,
  required: true,
  unique: false,
};
const numberField = {
  id: "f2",
  key: "price",
  label: "Price",
  type: "number" as const,
  required: false,
  unique: false,
};
const booleanField = {
  id: "f3",
  key: "featured",
  label: "Featured",
  type: "boolean" as const,
  required: false,
  unique: false,
};
const selectField = {
  id: "f4",
  key: "size",
  label: "Size",
  type: "select" as const,
  required: false,
  unique: false,
  options: ["small", "large"],
};

describe("M03.C CMS transfer helpers", () => {
  it("round-trips CSV with quotes, commas, newlines and BOM", () => {
    const headers = ["locale", "title", "note"];
    const rows = [
      ["en", 'He said, "hello"', "line1\nline2"],
      ["en", "plain", ""],
    ];
    const csv = `\uFEFF${stringifyCsvTable(headers, rows)}`;
    expect(csv).toContain('"He said, ""hello"""');
    const parsed = parseCsvTable(csv);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.headers).toEqual(["locale", "title", "note"]);
    expect(parsed.rows).toEqual(rows);
  });

  it("reports malformed CSV structures", () => {
    expect(parseCsvTable("")).toMatchObject({ ok: false });
    expect(parseCsvTable("a,a\n1,2")).toMatchObject({ ok: false });
    expect(parseCsvTable('a,b\n"unterminated,2')).toMatchObject({ ok: false });
    expect(parseCsvTable("a,b\n1")).toMatchObject({ ok: false });
    expect(parseCsvTable('a,b\n"x"y,2')).toMatchObject({ ok: false });
  });

  it("parses typed CSV import values and leaves blank optional values omitted", () => {
    expect(parseCsvCmsValue(textField, "  Hello  ")).toEqual({
      ok: true,
      value: "  Hello  ",
      omit: false,
    });
    expect(parseCsvCmsValue(numberField, " 42.5 ")).toEqual({
      ok: true,
      value: 42.5,
      omit: false,
    });
    expect(parseCsvCmsValue(numberField, "abc")).toMatchObject({ ok: false });
    expect(parseCsvCmsValue(booleanField, "TRUE")).toEqual({
      ok: true,
      value: true,
      omit: false,
    });
    expect(parseCsvCmsValue(booleanField, "yes")).toMatchObject({ ok: false });
    expect(parseCsvCmsValue(selectField, "large")).toEqual({
      ok: true,
      value: "large",
      omit: false,
    });
    expect(parseCsvCmsValue(selectField, "huge")).toMatchObject({ ok: false });
    expect(parseCsvCmsValue(textField, "   ")).toEqual({
      ok: true,
      value: undefined,
      omit: true,
    });
  });

  it("converts field types for schema migrations with explicit failures", () => {
    expect(convertCmsMigrationValue({ fromType: "text", toType: "number", value: "42" })).toEqual({
      ok: true,
      value: 42,
      omit: false,
    });
    expect(
      convertCmsMigrationValue({ fromType: "text", toType: "number", value: "forty" }),
    ).toMatchObject({ ok: false });
    expect(
      convertCmsMigrationValue({ fromType: "text", toType: "boolean", value: "false" }),
    ).toEqual({ ok: true, value: false, omit: false });
    expect(convertCmsMigrationValue({ fromType: "number", toType: "text", value: 42 })).toEqual({
      ok: true,
      value: "42",
      omit: false,
    });
    expect(
      convertCmsMigrationValue({
        fromType: "text",
        toType: "select",
        options: ["small", "large"],
        value: "large",
      }),
    ).toEqual({ ok: true, value: "large", omit: false });
    expect(
      convertCmsMigrationValue({
        fromType: "text",
        toType: "select",
        options: ["small", "large"],
        value: "huge",
      }),
    ).toMatchObject({ ok: false });
    expect(
      convertCmsMigrationValue({ fromType: "boolean", toType: "number", value: true }),
    ).toMatchObject({ ok: false });
  });
});
