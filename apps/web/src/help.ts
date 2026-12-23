import {
  type HelpArticle,
  type HelpArticleAction,
  type HelpGuide,
  type HelpGuideStep,
  type HelpProgressRequest,
  type HelpResponse,
  type HelpRouteAuditEntry,
  type HelpRouteAuditSource,
  type HelpRouteAuditStatus,
  helpArticleSchema,
  helpGuideSchema,
  helpProgressResponseSchema,
  helpResponseSchema,
  siteManifestSchema,
} from "@sbp/contracts";
import { normalizeSitePath } from "@sbp/core";
import type { HelpArticleRecord, HelpGuideRecord, UnitOfWorkContext } from "@sbp/database";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY } from "@sbp/permissions";

export const PLATFORM_VERSION = "1.0.0";

function compareVersions(left: string, right: string): number {
  const leftParts = left.split(".").map((part) => Number(part));
  const rightParts = right.split(".").map((part) => Number(part));
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const a = leftParts[index] ?? 0;
    const b = rightParts[index] ?? 0;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    if (a !== b) return a < b ? -1 : 1;
  }
  return 0;
}

export function matchesReleaseRange(range: string, version: string): boolean {
  const trimmed = range.trim();
  if (trimmed === "*" || trimmed.length === 0) return true;
  if (trimmed.startsWith(">=")) {
    return compareVersions(version, trimmed.slice(2).trim()) >= 0;
  }
  if (trimmed.startsWith("<=")) {
    return compareVersions(version, trimmed.slice(2).trim()) <= 0;
  }
  if (trimmed.startsWith(">")) {
    return compareVersions(version, trimmed.slice(1).trim()) > 0;
  }
  if (trimmed.startsWith("<")) {
    return compareVersions(version, trimmed.slice(1).trim()) < 0;
  }
  if (trimmed.includes("..")) {
    const [min, max] = trimmed.split("..");
    if (!min || !max) return false;
    return compareVersions(version, min.trim()) >= 0 && compareVersions(version, max.trim()) <= 0;
  }
  return compareVersions(version, trimmed) === 0;
}

interface HelpContextParts {
  readonly context: string;
  readonly surface: string;
  readonly errorCode: string | null;
}

function parseHelpContext(raw: string): HelpContextParts {
  const context = raw.trim().toLowerCase();
  const separator = context.indexOf(":");
  const surface = separator >= 0 ? context.slice(0, separator) || "general" : context || "general";
  const errorCode = separator >= 0 ? context.slice(separator + 1) || null : null;
  return { context: context.length > 0 ? context : "general", surface, errorCode };
}

interface AccessFilter {
  readonly activeModules: ReadonlySet<string>;
  readonly allowed: (ability: string) => boolean;
}

const KNOWN_ADMIN_ROUTES = new Set([
  "/account",
  "/account/mfa",
  "/admin/backups",
  "/admin/bookings",
  "/admin/brand",
  "/admin/business",
  "/admin/catalog",
  "/admin/cms",
  "/admin/crm",
  "/admin/developer",
  "/admin/documents",
  "/admin/health",
  "/admin/help",
  "/admin/invoices",
  "/admin/gift-cards",
  "/admin/loyalty",
  "/admin/referrals",
  "/admin/memberships",
  "/admin/jobs",
  "/admin/links",
  "/admin/localization",
  "/admin/media",
  "/admin/modules",
  "/admin/navigation",
  "/admin/payments",
  "/admin/orders",
  "/admin/presets",
  "/admin/quotes",
  "/admin/roles",
  "/admin/security",
  "/admin/seo",
  "/admin/setup",
  "/admin/site",
  "/admin/studio",
  "/admin/templates",
]);

interface HelpRouteState {
  readonly publicPaths: ReadonlySet<string>;
  readonly navigationPaths: ReadonlySet<string>;
  readonly checked: Map<
    string,
    { readonly kind: "admin" | "public"; readonly status: HelpRouteAuditStatus }
  >;
}

