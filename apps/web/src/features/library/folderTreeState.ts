import { useCallback, useEffect, useMemo, useState } from "react";

import type { IndexFolder } from "../../lib/api";
import { folderAncestors, type FolderTrees, type IndexFolderNode } from "./libraryIndex";

export interface PersistedFolderTreeState {
  folders: number[];
  myLibrary: boolean;
  shared: boolean;
}

export interface VisibleTreeItem {
  folder: IndexFolder;
  node: IndexFolderNode;
  depth: number;
  parentId: number | null;
  hasChildren: boolean;
  isExpanded: boolean;
}

export interface TreeKeyAction {
  focusId?: number;
  expandId?: number;
  collapseId?: number;
  selectId?: number;
}

export function folderTreeStorageKey(userId: number | string | null | undefined): string {
  return `pp.library.tree.${userId ?? "anon"}`;
}

export function readFolderTreeState(
  userId: number | string | null | undefined,
  defaultSharedOpen: boolean,
): PersistedFolderTreeState {
  const fallback: PersistedFolderTreeState = {
    folders: [],
    myLibrary: true,
    shared: defaultSharedOpen,
  };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(folderTreeStorageKey(userId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedFolderTreeState> | null;
    if (!parsed || typeof parsed !== "object") return fallback;
    const folders = Array.isArray(parsed.folders)
      ? parsed.folders.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n > 0)
      : [];
    return {
      folders,
      myLibrary: typeof parsed.myLibrary === "boolean" ? parsed.myLibrary : true,
      shared: typeof parsed.shared === "boolean" ? parsed.shared : defaultSharedOpen,
    };
  } catch {
    return fallback;
  }
}

export function writeFolderTreeState(
  userId: number | string | null | undefined,
  state: PersistedFolderTreeState,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(folderTreeStorageKey(userId), JSON.stringify(state));
  } catch {
    /* ignore quota / private-mode storage errors */
  }
}

/**
 * Flatten currently visible folder tree nodes in visual top-to-bottom order for
 * WAI-ARIA keyboard navigation (`ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight`/`Home`/`End`).
 */
export function flattenVisibleTree(
  roots: readonly IndexFolderNode[],
  expandedIds: ReadonlySet<number>,
): VisibleTreeItem[] {
  const out: VisibleTreeItem[] = [];
  const walk = (nodes: readonly IndexFolderNode[], depth: number, parentId: number | null) => {
    for (const node of nodes) {
      const hasChildren = node.children.length > 0;
      const isExpanded = hasChildren && expandedIds.has(node.folder.id);
      out.push({
        folder: node.folder,
        node,
        depth,
        parentId,
        hasChildren,
        isExpanded,
      });
      if (isExpanded) {
        walk(node.children, depth + 1, node.folder.id);
      }
    }
  };
  walk(roots, 0, null);
  return out;
}

/**
 * Pure WAI-ARIA Tree View keyboard transition for a single key press.
 * Returns `null` for keys not handled by the tree.
 */
export function nextTreeKeyAction(
  visibleItems: readonly VisibleTreeItem[],
  focusedId: number,
  key: string,
): TreeKeyAction | null {
  if (visibleItems.length === 0) return null;
  const idx = visibleItems.findIndex((item) => item.folder.id === focusedId);
  if (idx === -1) return null;
  const current = visibleItems[idx];

  switch (key) {
    case "ArrowDown": {
      const next = visibleItems[idx + 1];
      return next ? { focusId: next.folder.id } : {};
    }
    case "ArrowUp": {
      const prev = visibleItems[idx - 1];
      return prev ? { focusId: prev.folder.id } : {};
    }
    case "ArrowRight": {
      if (!current.hasChildren) return {};
      if (!current.isExpanded) return { expandId: current.folder.id };
      const firstChild = visibleItems[idx + 1];
      return firstChild && firstChild.parentId === current.folder.id
        ? { focusId: firstChild.folder.id }
        : {};
    }
    case "ArrowLeft": {
      if (current.hasChildren && current.isExpanded) {
        return { collapseId: current.folder.id };
      }
      if (current.parentId !== null) {
        return { focusId: current.parentId };
      }
      return {};
    }
    case "Home":
      return { focusId: visibleItems[0].folder.id };
    case "End":
      return { focusId: visibleItems[visibleItems.length - 1].folder.id };
    case "Enter":
      return { selectId: current.folder.id };
    default:
      return null;
  }
}

