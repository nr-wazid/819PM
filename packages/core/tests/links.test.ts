import { describe, expect, it } from "vitest";
import { normalizeDomainHostname } from "../src/installation";
import {
  buildShortLinkDestination,
  buildShortLinkPublicUrl,
  buildShortLinkUrl,
  normalizeShortLinkSlug,
  shortLinkStatus,
  validateShortLinkTarget,
  validateShortLinkUtm,
} from "../src/links";

describe("short link rules", () => {
  it("normalizes slugs and rejects paths", () => {
    expect(normalizeShortLinkSlug(" Menu-QR ")).toBe("menu-qr");
    expect(normalizeShortLinkSlug("Bad/Slug")).toBeNull();
  });

  it("normalizes same-site targets and rejects reserved or looping paths", () => {
    expect(validateShortLinkTarget("/Catalog/")).toEqual({ ok: true, target: "/catalog" });
    expect(validateShortLinkTarget("/r/menu")).toMatchObject({ ok: false, code: "REDIRECT_LOOP" });
    expect(validateShortLinkTarget("/admin/site")).toMatchObject({
      ok: false,
      code: "RESERVED_PATH",
    });
    expect(validateShortLinkTarget("/articles/:slug")).toMatchObject({
      ok: false,
      code: "INVALID_TARGET",
    });
    expect(validateShortLinkTarget("https://example.test/landing")).toMatchObject({
      ok: false,
      code: "INVALID_TARGET",
    });
  });

  it("allows only approved non-personal campaign tokens", () => {
    expect(
      validateShortLinkUtm({ utm_medium: "print", utm_source: "qr", extra: "x" }),
    ).toMatchObject({ ok: false, code: "INVALID_UTM" });
    expect(validateShortLinkUtm({ email: "guest@example.test" })).toMatchObject({
      ok: false,
      code: "INVALID_UTM",
    });
    expect(validateShortLinkUtm({ utm_source: "15550100100" })).toMatchObject({
      ok: false,
      code: "INVALID_UTM",
    });
    expect(validateShortLinkUtm({ utm_campaign: "winter", utm_source: "qr" })).toEqual({
      ok: true,
      utm: { utm_source: "qr", utm_campaign: "winter" },
    });
  });

  it("builds canonical destinations and reports expired or disabled state", () => {
    expect(
      buildShortLinkDestination("/catalog", {
        utm_campaign: "winter",
        utm_source: "qr",
      }),
    ).toBe("/catalog?utm_source=qr&utm_campaign=winter");
    expect(buildShortLinkUrl("https://shop.example/", "menu")).toBe("https://shop.example/r/menu");
    expect(buildShortLinkPublicUrl("https://shop.example", "menu", null)).toBe(
      "https://shop.example/r/menu",
    );
    expect(buildShortLinkPublicUrl("https://shop.example", "menu", "qr.cafe.example")).toBe(
      "https://qr.cafe.example/r/menu",
    );
    expect(normalizeDomainHostname(" QR.Cafe.Example ")).toBe("qr.cafe.example");
    expect(normalizeDomainHostname("https://qr.cafe.example/path")).toBeNull();
    expect(normalizeDomainHostname("localhost")).toBeNull();
    expect(shortLinkStatus({ enabled: false, expiresAt: 1 }, 2)).toBe("disabled");
    expect(shortLinkStatus({ enabled: true, expiresAt: 2 }, 2)).toBe("expired");
    expect(shortLinkStatus({ enabled: true, expiresAt: 3 }, 2)).toBe("active");
    expect(shortLinkStatus({ enabled: true, expiresAt: null }, 2)).toBe("active");
  });
});
