import {
  apiErrorResponseSchema,
  apiVersionResponseSchema,
  liveResponseSchema,
  readyResponseSchema,
} from "@sbp/contracts";
import { describe, expect, it } from "vitest";
import { createApiApp, TRACE_HEADER } from "../src/http/app";
import { liveResponse, readyResponse } from "../src/http/probes";

describe("K01-1 embedded Hono API", () => {
  const app = createApiApp();

  it("serves the version contract as JSON with no-store", async () => {
    const response = await app.fetch(new Request("http://localhost/api/v1/version"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = apiVersionResponseSchema.parse(await response.json());
    expect(body).toEqual({ apiMajor: 1 });
  });

  it("serves live and ready probe payloads from the shared handlers", async () => {
    const live = liveResponse();
    expect(live.status).toBe(200);
    expect(live.headers.get("cache-control")).toBe("no-store");
    expect(liveResponseSchema.parse(await live.json())).toEqual({ status: "ok" });

    const ready = readyResponse();
    expect(ready.status).toBe(200);
    const readyBody = readyResponseSchema.parse(await ready.json());
    expect(readyBody).toEqual({ status: "ready", checks: { config: "ok" } });
  });
});

describe("K01-2 unknown route handling", () => {
  const app = createApiApp();

  it("returns a typed JSON 404 with a trace id for unknown versioned paths", async () => {
    for (const path of ["/api/v1/not-a-route", "/api/v1/a/b/c", "/api/v1"]) {
      const response = await app.fetch(new Request(`http://localhost${path}`));
      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(response.headers.get("cache-control")).toBe("no-store");
      const traceHeader = response.headers.get(TRACE_HEADER);
      expect(traceHeader).toBeTruthy();
      const text = await response.text();
      expect(text.startsWith("<")).toBe(false);
      const body = apiErrorResponseSchema.parse(JSON.parse(text));
      expect(body.code).toBe("NOT_FOUND");
      expect(body.retryable).toBe(false);
      expect(body.traceId).toBe(traceHeader);
    }
  });

  it("never echoes stack traces or internals in error responses", async () => {
    const response = await app.fetch(new Request("http://localhost/api/v1/missing"));
    const text = await response.text();
    expect(text).not.toContain("stack");
    expect(text).not.toContain("node_modules");
    expect(text.toLowerCase()).not.toContain("sql");
  });
});
