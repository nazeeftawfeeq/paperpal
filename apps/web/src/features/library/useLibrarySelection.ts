import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface UseLibrarySelectionResult {
  focusedKey: string | null;
  selectedKeys: Set<string>;
  lastSelectedIndex: number | null;
  isSelected: (key: string) => boolean;
  focusKey: (key: string | null) => void;
  toggleSelect: (key: string, index?: number) => void;
  selectRange: (targetIndex: number) => void;
  selectAll: () => void;
  toggleSelectAll: () => void;
  clearSelection: () => void;
  moveFocus: (delta: 1 | -1, container?: HTMLElement | null) => string | null;
}

/**
 * Isolated selection & keyboard-focus state for the library list.
 * Kept separate from `useLibraryIndex` and search state so focus/checkbox changes never
 * force unrelated subtrees (sidebar, topbar, search index) to recompute.
 */
export function useLibrarySelection(orderedKeys: readonly string[]): UseLibrarySelectionResult {
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [rawSelectedKeys, setRawSelectedKeys] = useState<Set<string>>(() => new Set());
  const [lastSelectedIndex, setLastSelectedIndex] = useState<number | null>(null);

  const focusedKeyRef = useRef<string | null>(focusedKey);
  const lastSelectedIndexRef = useRef<number | null>(lastSelectedIndex);
  const orderedKeysRef = useRef<readonly string[]>(orderedKeys);

  useEffect(() => {
    focusedKeyRef.current = focusedKey;
  }, [focusedKey]);

  useEffect(() => {
    lastSelectedIndexRef.current = lastSelectedIndex;
  }, [lastSelectedIndex]);

  useEffect(() => {
    orderedKeysRef.current = orderedKeys;
  }, [orderedKeys]);

  const validKeySet = useMemo(() => new Set(orderedKeys), [orderedKeys]);

  // Automatically hide keys that are no longer visible in the current list without mutating inside render.
  const selectedKeys = useMemo(() => {
    if (rawSelectedKeys.size === 0) return rawSelectedKeys;
    let allValid = true;
    for (const k of rawSelectedKeys) {
      if (!validKeySet.has(k)) {
        allValid = false;
        break;
      }
    }
    if (allValid) return rawSelectedKeys;
    const pruned = new Set<string>();
    for (const k of rawSelectedKeys) {
      if (validKeySet.has(k)) pruned.add(k);
    }
    return pruned;
  }, [rawSelectedKeys, validKeySet]);

  const isSelected = useCallback((key: string) => selectedKeys.has(key), [selectedKeys]);

  const focusKey = useCallback((key: string | null) => {
    focusedKeyRef.current = key;
    setFocusedKey(key);
  }, []);

  const toggleSelect = useCallback((key: string, index?: number) => {
    if (index !== undefined) {
      lastSelectedIndexRef.current = index;
      setLastSelectedIndex(index);
    }
    setRawSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const selectRange = useCallback((targetIndex: number) => {
    const keys = orderedKeysRef.current;
    if (targetIndex < 0 || targetIndex >= keys.length) return;
    const anchor = lastSelectedIndexRef.current;
    if (anchor === null || anchor < 0 || anchor >= keys.length) {
      const single = keys[targetIndex];
      lastSelectedIndexRef.current = targetIndex;
      setLastSelectedIndex(targetIndex);
      setRawSelectedKeys(new Set([single]));
      return;
    }
    const start = Math.min(anchor, targetIndex);
    const end = Math.max(anchor, targetIndex);
    setRawSelectedKeys(new Set(keys.slice(start, end + 1)));
  }, []);

  const selectAll = useCallback(() => {
    const keys = orderedKeysRef.current;
    if (keys.length === 0) return;
    setRawSelectedKeys(new Set(keys));
  }, []);

  const toggleSelectAll = useCallback(() => {
    const keys = orderedKeysRef.current;
    if (keys.length === 0) return;
    setRawSelectedKeys((prev) => {
      let visibleSelected = 0;
      for (const k of keys) {
        if (prev.has(k)) visibleSelected += 1;
      }
      if (visibleSelected === keys.length) {
        return new Set();
      }
      return new Set(keys);
    });
  }, []);

  const clearSelection = useCallback(() => {
    lastSelectedIndexRef.current = null;
    setLastSelectedIndex(null);
    setRawSelectedKeys(new Set());
  }, []);

  const moveFocus = useCallback(
    (delta: 1 | -1, container?: HTMLElement | null): string | null => {
      const keys = orderedKeysRef.current;
      if (keys.length === 0) return null;

      const cur = focusedKeyRef.current;
      const idx = cur ? keys.indexOf(cur) : -1;
      const nextIdx =
        idx === -1
          ? delta > 0
            ? 0
            : keys.length - 1
          : Math.min(keys.length - 1, Math.max(0, idx + delta));

      const nextKey = keys[nextIdx];
      focusedKeyRef.current = nextKey;
      setFocusedKey(nextKey);

      const root = container ?? (typeof document !== "undefined" ? document : null);
      const safeKey =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(nextKey)
          : nextKey.replace(/"/g, '\\"');
      const el = root?.querySelector<HTMLElement>(`[data-row-key="${safeKey}"]`);
      el?.scrollIntoView({ block: "nearest" });

      return nextKey;
    },
    [],
  );

  return {
    focusedKey,
    selectedKeys,
    lastSelectedIndex,
    isSelected,
    focusKey,
    toggleSelect,
    selectRange,
    selectAll,
    toggleSelectAll,
    clearSelection,
    moveFocus,
  };
}
