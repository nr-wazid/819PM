import { createHash } from "node:crypto";
import {
  type SearchItem,
  type SearchResponse,
  type SiteManifest,
  siteManifestSchema,
} from "@sbp/contracts";
import {
  applyContactFieldMasks,
  buildSearchSnippet,
  contactSearchText,
  matchedSearchTerms,
  SEARCH_STAFF_DESTINATIONS,
  scoreSearchProjection,
  tokenizeSearchQuery,
} from "@sbp/core";
import type { SearchAudience, UnitOfWorkContext } from "@sbp/database";
import {
  actorHasAbility,
  evaluatePolicy,
  OWNER_BOOTSTRAP_SCOPE_KEY,
  resolveActiveFieldMasks,
} from "@sbp/permissions";

export function searchTermKey(query: string): string {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, " ");
  const digest = createHash("sha256").update(normalized).digest("hex").slice(0, 16);
  return `t:${digest}`;
}

export function searchDayKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

export function encodeSearchCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), "utf8").toString("base64url");
}

export function decodeSearchCursor(cursor: string): number | null {
  try {
    const value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    if (value === null || typeof value !== "object") return null;
    const offset = (value as Record<string, unknown>).o;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 1) return null;
    return offset;
  } catch {
    return null;
  }
}

interface CandidateProjection {
  readonly subject: string;
  readonly locale: string;
  readonly path: string;
  readonly title: string;
  readonly body: string;
  readonly kind: "page" | "destination" | "contact";
}

interface RankedCandidate extends CandidateProjection {
  readonly score: number;
}

