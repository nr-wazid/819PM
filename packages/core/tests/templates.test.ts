import { describe, expect, it } from "vitest";
import {
  collectTemplateNodeIds,
  instantiateTemplateNode,
  scanTemplateForbiddenData,
  validateTemplateSectionNode,
} from "../src/templates";

const section = {
  id: "tpl-section",
  type: "section",
  props: { title: "Reusable section", note: "Jump to @node:tpl-heading" },
  children: [
    {
      id: "tpl-heading",
      type: "heading",
      props: { title: "Hello", level: 2 },
      children: [],
    },
    {
      id: "tpl-card",
      type: "card",
      props: {
        title: "Card",
        assetVersionId: "asset-version-1",
        cta: { label: "Read", href: "@node:tpl-heading" },
      },
      children: [],
    },
  ],
};

describe("template rules", () => {
  it("validates section nodes and collects component types", () => {
    const result = validateTemplateSectionNode(section);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.componentTypes).toEqual(["card", "heading", "section"]);
    }
    const invalid = validateTemplateSectionNode({ ...section, type: "heading" });
    expect(invalid.ok).toBe(false);
  });
  it("rejects secrets, customer data and live recipients with paths", () => {
    expect(
      scanTemplateForbiddenData({ node: { props: { email: "customer@example.com" } } }),
    ).toMatchObject({ path: "content.node.props.email" });
    expect(
      scanTemplateForbiddenData({ node: { props: { note: "secret sk_live_123456" } } }),
    ).toMatchObject({ path: "content.node.props.note" });
    expect(
      scanTemplateForbiddenData({ node: { props: { text: "+1 (555) 123-4567" } } }),
    ).toMatchObject({ path: "content.node.props.text" });
    expect(scanTemplateForbiddenData({ node: { props: { recipients: ["a"] } } })).toMatchObject({
      path: "content.node.props.recipients",
    });
    expect(scanTemplateForbiddenData({ node: section })).toBeNull();
  });
  it("remaps fresh identifiers and internal @node references independently per copy", () => {
    let counter = 0;
    const generateId = () => `fresh-${++counter}`;
    const first = instantiateTemplateNode({ node: section, generateId });
    const second = instantiateTemplateNode({ node: section, generateId });
    const firstIds = collectTemplateNodeIds(first.node);
    const secondIds = collectTemplateNodeIds(second.node);
    expect(firstIds).toEqual(["fresh-1", "fresh-2", "fresh-3"]);
    expect(secondIds).toEqual(["fresh-4", "fresh-5", "fresh-6"]);
    expect(new Set([...firstIds, ...secondIds]).size).toBe(6);
    expect(JSON.stringify(first.node)).toContain("@node:fresh-2");
    expect(JSON.stringify(first.node)).not.toContain("@node:tpl-heading");
    expect(JSON.stringify(first.node)).toContain("asset-version-1");
    expect(second.mapping.get("tpl-heading")).toBe("fresh-5");
  });
  it("marks linked sections distinctly while keeping copy editable", () => {
    const linked = instantiateTemplateNode({
      node: section,
      generateId: () => "linked-id",
      templateLink: { templateId: "t1", templateVersionId: "v1", versionNumber: 1, linked: true },
    });
    const props = linked.node.props as Record<string, unknown>;
    expect((props.templateLink as Record<string, unknown>).linked).toBe(true);
  });
});
