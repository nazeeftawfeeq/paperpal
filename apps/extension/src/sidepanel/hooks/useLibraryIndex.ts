import { useCallback, useEffect, useMemo, useState } from 'react';
import type { IndexFolder, LibraryIndex } from '../../shared/types/api';
import type { MessageResponse } from '../../shared/types/messages';

export interface FolderOption {
  id: number;
  name: string;
  depth: number;
  label: string;
  pathLabel: string;
}

/**
 * Build a flat, depth-indented list of folders owned by the current user,
 * suitable for `<select>` save-target pickers.
 */
export function buildOwnedFolderOptions(folders: IndexFolder[]): FolderOption[] {
  const owned = folders.filter((f) => f.my_role === 'owner');
  if (owned.length === 0) return [];

  const byId = new Map<number, IndexFolder>();
  for (const folder of owned) {
    byId.set(folder.id, folder);
  }

  const childrenByParent = new Map<number | null, IndexFolder[]>();
  for (const folder of owned) {
    const parentId = folder.parent !== null && byId.has(folder.parent) ? folder.parent : null;
    const list = childrenByParent.get(parentId) ?? [];
    list.push(folder);
    childrenByParent.set(parentId, list);
  }

  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }

  const result: FolderOption[] = [];
  const visited = new Set<number>();

  const walk = (parentId: number | null, depth: number, trail: string[]) => {
    const children = childrenByParent.get(parentId);
    if (!children) return;
    for (const folder of children) {
      if (visited.has(folder.id)) continue;
      visited.add(folder.id);
      const nextTrail = [...trail, folder.name];
      const indent = depth > 0 ? `${'\u00A0\u00A0'.repeat(depth)}└ ` : '';
      result.push({
        id: folder.id,
        name: folder.name,
        depth,
        label: `${indent}${folder.name}`,
        pathLabel: nextTrail.join(' / '),
      });
      walk(folder.id, depth + 1, nextTrail);
    }
  };

  walk(null, 0, []);
  return result;
}

export interface UseLibraryIndexResult {
  index: LibraryIndex | null;
  loading: boolean;
  error: string | null;
  folderOptions: FolderOption[];
  folderNameById: Map<number, string>;
  refresh: (force?: boolean) => Promise<LibraryIndex | null>;
}

export function useLibraryIndex(enabled: boolean): UseLibraryIndexResult {
  const [index, setIndex] = useState<LibraryIndex | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(
    async (force = false): Promise<LibraryIndex | null> => {
      if (!enabled) return null;
      setLoading(true);
      setError(null);
      try {
        const response = (await chrome.runtime.sendMessage({
          action: 'getLibraryIndex',
          force,
        })) as MessageResponse<LibraryIndex> | undefined;

        if (response?.success && response.data) {
          setIndex(response.data);
          return response.data;
        }
        setError(response && !response.success ? response.error : 'Failed to load library.');
        return null;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load library.');
        return null;
      } finally {
        setLoading(false);
      }
    },
    [enabled]
  );

  useEffect(() => {
    if (!enabled) {
      setIndex(null);
      setError(null);
      setLoading(false);
      return;
    }
    void refresh(false);
  }, [enabled, refresh]);

  const folderOptions = useMemo(
    () => buildOwnedFolderOptions(index?.folders ?? []),
    [index?.folders]
  );

  const folderNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const folder of index?.folders ?? []) {
      map.set(folder.id, folder.name);
    }
    return map;
  }, [index?.folders]);

  return {
    index,
    loading,
    error,
    folderOptions,
    folderNameById,
    refresh,
  };
}
