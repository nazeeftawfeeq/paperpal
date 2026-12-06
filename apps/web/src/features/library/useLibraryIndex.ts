import { useCallback, useEffect, useRef, useState } from "react";

import { useUploadQueue } from "../../contexts/useUploadQueue";
import { useUsage } from "../../contexts/UsageContext";
import { useUser } from "../../contexts/useUser";
import {
  getLibraryIndex,
  type IndexDocument,
  type IndexFolder,
  type IndexWebClip,
  type LibraryIndex,
} from "../../lib/api";
import { apiErrorMessage } from "../../lib/errors";
import {
  getChromeRuntime,
  getExtensionLastMutationAt,
  refreshExtensionStatus,
} from "../../lib/extensionBridge";
import {
  commitLibraryIndex,
  patchCachedLibraryClip,
  patchCachedLibraryDocument,
  patchCachedLibraryFolder,
  readCachedLibraryFetchedAt,
  readCachedLibraryIndex,
  removeCachedLibraryItems,
  subscribeLibraryCache,
} from "./libraryCache";

export const FOCUS_REFRESH_MIN_MS = 30_000;

export type FocusRefreshAction = "none" | "index" | "index_and_usage";

/**
 * Decide whether regaining focus/visibility should refresh `/library/index/` (and usage):
 * - Hidden tabs never refresh.
 * - After 30 s since the last fetch, refresh the index as usual.
 * - Within 30 s, if the Chrome extension reports a `lastMutationAt` newer than `lastFetchedAt`
 *   (e.g. a paper/article save or folder mutation from another tab), bypass the 30 s throttle
 *   and refresh both the index and usage immediately.
 */
export async function resolveFocusRefreshAction(options: {
  now: number;
  lastFetchedAt: number;
  isDemo: boolean;
  visibilityState?: DocumentVisibilityState;
  getMutationAt?: () => number | null;
  hasExtensionRuntime?: () => boolean;
  probeExtension?: () => Promise<unknown>;
}): Promise<FocusRefreshAction> {
  if (options.visibilityState === "hidden") return "none";
  if (options.now - options.lastFetchedAt >= FOCUS_REFRESH_MIN_MS) {
    return "index";
  }
  if (options.isDemo) return "none";
  const getMutation = options.getMutationAt ?? getExtensionLastMutationAt;
  const hasRuntime = options.hasExtensionRuntime ?? (() => Boolean(getChromeRuntime()));
  const probe = options.probeExtension ?? refreshExtensionStatus;

  let mutationAt = getMutation();
  if ((mutationAt === null || mutationAt <= options.lastFetchedAt) && hasRuntime()) {
    await probe();
    mutationAt = getMutation();
  }
  if (mutationAt !== null && mutationAt > options.lastFetchedAt) {
    return "index_and_usage";
  }
  return "none";
}

export interface UseLibraryIndexResult {
  index: LibraryIndex | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<LibraryIndex | null>;
  patchDocument: (id: number, patch: Partial<IndexDocument>) => void;
  patchFolder: (id: number, patch: Partial<IndexFolder>) => void;
  patchClip: (id: number, patch: Partial<IndexWebClip>) => void;
  removeItemsLocally: (ids: {
    docIds?: readonly number[];
    folderIds?: readonly number[];
    clipIds?: readonly number[];
  }) => void;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: string };
  return e.name === "AbortError" || e.name === "CanceledError" || e.code === "ERR_CANCELED";
}

/**
 * Owns the single constant-query `/api/v1/library/index/` snapshot with in-memory SWR caching.
 *
 * - Hydrates synchronously from `libraryCache` when returning from the viewer (zero skeletons).
 * - Revalidates silently in the background; preserves warm cached data on background errors.
 * - Subscribes to `libraryCache` so viewer optimistic patches/unmount flushes appear immediately.
 * - Throttled window-focus / tab-visibility refresh (at most once per 30 s, skipping hidden tabs).
 * - Automatically refreshes when `UploadQueueContext` signals a document is ready.
 * - Routes local patchers (`patchDocument`, `patchFolder`, `removeItemsLocally`) through the cache.
 */
