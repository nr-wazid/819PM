import { describe, expect, it } from "vitest";
import {
  adaptStudioTree,
  applyStudioSharedSections,
  collectStudioSharedKeys,
  compileStudioScopedCss,
  escapeStudioAttributeValue,
  extractStudioSharedSections,
  moveStudioNode,
  parseScopedCss,
  projectStudioBindings,
  renderStudioDocument,
  resolveStudioTreeForBreakpoint,
  STUDIO_SCHEMA_VERSION,
  StudioHistory,
  type StudioRestrictedContext,
  type StudioTree,
  validateStudioCmsBindings,
  validateStudioRestrictedContent,
  validateStudioTree,
} from "../src/index";

function tree(): StudioTree {
  return {
    schemaVersion: STUDIO_SCHEMA_VERSION,
    root: {
      id: "root",
      type: "page",
      props: { title: "Home" },
      children: [
        {
          id: "sec-1",
          type: "section",
          props: { title: "Hero" },
          children: [
            {
              id: "card-a",
              type: "card",
              props: { title: "Card A", text: "First" },
              overrides: { mobile: { props: { title: "Mobile A" } } },
              bindings: [{ prop: "title", fieldId: "f_title", sourceKey: "treatments" }],
              children: [],
            },
            { id: "card-b", type: "card", props: { title: "Card B" }, children: [] },
          ],
        },
      ],
    },
  };
}