async function loadHelpRouteState(tx: UnitOfWorkContext): Promise<HelpRouteState> {
  const publicPaths = new Set<string>();
  const navigationPaths = new Set<string>();
  const live = await tx.site.getLive();
  if (live.releaseId) {
    const raw = await tx.site.getReleaseManifest(live.releaseId);
    const parsed = raw ? siteManifestSchema.safeParse(raw) : null;
    if (parsed?.success) {
      const manifest = parsed.data;
      for (const route of manifest.routes) {
        if (route.kind !== "page") continue;
        const page = manifest.pages.find(
          (entry) => entry.locale === route.locale && entry.path === route.path,
        );
        if (page && page.access === "public") publicPaths.add(route.path);
      }
      for (const menu of manifest.menus) {
        for (const target of menu.targets) {
          if (!target.destination || !target.destination.startsWith("/")) continue;
          const pathOnly = target.destination.split(/[?#]/)[0] ?? target.destination;
          const normalized = normalizeSitePath(pathOnly);
          if (normalized !== null) navigationPaths.add(normalized);
        }
      }
    }
  }
  const checked = new Map<
    string,
    { readonly kind: "admin" | "public"; readonly status: HelpRouteAuditStatus }
  >();
  return { publicPaths, navigationPaths, checked };
}

function checkHelpRoute(
  state: HelpRouteState,
  href: string,
): { readonly kind: "admin" | "public"; readonly status: HelpRouteAuditStatus } {
  const cached = state.checked.get(href);
  if (cached) return cached;
  const trimmed = href.trim();
  let result: { readonly kind: "admin" | "public"; readonly status: HelpRouteAuditStatus };
  if (trimmed.length === 0 || /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) {
    result = { kind: "public", status: "route_not_found" };
  } else {
    const pathOnly = trimmed.split(/[?#]/)[0] ?? trimmed;
    const normalized = normalizeSitePath(pathOnly);
    if (normalized === null) {
      result = { kind: "public", status: "route_not_found" };
    } else {
      const admin =
        normalized === "/admin" ||
        normalized.startsWith("/admin/") ||
        normalized === "/account" ||
        normalized.startsWith("/account/");
      if (admin) {
        result = {
          kind: "admin",
          status: KNOWN_ADMIN_ROUTES.has(normalized) ? "ok" : "route_not_found",
        };
      } else if (!state.publicPaths.has(normalized)) {
        result = { kind: "public", status: "route_not_found" };
      } else if (!state.navigationPaths.has(normalized)) {
        result = { kind: "public", status: "navigation_missing" };
      } else {
        result = { kind: "public", status: "ok" };
      }
    }
  }
  state.checked.set(href, result);
  return result;
}

function filterActions(
  rawActions: readonly Record<string, unknown>[],
  filter: AccessFilter,
  routeState: HelpRouteState,
): HelpArticleAction[] {
  const actions: HelpArticleAction[] = [];
  for (const action of rawActions) {
    const label = action.label;
    const href = action.href;
    if (
      typeof label !== "string" ||
      label.length === 0 ||
      typeof href !== "string" ||
      href.length === 0
    ) {
      continue;
    }
    const moduleKey = typeof action.moduleKey === "string" ? action.moduleKey : null;
    if (moduleKey !== null && !filter.activeModules.has(moduleKey)) continue;
    const ability = typeof action.ability === "string" ? action.ability : null;
    if (ability !== null && !filter.allowed(ability)) continue;
    if (checkHelpRoute(routeState, href).status !== "ok") continue;
    actions.push({ label, href });
  }
  return actions;
}

async function loadAccessFilter(tx: UnitOfWorkContext, userId: string): Promise<AccessFilter> {
  const modules = await tx.modules.list();
  const activeModules = new Set(
    modules.filter((entry) => entry.activation.state === "active").map((entry) => entry.key),
  );
  const snapshot = await tx.policy.getSnapshot();
  const allowed = (ability: string): boolean =>
    evaluatePolicy(snapshot, {
      userId,
      ability,
      scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
    }).allowed;
  return { activeModules, allowed };
}

interface ParsedGuideStep extends HelpGuideStep {
  readonly rawAction: Record<string, unknown> | null;
}

function parseGuideSteps(record: HelpGuideRecord): ParsedGuideStep[] {
  const steps: ParsedGuideStep[] = [];
  for (const raw of record.steps) {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    if (
      typeof entry.id !== "string" ||
      entry.id.length === 0 ||
      typeof entry.title !== "string" ||
      typeof entry.instruction !== "string"
    ) {
      continue;
    }
    const verifyRaw = entry.verify;
    const verify =
      verifyRaw === "setup_preview_passed" ||
      verifyRaw === "live_release_active" ||
      verifyRaw === "booking_confirmed" ||
      verifyRaw === "backup_verified_restore"
        ? verifyRaw
        : "acknowledge";
    const rawAction =
      entry.action !== null && typeof entry.action === "object" && !Array.isArray(entry.action)
        ? (entry.action as Record<string, unknown>)
        : null;
    steps.push({
      id: entry.id,
      title: entry.title,
      instruction: entry.instruction,
      verify,
      action: null,
      rawAction,
    });
  }
  return steps;
}

function publicStep(
  step: ParsedGuideStep | null,
  filter: AccessFilter,
  routeState: HelpRouteState,
): HelpGuideStep | null {
  if (!step) return null;
  return {
    id: step.id,
    title: step.title,
    instruction: step.instruction,
    verify: step.verify,
    action: step.rawAction
      ? (filterActions([step.rawAction], filter, routeState)[0] ?? null)
      : null,
  };
}

function collectHelpRouteAudit(
  articleRecords: readonly HelpArticleRecord[],
  guideRecords: readonly HelpGuideRecord[],
  filter: AccessFilter,
  routeState: HelpRouteState,
): HelpRouteAuditEntry[] {
  const entries = new Map<
    string,
    {
      href: string;
      kind: "admin" | "public";
      status: HelpRouteAuditStatus;
      sources: HelpRouteAuditSource[];
      modules: Set<string>;
      abilities: Set<string>;
    }
  >();
  const add = (raw: Record<string, unknown> | null, source: HelpRouteAuditSource) => {
    if (!raw) return;
    const label = raw.label;
    const href = raw.href;
    if (
      typeof label !== "string" ||
      label.length === 0 ||
      typeof href !== "string" ||
      href.length === 0
    ) {
      return;
    }
    const moduleKey = typeof raw.moduleKey === "string" ? raw.moduleKey : null;
    if (moduleKey !== null && !filter.activeModules.has(moduleKey)) return;
    const ability = typeof raw.ability === "string" ? raw.ability : null;
    if (ability !== null && !filter.allowed(ability)) return;
    const check = checkHelpRoute(routeState, href);
    const key = `${check.kind}:${href}`;
    let entry = entries.get(key);
    if (!entry) {
      entry = {
        href,
        kind: check.kind,
        status: check.status,
        sources: [],
        modules: new Set(),
        abilities: new Set(),
      };
      entries.set(key, entry);
    }
    if (
      !entry.sources.some(
        (existing) =>
          existing.source === source.source &&
          existing.key === source.key &&
          existing.locale === source.locale &&
          existing.stepId === source.stepId,
      )
    ) {
      entry.sources.push(source);
    }
    if (moduleKey !== null) entry.modules.add(moduleKey);
    if (ability !== null) entry.abilities.add(ability);
  };
  for (const record of articleRecords) {
    for (const action of record.actions) {
      add(action, {
        source: "article",
        key: record.key,
        locale: record.locale,
        stepId: null,
      });
    }
  }
  for (const record of guideRecords) {
    for (const step of parseGuideSteps(record)) {
      if (step.rawAction) {
        add(step.rawAction, {
          source: "guide",
          key: record.key,
          locale: null,
          stepId: step.id,
        });
      }
    }
  }
  return [...entries.values()]
    .map((entry) => ({
      href: entry.href,
      kind: entry.kind,
      status: entry.status,
      sources: [...entry.sources].sort((a, b) =>
        `${a.source}:${a.key}:${a.locale ?? ""}:${a.stepId ?? ""}`.localeCompare(
          `${b.source}:${b.key}:${b.locale ?? ""}:${b.stepId ?? ""}`,
        ),
      ),
      requiredModules: [...entry.modules].sort(),
      requiredAbilities: [...entry.abilities].sort(),
    }))
    .sort((a, b) => `${a.kind}:${a.href}`.localeCompare(`${b.kind}:${b.href}`));
}

function guideRequires(record: HelpGuideRecord): {
  modules: string[];
  abilities: string[];
} {
  const raw = record.requires;
  const modules = Array.isArray(raw.modules)
    ? raw.modules.filter((entry): entry is string => typeof entry === "string")
    : [];
  const abilities = Array.isArray(raw.abilities)
    ? raw.abilities.filter((entry): entry is string => typeof entry === "string")
    : [];
  return { modules, abilities };
}

function guideRequiresSatisfied(
  requires: { modules: readonly string[]; abilities: readonly string[] },
  filter: AccessFilter,
): boolean {
  return (
    requires.modules.every((key) => filter.activeModules.has(key)) &&
    requires.abilities.every((ability) => filter.allowed(ability))
  );
}

export function selectActiveGuides(records: readonly HelpGuideRecord[]): HelpGuideRecord[] {
  const chosen = new Map<string, HelpGuideRecord>();
  for (const record of records) {
    if (!matchesReleaseRange(record.releaseRange, PLATFORM_VERSION)) continue;
    if (!chosen.has(record.key)) chosen.set(record.key, record);
  }
  return [...chosen.values()];
}

export async function resolveHelp(
  tx: UnitOfWorkContext,
  input: {
    readonly userId: string;
    readonly context: string;
    readonly requestedLocale: string;
    readonly appUrl?: string;
  },
): Promise<HelpResponse> {
  const parsed = parseHelpContext(input.context);
  const filter = await loadAccessFilter(tx, input.userId);
  const routeState = await loadHelpRouteState(tx);
  const locales = await tx.localization.listLocales();
  const defaultLocale = locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? "en";
  const articleRecords = await tx.help.listArticles();
  const activeGuideRecords = selectActiveGuides(await tx.help.listGuides());
  const guideRecords = activeGuideRecords.filter((record) =>
    guideRequiresSatisfied(guideRequires(record), filter),
  );
  const routeAudit = collectHelpRouteAudit(articleRecords, guideRecords, filter, routeState);
  const candidates = articleRecords.filter(
    (record) =>
      matchesReleaseRange(record.releaseRange, PLATFORM_VERSION) &&
      (record.surface === "any" || record.surface === parsed.surface) &&
      record.requiresModules.every((moduleKey) => filter.activeModules.has(moduleKey)) &&
      record.requiresAbilities.every((ability) => filter.allowed(ability)),
  );
  let pool: HelpArticleRecord[];
  if (parsed.errorCode !== null) {
    const exact = candidates.filter((record) => record.errorCode === parsed.errorCode);
    pool = exact.length > 0 ? exact : candidates.filter((record) => record.errorCode === null);
  } else {
    pool = candidates.filter((record) => record.errorCode === null);
  }
  const keys = [...new Set(pool.map((record) => record.key))].sort();
  const articles: HelpArticle[] = [];
  for (const key of keys) {
    const exact = pool.find(
      (record) => record.key === key && record.locale === input.requestedLocale,
    );
    const fallback =
      exact === undefined
        ? pool.find((record) => record.key === key && record.locale === defaultLocale)
        : undefined;
    const chosen = exact ?? fallback;
    if (!chosen) continue;
    const actions = filterActions(chosen.actions, filter, routeState);
    articles.push(
      helpArticleSchema.parse({
        key: chosen.key,
        locale: exact ? input.requestedLocale : defaultLocale,
        releaseRange: chosen.releaseRange,
        surface: chosen.surface,
        errorCode: chosen.errorCode,
        title: chosen.title,
        body: chosen.body,
        source: "library",
        missingTranslation: exact === undefined,
        fallbackLocale: exact ? null : defaultLocale,
        actions,
      }),
    );
  }
  if (articles.length === 0) {
    const localActions = filterActions(
      [{ label: "Open help center", href: "/admin/help", ability: "help.read" }],
      filter,
      routeState,
    );
    articles.push(
      helpArticleSchema.parse({
        key: "local-docs-fallback",
        locale: input.requestedLocale,
        releaseRange: "*",
        surface: parsed.surface,
        errorCode: parsed.errorCode,
        title: "Local help documentation",
        body: "Local help remains available offline. Review the failed check details, confirm your saved draft, and follow the local setup, templates and publishing guides. No external network service is required.",
        source: "local-fallback",
        missingTranslation: false,
        fallbackLocale: null,
        actions: localActions,
      }),
    );
  }
  articles.sort((a, b) => {
    if (a.missingTranslation !== b.missingTranslation) return a.missingTranslation ? 1 : -1;
    return a.key.localeCompare(b.key);
  });
  const guides: HelpGuide[] = [];
  for (const record of guideRecords) {
    const requires = guideRequires(record);
    if (!guideRequiresSatisfied(requires, filter)) continue;
    const parsedSteps = parseGuideSteps(record);
    if (parsedSteps.length === 0) continue;
    const progressRecord = await tx.help.getProgress(input.userId, record.key);
    const storedStep = progressRecord?.step ?? parsedSteps[0]?.id ?? "complete";
    const completed = storedStep === "complete";
    const currentStep = completed
      ? "complete"
      : parsedSteps.some((step) => step.id === storedStep)
        ? storedStep
        : (parsedSteps[0]?.id ?? "complete");
    const steps = parsedSteps.map((step) => publicStep(step, filter, routeState) as HelpGuideStep);
    guides.push(
      helpGuideSchema.parse({
        key: record.key,
        version: record.version,
        releaseRange: record.releaseRange,
        title: record.title,
        requires,
        steps,
        progress: { step: currentStep, completed },
      }),
    );
  }
  const missingTranslation =
    articles.some((article) => article.missingTranslation) ||
    (articles.some((article) => article.source === "local-fallback") &&
      input.requestedLocale !== defaultLocale);
  return helpResponseSchema.parse({
    context: parsed.context,
    locale: input.requestedLocale,
    requestedLocale: input.requestedLocale,
    missingTranslation,
    articles,
    guides,
    routeAudit,
  });
}

export type HelpProgressOutcome =
  | { readonly status: "not_found" }
  | { readonly status: "outdated" }
  | { readonly status: "unverified" }
  | {
      readonly status: "ok";
      readonly response: ReturnType<typeof helpProgressResponseSchema.parse>;
    };

export async function advanceHelpProgress(
  tx: UnitOfWorkContext,
  input: {
    readonly userId: string;
    readonly request: HelpProgressRequest;
    readonly at: number;
    readonly traceId: string;
  },
): Promise<HelpProgressOutcome> {
  const filter = await loadAccessFilter(tx, input.userId);
  const routeState = await loadHelpRouteState(tx);
  const record =
    selectActiveGuides(await tx.help.listGuides()).find(
      (guide) => guide.key === input.request.guideKey,
    ) ?? null;
  if (!record) return { status: "not_found" };
  const requires = guideRequires(record);
  if (!guideRequiresSatisfied(requires, filter)) return { status: "not_found" };
  const steps = parseGuideSteps(record);
  if (steps.length === 0) return { status: "not_found" };
  const firstStep = steps[0] as ParsedGuideStep;
  if (input.request.action === "reset") {
    const saved = await tx.help.saveProgress({
      userId: input.userId,
      guideKey: record.key,
      step: firstStep.id,
      at: input.at,
    });
    return {
      status: "ok",
      response: helpProgressResponseSchema.parse({
        guideKey: record.key,
        step: saved.step,
        completed: false,
        nextStep: publicStep(firstStep, filter, routeState),
      }),
    };
  }
  const progress = await tx.help.getProgress(input.userId, record.key);
  const current = progress?.step ?? firstStep.id;
  if (current === "complete") {
    return {
      status: "ok",
      response: helpProgressResponseSchema.parse({
        guideKey: record.key,
        step: "complete",
        completed: true,
        nextStep: null,
      }),
    };
  }
  if (input.request.step !== current) return { status: "outdated" };
  const currentIndex = steps.findIndex((step) => step.id === current);
  if (currentIndex < 0) return { status: "outdated" };
  const currentStep = steps[currentIndex] as ParsedGuideStep;
  if (input.request.action === "advance") {
    let verified = currentStep.verify === "acknowledge";
    if (currentStep.verify === "setup_preview_passed") {
      const check = await tx.setup.getCheck("preview");
      verified = check?.status === "passed";
    } else if (currentStep.verify === "live_release_active") {
      const live = await tx.site.getLive();
      if (live.releaseId) {
        const release = await tx.site.getRelease(live.releaseId);
        const raw = await tx.site.getReleaseManifest(live.releaseId);
        verified =
          release?.state === "active" &&
          raw !== null &&
          Array.isArray(raw.pages) &&
          raw.pages.length > 0;
      }
    } else if (currentStep.verify === "booking_confirmed") {
      const confirmed = await tx.booking.listBookings({ status: "confirmed", limit: 1 });
      verified = confirmed.length > 0;
    } else if (currentStep.verify === "backup_verified_restore") {
      const restore = await tx.backup.latestVerifiedRestore();
      verified = restore !== null;
    }
    if (!verified) return { status: "unverified" };
  }
  const nextStep = steps[currentIndex + 1] ?? null;
  const nextValue = nextStep?.id ?? "complete";
  const saved = await tx.help.saveProgress({
    userId: input.userId,
    guideKey: record.key,
    step: nextValue,
    at: input.at,
  });
  if (nextValue === "complete" && progress?.step !== "complete") {
    const aggregateType = "guide_progress";
    const aggregateId = `${input.userId}:${record.key}`;
    const streamSequence = await tx.outbox.nextStreamSequence(aggregateType, aggregateId);
    await tx.outbox.append({
      aggregateType,
      aggregateId,
      streamSequence,
      eventType: "guide.completed",
      eventVersion: 1,
      occurredAt: input.at,
      trace: input.traceId,
      payload: { guideId: record.key, userId: input.userId },
      availableAt: input.at,
    });
    await tx.audit.append({
      actorKey: `user:${input.userId}`,
      action: "guide.completed",
      targetKey: `help_walkthrough:${record.key}`,
      outcome: "success",
      change: { guideKey: record.key, stepCount: steps.length },
      trace: input.traceId,
      at: input.at,
    });
  }
  return {
    status: "ok",
    response: helpProgressResponseSchema.parse({
      guideKey: record.key,
      step: saved.step,
      completed: saved.step === "complete",
      nextStep: publicStep(nextStep, filter, routeState),
    }),
  };
}
