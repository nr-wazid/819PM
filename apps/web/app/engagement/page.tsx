"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type PlacementKind =
  | "banner"
  | "inline"
  | "modal"
  | "fullscreen"
  | "slide_in"
  | "sidebar"
  | "floating"
  | "sticky_mobile";

interface Candidate {
  creativeId: string;
  placementId: string;
  name: string;
  kind: PlacementKind;
  content: { title: string; body: string; ctaLabel?: string };
  trigger: {
    type: string;
    delayMs?: number;
    percent?: number;
    idleMs?: number;
    selector?: string;
  };
  action: { type: string };
  actionUrl: string | null;
  schedule: { startAt: number; endAt: number; zone: string };
}

interface EngagementContext {
  pageKey: string;
  path: string;
  device: "mobile" | "tablet" | "desktop";
  referrer?: string;
  utm?: Record<string, string>;
}

function sessionKey(): string {
  const key = "sbp_engagement_session";
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const next =
      typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.sessionStorage.setItem(key, next);
    return next;
  } catch {
    return `session-${Date.now()}`;
  }
}

function detectDevice(): "mobile" | "tablet" | "desktop" {
  const width = window.innerWidth;
  if (width < 768) return "mobile";
  if (width < 1024) return "tablet";
  return "desktop";
}

function candidatesQuery(context: EngagementContext): string {
  const params = new URLSearchParams({ pageKey: context.pageKey, path: context.path });
  params.set("device", context.device);
  if (context.referrer) params.set("referrer", context.referrer);
  for (const [key, value] of Object.entries(context.utm ?? {})) params.set(key, value);
  return params.toString();
}

function PromotionCard(props: {
  candidate: Candidate;
  context: EngagementContext;
  onVisible: (candidate: Candidate) => Promise<void>;
  onDismiss: (candidate: Candidate) => Promise<void>;
}) {
  const { candidate, context, onVisible, onDismiss } = props;
  const cardRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const reportedRef = useRef(false);
  const previousFocus = useRef<Element | null>(null);
  const isOverlay = candidate.kind === "modal" || candidate.kind === "fullscreen";

  useEffect(() => {
    previousFocus.current = document.activeElement;
    if (isOverlay) {
      closeRef.current?.focus();
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void onDismiss(candidate);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const previous = previousFocus.current;
      if (previous instanceof HTMLElement && document.contains(previous)) previous.focus();
    };
  }, [candidate, isOverlay, onDismiss]);

  useEffect(() => {
    const element = cardRef.current;
    if (!element) return;
    const report = () => {
      if (reportedRef.current) return;
      if (document.visibilityState !== "visible") return;
      reportedRef.current = true;
      void onVisible(candidate);
    };
    if (typeof IntersectionObserver === "undefined") {
      report();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) report();
      },
      { threshold: 0.25 },
    );
    observer.observe(element);
    const onVisibility = () => report();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [candidate, onVisible]);

  const close = () => {
    void onDismiss(candidate);
  };

  const actionButton =
    candidate.actionUrl && candidate.action.type !== "dismiss" ? (
      <a className="engagement-action" href={candidate.actionUrl}>
        {candidate.content.ctaLabel ?? "Open"}
      </a>
    ) : candidate.content.ctaLabel && candidate.action.type === "dismiss" ? (
      <button type="button" className="engagement-action" onClick={close}>
        {candidate.content.ctaLabel}
      </button>
    ) : null;

  return (
    <div className={`engagement-shell engagement-${candidate.kind}`} data-kind={candidate.kind}>
      <div
        ref={cardRef}
        className="engagement-card"
        {...(isOverlay
          ? { role: "dialog", "aria-modal": true, "aria-label": candidate.name }
          : { role: "region", "aria-label": candidate.name })}
      >
        <h2>{candidate.content.title}</h2>
        <p>{candidate.content.body}</p>
        <div className="engagement-actions">
          {actionButton}
          <button
            ref={closeRef}
            type="button"
            className="engagement-close"
            aria-label="Close promotion"
            onClick={close}
          >
            Close
          </button>
        </div>
        <span className="engagement-meta">
          {context.pageKey} · {context.device}
        </span>
      </div>
    </div>
  );
}

