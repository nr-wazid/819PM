import { describe, expect, it } from "vitest";
import { fixedClock, newId, PlatformError, systemClock } from "../src/index";

describe("K02 core primitives", () => {
  it("exposes a controlled fixed clock and a live system clock", () => {
    const fixed = fixedClock(1_800_000_000_000);
    expect(fixed.nowMs()).toBe(1_800_000_000_000);
    expect(fixed.nowMs()).toBe(1_800_000_000_000);
    expect(Number.isSafeInteger(systemClock.nowMs())).toBe(true);
    expect(() => fixedClock(-1)).toThrow(RangeError);
    expect(() => fixedClock(1.5)).toThrow(RangeError);
  });

  it("generates distinct opaque ids", () => {
    const first = newId();
    const second = newId();
    expect(first).not.toBe(second);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("carries safe typed error code and retryability", () => {
    const error = new PlatformError("CONFLICT", "State changed", false);
    expect(error.code).toBe("CONFLICT");
    expect(error.retryable).toBe(false);
    expect(error.message).toBe("State changed");
  });
});
