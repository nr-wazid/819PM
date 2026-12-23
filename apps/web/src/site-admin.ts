import { createHash } from "node:crypto";
import {
  type SiteCookieCategory,
  type SiteLegalPage,
  type SiteScript,
  siteCookieCategorySchema,
  siteLegalPageSchema,
  siteScriptSchema,
} from "@sbp/contracts";
import type {
  SiteCookieCategoryRecord,
  SiteLegalPageRecord,
  SiteScriptRecord,
} from "@sbp/database";

export function normalizeScriptOrigin(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:") return null;
    if (url.username.length > 0 || url.password.length > 0) return null;
    if (url.pathname !== "/" || url.search.length > 0 || url.hash.length > 0) return null;
    if (url.hostname.length === 0) return null;
    return `${url.protocol}//${url.host.toLowerCase()}`;
  } catch {
    return null;
  }
}

export function computeScriptDigest(input: {
  provider: string;
  purpose: string;
  placement: string;
  origin: string;
  consentCategory: string;
}): string {
  return createHash("sha256")
    .update(
      [input.provider, input.purpose, input.placement, input.origin, input.consentCategory].join(
        "|",
      ),
    )
    .digest("hex");
}

export function cookieCategoryToContract(record: SiteCookieCategoryRecord): SiteCookieCategory {
  return siteCookieCategorySchema.parse({
    key: record.key,
    name: record.name,
    description: record.description,
    required: record.required,
    defaultEnabled: record.defaultEnabled,
    purpose: record.purpose,
    channel: record.channel,
    version: record.version,
    updatedAt: record.updatedAt,
  });
}

export function siteScriptToContract(record: SiteScriptRecord): SiteScript {
  return siteScriptSchema.parse({
    id: record.id,
    provider: record.provider,
    purpose: record.purpose,
    placement: record.placement,
    origin: record.origin,
    consentCategory: record.consentCategory,
    digest: record.digest,
    approved: record.approvedByUserId !== null,
    approvedByUserId: record.approvedByUserId,
    enabled: record.enabled,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });
}

export function siteLegalPageToContract(record: SiteLegalPageRecord): SiteLegalPage {
  return siteLegalPageSchema.parse({
    id: record.id,
    kind: record.kind,
    locale: record.locale,
    pageKey: record.pageKey,
    title: record.title,
    body: record.body,
    version: record.version,
    createdAt: record.createdAt,
  });
}

export function publicSiteScript(record: SiteScriptRecord) {
  return {
    id: record.id,
    provider: record.provider,
    purpose: record.purpose,
    placement: record.placement,
    origin: record.origin,
    digest: record.digest,
    consentCategory: record.consentCategory,
  };
}
