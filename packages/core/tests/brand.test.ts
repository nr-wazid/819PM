import { describe, expect, it } from "vitest";
import { resolveBrandTokens } from "../src/index";

const color = (value: string) => ({ type: "color", value });
const alias = (ref: string) => ({ type: "alias", ref });

describe("M44.A brand token resolution", () => {
  it("inherits semantic alias tokens in components while preserving explicit overrides", () => {
    const parent = resolveBrandTokens({
      tokens: {
        "color.accent": color("#2563eb"),
        "color.onAccent": color("#ffffff"),
        "color.background": color("#ffffff"),
        "color.text": color("#111111"),
        "button.background": alias("color.accent"),
        "card.background": alias("color.accent"),
      },
    });
    expect(parent.ok).toBe(true);
    if (!parent.ok) return;
    expect(parent.components.button.background).toBe("#2563eb");
    expect(parent.resolvedTokens["button.background"]).toBe("#2563eb");

    const changedAccent = resolveBrandTokens({
      tokens: {
        "color.accent": color("#dc2626"),
        "color.onAccent": color("#ffffff"),
        "button.background": alias("color.accent"),
        "card.background": color("#0f172a"),
      },
    });
    expect(changedAccent.ok).toBe(true);
    if (!changedAccent.ok) return;
    expect(changedAccent.resolvedTokens["button.background"]).toBe("#dc2626");
    expect(changedAccent.components.button.background).toBe("#dc2626");
    expect(changedAccent.resolvedTokens["card.background"]).toBe("#0f172a");
  });

  it("rejects alias cycles with the complete chain", () => {
    const result = resolveBrandTokens({
      tokens: {
        "color.a": alias("color.b"),
        "color.b": alias("color.c"),
        "color.c": alias("color.a"),
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok && result.code === "token_cycle") {
      expect(result.cycle.join(" -> ")).toBe("color.a -> color.b -> color.c -> color.a");
    } else {
      throw new Error("expected token cycle");
    }
  });

  it("flags missing fonts with safe fallback and low contrast sources", () => {
    const result = resolveBrandTokens({
      tokens: {
        "font.heading": { type: "font", value: "Missing Display" },
        "font.body": { type: "font", value: "sans-serif" },
        "color.accent": color("#dddddd"),
        "color.onAccent": color("#ffffff"),
        "button.background": alias("color.accent"),
        "button.textColor": color("#ffffff"),
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resolvedTokens["font.heading"]).toBe("sans-serif");
    const fontIssue = result.issues.find((issue) => issue.code === "missing_font");
    expect(fontIssue?.token).toBe("font.heading");
    expect(fontIssue?.fallback).toBe("sans-serif");
    const contrastIssue = result.issues.find((issue) => issue.code === "contrast_low");
    expect(contrastIssue?.severity).toBe("warning");
    expect(contrastIssue?.source).toContain("button.background");
    expect(contrastIssue?.source).toContain("button.textColor");
    expect((contrastIssue?.ratio ?? 0) < 4.5).toBe(true);
  });

  it("marks disabled or unlicensed registered fonts as blocking errors", () => {
    const result = resolveBrandTokens({
      tokens: {
        "font.heading": { type: "font", value: "Cafe Display", fallback: "serif" },
        "font.body": { type: "font", value: "Approved Sans" },
      },
      availableFonts: ["Approved Sans"],
      blockedFontFamilies: ["Cafe Display"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.resolvedTokens["font.heading"]).toBe("serif");
    expect(result.resolvedTokens["font.body"]).toBe("Approved Sans");
    const blockedIssue = result.issues.find((issue) => issue.code === "font_unavailable");
    expect(blockedIssue?.severity).toBe("error");
    expect(blockedIssue?.token).toBe("font.heading");
    expect(result.issues.some((issue) => issue.code === "missing_font")).toBe(false);
  });
});
