import { describe, expect, it } from "vitest";
import {
  canCountEngagementDisplay,
  engagementWindowKey,
  evaluateEngagementAudience,
  evaluateEngagementCaps,
  normalizeEngagementCaps,
  parseEngagementWindow,
  rankEngagementCandidates,
  validateEngagementTrigger,
} from "../src/engagement";

describe("engagement rules", () => {
  it("resolves local windows with DST validation and computes cap windows", () => {
    const window = parseEngagementWindow(
      { start: "2027-03-06T09:00", end: "2027-03-07T17:00" },
      "America/New_York",
    );
    expect(window.ok).toBe(true);
    if (!window.ok) return;
    expect(window.window.startAt).toBe(Date.UTC(2027, 2, 6, 14, 0));
    expect(window.window.endAt).toBe(Date.UTC(2027, 2, 7, 22, 0));
    expect(
      parseEngagementWindow(
        { start: "2027-03-14T02:30", end: "2027-03-14T10:00" },
        "America/New_York",
      ).ok,
    ).toBe(false);
    const now = Date.UTC(2027, 2, 7, 12, 0);
    expect(engagementWindowKey({ window: "session" }, "America/New_York", now)).toBe("session");
    expect(engagementWindowKey({ window: "day" }, "America/New_York", now)).toBe("day:2027-03-07");
    expect(engagementWindowKey({ window: "week" }, "UTC", Date.UTC(2027, 2, 7, 12, 0))).toBe(
      "week:2027-03-01",
    );
  });

  it("validates triggers and audience targeting including UTM", () => {
    expect(validateEngagementTrigger({ type: "delay", delayMs: 2500 })).toEqual({
      ok: true,
      trigger: { type: "delay", delayMs: 2500 },
    });
    expect(validateEngagementTrigger({ type: "scroll", percent: 75 })).toEqual({
      ok: true,
      trigger: { type: "scroll", percent: 75 },
    });
    expect(validateEngagementTrigger({ type: "scroll", percent: 120 }).ok).toBe(false);
    expect(validateEngagementTrigger({ type: "click", selector: ".hero-cta" }).ok).toBe(true);
    expect(validateEngagementTrigger({ type: "exit", extra: true }).ok).toBe(false);
    expect(
      evaluateEngagementAudience(
        {
          pages: ["landing"],
          devices: ["mobile"],
          referrers: ["https://search.example"],
          utm: { utm_source: ["newsletter"], utm_campaign: ["spring"] },
          requireConsent: true,
        },
        {
          pageKey: "landing",
          path: "/landing",
          device: "mobile",
          referrer: "https://search.example/results",
          utm: { utm_source: "newsletter", utm_campaign: "spring" },
          consent: true,
        },
      ),
    ).toEqual({ ok: true });
    expect(
      evaluateEngagementAudience(
        { utm: { utm_source: ["newsletter"] } },
        { pageKey: "landing", device: "desktop", utm: { utm_source: "ads" }, consent: true },
      ),
    ).toEqual({ ok: false, reason: "utm_mismatch" });
    expect(
      evaluateEngagementAudience(
        { requireConsent: true },
        { pageKey: "landing", device: "desktop", consent: false },
      ),
    ).toEqual({ ok: false, reason: "consent_required" });
  });

  it("enforces dismissal, frequency and cooldown caps", () => {
    const caps = normalizeEngagementCaps({
      maxShown: 2,
      window: "day",
      scope: "visitor",
      cooldownMinutes: 10,
      dismissMinutes: 30,
    });
    const now = 1_000_000;
    expect(
      evaluateEngagementCaps({
        caps,
        currentExposure: { shown: 0, dismissedAt: now - 10 * 60_000 },
        scopeExposures: [],
        now,
      }),
    ).toEqual({ ok: false, reason: "dismissed" });
    expect(
      evaluateEngagementCaps({
        caps,
        currentExposure: { shown: 2, dismissedAt: null },
        scopeExposures: [],
        now,
      }),
    ).toEqual({ ok: false, reason: "frequency_cap" });
    expect(
      evaluateEngagementCaps({
        caps,
        currentExposure: { shown: 1, dismissedAt: now - 60 * 60_000 },
        scopeExposures: [{ lastShownAt: now - 5 * 60_000 }],
        now,
      }),
    ).toEqual({ ok: false, reason: "cooldown" });
    expect(
      evaluateEngagementCaps({
        caps,
        currentExposure: { shown: 1, dismissedAt: now - 60 * 60_000 },
        scopeExposures: [{ lastShownAt: now - 15 * 60_000 }],
        now,
      }),
    ).toEqual({ ok: true });
  });

  it("ranks popups to one winner and only counts visible displays", () => {
    const result = rankEngagementCandidates([
      { id: "b", placementId: "p1", kind: "modal", slot: "center", priority: 10, groupKey: "g" },
      { id: "a", placementId: "p2", kind: "fullscreen", slot: "full", priority: 5, groupKey: "g" },
      { id: "c", placementId: "p3", kind: "banner", slot: "top", priority: 1, groupKey: "g" },
    ]);
    expect(result.ranked.map((entry) => entry.id)).toEqual(["b", "c"]);
    expect(result.skipped.get("a")).toBe("modal_already_selected");
    expect(canCountEngagementDisplay("visible")).toBe(true);
    expect(canCountEngagementDisplay("hidden")).toBe(false);
    expect(canCountEngagementDisplay(undefined)).toBe(false);
  });
});
