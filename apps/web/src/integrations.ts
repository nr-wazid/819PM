import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export interface ProviderTestResult {
  readonly ok: boolean;
  readonly capabilities: readonly string[];
  readonly errorCode?: string;
}
export interface ProviderAdapter {
  readonly requiresSecret: boolean;
  test(input: { config: Record<string, unknown>; secret?: string }): Promise<ProviderTestResult>;
  verifyInbound?(input: { secret: string; rawBody: string; signature: string }): boolean;
}

function testProvider(): ProviderAdapter {
  return {
    requiresSecret: true,
    async test({ config, secret }) {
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
          signal: AbortSignal.timeout(3000),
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
      } catch {
        return { ok: false, capabilities: [], errorCode: "provider_unreachable" };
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

const PROVIDERS: Record<string, ProviderAdapter> = {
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

function keyFrom(secret: string): Buffer {
  return createHash("sha256").update(secret).digest();
}
export function encryptSecret(
  secret: string,
  value: string,
): { ciphertext: string; iv: string; tag: string } {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}
export function decryptSecret(
  secret: string,
  record: { ciphertext: string; iv: string; tag: string },
): string {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    keyFrom(secret),
    Buffer.from(record.iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(record.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(record.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
