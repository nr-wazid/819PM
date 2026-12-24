import { createHash, createHmac } from "node:crypto";
import { tokenizeSearchQuery } from "./search";

export type SearchProviderKind = "native" | "meilisearch" | "typesense";
export type SearchProviderAudience = "public" | "staff" | "portal";

export interface SearchProviderSettings {
  readonly kind: SearchProviderKind;
  readonly baseUrl: string | null;
  readonly apiKey: string | null;
  readonly pageSize: number;
}

export interface SearchProviderSettingsParse {
  readonly settings: SearchProviderSettings;
  readonly errors: readonly string[];
}

export interface SearchProviderCandidate {
  readonly subject: string;
  readonly locale: string;
}

export interface SearchProviderRow {
  readonly subject: string;
  readonly locale: string;
  readonly projection: Record<string, unknown>;
}

export interface SearchProviderDocument {
  readonly id: string;
  readonly subject: string;
  readonly locale: string;
  readonly generation: number;
  readonly tokens: readonly string[];
}

export interface SearchProviderClient {
  readonly kind: "meilisearch" | "typesense";
  syncGeneration(input: {
    readonly namespace: string;
    readonly audience: SearchProviderAudience;
    readonly generation: number;
    readonly rows: readonly SearchProviderRow[];
  }): Promise<void>;
  upsertRow(input: {
    readonly namespace: string;
    readonly audience: SearchProviderAudience;
    readonly generation: number;
    readonly subject: string;
    readonly locale: string;
    readonly projection: Record<string, unknown>;
  }): Promise<void>;
  deleteRow(input: {
    readonly namespace: string;
    readonly audience: SearchProviderAudience;
    readonly generation: number;
    readonly subject: string;
    readonly locale: string;
  }): Promise<void>;
  pruneGenerations(input: {
    readonly namespace: string;
    readonly audience: SearchProviderAudience;
    readonly keepGeneration: number;
  }): Promise<void>;
  findCandidates(input: {
    readonly namespace: string;
    readonly audience: SearchProviderAudience;
    readonly generation: number;
    readonly locale: string;
    readonly query: string;
  }): Promise<readonly SearchProviderCandidate[]>;
}

export class SearchProviderError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  constructor(code: string, message: string, retryable = true) {
    super(message);
    this.name = "SearchProviderError";
    this.code = code;
    this.retryable = retryable;
  }
}

export const DEFAULT_SEARCH_PROVIDER_PAGE_SIZE = 50;
export const MAX_SEARCH_PROVIDER_PAGE_SIZE = 200;
export const SEARCH_PROVIDER_MAX_TOKEN_LENGTH = 120;
const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_TASK_TIMEOUT_MS = 10_000;
const DEFAULT_POLL_MS = 25;
const MAX_PROVIDER_PAGES = 1_000;
const MAX_BATCH_DOCUMENTS = 100;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

interface ProviderClientOptions {
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
  readonly pollMs?: number;
  readonly taskTimeoutMs?: number;
}

function validateHttpUrl(
  value: string | undefined,
  envName: string,
): { readonly url: string | null; readonly error: string | null } {
  const trimmed = (value ?? "").trim();
  if (trimmed.length === 0) {
    return { url: null, error: `${envName} is required when that search provider is selected.` };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { url: null, error: `${envName} must be an absolute http(s) URL.` };
    }
    if (parsed.username.length > 0 || parsed.password.length > 0) {
      return { url: null, error: `${envName} must not include credentials.` };
    }
    return { url: parsed.toString().replace(/\/+$/, ""), error: null };
  } catch {
    return { url: null, error: `${envName} must be an absolute http(s) URL.` };
  }
}