export default function EngagementPage() {
  const [context, setContext] = useState<EngagementContext | null>(null);
  const [armed, setArmed] = useState<Candidate[]>([]);
  const [visible, setVisible] = useState<Candidate[]>([]);
  const [status, setStatus] = useState("Loading promotions…");
  const [error, setError] = useState("");
  const cleanupRef = useRef<Array<() => void>>([]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const utm: Record<string, string> = {};
    for (const [key, value] of params.entries()) {
      if (key.startsWith("utm_") && value.length > 0) utm[key] = value;
    }
    const next: EngagementContext = {
      pageKey: params.get("pageKey") ?? "landing",
      path: window.location.pathname,
      device: detectDevice(),
      ...(document.referrer ? { referrer: document.referrer } : {}),
      ...(Object.keys(utm).length > 0 ? { utm } : {}),
    };
    setContext(next);
  }, []);

  const fetchCandidates = useCallback(async (input: EngagementContext) => {
    const response = await fetch(`/api/v1/public/engagement/candidates?${candidatesQuery(input)}`, {
      headers: { "x-engagement-session": sessionKey() },
      cache: "no-store",
    });
    if (!response.ok) throw new Error("Promotions could not be loaded.");
    return (await response.json()) as { winners: Candidate[]; skipped: unknown[] };
  }, []);

  useEffect(() => {
    if (!context) return;
    let cancelled = false;
    fetchCandidates(context)
      .then((data) => {
        if (cancelled) return;
        setArmed(data.winners);
        setStatus(data.winners.length > 0 ? "Promotion ready." : "No promotions to show.");
      })
      .catch(() => {
        if (!cancelled) {
          setError("Promotions could not be loaded.");
          setStatus("Unavailable");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [context, fetchCandidates]);

  const requestStillEligible = useCallback(
    async (creativeId: string) => {
      if (!context) return false;
      try {
        const data = await fetchCandidates(context);
        return data.winners.some((winner) => winner.creativeId === creativeId);
      } catch {
        return false;
      }
    },
    [context, fetchCandidates],
  );

  const displayCandidate = useCallback(
    async (candidate: Candidate) => {
      if (!context) return;
      const response = await fetch(
        `/api/v1/public/engagement/creatives/${encodeURIComponent(candidate.creativeId)}/display`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-engagement-session": sessionKey(),
          },
          body: JSON.stringify({
            pageKey: context.pageKey,
            path: context.path,
            device: context.device,
            ...(context.referrer ? { referrer: context.referrer } : {}),
            ...(context.utm ? { utm: context.utm } : {}),
            visible: document.visibilityState === "visible",
          }),
        },
      );
      if (!response.ok) {
        setVisible((current) =>
          current.filter((entry) => entry.creativeId !== candidate.creativeId),
        );
      }
    },
    [context],
  );

  const dismissCandidate = useCallback(
    async (candidate: Candidate) => {
      setVisible((current) => current.filter((entry) => entry.creativeId !== candidate.creativeId));
      setArmed((current) => current.filter((entry) => entry.creativeId !== candidate.creativeId));
      if (!context) return;
      try {
        await fetch(
          `/api/v1/public/engagement/creatives/${encodeURIComponent(candidate.creativeId)}/dismiss`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-engagement-session": sessionKey(),
            },
            body: JSON.stringify({
              pageKey: context.pageKey,
              path: context.path,
              device: context.device,
              ...(context.referrer ? { referrer: context.referrer } : {}),
              ...(context.utm ? { utm: context.utm } : {}),
            }),
          },
        );
      } catch {
        // dismissal will be retried on the next decision if not persisted
      }
    },
    [context],
  );

  useEffect(() => {
    if (!context || armed.length === 0) return;
    for (const cleanup of cleanupRef.current) cleanup();
    cleanupRef.current = [];
    let cancelled = false;

    const show = async (candidate: Candidate, cleanup: () => void) => {
      cleanup();
      if (cancelled) return;
      if (document.visibilityState !== "visible") {
        const onVisible = () => {
          if (document.visibilityState !== "visible") return;
          document.removeEventListener("visibilitychange", onVisible);
          void armAndShow(candidate);
        };
        document.addEventListener("visibilitychange", onVisible);
        cleanupRef.current.push(() => document.removeEventListener("visibilitychange", onVisible));
        return;
      }
      const stillEligible = await requestStillEligible(candidate.creativeId);
      if (!stillEligible || cancelled) return;
      setVisible((current) =>
        current.some((entry) => entry.creativeId === candidate.creativeId)
          ? current
          : [...current, candidate],
      );
    };

    const armAndShow = async (candidate: Candidate) => {
      await show(candidate, () => undefined);
    };

    for (const candidate of armed) {
      const trigger = candidate.trigger;
      if (trigger.type === "immediate" || trigger.type === "load") {
        void armAndShow(candidate);
        continue;
      }
      if (trigger.type === "delay") {
        const timer = window.setTimeout(() => void armAndShow(candidate), trigger.delayMs ?? 0);
        cleanupRef.current.push(() => window.clearTimeout(timer));
        continue;
      }
      if (trigger.type === "scroll") {
        const target = trigger.percent ?? 50;
        const onScroll = () => {
          const scrollable = document.documentElement.scrollHeight - window.innerHeight;
          const progress = scrollable <= 0 ? 100 : (window.scrollY / scrollable) * 100;
          if (progress >= target) {
            window.removeEventListener("scroll", onScroll);
            void armAndShow(candidate);
          }
        };
        window.addEventListener("scroll", onScroll, { passive: true });
        cleanupRef.current.push(() => window.removeEventListener("scroll", onScroll));
        continue;
      }
      if (trigger.type === "inactivity") {
        const idleMs = trigger.idleMs ?? 10_000;
        let timer = 0;
        const reset = () => {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => {
            cleanup();
            void armAndShow(candidate);
          }, idleMs);
        };
        const events = ["pointerdown", "pointermove", "keydown", "scroll"];
        for (const event of events) window.addEventListener(event, reset, { passive: true });
        reset();
        const cleanup = () => {
          window.clearTimeout(timer);
          for (const event of events) window.removeEventListener(event, reset);
        };
        cleanupRef.current.push(cleanup);
        continue;
      }
      if (trigger.type === "click") {
        const selector = trigger.selector ?? "";
        const onClick = (event: Event) => {
          const target = event.target;
          if (!(target instanceof Element)) return;
          const matched = target.closest(selector);
          if (!matched) return;
          document.removeEventListener("click", onClick, true);
          void armAndShow(candidate);
        };
        try {
          document.addEventListener("click", onClick, true);
          cleanupRef.current.push(() => document.removeEventListener("click", onClick, true));
        } catch {
          // invalid selector never arms
        }
        continue;
      }
      if (trigger.type === "exit") {
        const onExit = (event: MouseEvent) => {
          if (event.relatedTarget === null) {
            document.documentElement.removeEventListener("mouseleave", onExit);
            void armAndShow(candidate);
          }
        };
        document.documentElement.addEventListener("mouseleave", onExit);
        cleanupRef.current.push(() =>
          document.documentElement.removeEventListener("mouseleave", onExit),
        );
      }
    }
    return () => {
      cancelled = true;
      for (const cleanup of cleanupRef.current) cleanup();
      cleanupRef.current = [];
    };
  }, [armed, context, requestStillEligible]);

  const visibleMarkup = useMemo(
    () =>
      visible.map((candidate) => (
        <PromotionCard
          key={candidate.creativeId}
          candidate={candidate}
          context={context ?? { pageKey: "landing", path: "/", device: "desktop" }}
          onVisible={displayCandidate}
          onDismiss={dismissCandidate}
        />
      )),
    [visible, context, displayCandidate, dismissCandidate],
  );

  return (
    <main className="engagement-page">
      <style>{`
        .engagement-page { font-family: system-ui, sans-serif; padding: 2rem; max-width: 52rem; margin: 0 auto; }
        .engagement-shell { margin-top: 1.5rem; }
        .engagement-modal .engagement-card, .engagement-fullscreen .engagement-card {
          position: fixed; inset: 0; margin: auto; z-index: 50; width: min(90vw, 28rem);
          height: fit-content; background: white; border: 1px solid #222; padding: 1.5rem;
          box-shadow: 0 12px 40px rgba(0,0,0,0.25);
        }
        .engagement-banner .engagement-card, .engagement-inline .engagement-card {
          border: 1px solid #222; padding: 1rem; border-radius: 0.5rem;
        }
        .engagement-sticky_mobile .engagement-card {
          position: fixed; left: 0.75rem; right: 0.75rem; bottom: 0.75rem; z-index: 40;
          background: white; border: 1px solid #222; padding: 1rem;
        }
        .engagement-floating .engagement-card, .engagement-slide_in .engagement-card,
        .engagement-sidebar .engagement-card {
          position: fixed; right: 1rem; bottom: 1rem; z-index: 40; width: min(90vw, 22rem);
          background: white; border: 1px solid #222; padding: 1rem;
        }
        .engagement-actions { display: flex; gap: 0.75rem; align-items: center; margin-top: 0.75rem; }
        .engagement-action { padding: 0.5rem 0.75rem; }
        .engagement-close { margin-left: auto; padding: 0.5rem 0.75rem; }
        .engagement-meta { display: block; margin-top: 0.5rem; font-size: 0.75rem; color: #555; }
        @media (prefers-reduced-motion: reduce) {
          .engagement-card, .engagement-shell { animation: none !important; transition: none !important; }
        }
      `}</style>
      <h1>Engagement preview</h1>
      <p>
        This page asks the public engagement API which permitted promotions apply to{" "}
        <code>{context?.pageKey ?? "landing"}</code> on {context?.device ?? "desktop"}. A display is
        counted only after the card is visible; pausing a creative or closing the tab prevents
        pending triggers from counting an impression. Manage cookie choices on the{" "}
        <a href="/cookies">preferences page</a>.
      </p>
      <p role="status">{status}</p>
      {error ? <p role="alert">{error}</p> : null}
      {visibleMarkup}
      <p>
        <a href="/">Back to home</a>
      </p>
    </main>
  );
}