export async function runAuthorizedSearch(
  tx: UnitOfWorkContext,
  input: {
    readonly userId: string | null;
    readonly query: string;
    readonly locale: string;
    readonly scope: SearchAudience;
    readonly offset: number;
    readonly limit: number;
    readonly now: number;
  },
): Promise<SearchResponse> {
  const state = await tx.search.getIndexState(input.scope);
  const rows =
    state.activeGeneration > 0
      ? await tx.search.listRows({
          audience: input.scope,
          generation: state.activeGeneration,
          locale: input.locale,
        })
      : [];
  let liveManifest: SiteManifest | null = null;
  let liveActive = false;
  if (input.scope === "public") {
    const live = await tx.site.getLive();
    if (live.releaseId) {
      const release = await tx.site.getRelease(live.releaseId);
      if (
        release &&
        release.state === "active" &&
        (release.effectiveAt === null || release.effectiveAt <= input.now)
      ) {
        const raw = await tx.site.getReleaseManifest(live.releaseId);
        if (raw) {
          const parsed = siteManifestSchema.safeParse(raw);
          if (parsed.success) {
            liveManifest = parsed.data;
            liveActive = true;
          }
        }
      }
    }
  }
  const policySnapshot = input.scope === "staff" ? await tx.policy.getSnapshot() : null;
  const destinationsById = new Map(
    SEARCH_STAFF_DESTINATIONS.map((destination) => [destination.id, destination]),
  );
  const tokens = tokenizeSearchQuery(input.query);
  const authorized: CandidateProjection[] = [];
  const ranked: RankedCandidate[] = [];
  for (const row of rows) {
    if (row.audience !== input.scope) continue;
    const projection = row.projection;
    const rawTitle = projection.title;
    const rawBody = projection.body;
    const rawPath = projection.path;
    const isContactProjection = projection.resourceType === "contact";
    if (
      typeof rawTitle !== "string" ||
      rawTitle.length === 0 ||
      (!isContactProjection && typeof rawBody !== "string") ||
      typeof rawPath !== "string" ||
      rawPath.length === 0
    ) {
      continue;
    }
    let title: string = rawTitle;
    let body: string = typeof rawBody === "string" ? rawBody : "";
    let path: string = rawPath;
    let kind: CandidateProjection["kind"] = "page";
    if (input.scope === "public") {
      if (!liveManifest || !liveActive) continue;
      const page = liveManifest.pages.find(
        (entry) => entry.pageKey === row.subject && entry.locale === row.locale,
      );
      if (!page || page.access !== "public" || page.path !== path) continue;
      const route = liveManifest.routes.find(
        (entry) => entry.locale === row.locale && entry.path === page.path && entry.kind === "page",
      );
      if (!route) continue;
    } else if (projection.resourceType === "contact") {
      if (!policySnapshot || !input.userId) continue;
      const allowed =
        actorHasAbility(policySnapshot, input.userId, "contacts.read") ||
        actorHasAbility(policySnapshot, input.userId, "crm.manage");
      if (!allowed) continue;
      const contactId = row.subject.startsWith("contact:")
        ? row.subject.slice("contact:".length)
        : String(projection.resourceId ?? "");
      if (contactId.length === 0) continue;
      const display =
        typeof projection.display === "string" && projection.display.length > 0
          ? projection.display
          : title;
      const rawFields =
        projection.fields !== null &&
        typeof projection.fields === "object" &&
        !Array.isArray(projection.fields)
          ? (projection.fields as Record<string, unknown>)
          : {};
      const rawChannels = Array.isArray(projection.channels)
        ? projection.channels
            .filter((entry): entry is Record<string, unknown> => {
              if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return false;
              const record = entry as Record<string, unknown>;
              return typeof record.kind === "string" && typeof record.normalized === "string";
            })
            .map((entry) => ({
              kind: String(entry.kind),
              normalized: String(entry.normalized),
              verifiedAt: typeof entry.verifiedAt === "number" ? entry.verifiedAt : null,
            }))
        : [];
      const masks = resolveActiveFieldMasks(policySnapshot, { userId: input.userId })
        .filter((mask) => mask.resourceType === "contact")
        .map((mask) => ({ fieldKey: mask.fieldKey, mode: mask.mode }));
      const masked = applyContactFieldMasks({ display, fields: rawFields }, rawChannels, masks, {
        alwaysOmit: true,
      });
      title = masked.contact.display.length > 0 ? masked.contact.display : "Contact";
      body = contactSearchText({
        title,
        fields: masked.contact.fields,
        channels: masked.channels,
      });
      path = `/admin/crm?contact=${encodeURIComponent(contactId)}`;
      kind = "contact";
    } else {
      const destination = destinationsById.get(row.subject);
      if (!destination || destination.path !== path) continue;
      if (!policySnapshot || !input.userId) continue;
      const decision = evaluatePolicy(policySnapshot, {
        userId: input.userId,
        ability: destination.ability,
        scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
      });
      if (!decision.allowed) continue;
      kind = "destination";
    }
    const candidate: CandidateProjection = {
      subject: row.subject,
      locale: row.locale,
      path,
      title,
      body,
      kind,
    };
    authorized.push(candidate);
    const score = scoreSearchProjection(tokens, { title, body });
    if (score > 0) ranked.push({ ...candidate, score });
  }
  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const subject = a.subject.localeCompare(b.subject);
    if (subject !== 0) return subject;
    const locale = a.locale.localeCompare(b.locale);
    if (locale !== 0) return locale;
    return a.path.localeCompare(b.path);
  });
  const pageCandidates = ranked.slice(input.offset, input.offset + input.limit);
  const nextOffset = input.offset + pageCandidates.length;
  const next = nextOffset < ranked.length ? encodeSearchCursor(nextOffset) : null;
  const items: SearchItem[] = pageCandidates.map((candidate) => ({
    subject: candidate.subject,
    audience: input.scope,
    locale: candidate.locale,
    path: candidate.path,
    title: candidate.title,
    snippet: buildSearchSnippet(tokens, {
      title: candidate.title,
      body: candidate.body,
    }),
    matchedTerms: matchedSearchTerms(tokens, `${candidate.title} ${candidate.body}`),
  }));
  const firstToken = tokens[0] ?? "";
  const suggestions =
    items.length === 0 && firstToken.length > 0
      ? [
          ...new Set(
            authorized
              .filter((candidate) => candidate.title.toLowerCase().startsWith(firstToken))
              .map((candidate) => candidate.title),
          ),
        ].slice(0, 3)
      : [];
  const alternatives =
    items.length === 0
      ? authorized.slice(0, 3).map((candidate) => ({
          label: candidate.title,
          path: candidate.path,
          kind: candidate.kind,
        }))
      : [];
  return { items, next, suggestions, alternatives };
}
