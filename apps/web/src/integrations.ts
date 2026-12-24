import { createHmac, timingSafeEqual } from "node:crypto";
import { connectionSummarySchema } from "@sbp/contracts";
import { readConnectionExpiresAt } from "@sbp/core";
import type { ConnectionRecord } from "@sbp/database";

export interface ProviderTestResult {
  readonly ok: boolean;
  readonly capabilities: readonly string[];
  readonly errorCode?: string;
}
export interface ProviderAdapter {
  readonly requiresSecret: boolean;
  test(input: {
    config: Record<string, unknown>;
    secret?: string;
    timeoutMs?: number;
  }): Promise<ProviderTestResult>;
  verifyInbound?(input: { secret: string; rawBody: string; signature: string }): boolean;
}

function testProvider(): ProviderAdapter {
  return {
    requiresSecret: true,
    async test({ config, secret, timeoutMs }) {
      const baseUrl = typeof config.baseUrl === "string" ? config.baseUrl : "";
      let url: URL;
      try {
        url = new URL("/scopes", baseUrl);
        if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("bad");
      } catch {
        return { ok: false, capabilities: [], errorCode: "invalid_config" };
      }
      if (!secret) return { ok: false, capabilities: [], errorCode: "missing_secret" };
      try {
        const response = await fetch(url, {
          method: "GET",
          headers: { authorization: `Bearer ${secret}` },
          signal: AbortSignal.timeout(timeoutMs ?? 3000),
        });
        if (response.status === 401 || response.status === 403) {
          return { ok: false, capabilities: [], errorCode: "provider_unauthorized" };
        }
        if (!response.ok) return { ok: false, capabilities: [], errorCode: "provider_http_error" };
        const data = (await response.json().catch(() => null)) as { scopes?: unknown } | null;
        if (
          !data ||
          !Array.isArray(data.scopes) ||
          !data.scopes.every((scope) => typeof scope === "string")
        ) {
          return { ok: false, capabilities: [], errorCode: "provider_invalid_response" };
        }
        return { ok: true, capabilities: data.scopes as string[] };
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        return {
          ok: false,
          capabilities: [],
          errorCode:
            name === "TimeoutError" || name === "AbortError"
              ? "provider_timeout"
              : "provider_unreachable",
        };
      }
    },
    verifyInbound({ secret, rawBody, signature }) {
      const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
      const a = Buffer.from(signature, "utf8");
      const b = Buffer.from(expected, "utf8");
      return a.length === b.length && timingSafeEqual(a, b);
    },
  };
}

function calendarProvider(kind: "google" | "outlook"): ProviderAdapter {
  return {
    requiresSecret: true,
    async test({ config, secret, timeoutMs }) {
      const baseUrl = typeof config.baseUrl === "string" ? config.baseUrl : "";
      let base: URL;
      try {
        base = new URL(baseUrl);
        if (base.protocol !== "http:" && base.protocol !== "https:") throw new Error("bad");
      } catch {
        return { ok: false, capabilities: [], errorCode: "invalid_config" };
      }
      if (!secret) return { ok: false, capabilities: [], errorCode: "missing_secret" };
      const path = kind === "google" ? "/calendar/v3/calendars/primary" : "/v1.0/me/calendars";
      try {
        const response = await fetch(new URL(path, base), {
          method: "GET",
          headers: { authorization: `Bearer ${secret}` },
          signal: AbortSignal.timeout(timeoutMs ?? 3000),
        });
        if (response.status === 401 || response.status === 403) {
          return { ok: false, capabilities: [], errorCode: "provider_unauthorized" };
        }
        if (!response.ok) return { ok: false, capabilities: [], errorCode: "provider_http_error" };
        const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        const valid =
          kind === "google"
            ? Boolean(data && typeof data.id === "string")
            : Boolean(data && Array.isArray(data.value));
        if (!valid) return { ok: false, capabilities: [], errorCode: "provider_invalid_response" };
        return { ok: true, capabilities: ["calendar.read"] };
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        return {
          ok: false,
          capabilities: [],
          errorCode:
            name === "TimeoutError" || name === "AbortError"
              ? "provider_timeout"
              : "provider_unreachable",
        };
      }
    },
  };
}

const PROVIDERS: Record<string, ProviderAdapter> = {
  google: calendarProvider("google"),
  outlook: calendarProvider("outlook"),
  test: testProvider(),
  internal: {
    requiresSecret: false,
    async test() {
      return { ok: true, capabilities: ["internal.read"] };
    },
  },
};

export function getProviderAdapter(provider: string): ProviderAdapter | null {
  return PROVIDERS[provider] ?? null;
}

export function connectionSummaryFromRecord(connection: ConnectionRecord) {
  return connectionSummarySchema.parse({
    id: connection.id,
    kind: connection.kind,
    provider: connection.provider,
    label: connection.label,
    config: connection.config,
    scopes: [...connection.scopes],
    state: connection.state,
    capabilities: [...connection.capabilities],
    checkedAt: connection.checkedAt,
    expiresAt: readConnectionExpiresAt(connection.config),
    lastErrorCode: connection.lastErrorCode,
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
  });
}

export { decryptSecret, encryptSecret } from "@sbp/core";