export function parseSearchProviderSettings(
  env: Readonly<Record<string, string | undefined>>,
): SearchProviderSettingsParse {
  const errors: string[] = [];
  const rawKind = (env.SEARCH_PROVIDER ?? "native").trim().toLowerCase();
  const kind: SearchProviderKind =
    rawKind === "native" || rawKind === "meilisearch" || rawKind === "typesense"
      ? rawKind
      : "native";
  if (kind !== rawKind) {
    errors.push("SEARCH_PROVIDER must be native, meilisearch or typesense.");
  }
  let pageSize = DEFAULT_SEARCH_PROVIDER_PAGE_SIZE;
  if (env.SEARCH_PROVIDER_PAGE_SIZE !== undefined) {
    const raw = env.SEARCH_PROVIDER_PAGE_SIZE.trim();
    if (!/^[1-9]\d{0,3}$/.test(raw) || Number(raw) > MAX_SEARCH_PROVIDER_PAGE_SIZE) {
      errors.push(
        `SEARCH_PROVIDER_PAGE_SIZE must be an integer between 1 and ${MAX_SEARCH_PROVIDER_PAGE_SIZE}.`,
      );
    } else {
      pageSize = Number(raw);
    }
  }
  if (kind === "native") {
    return {
      settings: { kind, baseUrl: null, apiKey: null, pageSize },
      errors,
    };
  }
  const urlName = kind === "meilisearch" ? "MEILISEARCH_URL" : "TYPESENSE_URL";
  const keyName = kind === "meilisearch" ? "MEILISEARCH_API_KEY" : "TYPESENSE_API_KEY";
  const urlResult = validateHttpUrl(env[urlName], urlName);
  if (urlResult.error) errors.push(urlResult.error);
  const apiKey = (env[keyName] ?? "").trim();
  if (apiKey.length === 0)
    errors.push(`${keyName} is required when that search provider is selected.`);
  else if (apiKey.length > 512) errors.push(`${keyName} must not exceed 512 characters.`);
  return {
    settings: {
      kind,
      baseUrl: urlResult.url,
      apiKey: apiKey.length > 0 && apiKey.length <= 512 ? apiKey : null,
      pageSize,
    },
    errors,
  };
}

function assertTokenSecret(secret: string): void {
  if (typeof secret !== "string" || secret.length === 0) {
    throw new SearchProviderError(
      "missing_token_secret",
      "Search provider token keys require a configured secret.",
      false,
    );
  }
}

export function searchProviderTokenKey(token: string, secret: string): string {
  assertTokenSecret(secret);
  return createHmac("sha256", secret).update(token, "utf8").digest("hex").slice(0, 24);
}

export function searchProviderQueryTokenKeys(query: string, secret: string): string[] {
  assertTokenSecret(secret);
  const tokens = tokenizeSearchQuery(query);
  return [...new Set(tokens.map((token) => searchProviderTokenKey(token, secret)))].sort();
}

export function searchProviderTextTokenKeys(text: string, secret: string): string[] {
  assertTokenSecret(secret);
  const keys = new Set<string>();
  const lowered = text.toLowerCase();
  for (const word of lowered.split(/[^\p{L}\p{N}]+/u)) {
    if (word.length === 0) continue;
    for (let start = 0; start < word.length; start += 1) {
      const remaining = word.length - start;
      const maxLength = Math.min(remaining, SEARCH_PROVIDER_MAX_TOKEN_LENGTH);
      for (let length = 1; length <= maxLength; length += 1) {
        keys.add(searchProviderTokenKey(word.slice(start, start + length), secret));
      }
    }
  }
  return [...keys].sort();
}

export function searchProviderNamespace(installationId: string): string {
  const trimmed = installationId.trim();
  if (trimmed.length === 0) {
    throw new SearchProviderError(
      "invalid_installation",
      "Search provider namespace requires an installation id.",
      false,
    );
  }
  return createHash("sha256").update(trimmed, "utf8").digest("hex").slice(0, 16);
}

export function searchProviderIndexName(
  namespace: string,
  audience: SearchProviderAudience,
): string {
  if (!/^[a-z0-9]+$/.test(namespace)) {
    throw new SearchProviderError(
      "invalid_namespace",
      "Search provider namespace must be lowercase alphanumeric.",
      false,
    );
  }
  return `sbp_${namespace}_${audience}`;
}

