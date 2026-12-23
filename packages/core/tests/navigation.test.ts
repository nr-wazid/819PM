import { describe, expect, it } from "vitest";
import {
  adaptMenuTree,
  flattenMenuTree,
  type MenuTree,
  moveMenuItem,
  validateMenuTree,
} from "../src/index";

function nestedTree(): MenuTree {
  return {
    items: [
      {
        id: "home",
        label: "Home",
        target: { kind: "subject", subject: "home" },
        children: [],
      },
      {
        id: "services",
        label: "Services",
        target: { kind: "subject", subject: "services" },
        children: [
          {
            id: "facials",
            label: "Facials",
            target: { kind: "subject", subject: "facials" },
            children: [],
          },
        ],
      },
    ],
  };
}

describe("M05.A navigation menu trees", () => {
  it("adapts nested and flat trees, flattens and reorders with boundaries", () => {
    const nested = adaptMenuTree({ items: nestedTree().items });
    expect(nested.ok).toBe(true);
    if (!nested.ok) return;
    expect(validateMenuTree(nested.tree).ok).toBe(true);
    const flat = flattenMenuTree(nested.tree);
    expect(flat.map((node) => `${node.id}:${node.parentId ?? "root"}`)).toEqual([
      "home:root",
      "services:root",
      "facials:services",
    ]);
    const adaptedFlat = adaptMenuTree({ nodes: flat });
    expect(adaptedFlat.ok).toBe(true);
    if (!adaptedFlat.ok) return;
    expect(adaptedFlat.tree).toEqual(nested.tree);
    const moved = moveMenuItem(nested.tree, "services", "up");
    expect(moved.ok).toBe(true);
    if (moved.ok) expect(moved.tree.items.map((item) => item.id)).toEqual(["services", "home"]);
    expect(moveMenuItem(nested.tree, "home", "up")).toEqual({ ok: false, reason: "boundary" });
  });

  it("rejects parent cycles with the complete chain and preserves the saved tree", () => {
    const result = adaptMenuTree({
      nodes: [
        {
          id: "parent",
          label: "Parent",
          target: { kind: "subject", subject: "home" },
          parentId: "child",
        },
        {
          id: "child",
          label: "Child",
          target: { kind: "subject", subject: "services" },
          parentId: "parent",
        },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("parent -> child -> parent");
  });

  it("rejects depth over three, duplicate IDs and inaccessible action targets", () => {
    const tooDeep = adaptMenuTree({
      nodes: [
        { id: "l1", label: "L1", target: { kind: "subject", subject: "a" }, parentId: null },
        { id: "l2", label: "L2", target: { kind: "subject", subject: "b" }, parentId: "l1" },
        { id: "l3", label: "L3", target: { kind: "subject", subject: "c" }, parentId: "l2" },
        { id: "l4", label: "L4", target: { kind: "subject", subject: "d" }, parentId: "l3" },
      ],
    });
    expect(tooDeep.ok).toBe(false);
    const validation = validateMenuTree({
      items: [
        { id: "dup", label: "One", target: { kind: "subject", subject: "a" }, children: [] },
        {
          id: "dup",
          label: "Two",
          target: { kind: "action" } as unknown as { kind: "subject"; subject: string },
          children: [],
        },
        {
          id: "bad-url",
          label: "Bad",
          target: { kind: "external", url: "javascript:alert(1)" },
          children: [],
        },
      ],
    });
    expect(validation.ok).toBe(false);
    if (validation.ok) return;
    const codes = validation.issues.map((issue) => issue.code);
    expect(codes).toContain("duplicate_node_id");
    expect(codes).toContain("inaccessible_action");
  });
});
