import { describe, expect, it } from "vitest";
import { resolveContact } from "../src/index";

describe("M13.B scoped contact resolution", () => {
  it("overrides channels by scope and falls back for unset channels", () => {
    const business = {
      email: "base@acme.test",
      phone: "+1 555 0100",
      website: "https://acme.test",
    };
    const location = { phone: "+1 555 0200" };
    const department = { email: "service@acme.test" };
    expect(resolveContact(business, location, department)).toEqual({
      email: "service@acme.test",
      phone: "+1 555 0200",
      website: "https://acme.test",
    });
  });

  it("clears a scope override by omitting the channel and supports empty base", () => {
    expect(resolveContact({ email: "base@acme.test" }, {})).toEqual({
      email: "base@acme.test",
    });
    expect(resolveContact(null, undefined, { website: "https://dept.test" })).toEqual({
      website: "https://dept.test",
    });
    expect(resolveContact(undefined)).toEqual({});
  });
});
