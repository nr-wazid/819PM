import { presetConfigurationSummarySchema, presetSchema } from "@sbp/contracts";
import {
  getBuiltInPresetConfiguration,
  getBuiltInPresetRevision,
  hasBuiltInPresetConfigurationKey,
  hasBuiltInPresetRevisionKey,
  PRESET_CONFIGURATIONS,
  PRESET_REVISIONS,
  selectAdvertisedPresetPaths,
} from "@sbp/core";
import { describe, expect, it } from "vitest";

describe("preset configuration contracts", () => {
  it("parses every built-in configuration through the shared preset contract", () => {
    for (const configuration of PRESET_CONFIGURATIONS) {
      const parsed = presetSchema.parse(configuration);
      expect(parsed.key).toBe(configuration.key);
      expect(parsed.defaults.paths).toEqual(configuration.defaults.paths);
      expect(getBuiltInPresetConfiguration(configuration.key, 1)?.key).toBe(configuration.key);
      expect(getBuiltInPresetConfiguration(configuration.key, 2)).toBeNull();
      expect(hasBuiltInPresetConfigurationKey(configuration.key)).toBe(true);
    }
    expect(hasBuiltInPresetConfigurationKey("missing")).toBe(false);
    for (const revision of PRESET_REVISIONS) {
      expect(presetSchema.parse(revision).number).toBe(revision.number);
      expect(getBuiltInPresetRevision(revision.key, revision.number)?.key).toBe(revision.key);
      expect(getBuiltInPresetConfiguration(revision.key, revision.number)).toBeNull();
      expect(hasBuiltInPresetRevisionKey(revision.key)).toBe(true);
    }
    expect(getBuiltInPresetRevision("dental", 3)).toBeNull();
    expect(hasBuiltInPresetRevisionKey("missing")).toBe(false);
  });

  it("builds summary payloads with filtered advertised paths and missing modules", () => {
    const dental = getBuiltInPresetConfiguration("dental", 1);
    expect(dental).not.toBeNull();
    if (!dental) return;
    const parsed = presetSchema.parse(dental);
    const advertisedPaths = selectAdvertisedPresetPaths(parsed.defaults.paths ?? [], [
      "catalog",
      "appointments",
      "forms",
    ]);
    const summary = presetConfigurationSummarySchema.parse({
      ...parsed,
      conflicts: [],
      advertisedPaths,
      missingModules: parsed.modules.required.filter(
        (module) =>
          ![
            "core",
            "identity",
            "authorization",
            "security",
            "website",
            "catalog",
            "appointments",
            "forms",
          ].includes(module),
      ),
      materialized: false,
    });
    expect(summary.key).toBe("dental");
    expect(summary.advertisedPaths.map((entry) => entry.path)).toContain("/book");
    expect(summary.missingModules).toEqual([]);
    expect(summary.materialized).toBe(false);
    const filtered = selectAdvertisedPresetPaths(parsed.defaults.paths ?? [], ["catalog"]);
    expect(filtered.every((entry) => entry.module === "catalog")).toBe(true);
  });
});
