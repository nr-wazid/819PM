import { describe, expect, it } from "vitest";
import {
  buildSearchProviderDocument,
  createSearchProviderClient,
  parseSearchProviderSettings,
  SearchProviderError,
  searchProviderDocumentId,
  searchProviderIndexName,
  searchProviderNamespace,
  searchProviderProjectionText,
  searchProviderQueryTokenKeys,
  searchProviderTextTokenKeys,
} from "../src/index";

const SECRET = "provider-token-secret-at-least-32-chars";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("search provider configuration", () => {
  it("defaults to native and validates selected provider settings without echoing keys", () => {
    const defaults = parseSearchProviderSettings({});
    expect(defaults.errors).toEqual([]);
    expect(defaults.settings).toMatchObject({
      kind: "native",
      baseUrl: null,
      apiKey: null,
      pageSize: 50,
    });

    const missing = parseSearchProviderSettings({
      SEARCH_PROVIDER: "meilisearch",
      SEARCH_PROVIDER_PAGE_SIZE: "0",
    });
    expect(missing.settings.kind).toBe("meilisearch");
    expect(missing.errors.join(" ")).toContain("MEILISEARCH_URL");
    expect(missing.errors.join(" ")).toContain("MEILISEARCH_API_KEY");
    expect(missing.errors.join(" ")).toContain("SEARCH_PROVIDER_PAGE_SIZE");

    const keyMarker = "secret-provider-key-marker";
    const malformed = parseSearchProviderSettings({
      SEARCH_PROVIDER: "typesense",
      TYPESENSE_URL: "not-a-url-with-credentials",
      TYPESENSE_API_KEY: keyMarker,
    });
    expect(malformed.errors.join(" ")).toContain("TYPESENSE_URL");
    expect(malformed.errors.join(" ")).not.toContain(keyMarker);

    const valid = parseSearchProviderSettings({
      SEARCH_PROVIDER: "typesense",
      TYPESENSE_URL: "http://127.0.0.1:18108/",
      TYPESENSE_API_KEY: keyMarker,
      SEARCH_PROVIDER_PAGE_SIZE: "3",
    });
    expect(valid.errors).toEqual([]);
    expect(valid.settings).toEqual({
      kind: "typesense",
      baseUrl: "http://127.0.0.1:18108",
      apiKey: keyMarker,
      pageSize: 3,
    });

    const invalidKind = parseSearchProviderSettings({ SEARCH_PROVIDER: "other" });
    expect(invalidKind.errors).toHaveLength(1);
    expect(invalidKind.settings.kind).toBe("native");
  });
});

describe("search provider document minimization and token parity", () => {
  it("hashes all searchable substrings so native token matching is preserved without raw content", () => {
    const projection = {
      subject: "contact:abc",
      resourceType: "contact",
      title: "Ada Scope",
      display: "Ada Scope",
      fields: { email: "ada@example.test", tier: "gold" },
      channels: [{ kind: "email", normalized: "ada@example.test" }],
      locale: "en",
    };
    const doc = buildSearchProviderDocument({
      subject: "contact:abc",
      locale: "en",
      generation: 4,
      projection,
      tokenSecret: SECRET,
    });
    expect(doc.id).toBe(searchProviderDocumentId("contact:abc", "en", 4));
    expect(doc.id).not.toContain("contact");
    const serialized = JSON.stringify(doc);
    expect(serialized).not.toContain("Ada");
    expect(serialized).not.toContain("ada@example.test");
    expect(serialized).not.toContain("gold");
    expect(serialized).toContain("contact:abc");
    for (const query of ["Ada", "da Sc", "gold", "ada@exa", "example.test"]) {
      const keys = searchProviderQueryTokenKeys(query, SECRET);
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.every((key) => doc.tokens.includes(key))).toBe(true);
    }
    const absent = searchProviderQueryTokenKeys("zzz", SECRET);
    expect(absent.some((key) => doc.tokens.includes(key))).toBe(false);
    expect(searchProviderTextTokenKeys("Ada", SECRET)).not.toEqual(
      searchProviderTextTokenKeys("Ada", `${SECRET}-other`),
    );
  });

  it("extracts searchable titles and bodies without including unrelated projection fields", () => {
    const text = searchProviderProjectionText({
      title: "Passport copy",
      body: "version 1 passport.pdf",
      blobKey: "private/blob/key",
      digest: "private-digest",
    });
    expect(text).toContain("Passport copy");
    expect(text).toContain("passport.pdf");
    expect(text).not.toContain("private/blob/key");
    expect(text).not.toContain("private-digest");
  });

  it("namespaces indexes and document ids deterministically per installation, audience and generation", () => {
    const namespace = searchProviderNamespace("installation-a");
    expect(namespace).toMatch(/^[a-f0-9]{16}$/);
    expect(searchProviderNamespace("installation-b")).not.toBe(namespace);
    expect(searchProviderIndexName(namespace, "public")).toBe(`sbp_${namespace}_public`);
    expect(searchProviderIndexName(namespace, "portal")).not.toBe(
      searchProviderIndexName(namespace, "staff"),
    );
    expect(searchProviderDocumentId("service:1", "en", 2)).not.toBe(
      searchProviderDocumentId("service:1", "en", 3),
    );
    expect(searchProviderDocumentId("service:1", "fr", 2)).not.toBe(
      searchProviderDocumentId("service:1", "en", 2),
    );
    expect(() => searchProviderIndexName("bad-namespace", "public")).toThrow(SearchProviderError);
  });
});