export function searchProviderDocumentId(
  subject: string,
  locale: string,
  generation: number,
): string {
  const digest = createHash("sha256")
    .update(`${generation}\u0000${locale}\u0000${subject}`, "utf8")
    .digest("hex")
    .slice(0, 40);
  return `d${digest}_${generation}`;
}

function scalarText(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "number" || typeof value === "boolean") return [String(value)];
  if (Array.isArray(value)) return value.flatMap(scalarText);
  if (value !== null && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap(scalarText);
  }
  return [];
}

export function searchProviderProjectionText(projection: Record<string, unknown>): string {
  const title = typeof projection.title === "string" ? projection.title : "";
  const resourceType =
    typeof projection.resourceType === "string"
      ? projection.resourceType
      : typeof projection.kind === "string"
        ? projection.kind
        : "";
  if (resourceType === "contact") {
    const display = typeof projection.display === "string" ? projection.display : title;
    const fields =
      projection.fields !== null &&
      typeof projection.fields === "object" &&
      !Array.isArray(projection.fields)
        ? (projection.fields as Record<string, unknown>)
        : {};
    const channels = Array.isArray(projection.channels) ? projection.channels : [];
    const channelText: string[] = [];
    for (const rawChannel of channels) {
      if (rawChannel === null || typeof rawChannel !== "object" || Array.isArray(rawChannel))
        continue;
      const channel = rawChannel as Record<string, unknown>;
      if (typeof channel.kind === "string") channelText.push(channel.kind);
      if (typeof channel.normalized === "string") channelText.push(channel.normalized);
    }
    return [title.length > 0 ? title : display, ...scalarText(fields), ...channelText]
      .filter((entry) => entry.length > 0)
      .join(" ");
  }
  const body = typeof projection.body === "string" ? projection.body : "";
  return [title, body].filter((entry) => entry.length > 0).join(" ");
}

export function buildSearchProviderDocument(input: {
  readonly subject: string;
  readonly locale: string;
  readonly generation: number;
  readonly projection: Record<string, unknown>;
  readonly tokenSecret: string;
}): SearchProviderDocument {
  return {
    id: searchProviderDocumentId(input.subject, input.locale, input.generation),
    subject: input.subject,
    locale: input.locale,
    generation: input.generation,
    tokens: searchProviderTextTokenKeys(
      searchProviderProjectionText(input.projection),
      input.tokenSecret,
    ),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown, context: string): JsonRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new SearchProviderError(
      "provider_invalid_response",
      `Search provider returned invalid ${context} data.`,
      false,
    );
  }
  return value as JsonRecord;
}

function createClientCommon(settings: SearchProviderSettings, options: ProviderClientOptions) {
  if (!settings.baseUrl || !settings.apiKey) {
    throw new SearchProviderError(
      "provider_unconfigured",
      "Search provider requires a base URL and API key.",
      false,
    );
  }
  const baseUrl = settings.baseUrl;
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const taskTimeoutMs = options.taskTimeoutMs ?? DEFAULT_TASK_TIMEOUT_MS;
  const pageSize = Math.min(
    MAX_SEARCH_PROVIDER_PAGE_SIZE,
    Math.max(1, Math.trunc(settings.pageSize)),
  );
  async function rawRequest(
    path: string,
    init: RequestInit,
    headers: Record<string, string>,
    optionsForRequest: {
      readonly allowNotFound?: boolean;
      readonly notFoundCode?: string;
      readonly rawText?: boolean;
    } = {},
  ): Promise<unknown | null> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      throw new SearchProviderError(
        name === "TimeoutError" || name === "AbortError"
          ? "provider_timeout"
          : "provider_unreachable",
        name === "TimeoutError" || name === "AbortError"
          ? "Search provider timed out."
          : "Search provider could not be reached.",
        true,
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new SearchProviderError(
        "provider_unauthorized",
        "Search provider rejected credentials.",
        false,
      );
    }
    if (optionsForRequest.allowNotFound === true && response.status === 404) {
      return null;
    }
    if (!response.ok) {
      if (response.status === 404 && optionsForRequest.notFoundCode) {
        throw new SearchProviderError(
          optionsForRequest.notFoundCode,
          "Search provider index was not found.",
          false,
        );
      }
      throw new SearchProviderError(
        "provider_http_error",
        `Search provider returned HTTP ${response.status}.`,
        response.status >= 500 || response.status === 429,
      );
    }
    if (optionsForRequest.rawText === true) {
      try {
        return await response.text();
      } catch {
        throw new SearchProviderError(
          "provider_invalid_response",
          "Search provider response could not be read.",
          false,
        );
      }
    }
    try {
      return await response.json();
    } catch {
      throw new SearchProviderError(
        "provider_invalid_response",
        "Search provider response was not JSON.",
        false,
      );
    }
  }
  return { rawRequest, pageSize, pollMs, taskTimeoutMs };
}