export interface UseFolderTreeStateOptions {
  userId: number | string | null | undefined;
  isPhone: boolean;
  activeFolderId: number | null;
  trees: FolderTrees;
}

export interface FolderTreeStateResult {
  expandedIds: Set<number>;
  myLibraryOpen: boolean;
  sharedOpen: boolean;
  toggleMyLibraryOpen: () => void;
  openMyLibrary: () => void;
  toggleSharedOpen: () => void;
  toggleFolderExpand: (folderId: number) => void;
  expandFolder: (folderId: number) => void;
  collapseFolder: (folderId: number) => void;
}

/**
 * Manages persisted expansion state (`pp.library.tree.<userId>`) for both sidebar folder trees,
 * auto-expanding ancestors and the containing root section whenever `activeFolderId` changes.
 */
export function useFolderTreeState({
  userId,
  isPhone,
  activeFolderId,
  trees,
}: UseFolderTreeStateOptions): FolderTreeStateResult {
  const defaultSharedOpen = !isPhone;

  const [state, setState] = useState<PersistedFolderTreeState>(() =>
    readFolderTreeState(userId, defaultSharedOpen),
  );
  const [loadedUserId, setLoadedUserId] = useState(userId);

  // Re-read per-user storage cleanly if the signed-in user changes.
  if (loadedUserId !== userId) {
    setLoadedUserId(userId);
    setState(readFolderTreeState(userId, defaultSharedOpen));
  }

  // Persist to localStorage outside state updaters (StrictMode-safe).
  useEffect(() => {
    if (userId === undefined || userId === null) return;
    writeFolderTreeState(userId, state);
  }, [userId, state]);

  // Auto-expand strict ancestors + containing tree section when navigating into a folder.
  useEffect(() => {
    if (activeFolderId === null) return;
    const active = trees.byId.get(activeFolderId);
    if (!active) return;

    const ancestors = folderAncestors(activeFolderId, trees.byId);
    const neededAncestors = ancestors.slice(0, -1).map((f) => f.id);
    const isOwned = active.my_role === "owner";

    setState((prev) => {
      const existing = new Set(prev.folders);
      let foldersChanged = false;
      for (const id of neededAncestors) {
        if (!existing.has(id)) {
          existing.add(id);
          foldersChanged = true;
        }
      }
      const nextMyLibrary = isOwned ? true : prev.myLibrary;
      const nextShared = !isOwned ? true : prev.shared;
      if (
        !foldersChanged &&
        nextMyLibrary === prev.myLibrary &&
        nextShared === prev.shared
      ) {
        return prev;
      }
      return {
        folders: foldersChanged ? Array.from(existing) : prev.folders,
        myLibrary: nextMyLibrary,
        shared: nextShared,
      };
    });
  }, [activeFolderId, trees.byId]);

  const expandedIds = useMemo(() => new Set(state.folders), [state.folders]);

  const toggleMyLibraryOpen = useCallback(() => {
    setState((prev) => ({ ...prev, myLibrary: !prev.myLibrary }));
  }, []);

  const openMyLibrary = useCallback(() => {
    setState((prev) => (prev.myLibrary ? prev : { ...prev, myLibrary: true }));
  }, []);

  const toggleSharedOpen = useCallback(() => {
    setState((prev) => ({ ...prev, shared: !prev.shared }));
  }, []);

  const toggleFolderExpand = useCallback((folderId: number) => {
    setState((prev) => {
      const has = prev.folders.includes(folderId);
      return {
        ...prev,
        folders: has
          ? prev.folders.filter((id) => id !== folderId)
          : [...prev.folders, folderId],
      };
    });
  }, []);

  const expandFolder = useCallback((folderId: number) => {
    setState((prev) => {
      if (prev.folders.includes(folderId)) return prev;
      return { ...prev, folders: [...prev.folders, folderId] };
    });
  }, []);

  const collapseFolder = useCallback((folderId: number) => {
    setState((prev) => {
      if (!prev.folders.includes(folderId)) return prev;
      return { ...prev, folders: prev.folders.filter((id) => id !== folderId) };
    });
  }, []);

  return {
    expandedIds,
    myLibraryOpen: state.myLibrary,
    sharedOpen: state.shared,
    toggleMyLibraryOpen,
    openMyLibrary,
    toggleSharedOpen,
    toggleFolderExpand,
    expandFolder,
    collapseFolder,
  };
}
