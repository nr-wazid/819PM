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
  type SearchProviderClient,
  scoreSearchProjection,
  searchProviderNamespace,
  tokenizeSearchQuery,
} from "@sbp/core";
import {
  loadDocumentSearchRow,
  loadServiceSearchRow,
  type SearchAudience,
  type UnitOfWorkContext,
} from "@sbp/database";
import {
  actorHasAbility,
  evaluatePolicy,
  OWNER_BOOTSTRAP_SCOPE_KEY,
  type PolicySnapshot,
  resolveActiveFieldMasks,
} from "@sbp/permissions";
import { resolveCrmAccess } from "./crm";
import { canAccessChecklist } from "./documents/common";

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
  readonly kind: "page" | "destination" | "contact" | "service" | "document";
}

interface RankedCandidate extends CandidateProjection {
  readonly score: number;
}

function projectionString(projection: Record<string, unknown>, key: string): string {
  const value = projection[key];
  return typeof value === "string" ? value : "";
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
    readonly portalContactIds?: readonly string[];
    readonly provider?: SearchProviderClient | null;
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
  const policySnapshot: PolicySnapshot | null =
    input.scope === "staff" ? await tx.policy.getSnapshot() : null;
  const crmAccess =
    input.scope === "staff" && policySnapshot && input.userId
      ? resolveCrmAccess(policySnapshot, input.userId)
      : null;
  const destinationsById = new Map(
    SEARCH_STAFF_DESTINATIONS.map((destination) => [destination.id, destination]),
  );
  const portalContactIds = new Set(input.portalContactIds ?? []);
  const tokens = tokenizeSearchQuery(input.query);
  let providerSubjects: Set<string> | null = null;
  if (input.provider) {
    if (state.activeGeneration > 0) {
      const installation = await tx.installations.getSingleton();
      if (!installation) throw new Error("Installation is missing");
      const candidates = await input.provider.findCandidates({
        namespace: searchProviderNamespace(installation.id),
        audience: input.scope,
        generation: state.activeGeneration,
        locale: input.locale,
        query: input.query,
      });
      providerSubjects = new Set(
        candidates
          .filter((candidate) => candidate.locale === input.locale)
          .map((candidate) => candidate.subject),
      );
    } else {
      providerSubjects = new Set();
    }
  }
  const authorized: CandidateProjection[] = [];
  const ranked: RankedCandidate[] = [];

  for (const row of rows) {
    if (row.audience !== input.scope) continue;
    const projection = row.projection;
    const resourceType = projectionString(projection, "resourceType");
    let title: string;
    let body: string;
    let path: string;
    let kind: CandidateProjection["kind"];

    if (input.scope === "public") {
      if (resourceType === "service" || row.subject.startsWith("service:")) {
        const serviceId = row.subject.startsWith("service:")
          ? row.subject.slice("service:".length)
          : projectionString(projection, "resourceId");
        if (serviceId.length === 0) continue;
        const live = await loadServiceSearchRow(tx, { serviceId, locale: row.locale });
        if (!live || live.subject !== row.subject) continue;
        title = projectionString(live.projection, "title");
        body = projectionString(live.projection, "body");
        path = projectionString(live.projection, "path");
        if (title.length === 0 || path.length === 0) continue;
        kind = "service";
      } else {
        const rawTitle = projection.title;
        const rawBody = projection.body;
        const rawPath = projection.path;
        if (
          typeof rawTitle !== "string" ||
          rawTitle.length === 0 ||
          typeof rawBody !== "string" ||
          typeof rawPath !== "string" ||
          rawPath.length === 0
        ) {
          continue;
        }
        if (!liveManifest || !liveActive) continue;
        const page = liveManifest.pages.find(
          (entry) => entry.pageKey === row.subject && entry.locale === row.locale,
        );
        if (!page || page.access !== "public" || page.path !== rawPath) continue;
        const route = liveManifest.routes.find(
          (entry) =>
            entry.locale === row.locale && entry.path === page.path && entry.kind === "page",
        );
        if (!route) continue;
        title = rawTitle;
        body = rawBody;
        path = rawPath;
        kind = "page";
      }
    } else if (input.scope === "staff") {
      if (!policySnapshot || !input.userId) continue;
      if (resourceType === "contact" || row.subject.startsWith("contact:")) {
        const contactId = row.subject.startsWith("contact:")
          ? row.subject.slice("contact:".length)
          : projectionString(projection, "resourceId");
        if (contactId.length === 0 || !crmAccess) continue;
        const contact = await tx.crm.getContact(contactId);
        if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
        if (!crmAccess.hasAny || !crmAccess.canAccessContact(contact)) continue;
        const channels = await tx.crm.listChannels(contact.id);
        const masks = resolveActiveFieldMasks(policySnapshot, { userId: input.userId })
          .filter((mask) => mask.resourceType === "contact")
          .map((mask) => ({ fieldKey: mask.fieldKey, mode: mask.mode }));
        const masked = applyContactFieldMasks(
          { display: contact.display, fields: contact.fields },
          channels.map((channel) => ({
            kind: channel.kind,
            normalized: channel.normalized,
            verifiedAt: channel.verifiedAt,
          })),
          masks,
          { alwaysOmit: true },
        );
        title = masked.contact.display.length > 0 ? masked.contact.display : "Contact";
        body = contactSearchText({
          title,
          fields: masked.contact.fields,
          channels: masked.channels,
        });
        path = `/admin/crm?contact=${encodeURIComponent(contact.id)}`;
        kind = "contact";
      } else if (resourceType === "document" || row.subject.startsWith("document:")) {
        if (!actorHasAbility(policySnapshot, input.userId, "documents.review")) continue;
        const itemId = row.subject.startsWith("document:")
          ? row.subject.slice("document:".length)
          : projectionString(projection, "itemId");
        if (itemId.length === 0) continue;
        const live = await loadDocumentSearchRow(tx, {
          itemId,
          locale: row.locale,
          channel: "staff",
        });
        if (!live || live.subject !== row.subject) continue;
        const checklistId = projectionString(live.projection, "checklistId");
        const checklist = await tx.documents.getChecklist(checklistId);
        if (!checklist) continue;
        const contact = await tx.crm.getContact(checklist.contactId);
        if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
        if (!canAccessChecklist(policySnapshot, input.userId, checklist, contact)) continue;
        title = projectionString(live.projection, "title");
        body = projectionString(live.projection, "body");
        path = projectionString(live.projection, "path");
        if (title.length === 0 || path.length === 0) continue;
        kind = "document";
      } else {
        const rawTitle = projection.title;
        const rawBody = projection.body;
        const rawPath = projection.path;
        if (
          typeof rawTitle !== "string" ||
          rawTitle.length === 0 ||
          typeof rawBody !== "string" ||
          typeof rawPath !== "string" ||
          rawPath.length === 0
        ) {
          continue;
        }
        const destination = destinationsById.get(row.subject);
        if (!destination || destination.path !== rawPath) continue;
        const decision = evaluatePolicy(policySnapshot, {
          userId: input.userId,
          ability: destination.ability,
          scopeKey: OWNER_BOOTSTRAP_SCOPE_KEY,
        });
        if (!decision.allowed) continue;
        title = rawTitle;
        body = rawBody;
        path = rawPath;
        kind = "destination";
      }
    } else {
      if (!input.userId || portalContactIds.size === 0) continue;
      if (resourceType !== "document" && !row.subject.startsWith("document:")) continue;
      const itemId = row.subject.startsWith("document:")
        ? row.subject.slice("document:".length)
        : projectionString(projection, "itemId");
      if (itemId.length === 0) continue;
      const live = await loadDocumentSearchRow(tx, {
        itemId,
        locale: row.locale,
        channel: "portal",
      });
      if (!live || live.subject !== row.subject) continue;
      const checklistId = projectionString(live.projection, "checklistId");
      const checklist = await tx.documents.getChecklist(checklistId);
      if (!checklist) continue;
      if (!portalContactIds.has(checklist.contactId)) continue;
      const contact = await tx.crm.getContact(checklist.contactId);
      if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
      title = projectionString(live.projection, "title");
      body = projectionString(live.projection, "body");
      path = projectionString(live.projection, "path");
      if (title.length === 0 || path !== "/portal/documents") continue;
      kind = "document";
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
    if (score > 0 && (providerSubjects === null || providerSubjects.has(candidate.subject))) {
      ranked.push({ ...candidate, score });
    }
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