describe("M02.A studio tree adapter and history", () => {
  it("round-trips Puck input through the versioned adapter preserving ids, props and overrides", () => {
    const result = adaptStudioTree({
      root: { props: { title: "Landing" } },
      content: [
        {
          type: "Card",
          props: {
            id: "card-puck",
            title: "Puck card",
            customKeep: "kept",
            breakpointOverrides: { mobile: { title: "Puck mobile" } },
          },
        },
        { type: "WeirdWidget", props: { id: "legacy", payload: "important" } },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.adaptedFrom).toBe("puck");
    expect(result.tree.root.props.title).toBe("Landing");
    const section = result.tree.root.children[0];
    expect(section?.children[0]).toMatchObject({
      id: "card-puck",
      type: "card",
      props: { title: "Puck card", customKeep: "kept" },
      overrides: { mobile: { props: { title: "Puck mobile" } } },
    });
    const legacy = result.tree.root.children[1]?.children[0];
    expect(legacy).toMatchObject({
      id: "legacy",
      type: "text",
      props: { payload: "important", originalType: "WeirdWidget" },
    });
    const validation = validateStudioTree(result.tree);
    expect(validation.ok).toBe(true);
  });

  it("rejects invalid child slots, duplicate ids and mismatched responsive types", () => {
    const bad = tree();
    const badTree: StudioTree = {
      ...bad,
      root: {
        ...bad.root,
        children: [
          ...bad.root.children,
          { id: "card-b", type: "card", props: { title: "Duplicate" }, children: [] },
          {
            id: "card-root",
            type: "card",
            props: { title: "Bad slot", text: "x" },
            overrides: { mobile: { props: { title: 123 } }, desktop: { props: { title: "x" } } },
            children: [],
          },
        ],
      },
    };
    const result = validateStudioTree(badTree);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const codes = result.issues.map((issue) => issue.code);
    expect(codes).toContain("duplicate_node_id");
    expect(codes).toContain("invalid_child_slot");
    expect(codes).toContain("invalid_override_type");
    expect(codes).toContain("invalid_breakpoint");
  });

  it("moves cards with undo/redo and persists selection/overrides in the resulting tree", () => {
    const history = new StudioHistory(tree());
    expect(history.move("card-a", "up")).toBe(false);
    expect(history.move("card-a", "down")).toBe(true);
    expect(history.current().root.children[0]?.children.map((child) => child.id)).toEqual([
      "card-b",
      "card-a",
    ]);
    expect(history.current().root.children[0]?.children[1]?.overrides?.mobile?.props.title).toBe(
      "Mobile A",
    );
    expect(history.undo()).toBe(true);
    expect(history.current().root.children[0]?.children.map((child) => child.id)).toEqual([
      "card-a",
      "card-b",
    ]);
    expect(history.redo()).toBe(true);
    expect(history.current().root.children[0]?.children.map((child) => child.id)).toEqual([
      "card-b",
      "card-a",
    ]);
    expect(moveStudioNode(history.current(), "missing", "up")).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(moveStudioNode(history.current(), "root", "up")).toEqual({ ok: false, reason: "root" });
  });
});

describe("M02.B studio layout overrides, shared sections and repeating bindings", () => {
  function sharedTree(): StudioTree {
    return {
      schemaVersion: STUDIO_SCHEMA_VERSION,
      root: {
        id: "root",
        type: "page",
        props: { title: "Home" },
        children: [
          {
            id: "shared-promo",
            type: "section",
            sharedKey: "promo",
            props: { title: "Promo", theme: "light" },
            layout: { direction: "row", columns: 2, gap: "md" },
            overrides: {
              mobile: { props: { title: "Promo Mobile" }, layout: { direction: "column" } },
            },
            children: [
              { id: "promo-text", type: "text", props: { text: "Promo body" }, children: [] },
            ],
          },
        ],
      },
    };
  }

  it("resolves mobile prop and layout overrides without mutating the desktop base", () => {
    const base = sharedTree();
    const snapshot = JSON.stringify(base);
    expect(validateStudioTree(base).ok).toBe(true);
    const mobile = resolveStudioTreeForBreakpoint(base, "mobile");
    const desktop = resolveStudioTreeForBreakpoint(base, "desktop");
    const mobileSection = mobile.root.children[0];
    const desktopSection = desktop.root.children[0];
    expect(mobileSection?.props.title).toBe("Promo Mobile");
    expect(mobileSection?.props.theme).toBe("light");
    expect(mobileSection?.layout).toEqual({ direction: "column", columns: 2, gap: "md" });
    expect(desktopSection?.props.title).toBe("Promo");
    expect(desktopSection?.layout).toEqual({ direction: "row", columns: 2, gap: "md" });
    expect(JSON.stringify(base)).toBe(snapshot);
  });

  it("rejects invalid layout tokens and mobile layout overrides that change unknown or typed tokens", () => {
    const badToken = sharedTree();
    (badToken.root.children[0] as { layout?: Record<string, unknown> }).layout = {
      direction: "grid",
    };
    const tokenResult = validateStudioTree(badToken);
    expect(tokenResult.ok).toBe(false);
    if (tokenResult.ok) return;
    expect(tokenResult.issues.map((issue) => issue.code)).toContain("invalid_layout_token_type");

    const unknownKey = sharedTree();
    (unknownKey.root.children[0] as { layout?: Record<string, unknown> }).layout = {
      direction: "row",
      rotate: 45,
    };
    const unknownResult = validateStudioTree(unknownKey);
    expect(unknownResult.ok).toBe(false);
    if (unknownResult.ok) return;
    expect(unknownResult.issues.map((issue) => issue.code)).toContain("invalid_layout_token");

    const missingBase = sharedTree();
    (missingBase.root.children[0] as { overrides: Record<string, unknown> }).overrides = {
      mobile: { props: {}, layout: { columns: 1 } },
    };
    (missingBase.root.children[0] as { layout?: Record<string, unknown> }).layout = {
      direction: "row",
    };
    const missingResult = validateStudioTree(missingBase);
    expect(missingResult.ok).toBe(false);
    if (missingResult.ok) return;
    expect(missingResult.issues.map((issue) => issue.code)).toContain("invalid_override_prop");

    const wrongType = sharedTree();
    (wrongType.root.children[0] as { overrides: Record<string, unknown> }).overrides = {
      mobile: { props: {}, layout: { columns: "two" } },
    };
    const wrongResult = validateStudioTree(wrongType);
    expect(wrongResult.ok).toBe(false);
    if (wrongResult.ok) return;
    expect(wrongResult.issues.map((issue) => issue.code)).toContain("invalid_override_type");
  });

  it("validates shared section keys and applies canonical shared section content across trees", () => {
    const source = sharedTree();
    expect(validateStudioTree(source).ok).toBe(true);
    const entries = extractStudioSharedSections(source);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.key).toBe("promo");
    expect(collectStudioSharedKeys(source)).toEqual(["promo"]);
    const map = new Map(entries.map((entry) => [entry.key, entry.content]));

    const target: StudioTree = {
      schemaVersion: STUDIO_SCHEMA_VERSION,
      root: {
        id: "root",
        type: "page",
        props: { title: "About" },
        children: [
          {
            id: "about-shared",
            type: "section",
            sharedKey: "promo",
            props: {},
            children: [],
          },
        ],
      },
    };
    const resolved = applyStudioSharedSections(target, map, new Map([["promo", 2]]));
    const resolvedSection = resolved.root.children[0];
    expect(resolvedSection?.id).toBe("about-shared");
    expect(resolvedSection?.sharedKey).toBe("promo");
    expect(resolvedSection?.sharedRevision).toBe(2);
    expect(resolvedSection?.props).toEqual({ title: "Promo", theme: "light" });
    expect(resolvedSection?.layout).toEqual({ direction: "row", columns: 2, gap: "md" });
    expect(resolvedSection?.children[0]?.id).toBe("promo-text");
    expect(target.root.children[0]?.props).toEqual({});

    const duplicate: StudioTree = {
      ...source,
      root: {
        ...source.root,
        children: [
          ...source.root.children,
          {
            id: "shared-promo-2",
            type: "section",
            sharedKey: "promo",
            props: { title: "Dup" },
            children: [],
          },
        ],
      },
    };
    const duplicateResult = validateStudioTree(duplicate);
    expect(duplicateResult.ok).toBe(false);
    if (!duplicateResult.ok) {
      expect(duplicateResult.issues.map((issue) => issue.code)).toContain(
        "duplicate_shared_section",
      );
    }

    const nonSection = sharedTree();
    (nonSection.root.children[0]?.children[0] as { sharedKey?: string }).sharedKey = "promo-text";
    const nonSectionResult = validateStudioTree(nonSection);
    expect(nonSectionResult.ok).toBe(false);
    if (!nonSectionResult.ok) {
      expect(nonSectionResult.issues.map((issue) => issue.code)).toContain("shared_section_type");
    }

    const revisionWithoutKey = sharedTree();
    (
      revisionWithoutKey.root.children[0] as { sharedKey?: string; sharedRevision?: number }
    ).sharedKey = undefined;
    (revisionWithoutKey.root.children[0] as { sharedRevision?: number }).sharedRevision = 2;
    const revisionResult = validateStudioTree(revisionWithoutKey);
    expect(revisionResult.ok).toBe(false);
    if (!revisionResult.ok) {
      expect(revisionResult.issues.map((issue) => issue.code)).toContain(
        "shared_revision_without_key",
      );
    }

    const nested = sharedTree();
    (nested.root.children[0] as { sharedKey?: string }).sharedKey = "outer";
    const nestedSection = {
      id: "promo-inner",
      type: "section",
      sharedKey: "inner",
      props: { title: "Nested" },
      children: [],
    };
    (nested.root.children[0] as unknown as { children: unknown[] }).children.push(nestedSection);
    const nestedResult = validateStudioTree(nested);
    expect(nestedResult.ok).toBe(false);
    if (!nestedResult.ok) {
      const codes = nestedResult.issues.map((issue) => issue.code);
      expect(codes).toContain("nested_shared_section");
      expect(codes).toContain("invalid_child_slot");
    }
  });

  it("validates nested repeating list bindings and projects repeated items without mutating the template", () => {
    const fields = [
      { id: "f_title", type: "text" },
      { id: "f_items", type: "repeater", subfields: [{ key: "name", type: "text" }] },
    ];
    const tree: StudioTree = {
      schemaVersion: STUDIO_SCHEMA_VERSION,
      root: {
        id: "root",
        type: "page",
        props: { title: "Home" },
        children: [
          {
            id: "sec-list",
            type: "section",
            props: { title: "Treatments" },
            children: [
              {
                id: "card-item",
                type: "card",
                props: { title: "" },
                bindings: [{ prop: "items", fieldId: "f_items", sourceKey: "treatments" }],
                children: [
                  {
                    id: "item-title",
                    type: "heading",
                    props: { text: "" },
                    bindings: [
                      {
                        prop: "text",
                        fieldId: "f_items",
                        sourceKey: "treatments",
                        subfield: "name",
                      },
                    ],
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    expect(validateStudioTree(tree).ok).toBe(true);
    const valid = validateStudioCmsBindings(tree, (sourceKey) =>
      sourceKey === "treatments" ? fields : null,
    );
    expect(valid.issues).toEqual([]);
    expect(valid.repeatNodeIds).toEqual(["card-item"]);
    expect(valid.bindings).toEqual([
      { nodeId: "card-item", prop: "items", fieldId: "f_items", sourceKey: "treatments" },
      {
        nodeId: "item-title",
        prop: "text",
        fieldId: "f_items",
        sourceKey: "treatments",
        subfield: "name",
      },
    ]);

    const snapshot = JSON.stringify(tree);
    const repeaterFieldIds = new Set(["f_items"]);
    const projected = projectStudioBindings(tree, {
      sourceKey: "treatments",
      data: {
        f_items: [{ name: "Massage" }, { name: "Facial" }],
      },
      repeaterFieldIds,
    });
    const section = projected.root.children[0];
    expect(section?.children).toHaveLength(2);
    expect(section?.children.map((card) => card.id)).toEqual(["card-item:0", "card-item:1"]);
    expect(section?.children[0]?.children[0]?.props.text).toBe("Massage");
    expect(section?.children[1]?.children[0]?.props.text).toBe("Facial");
    expect(JSON.stringify(tree)).toBe(snapshot);

    const missingRepeater = projectStudioBindings(tree, {
      sourceKey: "treatments",
      data: {},
      repeaterFieldIds,
    });
    expect(missingRepeater.root.children[0]?.children).toEqual([]);
    const emptyRepeater = projectStudioBindings(tree, {
      sourceKey: "treatments",
      data: { f_items: [] },
      repeaterFieldIds: ["f_items"],
    });
    expect(emptyRepeater.root.children[0]?.children).toEqual([]);

    const singleObjectTree: StudioTree = {
      schemaVersion: STUDIO_SCHEMA_VERSION,
      root: {
        id: "root",
        type: "page",
        props: { title: "Home" },
        children: [
          {
            id: "sec-single",
            type: "section",
            props: { title: "Single" },
            children: [
              {
                id: "single-node",
                type: "text",
                props: { text: "fallback" },
                bindings: [{ prop: "text", fieldId: "f_object", sourceKey: "treatments" }],
                children: [],
              },
            ],
          },
        ],
      },
    };
    const singleProjected = projectStudioBindings(singleObjectTree, {
      sourceKey: "treatments",
      data: { f_object: { name: "Single" } },
      repeaterFieldIds,
    });
    expect(singleProjected.root.children[0]?.children).toHaveLength(1);
    expect(singleProjected.root.children[0]?.children[0]?.props.text).toEqual({ name: "Single" });

    const invalidTree: StudioTree = {
      schemaVersion: STUDIO_SCHEMA_VERSION,
      root: {
        id: "root",
        type: "page",
        props: { title: "Home" },
        children: [
          {
            id: "sec-list",
            type: "section",
            props: { title: "Treatments" },
            children: [
              {
                id: "orphan",
                type: "heading",
                props: { text: "" },
                bindings: [
                  {
                    prop: "text",
                    fieldId: "f_items",
                    sourceKey: "treatments",
                    subfield: "name",
                  },
                ],
                children: [],
              },
              {
                id: "card-item",
                type: "card",
                props: { title: "" },
                bindings: [{ prop: "items", fieldId: "f_items", sourceKey: "treatments" }],
                children: [
                  {
                    id: "item-missing",
                    type: "heading",
                    props: { text: "" },
                    bindings: [
                      {
                        prop: "text",
                        fieldId: "f_items",
                        sourceKey: "treatments",
                        subfield: "missing",
                      },
                    ],
                    children: [],
                  },
                  {
                    id: "item-nested",
                    type: "card",
                    props: { title: "" },
                    bindings: [{ prop: "items", fieldId: "f_items", sourceKey: "treatments" }],
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    const invalid = validateStudioCmsBindings(invalidTree, (sourceKey) =>
      sourceKey === "treatments" ? fields : null,
    );
    const codes = invalid.issues.map((issue) => issue.code);
    expect(codes).toContain("binding_scope_missing");
    expect(codes).toContain("missing_subfield");
    expect(codes).toContain("nested_repeater");
    const missingSubfield = invalid.issues.find((issue) => issue.code === "missing_subfield");
    expect(missingSubfield?.nodeId).toBe("item-missing");
    expect(missingSubfield?.subfield).toBe("missing");
    expect(invalid.bindings.some((binding) => binding.nodeId === "item-missing")).toBe(false);

    const missingField = validateStudioCmsBindings(
      {
        ...tree,
        root: {
          ...tree.root,
          children: [
            {
              id: "sec-missing",
              type: "section",
              props: {},
              children: [
                {
                  id: "card-missing",
                  type: "card",
                  props: {},
                  bindings: [{ prop: "items", fieldId: "gone", sourceKey: "treatments" }],
                  children: [],
                },
              ],
            },
          ],
        },
      },
      () => null,
    );
    expect(missingField.issues[0]?.code).toBe("missing_field");
    expect(missingField.issues[0]?.nodeId).toBe("card-missing");
  });

  it("keeps non-repeater array-valued bindings when explicit repeater ids exclude them", () => {
    const relationTree: StudioTree = {
      schemaVersion: STUDIO_SCHEMA_VERSION,
      root: {
        id: "root",
        type: "page",
        props: { title: "Related" },
        children: [
          {
            id: "sec-relation",
            type: "section",
            props: { title: "Relations" },
            children: [
              {
                id: "related-node",
                type: "text",
                props: { text: "", related: [] },
                bindings: [{ prop: "related", fieldId: "f_related", sourceKey: "articles" }],
                children: [],
              },
            ],
          },
        ],
      },
    };
    const projected = projectStudioBindings(relationTree, {
      sourceKey: "articles",
      data: { f_related: ["entry-1", "entry-2"] },
      repeaterFieldIds: new Set(["f_items"]),
    });
    const children = projected.root.children[0]?.children ?? [];
    expect(children).toHaveLength(1);
    expect(children[0]?.id).toBe("related-node");
    expect(children[0]?.props.related).toEqual(["entry-1", "entry-2"]);
  });
});

describe("M02.C restricted developer components, scoped CSS and script slots", () => {
  const context: StudioRestrictedContext = {
    components: [
      {
        key: "studio.promo",
        extensionKey: "promo-ext",
        extensionVersion: "1.2.0",
        trust: "trusted",
        state: "installed",
      },
      {
        key: "studio.legacy",
        extensionKey: "legacy-ext",
        extensionVersion: "0.1.0",
        trust: "untrusted",
        state: "installed",
      },
    ],
    scripts: new Map([
      [
        "script_ok",
        {
          id: "script_ok",
          provider: "analytics-provider",
          purpose: "Visit measurement",
          placement: "head" as const,
          origin: "https://analytics.example.test",
          digest: "a".repeat(64),
          consentCategory: "analytics",
          approved: true,
          enabled: true,
        },
      ],
      [
        "script_off",
        {
          id: "script_off",
          provider: "ads-provider",
          purpose: "Campaign measurement",
          placement: "body_end" as const,
          origin: "https://ads.example.test",
          digest: "b".repeat(64),
          consentCategory: "marketing",
          approved: false,
          enabled: true,
        },
      ],
    ]),
  };

  function restrictedTree(): StudioTree {
    return {
      schemaVersion: STUDIO_SCHEMA_VERSION,
      root: {
        id: "root",
        type: "page",
        props: { title: "Restricted" },
        children: [
          {
            id: "sec-dev",
            type: "section",
            props: { title: "Developer" },
            scopedCss: "color: #112233; & .title { font-weight: 700; }",
            children: [
              {
                id: "dev-promo",
                type: "component",
                componentKey: "studio.promo",
                props: { title: "Promo", items: [{ label: "A" }] },
                children: [],
              },
              {
                id: "dev-slot",
                type: "script_slot",
                props: { slotKey: "analytics-slot", scriptId: "script_ok" },
                children: [],
              },
            ],
          },
        ],
      },
    };
  }

  it("parses and compiles scoped CSS only under a node scope attribute", () => {
    const parsed = parseScopedCss("color: #112233; & .title { font-weight: 700; }");
    expect(parsed.ok).toBe(true);
    const tree = restrictedTree();
    expect(validateStudioTree(tree).ok).toBe(true);
    expect(compileStudioScopedCss(tree)).toBe(
      '[data-studio-node="sec-dev"] { color: #112233; }\n[data-studio-node="sec-dev"] .title { font-weight: 700; }',
    );
    for (const bad of [
      ".global { color: red; }",
      "& .title { background: url(https://evil.example.test/x.png); }",
      "& .title { position: fixed; }",
      "& .title { color: red; } @import url(https://evil.example.test/a.css);",
      "& .title { color: expression(alert(1)); }",
    ]) {
      expect(parseScopedCss(bad).ok).toBe(false);
    }
    const badTree = restrictedTree();
    (badTree.root.children[0] as { scopedCss?: string }).scopedCss = ".global { color: red; }";
    const validation = validateStudioTree(badTree);
    expect(validation.ok).toBe(false);
    if (!validation.ok) {
      expect(validation.issues.some((issue) => issue.code === "invalid_scoped_css")).toBe(true);
    }
  });

  it("validates restricted component registry, props and script slot state", () => {
    const tree = restrictedTree();
    expect(validateStudioRestrictedContent(tree, context)).toEqual([]);
    const rendered = renderStudioDocument(tree, context);
    expect(rendered.components).toEqual([
      {
        nodeId: "dev-promo",
        componentKey: "studio.promo",
        extensionKey: "promo-ext",
        extensionVersion: "1.2.0",
        props: { title: "Promo", items: [{ label: "A" }] },
      },
    ]);
    expect(rendered.scriptSlots).toHaveLength(1);
    expect(rendered.scriptSlots[0]).toMatchObject({
      nodeId: "dev-slot",
      slotKey: "analytics-slot",
      scriptId: "script_ok",
      isolated: true,
      placement: "head",
    });

    const unknown = restrictedTree();
    (unknown.root.children[0]!.children[0] as { componentKey?: string }).componentKey =
      "studio.missing";
    expect(validateStudioRestrictedContent(unknown, context)[0]?.code).toBe(
      "component_not_registered",
    );
    const untrusted = restrictedTree();
    (untrusted.root.children[0]!.children[0] as { componentKey?: string }).componentKey =
      "studio.legacy";
    expect(validateStudioRestrictedContent(untrusted, context)[0]?.code).toBe(
      "component_untrusted",
    );

    const unapproved = restrictedTree();
    (unapproved.root.children[0]!.children[1] as { props: Record<string, unknown> }).props = {
      slotKey: "ads-slot",
      scriptId: "script_off",
    };
    expect(validateStudioRestrictedContent(unapproved, context)[0]?.code).toBe(
      "script_slot_unapproved",
    );
    expect(renderStudioDocument(unapproved, context).scriptSlots).toEqual([]);

    const forbiddenProp = restrictedTree();
    (forbiddenProp.root.children[0]!.children[0] as { props: Record<string, unknown> }).props = {
      dangerouslySetInnerHTML: "<script>alert(1)</script>",
    };
    const propResult = validateStudioTree(forbiddenProp);
    expect(propResult.ok).toBe(false);
    if (!propResult.ok) {
      expect(propResult.issues.some((issue) => issue.code === "restricted_prop_key")).toBe(true);
    }

    const forbiddenBinding = restrictedTree();
    (
      forbiddenBinding.root.children[0]!.children[0] as unknown as {
        bindings: { prop: string; fieldId: string; sourceKey: string }[];
      }
    ).bindings = [{ prop: "dangerouslySetInnerHTML", fieldId: "f_title", sourceKey: "articles" }];
    const bindingResult = validateStudioTree(forbiddenBinding);
    expect(bindingResult.ok).toBe(false);
    if (!bindingResult.ok) {
      expect(bindingResult.issues.some((issue) => issue.code === "restricted_prop_key")).toBe(true);
    }

    const children = restrictedTree();
    (children.root.children[0]!.children[0] as unknown as { children: unknown[] }).children = [
      { id: "child", type: "text", props: {}, children: [] },
    ];
    const childResult = validateStudioTree(children);
    expect(childResult.ok).toBe(false);
    if (!childResult.ok) {
      expect(
        childResult.issues.some((issue) => issue.code === "component_children_forbidden"),
      ).toBe(true);
    }

    const duplicateSlot = restrictedTree();
    (duplicateSlot.root.children[0] as unknown as { children: unknown[] }).children = [
      ...duplicateSlot.root.children[0]!.children,
      {
        id: "dev-slot-2",
        type: "script_slot",
        props: { slotKey: "analytics-slot", scriptId: "script_ok" },
        children: [],
      },
    ];
    const slotResult = validateStudioTree(duplicateSlot);
    expect(slotResult.ok).toBe(false);
    if (!slotResult.ok) {
      expect(slotResult.issues.some((issue) => issue.code === "duplicate_script_slot")).toBe(true);
    }
  });

  it("escapes hostile node IDs and rejects CSS comment delimiters", () => {
    expect(parseScopedCss("color: red /*").ok).toBe(false);
    expect(parseScopedCss("color: red */").ok).toBe(false);
    expect(parseScopedCss("& .title { color: red /*; }").ok).toBe(false);
    expect(parseScopedCss("color: rgb(1, 2, 3").ok).toBe(false);
    expect(parseScopedCss("color: rgb(1, 2, 3))").ok).toBe(false);
    expect(parseScopedCss("& .title { color: rgb(1, 2, 3; }").ok).toBe(false);
    expect(parseScopedCss("color: rgb(0 0 0 / 50%)").ok).toBe(true);
    expect(parseScopedCss("color: calc((100% - 1px))").ok).toBe(true);

    const hostileId =
      "x</style><script>alert(1)</script>\n] { color: red; } body { background: blue; } /*";
    const hostileTree: StudioTree = {
      schemaVersion: STUDIO_SCHEMA_VERSION,
      root: {
        id: "root",
        type: "page",
        props: { title: "Hostile" },
        children: [
          {
            id: hostileId,
            type: "section",
            props: { title: "Scoped" },
            scopedCss: "color: #445566; & .title { font-weight: 700; }",
            children: [],
          },
        ],
      },
    };
    expect(validateStudioTree(hostileTree).ok).toBe(true);
    const compiled = compileStudioScopedCss(hostileTree);
    expect(compiled).not.toContain("</style");
    expect(compiled).not.toContain("<script");
    expect(compiled).not.toContain("\n] {");
    expect(compiled).not.toContain("body {");
    expect(compiled.startsWith('[data-studio-node="x\\3c ')).toBe(true);
    expect(compiled.split("\n").every((line) => line.startsWith('[data-studio-node="'))).toBe(true);
    expect(compiled).toContain("\\3c ");
    expect(compiled).toContain("\\3e ");
    expect(compiled).toContain("\\a ");
    expect(compiled).toContain("\\7b ");
    expect(compileStudioScopedCss(restrictedTree())).toContain('[data-studio-node="sec-dev"]');

    expect(escapeStudioAttributeValue("x\"<&'\n\r\f\t\x01")).toBe(
      "x&quot;&lt;&amp;&#39;&#10;&#13;&#12;&#9;&#x1;",
    );
  });

  it("preserves scoped CSS through shared section resolution", () => {
    const tree: StudioTree = {
      schemaVersion: STUDIO_SCHEMA_VERSION,
      root: {
        id: "root",
        type: "page",
        props: {},
        children: [
          {
            id: "shared-home",
            type: "section",
            sharedKey: "dev",
            props: {},
            children: [],
          },
        ],
      },
    };
    const sections = new Map([
      [
        "dev",
        {
          type: "section" as const,
          props: { title: "Shared" },
          scopedCss: "& .title { color: #222222; }",
          children: [],
        },
      ],
    ]);
    const resolved = applyStudioSharedSections(tree, sections, new Map([["dev", 2]]));
    expect(resolved.root.children[0]?.scopedCss).toBe("& .title { color: #222222; }");
    expect(compileStudioScopedCss(resolved)).toBe(
      '[data-studio-node="shared-home"] .title { color: #222222; }',
    );
  });
});
