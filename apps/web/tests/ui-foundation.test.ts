import { describe, expect, it } from "vitest";
import { cn } from "@/ui/cn";
import { findActiveSection, NAV_SECTION_LABELS, NAV_SECTIONS } from "@/ui/nav";
import { nextTheme, normalizeTheme, THEME_INIT_SCRIPT, THEME_STORAGE_KEY } from "@/ui/theme";

const OLD_HOME_HREFS = [
  "/account",
  "/admin/backups",
  "/admin/bookings",
  "/admin/brand",
  "/admin/catalog",
  "/admin/cms",
  "/admin/crm",
  "/admin/developer",
  "/admin/documents",
  "/admin/engagement",
  "/admin/experiments",
  "/admin/forms",
  "/admin/funnels",
  "/admin/gift-cards",
  "/admin/health",
  "/admin/help",
  "/admin/interactive",
  "/admin/invoices",
  "/admin/jobs",
  "/admin/links",
  "/admin/localization",
  "/admin/loyalty",
  "/admin/media",
  "/admin/memberships",
  "/admin/modules",
  "/admin/navigation",
  "/admin/offers",
  "/admin/orders",
  "/admin/payments",
  "/admin/portal",
  "/admin/presets",
  "/admin/queue",
  "/admin/quotes",
  "/admin/referrals",
  "/admin/resources",
  "/admin/roles",
  "/admin/seo",
  "/admin/setup",
  "/admin/site",
  "/admin/studio",
  "/admin/tasks",
  "/admin/templates",
  "/brand",
  "/catalog",
  "/check-in",
  "/cookies",
  "/engagement",
  "/localized",
  "/maintenance",
  "/media",
  "/notices",
  "/offers",
  "/portal",
  "/preferences",
  "/queue",
  "/search",
  "/setup",
  "/sign-in",
  "/staff",
] as const;

describe("UI.1 navigation map", () => {
  it("renders the twelve required sections with unique ids and destinations", () => {
    expect(NAV_SECTIONS).toHaveLength(12);
    expect(NAV_SECTIONS.map((section) => section.label)).toEqual([...NAV_SECTION_LABELS]);
    expect(new Set(NAV_SECTIONS.map((section) => section.id)).size).toBe(12);
    for (const section of NAV_SECTIONS) {
      expect(section.href.startsWith("/")).toBe(true);
      expect(section.summary.length).toBeGreaterThan(8);
      for (const link of section.links) {
        expect(link.href.startsWith("/")).toBe(true);
        expect(link.label.length).toBeGreaterThan(0);
      }
    }
  });

  it("keeps every previously reachable direct home link in the shell map or home actions", () => {
    const known = new Set<string>(["/setup", "/sign-in"]);
    for (const section of NAV_SECTIONS) {
      known.add(section.href);
      for (const link of section.links) known.add(link.href);
    }
    for (const href of OLD_HOME_HREFS) {
      expect(known.has(href), `${href} missing from navigation map`).toBe(true);
    }
  });

  it("resolves the active section from the current path", () => {
    expect(findActiveSection("/admin")?.id).toBe("overview");
    expect(findActiveSection("/admin/site")?.id).toBe("website");
    expect(findActiveSection("/admin/studio")?.id).toBe("website");
    expect(findActiveSection("/admin/crm")?.id).toBe("customers");
    expect(findActiveSection("/portal")?.id).toBe("customers");
    expect(findActiveSection("/admin/brand")?.id).toBe("settings");
    expect(findActiveSection("/admin/orders")?.id).toBe("sales");
    expect(findActiveSection("/")).toBeNull();
  });
});

describe("UI.1 shared helpers", () => {
  it("merges conflicting class names deterministically", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
    expect(cn("text-sm", false, "font-medium")).toBe("text-sm font-medium");
  });

  it("resolves and persists theme preferences", () => {
    expect(THEME_STORAGE_KEY).toBe("sbp-ui-theme");
    expect(normalizeTheme("dark")).toBe("dark");
    expect(normalizeTheme("light")).toBe("light");
    expect(normalizeTheme("sepia")).toBeNull();
    expect(normalizeTheme(null)).toBeNull();
    expect(nextTheme("dark")).toBe("light");
    expect(nextTheme("light")).toBe("dark");
    expect(THEME_INIT_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(THEME_INIT_SCRIPT).toContain("prefers-color-scheme: dark");
    expect(THEME_INIT_SCRIPT).toContain("dataset.theme");
  });

  it("keeps the section model routable and deterministic", () => {
    const hrefs = NAV_SECTIONS.flatMap((section) => [
      section.href,
      ...section.links.map((link) => link.href),
    ]);
    expect(hrefs.includes("/admin#analytics")).toBe(true);
    expect(hrefs.every((href) => href.startsWith("/"))).toBe(true);
    expect(new Set(NAV_SECTIONS.map((section) => section.id)).size).toBe(12);
  });
});