export function useLibraryIndex(): UseLibraryIndexResult {
  const { currentUser, isDemo } = useUser();
  const userId = currentUser?.id ?? null;
  const { onReady } = useUploadQueue();
  const { refreshUsage } = useUsage();

  const [index, setIndex] = useState<LibraryIndex | null>(() => readCachedLibraryIndex(userId));
  const [loading, setLoading] = useState<boolean>(() => readCachedLibraryIndex(userId) === null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasLoadedRef = useRef(index !== null);
  const lastFetchedAtRef = useRef(readCachedLibraryFetchedAt(userId));
  const prevUserIdRef = useRef(userId);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Reset cleanly if the signed-in user changes while LibraryPage remains mounted.
  useEffect(() => {
    if (prevUserIdRef.current === userId) return;
    prevUserIdRef.current = userId;
    abortRef.current?.abort();
    seqRef.current += 1;

    const cached = readCachedLibraryIndex(userId);
    hasLoadedRef.current = cached !== null;
    lastFetchedAtRef.current = readCachedLibraryFetchedAt(userId);
    setIndex(cached);
    setLoading(cached === null);
    setRefreshing(false);
    setError(null);
  }, [userId]);

  // Subscribe to external cache updates (e.g. viewer unmount flushes and optimistic patches).
  useEffect(() => {
    if (userId === null) return;
    const syncFromCache = () => {
      const cached = readCachedLibraryIndex(userId);
      if (!cached) return;
      hasLoadedRef.current = true;
      setIndex((prev) => (prev === cached ? prev : cached));
      setLoading(false);
    };
    // Pick up any patch committed between render and this effect (e.g. ViewerPage unmount flushes).
    syncFromCache();
    return subscribeLibraryCache(syncFromCache);
  }, [userId]);

  const refresh = useCallback(async (): Promise<LibraryIndex | null> => {
    if (userId === null) return null;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;
    const fetchStartedAt = Date.now();

    if (!hasLoadedRef.current) {
      setLoading(true);
      setError(null);
    }
    setRefreshing(true);

    try {
      const data = await getLibraryIndex(controller.signal);
      if (seq !== seqRef.current) return null;
      const merged = commitLibraryIndex(userId, data, fetchStartedAt);
      hasLoadedRef.current = true;
      lastFetchedAtRef.current = readCachedLibraryFetchedAt(userId) || Date.now();
      setIndex(merged);
      setError(null);
      setLoading(false);
      setRefreshing(false);
      return merged;
    } catch (err) {
      if (seq !== seqRef.current || isAbortError(err)) return null;
      // Preserve visible cached library on silent background revalidation failures.
      if (!hasLoadedRef.current) {
        setError(apiErrorMessage(err, "Couldn't load your library. Please try again."));
      }
      setLoading(false);
      setRefreshing(false);
      return null;
    }
  }, [userId]);

  // Initial fetch on mount (or user change) + abort on unmount.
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

  // Throttled refresh when the user returns to the tab/window (max once per 30 s),
  // bypassed immediately when the Chrome extension reports a newer save/folder mutation.
  useEffect(() => {
    const maybeRefresh = async () => {
      const action = await resolveFocusRefreshAction({
        now: Date.now(),
        lastFetchedAt: lastFetchedAtRef.current,
        isDemo,
        visibilityState: typeof document !== "undefined" ? document.visibilityState : "visible",
      });
      if (action === "index_and_usage") {
        void refreshUsage();
        void refresh();
      } else if (action === "index") {
        void refresh();
      }
    };
    const onFocus = () => {
      void maybeRefresh();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void maybeRefresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isDemo, refresh, refreshUsage]);

  const patchDocument = useCallback(
    (id: number, patch: Partial<IndexDocument>) => {
      if (userId !== null && readCachedLibraryIndex(userId)) {
        patchCachedLibraryDocument(userId, id, patch);
        return;
      }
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
    },
    [userId],
  );

  const patchFolder = useCallback(
    (id: number, patch: Partial<IndexFolder>) => {
      if (userId !== null && readCachedLibraryIndex(userId)) {
        patchCachedLibraryFolder(userId, id, patch);
        return;
      }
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
    },
    [userId],
  );

  const patchClip = useCallback(
    (id: number, patch: Partial<IndexWebClip>) => {
      if (userId !== null && readCachedLibraryIndex(userId)) {
        patchCachedLibraryClip(userId, id, patch);
        return;
      }
      setIndex((prev) => {
        if (!prev) return prev;
        let changed = false;
        const web_clips = (prev.web_clips ?? []).map((c) => {
          if (c.id !== id) return c;
          changed = true;
          return { ...c, ...patch };
        });
        return changed ? { ...prev, web_clips } : prev;
      });
    },
    [userId],
  );

  const removeItemsLocally = useCallback(
    ({
      docIds,
      folderIds,
      clipIds,
    }: {
      docIds?: readonly number[];
      folderIds?: readonly number[];
      clipIds?: readonly number[];
    }) => {
      if (userId !== null && readCachedLibraryIndex(userId)) {
        removeCachedLibraryItems(userId, { docIds, folderIds, clipIds });
        return;
      }
      const docSet = docIds?.length ? new Set(docIds) : null;
      const folderSet = folderIds?.length ? new Set(folderIds) : null;
      const clipSet = clipIds?.length ? new Set(clipIds) : null;
      if (!docSet && !folderSet && !clipSet) return;
      setIndex((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          documents: docSet ? prev.documents.filter((d) => !docSet.has(d.id)) : prev.documents,
          folders: folderSet ? prev.folders.filter((f) => !folderSet.has(f.id)) : prev.folders,
          web_clips: clipSet
            ? (prev.web_clips ?? []).filter((c) => !clipSet.has(c.id))
            : prev.web_clips,
        };
      });
    },
    [userId],
  );

  return {
    index,
    loading,
    refreshing,
    error,
    refresh,
    patchDocument,
    patchFolder,
    patchClip,
    removeItemsLocally,
  };
}
