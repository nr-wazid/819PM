import {
  PRESET_CONFIGURATIONS,
  PRESET_FUNCTIONAL_PATHS,
  PRESET_REVISIONS,
  samePresetCollectionFields,
  samePresetPageDefinition,
  samePresetTemplateDefinition,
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

  it("defines revised built-in presets with valid templates and additive page/collection changes", () => {
    expect(PRESET_REVISIONS.map((entry) => `${entry.key}:${entry.number}`)).toEqual([
      "dental:2",
      "cafe:3",
    ]);
    for (const revision of PRESET_REVISIONS) {
      const base = PRESET_CONFIGURATIONS.find((entry) => entry.key === revision.key);
      expect(base).toBeDefined();
      expect(revision.number).toBeGreaterThan(base?.number ?? 0);
      for (const template of revision.templates) {
        const validated = validateTemplateSectionNode(template.content.node);
        expect(validated.ok).toBe(true);
        expect(scanTemplateForbiddenData(template, "template")).toBeNull();
      }
      const registryKeys = new Set(PRESET_FUNCTIONAL_PATHS.map((entry) => entry.key));
      for (const pathKey of revision.defaults.paths) {
        expect(registryKeys.has(pathKey)).toBe(true);
      }
    }
    const dentalRevision = PRESET_REVISIONS.find((entry) => entry.key === "dental");
    expect(dentalRevision?.pages.some((page) => page.pageKey === "dental-aftercare")).toBe(true);
    expect(dentalRevision?.templates.some((entry) => entry.key === "dental-aftercare")).toBe(true);
    const cafeRevision = PRESET_REVISIONS.find((entry) => entry.key === "cafe");
    expect(cafeRevision?.modules.required).toContain("catalog");
    expect(cafeRevision?.defaults.booking).toEqual({ enabled: false, hidden: true });
  });

  it("compares preset template, collection and page definitions ignoring field identifiers", () => {
    const dental = PRESET_CONFIGURATIONS.find((entry) => entry.key === "dental");
    const revised = PRESET_REVISIONS.find((entry) => entry.key === "dental");
    expect(dental).toBeDefined();
    expect(revised).toBeDefined();
    if (!dental || !revised) return;
    const baseTemplate = dental.templates[0];
    const revisedTemplate = revised.templates[0];
    expect(baseTemplate && revisedTemplate).toBeTruthy();
    if (!baseTemplate || !revisedTemplate) return;
    expect(
      samePresetTemplateDefinition(baseTemplate, {
        content: baseTemplate.content,
        requires: baseTemplate.requires,
        rights: baseTemplate.rights,
      }),
    ).toBe(true);
    expect(samePresetTemplateDefinition(baseTemplate, revisedTemplate)).toBe(false);
    const baseCollection = dental.defaults.collections?.[0];
    const revisedCollection = revised.defaults.collections?.[0];
    expect(baseCollection && revisedCollection).toBeTruthy();
    if (!baseCollection || !revisedCollection) return;
    const storedFields = baseCollection.fields.map((field, index) => ({
      ...field,
      id: `field-${index}`,
      label: typeof field.label === "string" ? field.label : String(field.key),
      required: field.required === true,
      unique: field.unique === true,
    }));
    expect(samePresetCollectionFields(baseCollection.fields, storedFields)).toBe(true);
    expect(samePresetCollectionFields(revisedCollection.fields, storedFields)).toBe(false);
    expect(
      samePresetPageDefinition(
        dental.pages[0] ?? { title: "", templateKeys: [] },
        revised.pages[0] ?? { title: "", templateKeys: [] },
      ),
    ).toBe(true);
    expect(
      samePresetPageDefinition(dental.pages[0] ?? { title: "", templateKeys: [] }, {
        title: "Changed",
        templateKeys: ["dental-hero"],
      }),
    ).toBe(false);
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
