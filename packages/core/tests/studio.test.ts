import { describe, expect, it } from "vitest";
import {
  adaptStudioTree,
  moveStudioNode,
  STUDIO_SCHEMA_VERSION,
  StudioHistory,
  type StudioTree,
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
