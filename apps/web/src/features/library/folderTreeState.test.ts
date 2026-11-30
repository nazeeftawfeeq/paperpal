import { describe, expect, it } from "vitest";
import type { IndexFolder } from "../../lib/api";
import { buildFolderTrees } from "./libraryIndex";
import {
  flattenVisibleTree,
  folderTreeStorageKey,
  nextTreeKeyAction,
} from "./folderTreeState";

function makeFolder(overrides: Partial<IndexFolder> & { id: number; name: string }): IndexFolder {
  return {
    parent: null,
    my_role: "owner",
    is_shared: false,
    owner_name: null,
    created_at: "2026-11-20T10:00:00Z",
    ...overrides,
  };
}

describe("folderTreeState helpers", () => {
  const folders = [
    makeFolder({ id: 1, name: "Alpha" }),
    makeFolder({ id: 2, name: "Beta" }),
    makeFolder({ id: 3, name: "Alpha-1", parent: 1 }),
    makeFolder({ id: 4, name: "Alpha-2", parent: 1 }),
    makeFolder({ id: 5, name: "Alpha-1a", parent: 3 }),
  ];
  const trees = buildFolderTrees(folders, []);

  it("builds deterministic storage keys per user", () => {
    expect(folderTreeStorageKey(42)).toBe("pp.library.tree.42");
    expect(folderTreeStorageKey(null)).toBe("pp.library.tree.anon");
  });

  it("flattens only expanded branches in visual order", () => {
    const collapsed = flattenVisibleTree(trees.ownedRoots, new Set());
    expect(collapsed.map((i) => i.folder.id)).toEqual([1, 2]);
    expect(collapsed[0]).toMatchObject({ depth: 0, parentId: null, hasChildren: true, isExpanded: false });
    expect(collapsed[1]).toMatchObject({ depth: 0, parentId: null, hasChildren: false, isExpanded: false });

    const partial = flattenVisibleTree(trees.ownedRoots, new Set([1]));
    expect(partial.map((i) => [i.folder.id, i.depth, i.parentId])).toEqual([
      [1, 0, null],
      [3, 1, 1],
      [4, 1, 1],
      [2, 0, null],
    ]);

    const deep = flattenVisibleTree(trees.ownedRoots, new Set([1, 3]));
    expect(deep.map((i) => [i.folder.id, i.depth, i.parentId])).toEqual([
      [1, 0, null],
      [3, 1, 1],
      [5, 2, 3],
      [4, 1, 1],
      [2, 0, null],
    ]);
  });

  it("handles WAI-ARIA tree keyboard transitions (ArrowDown/Up/Right/Left/Home/End/Enter)", () => {
    const collapsed = flattenVisibleTree(trees.ownedRoots, new Set());
    expect(nextTreeKeyAction(collapsed, 1, "ArrowDown")).toEqual({ focusId: 2 });
    expect(nextTreeKeyAction(collapsed, 2, "ArrowDown")).toEqual({});
    expect(nextTreeKeyAction(collapsed, 2, "ArrowUp")).toEqual({ focusId: 1 });
    expect(nextTreeKeyAction(collapsed, 1, "ArrowUp")).toEqual({});
    // Right on collapsed parent -> expand
    expect(nextTreeKeyAction(collapsed, 1, "ArrowRight")).toEqual({ expandId: 1 });
    // Right on leaf -> no-op
    expect(nextTreeKeyAction(collapsed, 2, "ArrowRight")).toEqual({});
    // Enter -> select
    expect(nextTreeKeyAction(collapsed, 2, "Enter")).toEqual({ selectId: 2 });
    // Unhandled key -> null
    expect(nextTreeKeyAction(collapsed, 1, "a")).toBeNull();

    const expanded = flattenVisibleTree(trees.ownedRoots, new Set([1, 3]));
    // Right on expanded parent -> move to first child
    expect(nextTreeKeyAction(expanded, 1, "ArrowRight")).toEqual({ focusId: 3 });
    expect(nextTreeKeyAction(expanded, 3, "ArrowRight")).toEqual({ focusId: 5 });
    // Left on expanded parent -> collapse
    expect(nextTreeKeyAction(expanded, 3, "ArrowLeft")).toEqual({ collapseId: 3 });
    // Left on leaf child -> jump to parent
    expect(nextTreeKeyAction(expanded, 5, "ArrowLeft")).toEqual({ focusId: 3 });
    expect(nextTreeKeyAction(expanded, 4, "ArrowLeft")).toEqual({ focusId: 1 });
    // Left on collapsed root -> no-op
    expect(nextTreeKeyAction(expanded, 2, "ArrowLeft")).toEqual({});
    // Home / End
    expect(nextTreeKeyAction(expanded, 5, "Home")).toEqual({ focusId: 1 });
    expect(nextTreeKeyAction(expanded, 1, "End")).toEqual({ focusId: 2 });
  });
});
