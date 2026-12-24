import {
  localeTagSchema,
  searchClickRequestSchema,
  searchClickResponseSchema,
  searchRefreshRequestSchema,
  searchRefreshResponseSchema,
  searchReindexRequestSchema,
  searchReindexResponseSchema,
  searchResponseSchema,
  searchScopeSchema,
} from "@sbp/contracts";
import { createSearchProviderClient, newId, SearchProviderError } from "@sbp/core";
import { evaluatePolicy, OWNER_BOOTSTRAP_SCOPE_KEY } from "@sbp/permissions";
import type { Hono } from "hono";
import { PortalError, requirePortalAbility, requirePortalLinks } from "../../portal";
import { readPrivacySubjectCookie } from "../../privacy-subject";
import { decodeSearchCursor, runAuthorizedSearch, searchDayKey, searchTermKey } from "../../search";
import {
  type ApiDependencies,
  errorBody,
  requestTraceId,
  sendKnownError,
  TRACE_HEADER,
} from "../core";

export function registerSearchRoutes(app: Hono, deps?: Partial<ApiDependencies>): void {
  app.get("/search", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    const queryText = (c.req.query("q") ?? "").trim();
    if (queryText.length === 0 || queryText.length > 120) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "q must contain 1 to 120 characters.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const scopeParsed = searchScopeSchema.safeParse(c.req.query("scope") ?? "public");
    if (!scopeParsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "scope must be public, staff or portal.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const localeParam = c.req.query("locale");
    if (localeParam !== undefined && !localeTagSchema.safeParse(localeParam).success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "locale must be a lowercase locale tag.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const limitRaw = c.req.query("limit");
    const limit = limitRaw === undefined ? 10 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "limit must be an integer from 1 to 50.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const cursorRaw = c.req.query("cursor");
    let offset = 0;
    if (cursorRaw !== undefined) {
      const decoded = decodeSearchCursor(cursorRaw);
      if (decoded === null) {
        const { traceId, body } = errorBody(
          "INVALID_REQUEST",
          "cursor is invalid or expired.",
          false,
        );
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 400);
      }
      offset = decoded;
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      const scope = scopeParsed.data;
      if ((scope === "staff" || scope === "portal") && !session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      if (scope === "staff" || scope === "portal") {
        c.header("Cache-Control", "private, no-store");
      }
      const privacySubject = session
        ? `user:${session.user.id}`
        : readPrivacySubjectCookie(c.req.raw.headers, runtime.config.betterAuthSecret);
      const now = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      let result:
        | { readonly kind: "ok"; readonly response: ReturnType<typeof searchResponseSchema.parse> }
        | { readonly kind: "forbidden" }
        | { readonly kind: "invalid_locale" };
      try {
        const provider = createSearchProviderClient(
          runtime.config.searchProvider,
          runtime.config.betterAuthSecret,
        );
        result = await runtime.database.transaction(async (tx) => {
          let portalContactIds: string[] | undefined;
          if (scope === "portal" && session) {
            await requirePortalAbility(tx, session.user.id);
            const links = await requirePortalLinks(tx, {
              userId: session.user.id,
              userEmail: session.user.email,
            });
            portalContactIds = links.map((link) => link.contactId);
          }
          if (scope === "staff" && session) {
            const snapshot = await tx.policy.getSnapshot();
            const decision = evaluatePolicy(snapshot, {
              userId: session.user.id,
              ability: "search.query",
              scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
            });
            if (!decision.allowed) return { kind: "forbidden" as const };
          }
          const locales = await tx.localization.listLocales();
          const localeTag =
            localeParam ?? locales.find((entry) => entry.isDefault)?.tag ?? locales[0]?.tag ?? null;
          if (!localeTag || !locales.some((entry) => entry.tag === localeTag)) {
            return { kind: "invalid_locale" as const };
          }
          const response = await runAuthorizedSearch(tx, {
            userId: session?.user.id ?? null,
            query: queryText,
            locale: localeTag,
            scope,
            offset,
            limit,
            now,
            ...(portalContactIds !== undefined ? { portalContactIds } : {}),
            provider,
          });
          if (response.items.length > 0) {
            await tx.search.incrementMetric({
              day: searchDayKey(now),
              termKey: searchTermKey(queryText),
              scope,
              resultsDelta: response.items.length,
              clicksDelta: 0,
              at: now,
            });
          } else if (offset === 0 && privacySubject) {
            const decision = await tx.privacy.getDecision({
              subject: privacySubject,
              purpose: "analytics",
              channel: "web",
            });
            if (decision.effective === "granted") {
              await tx.search.incrementZeroResult({
                day: searchDayKey(now),
                scope,
                at: now,
              });
            }
          }
          return { kind: "ok" as const, response };
        });
      } catch (error) {
        if (error instanceof PortalError) return sendKnownError(c, traceId, error);
        if (error instanceof SearchProviderError) {
          const { traceId: errorTrace, body } = errorBody(
            "SEARCH_PROVIDER_UNAVAILABLE",
            "Search provider is unavailable.",
            error.retryable,
          );
          c.header(TRACE_HEADER, errorTrace);
          return c.json(body, 502);
        }
        throw error;
      }
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to staff search.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "invalid_locale") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      return c.json(searchResponseSchema.parse(result.response), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/search/reindex", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      payload = {};
    }
    const parsed = searchReindexRequestSchema.safeParse(payload ?? {});
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide an optional audience public, staff, portal or all.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const audience = parsed.data.audience ?? "all";
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "search.query",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const enqueued = await tx.jobs.enqueue({
          kind: "search.reindex",
          dedupeKey: `search.reindex:${audience}:${newId()}`,
          dueAt: at,
          payload: { audience, reason: "manual.reindex" },
          trace: traceId,
          now: at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "search.reindex.requested",
          targetKey: `search_index:${audience}`,
          outcome: "success",
          change: { audience, jobId: enqueued.job.id },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, jobId: enqueued.job.id };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to rebuild search indexes.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      return c.json(
        searchReindexResponseSchema.parse({
          jobId: result.jobId,
          audience,
          queued: true,
        }),
        202,
      );
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/search/refresh", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = searchRefreshRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide subject, locale and optional audience.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const session = await runtime.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        const { traceId, body } = errorBody("UNAUTHENTICATED", "Sign in to continue.", false);
        c.header(TRACE_HEADER, traceId);
        return c.json(body, 401);
      }
      const audience = parsed.data.audience ?? "public";
      const at = runtime.clock.nowMs();
      const traceId = requestTraceId(c);
      const result = await runtime.database.transaction(async (tx) => {
        const snapshot = await tx.policy.getSnapshot();
        const decision = evaluatePolicy(snapshot, {
          userId: session.user.id,
          ability: "search.query",
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) return { kind: "forbidden" as const };
        const locales = await tx.localization.listLocales();
        if (!locales.some((entry) => entry.tag === parsed.data.locale)) {
          return { kind: "invalid_locale" as const };
        }
        const enqueued = await tx.jobs.enqueue({
          kind: "search.update",
          dedupeKey: `search.update:${audience}:${parsed.data.subject}:${parsed.data.locale}:${newId()}`,
          dueAt: at,
          payload: {
            audience,
            subject: parsed.data.subject,
            locale: parsed.data.locale,
          },
          trace: traceId,
          now: at,
        });
        await tx.audit.append({
          actorKey: `user:${session.user.id}`,
          action: "search.refresh.requested",
          targetKey: `search_row:${audience}:${parsed.data.subject}:${parsed.data.locale}`,
          outcome: "success",
          change: { audience, jobId: enqueued.job.id },
          trace: traceId,
          at,
        });
        return { kind: "ok" as const, jobId: enqueued.job.id };
      });
      if (result.kind === "forbidden") {
        const { traceId: errorTrace, body } = errorBody(
          "FORBIDDEN",
          "You do not have access to refresh search indexes.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 403);
      }
      if (result.kind === "invalid_locale") {
        const { traceId: errorTrace, body } = errorBody(
          "INVALID_REQUEST",
          "Locale is not configured for this installation.",
          false,
        );
        c.header(TRACE_HEADER, errorTrace);
        return c.json(body, 400);
      }
      return c.json(searchRefreshResponseSchema.parse({ jobId: result.jobId }), 202);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });

  app.post("/search/clicks", async (c) => {
    if (!deps?.getRuntime) {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Request body must be valid JSON.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    const parsed = searchClickRequestSchema.safeParse(payload);
    if (!parsed.success) {
      const { traceId, body } = errorBody(
        "INVALID_REQUEST",
        "Provide a hashed termKey and scope.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 400);
    }
    try {
      const runtime = await deps.getRuntime();
      const at = runtime.clock.nowMs();
      await runtime.database.transaction(async (tx) => {
        await tx.search.incrementMetric({
          day: searchDayKey(at),
          termKey: parsed.data.termKey,
          scope: parsed.data.scope,
          resultsDelta: 0,
          clicksDelta: 1,
          at,
        });
      });
      return c.json(searchClickResponseSchema.parse({ recorded: true }), 200);
    } catch {
      const { traceId, body } = errorBody(
        "INTERNAL_ERROR",
        "The request could not be completed.",
        false,
      );
      c.header(TRACE_HEADER, traceId);
      return c.json(body, 500);
    }
  });
}
