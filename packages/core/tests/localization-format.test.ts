import { describe, expect, it } from "vitest";
import {
  currencyMinorDigits,
  formatLocalizedDate,
  formatLocalizedDateTime,
  formatLocalizedMoney,
  formatLocalizedNumber,
  localeDirection,
  localizedLongTextSample,
} from "../src/localization-format";

describe("localized formatting", () => {
  it("detects RTL and LTR directions", () => {
    expect(localeDirection("ar")).toBe("rtl");
    expect(localeDirection("ar-EG")).toBe("rtl");
    expect(localeDirection("he")).toBe("rtl");
    expect(localeDirection("en")).toBe("ltr");
    expect(localeDirection("fr-CA")).toBe("ltr");
  });
  it("formats money without converting the underlying minor amount or currency", () => {
    const usd = formatLocalizedMoney({ minorAmount: 1234, currency: "USD", locale: "en-US" });
    expect(usd).toContain("12.34");
    expect(usd).toContain("$");
    const jpy = formatLocalizedMoney({ minorAmount: 1234, currency: "JPY", locale: "ja-JP" });
    expect(currencyMinorDigits("JPY", "ja-JP")).toBe(0);
    expect(jpy).toContain("1,234");
    expect(jpy).not.toContain("12.34");
  });
  it("formats numbers using locale grouping", () => {
    expect(formatLocalizedNumber({ value: 9876543.21, locale: "en-US" })).toBe("9,876,543.21");
    expect(formatLocalizedNumber({ value: 9876543.21, locale: "de-DE" })).toContain("9.876.543,21");
  });
  it("formats the same instant in visitor and branch time zones", () => {
    const instant = 1767225600000;
    const utc = formatLocalizedDateTime({ epochMs: instant, locale: "en-US", timeZone: "UTC" });
    const chicago = formatLocalizedDateTime({
      epochMs: instant,
      locale: "en-US",
      timeZone: "America/Chicago",
    });
    expect(utc).toContain("2026");
    expect(utc).not.toBe(chicago);
    expect(formatLocalizedDate({ epochMs: instant, locale: "en-US", timeZone: "UTC" })).toContain(
      "2026",
    );
    expect(() =>
      formatLocalizedDateTime({ epochMs: instant, locale: "en-US", timeZone: "Not/AZone" }),
    ).toThrow();
  });
  it("provides a long unbroken text fixture", () => {
    const sample = localizedLongTextSample("en");
    expect(sample.length).toBeGreaterThan(150);
    expect(sample).toContain("Supercalifragilisticexpialidocious");
  });
});