describe("search provider adapters", () => {
  it("returns no client for native and rejects missing external secrets", () => {
    expect(
      createSearchProviderClient(
        { kind: "native", baseUrl: null, apiKey: null, pageSize: 10 },
        SECRET,
      ),
    ).toBeNull();
    expect(() =>
      createSearchProviderClient(
        { kind: "meilisearch", baseUrl: "http://provider.test", apiKey: "key", pageSize: 10 },
        "",
      ),
    ).toThrow("Search provider token keys require a configured secret.");
    expect(() =>
      createSearchProviderClient(
        { kind: "typesense", baseUrl: null, apiKey: null, pageSize: 10 },
        SECRET,
      ),
    ).toThrow("Search provider requires a base URL and API key.");
  });

  it("paginates Meilisearch candidates with hashed filters and never sends raw content", async () => {
    const requests: Array<{ url: string; method: string; body: string }> = [];
    let searchCalls = 0;
    const fetchImpl = async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : "";
      requests.push({ url: `${url.pathname}${url.search}`, method, body });
      if (method === "GET" && url.pathname.endsWith("/settings")) {
        return jsonResponse({ filterableAttributes: ["tokens", "locale", "generation"] });
      }
      if (method === "GET" && url.pathname.startsWith("/indexes/")) {
        return jsonResponse({ uid: "index" });
      }
      if (method === "POST" && url.pathname.endsWith("/documents")) {
        return jsonResponse({ taskUid: 1 });
      }
      if (method === "POST" && url.pathname === "/indexes") {
        return jsonResponse({ taskUid: 1 });
      }
      if (method === "GET" && url.pathname.startsWith("/tasks/")) {
        return jsonResponse({ status: "succeeded" });
      }
      if (method === "POST" && url.pathname.endsWith("/search")) {
        searchCalls += 1;
        if (searchCalls === 1) {
          return jsonResponse({ hits: [{ subject: "service:1", locale: "en" }] });
        }
        return jsonResponse({ hits: [] });
      }
      if (method === "DELETE") return jsonResponse({ taskUid: 2 });
      if (method === "POST" && url.pathname.endsWith("/documents/delete")) {
        return jsonResponse({ taskUid: 3 });
      }
      return jsonResponse({}, 404);
    };
    const client = createSearchProviderClient(
      {
        kind: "meilisearch",
        baseUrl: "http://provider.test",
        apiKey: "test-key",
        pageSize: 1,
      },
      SECRET,
      { fetchImpl, pollMs: 1, taskTimeoutMs: 1000 },
    );
    expect(client?.kind).toBe("meilisearch");
    const namespace = searchProviderNamespace("installation-a");
    await client!.syncGeneration({
      namespace,
      audience: "public",
      generation: 2,
      rows: [
        {
          subject: "service:1",
          locale: "en",
          projection: { title: "Seasonal Massage", body: "Secret body marker" },
        },
      ],
    });
    await client!.upsertRow({
      namespace,
      audience: "public",
      generation: 2,
      subject: "service:1",
      locale: "en",
      projection: { title: "Seasonal Massage", body: "Secret body marker" },
    });
    await client!.deleteRow({
      namespace,
      audience: "public",
      generation: 2,
      subject: "service:1",
      locale: "en",
    });
    await client!.pruneGenerations({ namespace, audience: "public", keepGeneration: 2 });
    const candidates = await client!.findCandidates({
      namespace,
      audience: "public",
      generation: 2,
      locale: "en",
      query: "Seasonal",
    });
    expect(candidates).toEqual([{ subject: "service:1", locale: "en" }]);
    expect(searchCalls).toBe(2);
    const requestsText = JSON.stringify(requests);
    expect(requestsText).not.toContain("Seasonal");
    expect(requestsText).not.toContain("Secret body marker");
    const queryRequest = requests.find((entry) => entry.url.endsWith("/search"));
    expect(queryRequest?.body).toContain("generation = 2");
    expect(queryRequest?.body).toContain('locale = \\"en\\"');
    expect(queryRequest?.body).toContain('tokens = \\"');
    const pruneRequest = requests.find((entry) => entry.url.endsWith("/documents/delete"));
    expect(pruneRequest?.body).toContain("generation != 2");
  });

  it("syncs and queries Typesense through collection documents without raw search content", async () => {
    const requests: Array<{ url: string; method: string; body: string }> = [];
    const fetchImpl = async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : "";
      requests.push({ url: `${url.pathname}${url.search}`, method, body });
      if (method === "GET" && url.pathname === "/collections/sbp_ns_public") {
        return jsonResponse({
          name: "sbp_ns_public",
          fields: [
            { name: "subject" },
            { name: "locale" },
            { name: "generation" },
            { name: "tokens" },
          ],
        });
      }
      if (method === "POST" && url.pathname.endsWith("/documents/import")) {
        return new Response('{"success":true}\n', {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      if (method === "POST" && url.pathname.endsWith("/documents")) {
        return jsonResponse({ id: "doc" });
      }
      if (method === "GET" && url.pathname.endsWith("/documents/search")) {
        return jsonResponse({
          found: 1,
          hits: [{ document: { subject: "service:2", locale: "en" } }],
        });
      }
      if (method === "DELETE") return jsonResponse({ num_deleted: 1 });
      return jsonResponse({}, 404);
    };
    const client = createSearchProviderClient(
      {
        kind: "typesense",
        baseUrl: "http://provider.test",
        apiKey: "typesense-key",
        pageSize: 5,
      },
      SECRET,
      { fetchImpl, pollMs: 1, taskTimeoutMs: 1000 },
    );
    expect(client?.kind).toBe("typesense");
    await client!.syncGeneration({
      namespace: "ns",
      audience: "public",
      generation: 3,
      rows: [
        {
          subject: "service:2",
          locale: "en",
          projection: { title: "Private Therapy", body: "ada@example.test" },
        },
      ],
    });
    await client!.upsertRow({
      namespace: "ns",
      audience: "public",
      generation: 3,
      subject: "service:2",
      locale: "en",
      projection: { title: "Private Therapy", body: "ada@example.test" },
    });
    await client!.deleteRow({
      namespace: "ns",
      audience: "public",
      generation: 3,
      subject: "service:2",
      locale: "en",
    });
    const candidates = await client!.findCandidates({
      namespace: "ns",
      audience: "public",
      generation: 3,
      locale: "en",
      query: "Therapy",
    });
    expect(candidates).toEqual([{ subject: "service:2", locale: "en" }]);
    expect(JSON.stringify(requests)).not.toContain("Private Therapy");
    expect(JSON.stringify(requests)).not.toContain("ada@example.test");
    expect(JSON.stringify(requests)).not.toContain("Therapy");
    const searchRequest = requests.find((entry) => entry.url.includes("/documents/search"));
    expect(searchRequest?.url).toContain("filter_by=");
    expect(searchRequest?.url).toContain("generation%3A%3D3");
    expect(searchRequest?.url).toContain("tokens%3A%3D");
  });

  it("maps provider credential failures to typed errors without response bodies", async () => {
    const client = createSearchProviderClient(
      {
        kind: "meilisearch",
        baseUrl: "http://provider.test",
        apiKey: "bad-key",
        pageSize: 5,
      },
      SECRET,
      {
        fetchImpl: async () => new Response("secret upstream detail", { status: 401 }),
        pollMs: 1,
        taskTimeoutMs: 1000,
      },
    );
    await expect(
      client!.findCandidates({
        namespace: "ns",
        audience: "public",
        generation: 1,
        locale: "en",
        query: "x",
      }),
    ).rejects.toMatchObject({ name: "SearchProviderError", code: "provider_unauthorized" });
  });
});
