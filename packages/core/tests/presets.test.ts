import {
  PRESET_CONFIGURATIONS,
  PRESET_FUNCTIONAL_PATHS,
  scanTemplateForbiddenData,
  selectAdvertisedPresetPaths,
  validateTemplateSectionNode,
} from "@sbp/core";
import { describe, expect, it } from "vitest";

describe("preset configurations", () => {
  it("delivers the six required configurations with distinct pages and setup questions", () => {
    expect(PRESET_CONFIGURATIONS.map((entry) => entry.key)).toEqual([
      "dental",
      "clinic",
      "cafe",
      "consultancy",
      "immigration",
      "custom",
    ]);
    expect(new Set(PRESET_CONFIGURATIONS.map((entry) => entry.key)).size).toBe(6);
    for (const configuration of PRESET_CONFIGURATIONS) {
      expect(configuration.number).toBe(1);
      expect(configuration.title.length).toBeGreaterThan(0);
      expect(configuration.description.length).toBeGreaterThan(0);
      expect(configuration.modules.required.length).toBeGreaterThan(0);
      expect(configuration.modules.setupQuestions.length).toBeGreaterThanOrEqual(2);
      expect(configuration.pages.length).toBeGreaterThan(0);
      for (const page of configuration.pages) {
        for (const templateKey of page.templateKeys) {
          expect(configuration.templates.some((template) => template.key === templateKey)).toBe(
            true,
          );
        }
      }
      const collectionKeys = new Set(
        (configuration.defaults.collections ?? []).map((collection) => collection.key),
      );
      for (const template of configuration.templates) {
        for (const collection of template.requires.collections ?? []) {
          expect(collectionKeys.has(collection)).toBe(true);
        }
      }
    }
  });

  it("validates template nodes and rejects forbidden content or live recipients", () => {
    for (const configuration of PRESET_CONFIGURATIONS) {
      for (const template of configuration.templates) {
        const validated = validateTemplateSectionNode(template.content.node);
        expect(validated.ok).toBe(true);
        expect(scanTemplateForbiddenData(template, "template")).toBeNull();
      }
    }
    const cafe = PRESET_CONFIGURATIONS.find((entry) => entry.key === "cafe");
    expect(cafe?.defaults.booking).toEqual({ enabled: false, hidden: true });
    expect(cafe?.templates.length).toBe(2);
    expect(JSON.stringify(cafe?.templates)).not.toMatch(/book/i);
  });

  it("starts custom with a blank editable design and no collection or template copy", () => {
    const custom = PRESET_CONFIGURATIONS.find((entry) => entry.key === "custom");
    expect(custom).toBeDefined();
    expect(custom?.templates).toEqual([]);
    expect(custom?.defaults.collections).toEqual([]);
    expect(custom?.pages).toEqual([{ pageKey: "custom-home", title: "Home", templateKeys: [] }]);
    expect(custom?.modules.required).toContain("website");
  });

  it("declares only known registry path keys and keeps the catalog path functional for cafe", () => {
    const registryKeys = new Set(PRESET_FUNCTIONAL_PATHS.map((entry) => entry.key));
    for (const configuration of PRESET_CONFIGURATIONS) {
      for (const pathKey of configuration.defaults.paths) {
        expect(registryKeys.has(pathKey)).toBe(true);
      }
    }
    const cafe = PRESET_CONFIGURATIONS.find((entry) => entry.key === "cafe");
    expect(cafe?.defaults.paths).toContain("catalog.menu");
  });

  it("filters advertised paths by installed modules and drops unknown keys", () => {
    const declared = [
      "catalog.menu",
      "appointments.book",
      "forms.public",
      "catalog.menu",
      "unknown.path",
    ];
    const withoutForms = selectAdvertisedPresetPaths(declared, ["catalog", "website"]);
    expect(withoutForms.map((entry) => entry.key)).toEqual(["catalog.menu"]);
    expect(withoutForms[0]).toMatchObject({
      module: "catalog",
      path: "/catalog",
      kind: "public",
    });
    const allModules = selectAdvertisedPresetPaths(declared, ["catalog", "appointments", "forms"]);
    expect(allModules.map((entry) => entry.key)).toEqual([
      "catalog.menu",
      "appointments.book",
      "forms.public",
    ]);
    expect(selectAdvertisedPresetPaths(declared, [])).toEqual([]);
  });
});
