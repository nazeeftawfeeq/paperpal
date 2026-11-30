import { useCallback, useEffect, useRef, useState } from "react";

import { useUploadQueue } from "../../contexts/useUploadQueue";
import { useUsage } from "../../contexts/UsageContext";
import {
  getLibraryIndex,
  readingSavesSettled,
  type IndexDocument,
  type IndexFolder,
  type LibraryIndex,
} from "../../lib/api";
import { apiErrorMessage } from "../../lib/errors";

const FOCUS_REFRESH_MIN_MS = 30_000;

export interface UseLibraryIndexResult {
  index: LibraryIndex | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<LibraryIndex | null>;
  patchDocument: (id: number, patch: Partial<IndexDocument>) => void;
  patchFolder: (id: number, patch: Partial<IndexFolder>) => void;
  removeItemsLocally: (ids: { docIds?: readonly number[]; folderIds?: readonly number[] }) => void;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: string };
  return e.name === "AbortError" || e.name === "CanceledError" || e.code === "ERR_CANCELED";
}

/**
 * Owns the single constant-query `/api/v1/library/index/` snapshot.
 *
 * - Initial load shows `loading = true`; subsequent refreshes update silently.
 * - Throttled window-focus / tab-visibility refresh (at most once per 30 s, skipping hidden tabs).
 * - Automatically refreshes when `UploadQueueContext` signals a document is ready.
 * - Exposes instant local patchers (`patchDocument`, `patchFolder`) for optimistic UI updates.
 */
export function useLibraryIndex(): UseLibraryIndexResult {
  const { onReady } = useUploadQueue();
  const { refreshUsage } = useUsage();

  const [index, setIndex] = useState<LibraryIndex | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasLoadedRef = useRef(false);
  const lastFetchedAtRef = useRef(0);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refresh = useCallback(async (): Promise<LibraryIndex | null> => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;

    if (!hasLoadedRef.current) setLoading(true);
    setRefreshing(true);
    setError(null);

    try {
      // A position saved on the way back from the viewer must land first (see readingSavesSettled).
      await readingSavesSettled();
      if (seq !== seqRef.current) return null;
      const data = await getLibraryIndex(controller.signal);
      if (seq !== seqRef.current) return null;
      hasLoadedRef.current = true;
      lastFetchedAtRef.current = Date.now();
      setIndex(data);
      setLoading(false);
      setRefreshing(false);
      return data;
    } catch (err) {
      if (seq !== seqRef.current || isAbortError(err)) return null;
      setError(apiErrorMessage(err, "Couldn't load your library. Please try again."));
      setLoading(false);
      setRefreshing(false);
      return null;
    }
  }, []);

  // Initial fetch on mount + abort on unmount.
  useEffect(() => {
    void refresh();
    return () => {
      abortRef.current?.abort();
    };
  }, [refresh]);

  // Refresh when any queued upload finishes processing.
  useEffect(
    () =>
      onReady(() => {
        void refreshUsage();
        void refresh();
      }),
    [onReady, refresh, refreshUsage],
  );

  // Throttled refresh when the user returns to the tab/window (max once per 30 s).
  useEffect(() => {
    const maybeRefresh = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (Date.now() - lastFetchedAtRef.current < FOCUS_REFRESH_MIN_MS) return;
      void refresh();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") maybeRefresh();
    };
    window.addEventListener("focus", maybeRefresh);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", maybeRefresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refresh]);

  const patchDocument = useCallback((id: number, patch: Partial<IndexDocument>) => {
    setIndex((prev) => {
      if (!prev) return prev;
      let changed = false;
      const documents = prev.documents.map((d) => {
        if (d.id !== id) return d;
        changed = true;
        return { ...d, ...patch };
      });
      return changed ? { ...prev, documents } : prev;
    });
  }, []);

  const patchFolder = useCallback((id: number, patch: Partial<IndexFolder>) => {
    setIndex((prev) => {
      if (!prev) return prev;
      let changed = false;
      const folders = prev.folders.map((f) => {
        if (f.id !== id) return f;
        changed = true;
        return { ...f, ...patch };
      });
      return changed ? { ...prev, folders } : prev;
    });
  }, []);

  const removeItemsLocally = useCallback(
    ({ docIds, folderIds }: { docIds?: readonly number[]; folderIds?: readonly number[] }) => {
      const docSet = docIds?.length ? new Set(docIds) : null;
      const folderSet = folderIds?.length ? new Set(folderIds) : null;
      if (!docSet && !folderSet) return;
      setIndex((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          documents: docSet ? prev.documents.filter((d) => !docSet.has(d.id)) : prev.documents,
          folders: folderSet ? prev.folders.filter((f) => !folderSet.has(f.id)) : prev.folders,
        };
      });
    },
    [],
  );

  return {
    index,
    loading,
    refreshing,
    error,
    refresh,
    patchDocument,
    patchFolder,
    removeItemsLocally,
  };
}
