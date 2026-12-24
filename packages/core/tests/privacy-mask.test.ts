import { describe, expect, it } from "vitest";
import { applyContactFieldMasks, contactSearchProjection, contactSearchText } from "../src/index";

const contact = {
  id: "contact-1",
  display: "Ada Sample",
  fields: { email: "ada@example.test", tier: "gold", note: "secret" },
};
const channels = [
  { kind: "email", normalized: "ada@example.test", verifiedAt: 1 },
  { kind: "phone", normalized: "+15551234567", verifiedAt: null },
];

describe("M51.C field masks", () => {
  it("omits masked fields and channels in export/search mode", () => {
    const masked = applyContactFieldMasks(
      contact,
      channels,
      [
        { fieldKey: "fields.email", mode: "redact" },
        { fieldKey: "channel.email", mode: "omit" },
      ],
      { alwaysOmit: true },
    );
    expect(masked.contact.fields).toEqual({ tier: "gold", note: "secret" });
    expect(masked.channels.map((channel) => channel.kind)).toEqual(["phone"]);
    expect(masked.maskedFields).toEqual(["contact:channel.email", "contact:fields.email"]);
  });

  it("redacts in API mode while preserving structure", () => {
    const masked = applyContactFieldMasks(contact, channels, [
      { fieldKey: "fields.email", mode: "redact" },
      { fieldKey: "channel.email", mode: "redact" },
    ]);
    expect(masked.contact.fields.email).toBe("[redacted]");
    expect(masked.channels[0]?.normalized).toBe("[redacted]");
    expect(masked.channels[1]?.normalized).toBe("+15551234567");
  });

  it("projects search text without values removed by masks", () => {
    const projection = contactSearchProjection({
      contact,
      channels,
      locale: "en",
    });
    expect(projection.path).toBe("/admin/crm?contact=contact-1");
    const masked = applyContactFieldMasks(
      contact,
      channels,
      [
        { fieldKey: "channel.email", mode: "omit" },
        { fieldKey: "fields.email", mode: "omit" },
      ],
      { alwaysOmit: true },
    );
    const text = contactSearchText({
      title: masked.contact.display,
      fields: masked.contact.fields,
      channels: masked.channels,
    });
    expect(text).not.toContain("ada@example.test");
    expect(text).toContain("+15551234567");
    expect(text).toContain("gold");
  });

  it("omits display for omit/export modes and redacts only for redact mode (G1-04)", () => {
    const omitted = applyContactFieldMasks(
      contact,
      channels,
      [{ fieldKey: "display", mode: "omit" }],
      { alwaysOmit: true },
    );
    expect(omitted.contact.display).toBe("");
    expect(omitted.contact.fields.email).toBe("ada@example.test");
    expect(omitted.maskedFields).toEqual(["contact:display"]);

    const exportRedact = applyContactFieldMasks(
      contact,
      channels,
      [{ fieldKey: "display", mode: "redact" }],
      { alwaysOmit: true },
    );
    expect(exportRedact.contact.display).toBe("");

    const redacted = applyContactFieldMasks(contact, channels, [
      { fieldKey: "display", mode: "redact" },
    ]);
    expect(redacted.contact.display).toBe("[redacted]");
    expect(redacted.contact.fields.email).toBe("ada@example.test");
  });
});
