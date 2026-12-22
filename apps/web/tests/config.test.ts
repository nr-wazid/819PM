import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config";

describe("K01-2 configuration validation", () => {
  it("accepts a valid absolute http(s) APP_URL and defaults PORT to 3000", () => {
    expect(loadConfig({ APP_URL: "http://localhost:3000" })).toEqual({
      appUrl: "http://localhost:3000",
      port: 3000,
    });
    expect(loadConfig({ APP_URL: "https://example.test", PORT: "8080" })).toEqual({
      appUrl: "https://example.test",
      port: 8080,
    });
  });

  it("requires APP_URL", () => {
    expect(() => loadConfig({})).toThrowError(new ConfigError("APP_URL is required."));
    expect(() => loadConfig({ APP_URL: "" })).toThrowError("APP_URL is required.");
  });

  it("rejects malformed APP_URL without echoing the supplied value", () => {
    const supplied = "secret-value-not-a-url";
    let message = "";
    try {
      loadConfig({ APP_URL: supplied });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      message = (error as Error).message;
    }
    expect(message).toContain("APP_URL");
    expect(message).not.toContain(supplied);
    expect(() => loadConfig({ APP_URL: "ftp://example.test" })).toThrowError(/APP_URL/);
    expect(() => loadConfig({ APP_URL: "/relative" })).toThrowError(/APP_URL/);
  });

  it("rejects invalid PORT without echoing the supplied value", () => {
    for (const port of ["0", "-1", "65536", "not-a-port", "12.5", ""]) {
      let message = "";
      try {
        loadConfig({ APP_URL: "http://localhost:3000", PORT: port });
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
    expect(() => loadConfig({ APP_URL: "bad-url", PORT: "bad-port" })).toThrowError(
      /APP_URL.*PORT/,
    );
  });
});