function createMeilisearchClient(
  settings: SearchProviderSettings,
  tokenSecret: string,
  options: ProviderClientOptions,
): SearchProviderClient {
  const { rawRequest, pageSize, pollMs, taskTimeoutMs } = createClientCommon(settings, options);
  const headers = { authorization: `Bearer ${settings.apiKey ?? ""}` };
  const configured = new Set<string>();

  async function waitTask(value: unknown): Promise<void> {
    const record = asRecord(value, "task");
    const taskUid = record.taskUid;
    if (typeof taskUid !== "number" || !Number.isSafeInteger(taskUid) || taskUid < 0) {
      throw new SearchProviderError(
        "provider_invalid_response",
        "Meilisearch task response was missing a task id.",
        false,
      );
    }
    const deadline = Date.now() + taskTimeoutMs;
    for (;;) {
      const task = asRecord(
        await rawRequest(`/tasks/${taskUid}`, { method: "GET" }, headers),
        "task",
      );
      const status = typeof task.status === "string" ? task.status : "";
      if (status === "succeeded") return;
      if (status === "failed" || status === "canceled") {
        throw new SearchProviderError("provider_task_failed", "Meilisearch task failed.", false);
      }
      if (Date.now() >= deadline) {
        throw new SearchProviderError("provider_timeout", "Meilisearch task timed out.", true);
      }
      await sleep(pollMs);
    }
  }

  async function ensureIndex(uid: string): Promise<void> {
    if (configured.has(uid)) return;
    const existing = await rawRequest(
      `/indexes/${encodeURIComponent(uid)}`,
      { method: "GET" },
      headers,
      { allowNotFound: true },
    );
    if (existing === null) {
      try {
        const created = await rawRequest(
          "/indexes",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ uid, primaryKey: "id" }),
          },
          headers,
        );
        await waitTask(created);
      } catch (error) {
        if (!(error instanceof SearchProviderError) || error.code !== "provider_http_error") {
          throw error;
        }
        const retried = await rawRequest(
          `/indexes/${encodeURIComponent(uid)}`,
          { method: "GET" },
          headers,
          { allowNotFound: true },
        );
        if (retried === null) throw error;
      }
    }
    const settingsRecord = asRecord(
      await rawRequest(`/indexes/${encodeURIComponent(uid)}/settings`, { method: "GET" }, headers),
      "settings",
    );
    const filterableRaw = Array.isArray(settingsRecord.filterableAttributes)
      ? settingsRecord.filterableAttributes
      : [];
    const filterable = filterableRaw.filter((entry): entry is string => typeof entry === "string");
    const required = ["tokens", "locale", "generation"];
    if (!required.every((attribute) => filterable.includes(attribute))) {
      const updated = await rawRequest(
        `/indexes/${encodeURIComponent(uid)}/settings`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            filterableAttributes: [...new Set([...filterable, ...required])],
          }),
        },
        headers,
      );
      await waitTask(updated);
    }
    configured.add(uid);
  }

  async function addDocuments(uid: string, documents: readonly SearchProviderDocument[]) {
    for (let offset = 0; offset < documents.length; offset += MAX_BATCH_DOCUMENTS) {
      const batch = documents.slice(offset, offset + MAX_BATCH_DOCUMENTS);
      const result = await rawRequest(
        `/indexes/${encodeURIComponent(uid)}/documents?primaryKey=id`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(batch),
        },
        headers,
      );
      await waitTask(result);
    }
  }

  return {
    kind: "meilisearch",
    async syncGeneration(input) {
      const uid = searchProviderIndexName(input.namespace, input.audience);
      await ensureIndex(uid);
      const documents = input.rows.map((row) =>
        buildSearchProviderDocument({
          subject: row.subject,
          locale: row.locale,
          generation: input.generation,
          projection: row.projection,
          tokenSecret,
        }),
      );
      await addDocuments(uid, documents);
    },
    async upsertRow(input) {
      const uid = searchProviderIndexName(input.namespace, input.audience);
      await ensureIndex(uid);
      const document = buildSearchProviderDocument({
        subject: input.subject,
        locale: input.locale,
        generation: input.generation,
        projection: input.projection,
        tokenSecret,
      });
      await addDocuments(uid, [document]);
    },
    async deleteRow(input) {
      const uid = searchProviderIndexName(input.namespace, input.audience);
      const id = searchProviderDocumentId(input.subject, input.locale, input.generation);
      const result = await rawRequest(
        `/indexes/${encodeURIComponent(uid)}/documents/${encodeURIComponent(id)}`,
        { method: "DELETE" },
        headers,
        { allowNotFound: true },
      );
      if (result !== null) await waitTask(result);
    },
    async pruneGenerations(input) {
      const uid = searchProviderIndexName(input.namespace, input.audience);
      const existing = await rawRequest(
        `/indexes/${encodeURIComponent(uid)}`,
        { method: "GET" },
        headers,
        { allowNotFound: true },
      );
      if (existing === null) return;
      const result = await rawRequest(
        `/indexes/${encodeURIComponent(uid)}/documents/delete`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ filter: `generation != ${input.keepGeneration}` }),
        },
        headers,
      );
      await waitTask(result);
    },
    async findCandidates(input) {
      const uid = searchProviderIndexName(input.namespace, input.audience);
      const queryKeys = searchProviderQueryTokenKeys(input.query, tokenSecret);
      if (queryKeys.length === 0) return [];
      const filter = [
        `locale = ${JSON.stringify(input.locale)}`,
        `generation = ${input.generation}`,
        ...queryKeys.map((key) => `tokens = ${JSON.stringify(key)}`),
      ];
      const results: SearchProviderCandidate[] = [];
      const seen = new Set<string>();
      let offset = 0;
      for (let pageIndex = 0; pageIndex < MAX_PROVIDER_PAGES; pageIndex += 1) {
        const data = asRecord(
          await rawRequest(
            `/indexes/${encodeURIComponent(uid)}/search`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                q: "",
                filter,
                limit: pageSize,
                offset,
                attributesToRetrieve: ["id", "subject", "locale"],
              }),
            },
            headers,
            { notFoundCode: "provider_index_missing" },
          ),
          "search",
        );
        if (!Array.isArray(data.hits)) {
          throw new SearchProviderError(
            "provider_invalid_response",
            "Meilisearch search response omitted hits.",
            false,
          );
        }
        for (const rawHit of data.hits) {
          const hit = asRecord(rawHit, "hit");
          if (typeof hit.subject !== "string" || typeof hit.locale !== "string") {
            throw new SearchProviderError(
              "provider_invalid_response",
              "Meilisearch search hit was missing subject or locale.",
              false,
            );
          }
          const key = `${hit.locale}\u0000${hit.subject}`;
          if (!seen.has(key)) {
            seen.add(key);
            results.push({ subject: hit.subject, locale: hit.locale });
          }
        }
        if (data.hits.length < pageSize) return results;
        offset += data.hits.length;
      }
      throw new SearchProviderError(
        "provider_page_limit",
        "Meilisearch candidate paging exceeded the safety limit.",
        false,
      );
    },
  };
}

