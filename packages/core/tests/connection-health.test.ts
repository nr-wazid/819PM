import { describe, expect, it } from "vitest";
import {
  connectionConfigWithExpiry,
  connectionHealth,
  isValidConnectionExpiresAt,
  readConnectionExpiresAt,
} from "../src/index";

describe("M47.C connection expiry and health rules", () => {
  it("reads and updates expiry metadata while ignoring invalid stored values", () => {
    expect(readConnectionExpiresAt({ expiresAt: 1700000000000 })).toBe(1700000000000);
    expect(readConnectionExpiresAt({ expiresAt: 0 })).toBeNull();
    expect(readConnectionExpiresAt({ expiresAt: "soon" })).toBeNull();
    expect(readConnectionExpiresAt({})).toBeNull();
    expect(isValidConnectionExpiresAt(1700000000000)).toBe(true);
    expect(isValidConnectionExpiresAt(12.5)).toBe(false);

    const withExpiry = connectionConfigWithExpiry({ paymentAccount: "acct" }, 1700000000000);
    expect(withExpiry).toEqual({ paymentAccount: "acct", expiresAt: 1700000000000 });
    expect(connectionConfigWithExpiry(withExpiry, null)).toEqual({ paymentAccount: "acct" });
    expect(connectionConfigWithExpiry(withExpiry, undefined)).toEqual(withExpiry);
  });

  it("marks a connected provider expired at the exact expiry instant with recovery guidance", () => {
    const source = { state: "connected" as const, config: { expiresAt: 2_000 } };
    expect(connectionHealth(source, 1_999)).toMatchObject({
      status: "connected",
      healthy: true,
      expiresAt: 2_000,
      recovery: null,
    });
    const expired = connectionHealth(source, 2_000);
    expect(expired).toMatchObject({
      status: "expired",
      healthy: false,
      expiresAt: 2_000,
      reason: "provider_expired",
    });
    expect(expired.recovery).toContain("Renew the provider credential");
  });

  it("reports configured, error and disconnected providers as unhealthy with specific recovery", () => {
    expect(connectionHealth({ state: "configured", config: {} }, 10)).toMatchObject({
      status: "configured",
      healthy: false,
      reason: "not_tested",
    });
    expect(
      connectionHealth({ state: "error", config: {}, lastErrorCode: "provider_unauthorized" }, 10),
    ).toMatchObject({
      status: "error",
      healthy: false,
      reason: "provider_unauthorized",
    });
    expect(connectionHealth({ state: "disconnected", config: {} }, 10)).toMatchObject({
      status: "disconnected",
      healthy: false,
      reason: "disconnected",
    });
  });
});
