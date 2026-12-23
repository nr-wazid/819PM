import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config";

const baseEnv = {
  APP_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: "auth-secret-at-least-thirty-two-chars-long",
  INSTALL_CLAIM_TOKEN: "claim-token-at-least-16",
};

describe("K01-2 configuration validation", () => {
  it("accepts a valid absolute http(s) APP_URL and defaults PORT to 3000", () => {
    expect(loadConfig(baseEnv)).toMatchObject({
      appUrl: "http://localhost:3000",
      appOrigin: "http://localhost:3000",
      port: 3000,
      dbDialect: "sqlite",
      sqlitePath: "data/service_platform.sqlite",
    });
    expect(loadConfig({ ...baseEnv, APP_URL: "https://example.test", PORT: "8080" })).toMatchObject(
      { appUrl: "https://example.test", port: 8080 },
    );
  });

  it("requires APP_URL", () => {
    expect(() => loadConfig({ ...baseEnv, APP_URL: undefined })).toThrowError(
      new ConfigError("APP_URL is required."),
    );
    expect(() => loadConfig({ ...baseEnv, APP_URL: "" })).toThrowError("APP_URL is required.");
  });

  it("rejects malformed APP_URL without echoing the supplied value", () => {
    const supplied = "secret-value-not-a-url";
    let message = "";
    try {
      loadConfig({ ...baseEnv, APP_URL: supplied });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      message = (error as Error).message;
    }
    expect(message).toContain("APP_URL");
    expect(message).not.toContain(supplied);
    expect(() => loadConfig({ ...baseEnv, APP_URL: "ftp://example.test" })).toThrowError(/APP_URL/);
    expect(() => loadConfig({ ...baseEnv, APP_URL: "/relative" })).toThrowError(/APP_URL/);
  });

  it("rejects invalid PORT without echoing the supplied value", () => {
    for (const port of ["0", "-1", "65536", "not-a-port", "12.5", ""]) {
      let message = "";
      try {
        loadConfig({ ...baseEnv, PORT: port });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain("PORT");
      if (port.length > 0) {
        expect(message).not.toContain(port);
      }
    }
  });

  it("reports both variables when both are invalid", () => {
    expect(() => loadConfig({ ...baseEnv, APP_URL: "bad-url", PORT: "bad-port" })).toThrowError(
      /APP_URL.*PORT/,
    );
  });

  it("requires strong auth and claim secrets without echoing them", () => {
    const shortSecret = "too-short-secret";
    expect(() => loadConfig({ ...baseEnv, BETTER_AUTH_SECRET: shortSecret })).toThrowError(
      /BETTER_AUTH_SECRET/,
    );
    expect(() => loadConfig({ ...baseEnv, BETTER_AUTH_SECRET: shortSecret })).not.toThrowError(
      shortSecret,
    );
    const shortToken = "short-token";
    expect(() => loadConfig({ ...baseEnv, INSTALL_CLAIM_TOKEN: shortToken })).toThrowError(
      /INSTALL_CLAIM_TOKEN/,
    );
  });

  it("gates regulated document signatures behind an explicit review reference", () => {
    expect(loadConfig(baseEnv)).toMatchObject({
      documentSignatureRegulatedReviewRef: null,
    });
    expect(
      loadConfig({
        ...baseEnv,
        DOCUMENT_SIGNATURE_REGULATED_REVIEW_REF: "legal-review-2026-12",
      }),
    ).toMatchObject({
      documentSignatureRegulatedReviewRef: "legal-review-2026-12",
    });
    expect(() =>
      loadConfig({
        ...baseEnv,
        DOCUMENT_SIGNATURE_REGULATED_REVIEW_REF: "bad reference with spaces",
      }),
    ).toThrowError(/DOCUMENT_SIGNATURE_REGULATED_REVIEW_REF/);
  });

  it("validates database dialect settings without exposing connection strings", () => {
    expect(() => loadConfig({ ...baseEnv, DB_DIALECT: "mysql" })).toThrowError(/DB_DIALECT/);
    expect(() => loadConfig({ ...baseEnv, DB_DIALECT: "postgres" })).toThrowError(/DATABASE_URL/);
    const badUrl = "not-a-database-url";
    expect(() =>
      loadConfig({ ...baseEnv, DB_DIALECT: "postgres", DATABASE_URL: badUrl }),
    ).toThrowError(/DATABASE_URL/);
    expect(
      loadConfig({ ...baseEnv, DB_DIALECT: "sqlite", SQLITE_PATH: "/tmp/test.sqlite" }),
    ).toMatchObject({ dbDialect: "sqlite", sqlitePath: "/tmp/test.sqlite" });
    expect(
      loadConfig({
        ...baseEnv,
        DB_DIALECT: "postgres",
        DATABASE_URL: "postgres://postgres:postgres@localhost:5432/service_platform",
      }),
    ).toMatchObject({ dbDialect: "postgres" });
  });
});