function createTypesenseClient(
  settings: SearchProviderSettings,
  tokenSecret: string,
  options: ProviderClientOptions,
): SearchProviderClient {
  const { rawRequest, pageSize } = createClientCommon(settings, options);
  const headers = { "x-typesense-api-key": settings.apiKey ?? "" };
  const configured = new Set<string>();

  async function ensureCollection(name: string): Promise<void> {
    if (configured.has(name)) return;
    const existing = await rawRequest(
      `/collections/${encodeURIComponent(name)}`,
      { method: "GET" },
      headers,
      { allowNotFound: true },
    );
    if (existing === null) {
      try {
        await rawRequest(
          "/collections",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              name,
              fields: [
                { name: "subject", type: "string" },
                { name: "locale", type: "string", facet: true },
                { name: "generation", type: "int32", facet: true },
                { name: "tokens", type: "string[]", facet: true },
              ],
              enable_nested_fields: false,
            }),
          },
          headers,
        );
      } catch (error) {
        if (!(error instanceof SearchProviderError) || error.code !== "provider_http_error") {
          throw error;
        }
        const retried = await rawRequest(
          `/collections/${encodeURIComponent(name)}`,
          { method: "GET" },
          headers,
          { allowNotFound: true },
        );
        if (retried === null) throw error;
      }
    } else {
      const record = asRecord(existing, "collection");
      const fields = Array.isArray(record.fields) ? record.fields : [];
      const fieldNames = new Set(
        fields
          .map((field) =>
            field !== null && typeof field === "object" && !Array.isArray(field)
              ? (field as Record<string, unknown>).name
              : null,
          )
          .filter((entry): entry is string => typeof entry === "string"),
      );
      for (const required of ["subject", "locale", "generation", "tokens"]) {
        if (!fieldNames.has(required)) {
          throw new SearchProviderError(
            "provider_schema_mismatch",
            "Typesense collection schema does not match the search provider contract.",
            false,
          );
        }
      }
    }
    configured.add(name);
  }

  async function importDocuments(name: string, documents: readonly SearchProviderDocument[]) {
    for (let offset = 0; offset < documents.length; offset += MAX_BATCH_DOCUMENTS) {
      const batch = documents.slice(offset, offset + MAX_BATCH_DOCUMENTS);
      const body = batch.map((document) => JSON.stringify(document)).join("\n");
      const text = await rawRequest(
        `/collections/${encodeURIComponent(name)}/documents/import?action=upsert`,
        {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body,
        },
        headers,
        { rawText: true },
      );
      if (typeof text !== "string") {
        throw new SearchProviderError(
          "provider_invalid_response",
          "Typesense import response was missing.",
          false,
        );
      }
      const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
      if (lines.length !== batch.length) {
        throw new SearchProviderError(
          "provider_import_failed",
          "Typesense import returned an unexpected result count.",
          false,
        );
      }
      for (const line of lines) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          throw new SearchProviderError(
            "provider_invalid_response",
            "Typesense import response was not JSON lines.",
            false,
          );
        }
        const record = asRecord(parsed, "import result");
        if (record.success !== true) {
          throw new SearchProviderError(
            "provider_import_failed",
            "Typesense import rejected a document.",
            false,
          );
        }
      }
    }
  }

  return {
    kind: "typesense",
    async syncGeneration(input) {
      const name = searchProviderIndexName(input.namespace, input.audience);
      await ensureCollection(name);
      const documents = input.rows.map((row) =>
        buildSearchProviderDocument({
          subject: row.subject,
          locale: row.locale,
          generation: input.generation,
          projection: row.projection,
          tokenSecret,
        }),
      );
      await importDocuments(name, documents);
    },
    async upsertRow(input) {
      const name = searchProviderIndexName(input.namespace, input.audience);
      await ensureCollection(name);
      const document = buildSearchProviderDocument({
        subject: input.subject,
        locale: input.locale,
        generation: input.generation,
        projection: input.projection,
        tokenSecret,
      });
      await rawRequest(
        `/collections/${encodeURIComponent(name)}/documents?action=upsert`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(document),
        },
        headers,
      );
    },
    async deleteRow(input) {
      const name = searchProviderIndexName(input.namespace, input.audience);
      const id = searchProviderDocumentId(input.subject, input.locale, input.generation);
      await rawRequest(
        `/collections/${encodeURIComponent(name)}/documents/${encodeURIComponent(id)}`,
        { method: "DELETE" },
        headers,
        { allowNotFound: true },
      );
    },
    async pruneGenerations(input) {
      const name = searchProviderIndexName(input.namespace, input.audience);
      const existing = await rawRequest(
        `/collections/${encodeURIComponent(name)}`,
        { method: "GET" },
        headers,
        { allowNotFound: true },
      );
      if (existing === null) return;
      const filter = encodeURIComponent(`generation:!=${input.keepGeneration}`);
      await rawRequest(
        `/collections/${encodeURIComponent(name)}/documents?filter_by=${filter}&batch_size=100`,
        { method: "DELETE" },
        headers,
      );
    },
    async findCandidates(input) {
      const name = searchProviderIndexName(input.namespace, input.audience);
      const queryKeys = searchProviderQueryTokenKeys(input.query, tokenSecret);
      if (queryKeys.length === 0) return [];
      const filterParts = [
        `locale:=${input.locale}`,
        `generation:=${input.generation}`,
        ...queryKeys.map((key) => `tokens:=${key}`),
      ];
      const filterBy = filterParts.join(" && ");
      const results: SearchProviderCandidate[] = [];
      const seen = new Set<string>();
      for (let page = 1; page <= MAX_PROVIDER_PAGES; page += 1) {
        const params = new URLSearchParams({
          q: "*",
          query_by: "tokens",
          filter_by: filterBy,
          per_page: String(pageSize),
          page: String(page),
        });
        const data = asRecord(
          await rawRequest(
            `/collections/${encodeURIComponent(name)}/documents/search?${params.toString()}`,
            { method: "GET" },
            headers,
            { notFoundCode: "provider_index_missing" },
          ),
          "search",
        );
        if (!Array.isArray(data.hits)) {
          throw new SearchProviderError(
            "provider_invalid_response",
            "Typesense search response omitted hits.",
            false,
          );
        }
        for (const rawHit of data.hits) {
          const hit = asRecord(rawHit, "hit");
          const document = asRecord(hit.document, "hit document");
          if (typeof document.subject !== "string" || typeof document.locale !== "string") {
            throw new SearchProviderError(
              "provider_invalid_response",
              "Typesense search hit was missing subject or locale.",
              false,
            );
          }
          const key = `${document.locale}\u0000${document.subject}`;
          if (!seen.has(key)) {
            seen.add(key);
            results.push({ subject: document.subject, locale: document.locale });
          }
        }
        const found = typeof data.found === "number" ? data.found : null;
        if (data.hits.length < pageSize) return results;
        if (found !== null && page * pageSize >= found) return results;
        if (page === MAX_PROVIDER_PAGES) break;
      }
      throw new SearchProviderError(
        "provider_page_limit",
        "Typesense candidate paging exceeded the safety limit.",
        false,
      );
    },
  };
}

export function createSearchProviderClient(
  settings: SearchProviderSettings,
  tokenSecret: string,
  options: ProviderClientOptions = {},
): SearchProviderClient | null {
  if (settings.kind === "native") return null;
  if (settings.kind !== "meilisearch" && settings.kind !== "typesense") {
    throw new SearchProviderError(
      "provider_unconfigured",
      "Search provider kind is not supported.",
      false,
    );
  }
  assertTokenSecret(tokenSecret);
  if (!settings.baseUrl || !settings.apiKey) {
    throw new SearchProviderError(
      "provider_unconfigured",
      "Search provider requires a base URL and API key.",
      false,
    );
  }
  return settings.kind === "meilisearch"
    ? createMeilisearchClient(settings, tokenSecret, options)
    : createTypesenseClient(settings, tokenSecret, options);
}
