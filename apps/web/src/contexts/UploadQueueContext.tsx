/**
 * The upload queue (specs/uploads.md §2): pre-flight checks, per-file concurrent uploads (3 at once)
 * with byte progress and AbortController cancel, sequential folder batches (`max_bulk_files` / `max_bulk_mb`),
 * one-at-a-time batch status polling, retry/cancel/delete, and `beforeunload` protection.
 * Mounted in `App.tsx` (inside `UserProvider`), so it keeps running while the user is in the viewer.
 * The pure parts are in `features/library/uploads/queue.ts`.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import axios from "axios";

import {
  bulkUpload,
  cancelDocumentProcessing,
  deleteDocument,
  getProcessingStatuses,
  retryDocumentProcessing,
  uploadDocumentToFolder,
} from "../lib/api";
import { apiErrorMessage } from "../lib/errors";
import { removeCachedLibraryItems } from "../features/library/libraryCache";
import {
  DEFAULT_MAX_BULK_FILES,
  DEFAULT_MAX_BULK_MB,
  MAX_CONCURRENT_UPLOADS,
  MB,
  batchUploads,
  checkFilesBeforeUpload,
  chunk,
  distributeBatchLoaded,
  isSending,
  isServerStatus,
  loadSaved,
  newItem,
  pendingTotals,
  pollIds,
  queueReducer,
  readyTransitions,
  saveItems,
  scaleLoaded,
  titleFromFileName,
  type QueueAction,
  type TrackInfo,
  type UploadItem,
} from "../features/library/uploads/queue";
import { describeSkippedUploads, type SkippedUpload } from "../features/library/uploadMessages";
import { useUsage } from "./UsageContext";
import {
  UploadQueueContext,
  type EnqueueOptions,
  type UploadBatchResult,
  type UploadQueueValue,
} from "./useUploadQueue";
import { useUser } from "./useUser";

const POLL_MS = 2_000;
const HIDDEN_POLL_MS = 10_000;
/** The server's cap on ids per processing_statuses request. */
const MAX_IDS_PER_POLL = 50;
const PROGRESS_THROTTLE_MS = 80;
const UPLOAD_FAILED = "Upload failed. Please try again.";

interface State {
  /** Whose list this is (saved under their key); null before the user is known. */
  owner: number | null;
  items: UploadItem[];
}

type StateAction = QueueAction | { type: "load"; owner: number | null; items: UploadItem[] };

function stateReducer(state: State, action: StateAction): State {
  if (action.type === "load") return { owner: action.owner, items: action.items };
  const items = queueReducer(state.items, action);
  return items === state.items ? state : { ...state, items };
}

type SingleOutcome = "created" | "failed" | "cancelled";

interface SingleTask {
  key: string;
  file: File;
  folderId: number | null;
  session: number;
  resolve: (outcome: SingleOutcome) => void;
}

interface FolderEntry {
  key: string;
  file: File;
  path: string;
}

interface ActiveFolderBatch {
  controller: AbortController;
  liveKeys: Set<string>;
}

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function isAbort(error: unknown): boolean {
  return (
    axios.isCancel(error) ||
    (error instanceof Error && (error.name === "CanceledError" || error.name === "AbortError"))
  );
}

function errorStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

function skippedOf(error: unknown): SkippedUpload[] {
  const data = (error as { response?: { data?: { skipped?: SkippedUpload[] } } } | null)?.response?.data;
  return Array.isArray(data?.skipped) ? data.skipped : [];
}

/** Leading + trailing throttle so the first and final byte progress events arrive immediately. */
function createProgressThrottle(fn: (loaded: number, total: number) => void, intervalMs = PROGRESS_THROTTLE_MS) {
  let lastAt = -Infinity;
  let pending: [number, number] | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    timer = undefined;
    if (!pending) return;
    const [loaded, total] = pending;
    pending = null;
    lastAt = Date.now();
    fn(loaded, total);
  };

  return {
    push(loaded: number, total: number) {
      const now = Date.now();
      const done = total > 0 && loaded >= total;
      if (done || now - lastAt >= intervalMs) {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        pending = null;
        lastAt = now;
        fn(loaded, total);
        return;
      }
      pending = [loaded, total];
      if (timer === undefined) {
        timer = setTimeout(flush, Math.max(0, intervalMs - (now - lastAt)));
      }
    },
    cancel() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      pending = null;
    },
  };
}

export function UploadQueueProvider({ children }: { children: ReactNode }) {
  const { currentUser, isDemo } = useUser();
  const { usage, refreshUsage } = useUsage();
  const navigate = useNavigate();
  const userId = currentUser?.id ?? null;

  const [state, dispatch] = useReducer(stateReducer, { owner: null, items: [] });

  // Read by callbacks, workers and the poll loop, so a re-render never restarts or aborts anything.
  const itemsRef = useRef(state.items);
  useLayoutEffect(() => {
    itemsRef.current = state.items;
  }, [state.items]);

  /** Bumped when the user changes or unmounts: answers for old requests are dropped. */
  const sessionRef = useRef(0);
  /** Files of items not yet created on the server (for Retry). */
  const filesRef = useRef(new Map<string, { file: File; path: string | null }>());
  /** Keys cancelled while queued or uploading, so settling requests never resurrect them. */
  const cancelledKeysRef = useRef(new Set<string>());
  /** Single-file upload pool (at most MAX_CONCURRENT_UPLOADS in flight). */
  const singleQueueRef = useRef<SingleTask[]>([]);
  const activeSingleCountRef = useRef(0);
  const singleControllersRef = useRef(new Map<string, AbortController>());
  /** Sequential folder upload chain + active in-flight batches for cancellation. */
  const folderChainRef = useRef<Promise<void>>(Promise.resolve());
  const activeBatchesRef = useRef(new Set<ActiveFolderBatch>());

  const listenersRef = useRef(new Set<(item: UploadItem) => void>());
  const traysRef = useRef(0);
  const wakeRef = useRef<() => void>(() => undefined);
  const navigateRef = useRef(navigate);
  const refreshUsageRef = useRef(refreshUsage);
  const usageRef = useRef(usage);
  const isDemoRef = useRef(isDemo);
  useLayoutEffect(() => {
    navigateRef.current = navigate;
    refreshUsageRef.current = refreshUsage;
    usageRef.current = usage;
    isDemoRef.current = isDemo;
  }, [navigate, refreshUsage, usage, isDemo]);

  const abortAllInFlight = useCallback(() => {
    for (const controller of singleControllersRef.current.values()) controller.abort();
    singleControllersRef.current.clear();
    for (const batch of activeBatchesRef.current) batch.controller.abort();
    activeBatchesRef.current.clear();
    const pending = singleQueueRef.current.splice(0);
    for (const task of pending) task.resolve("cancelled");
  }, []);

  // Load the user's saved list (and abort/drop the previous user's in-flight uploads).
  useEffect(() => {
    sessionRef.current += 1;
    abortAllInFlight();
    filesRef.current.clear();
    cancelledKeysRef.current.clear();
    dispatch({
      type: "load",
      owner: userId,
      items: userId === null ? [] : loadSaved(window.localStorage, userId, Date.now()),
    });
  }, [userId, abortAllInFlight]);

  useEffect(
    () => () => {
      sessionRef.current += 1;
      abortAllInFlight();
    },
    [abortAllInFlight],
  );

  // Save it under its owner's key.
  useEffect(() => {
    if (state.owner !== null) saveItems(window.localStorage, state.owner, state.items);
  }, [state]);

  // Warn before leaving the page while bytes are queued or uploading (§2.6).
  const hasSending = state.items.some(isSending);
  useEffect(() => {
    if (!hasSending) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasSending]);

  const emitReady = useCallback((item: UploadItem) => {
    for (const listener of listenersRef.current) listener(item);
    if (traysRef.current === 0 && item.docId !== null) {
      const docId = item.docId;
      toast.success(`"${item.title}" is ready`, {
        action: { label: "Open", onClick: () => navigateRef.current(`/doc/${docId}`) },
      });
    }
  }, []);

  // Polling: one setTimeout chain, one request in flight, aborted only on unmount or a user change.
  useEffect(() => {
    if (userId === null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    let stopped = false;

    const schedule = (ms: number) => {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        void tick();
      }, ms);
    };

    const tick = async () => {
      if (stopped || inFlight) return;
      const ids = pollIds(itemsRef.current);
      if (!ids.length) return; // idle until wake()
      inFlight = true;
      try {
        for (const part of chunk(ids, MAX_IDS_PER_POLL)) {
          const res = await getProcessingStatuses(part, controller.signal);
          if (stopped) return;
          const ready = readyTransitions(itemsRef.current, res.statuses);
          dispatch({
            type: "statuses",
            statuses: res.statuses,
            missing: res.missing,
            now: new Date().toISOString(),
          });
          if (res.missing.length > 0) {
            removeCachedLibraryItems(userId, { docIds: res.missing });
          }
          for (const item of ready) emitReady(item);
        }
      } catch (error) {
        if (stopped || isAbort(error)) return;
        /* a failed poll is retried on the next tick */
      } finally {
        inFlight = false;
      }
      if (!stopped) schedule(document.hidden ? HIDDEN_POLL_MS : POLL_MS);
    };

    wakeRef.current = () => {
      if (!stopped && !inFlight && timer === undefined) schedule(POLL_MS);
    };

    const onVisible = () => {
      // Back on the tab: poll straight away instead of waiting out the slow delay.
      if (!document.hidden && timer !== undefined && !inFlight) schedule(0);
    };
    document.addEventListener("visibilitychange", onVisible);
    wakeRef.current();

    return () => {
      stopped = true;
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      wakeRef.current = () => undefined;
    };
  }, [userId, emitReady]);

  // Something new to poll while the loop is idle: start it (a no-op while it runs).
  const pollKey = pollIds(state.items).join(",");
  useEffect(() => {
    if (pollKey) wakeRef.current();
  }, [pollKey]);

  /* ---------------- Sending ---------------- */

  const markSent = useCallback(
    (key: string, docId: number, folderId: number | null, serverStatus?: string) => {
      filesRef.current.delete(key);
      dispatch({
        type: "patch",
        key,
        patch: {
          docId,
          folderId,
          phase: "processing",
          serverStatus: isServerStatus(serverStatus) ? serverStatus : "pending",
          failedAt: null,
          error: null,
        },
      });
    },
    [],
  );

  const markUploadFailed = useCallback((key: string, error: string) => {
    dispatch({
      type: "patch",
      key,
      patch: {
        phase: "failed",
        failedAt: "upload",
        error,
        loaded: 0,
        finishedAt: new Date().toISOString(),
      },
    });
  }, []);

  /** Pump the single-file concurrency pool (up to MAX_CONCURRENT_UPLOADS at once). */
  const drainSinglesRef = useRef<() => void>(() => undefined);
  const drainSingles = useCallback(() => {
    while (activeSingleCountRef.current < MAX_CONCURRENT_UPLOADS && singleQueueRef.current.length > 0) {
      const task = singleQueueRef.current.shift()!;
      const live = () => task.session === sessionRef.current && !cancelledKeysRef.current.has(task.key);
      if (!live()) {
        task.resolve("cancelled");
        continue;
      }

      activeSingleCountRef.current += 1;
      const controller = new AbortController();
      singleControllersRef.current.set(task.key, controller);
      dispatch({
        type: "patch",
        key: task.key,
        patch: { phase: "uploading", loaded: 0, failedAt: null, error: null, finishedAt: null },
      });

      const progress = createProgressThrottle((loaded, total) => {
        if (!live()) return;
        dispatch({
          type: "progress",
          updates: [{ key: task.key, loaded: scaleLoaded(loaded, total, task.file.size) }],
        });
      });

      void (async () => {
        let outcome: SingleOutcome = "failed";
        try {
          const doc = await uploadDocumentToFolder(titleFromFileName(task.file.name), task.file, task.folderId, {
            signal: controller.signal,
            onProgress: (loaded, total) => progress.push(loaded, total),
          });
          progress.cancel();
          if (!live()) {
            outcome = "cancelled";
          } else {
            markSent(task.key, doc.id, doc.folder ?? task.folderId, doc.processing_status);
            void refreshUsageRef.current();
            outcome = "created";
          }
        } catch (error) {
          progress.cancel();
          if (!live() || isAbort(error)) {
            outcome = "cancelled";
          } else {
            markUploadFailed(task.key, apiErrorMessage(error, UPLOAD_FAILED));
            outcome = "failed";
          }
        } finally {
          singleControllersRef.current.delete(task.key);
          activeSingleCountRef.current -= 1;
          task.resolve(outcome);
          drainSinglesRef.current();
        }
      })();
    }
  }, [markSent, markUploadFailed]);

  useLayoutEffect(() => {
    drainSinglesRef.current = drainSingles;
  }, [drainSingles]);

  const queueSingleTask = useCallback(
    (key: string, file: File, folderId: number | null, session: number): Promise<SingleOutcome> =>
      new Promise<SingleOutcome>((resolve) => {
        singleQueueRef.current.push({ key, file, folderId, session, resolve });
        drainSingles();
      }),
    [drainSingles],
  );

  /** Send folder files in sequential batches (at most `max_bulk_files` files and `max_bulk_mb` MB each) with size-weighted progress. */
  const runFolderBatches = useCallback(
    (entries: FolderEntry[], folderId: number | null, session: number): Promise<UploadBatchResult> => {
      const run = async (): Promise<UploadBatchResult> => {
        const live = () => session === sessionRef.current;
        const result: UploadBatchResult = { created: 0, failed: 0 };
        const allSkipped: SkippedUpload[] = [];
        const limits = usageRef.current?.limits;
        const maxFiles = limits?.max_bulk_files ?? DEFAULT_MAX_BULK_FILES;
        const maxBytes = (limits?.max_bulk_mb ?? DEFAULT_MAX_BULK_MB) * MB;
        const batches = batchUploads(entries, maxFiles, maxBytes, (entry) => entry.file.size);

        for (const group of batches) {
          if (!live()) break;
          const active = group.filter((entry) => !cancelledKeysRef.current.has(entry.key));
          if (!active.length) continue;

          const controller = new AbortController();
          const liveKeys = new Set(active.map((e) => e.key));
          const handle: ActiveFolderBatch = { controller, liveKeys };
          activeBatchesRef.current.add(handle);

          for (const entry of active) {
            dispatch({
              type: "patch",
              key: entry.key,
              patch: { phase: "uploading", loaded: 0, failedAt: null, error: null, finishedAt: null },
            });
          }

          const sizes = active.map((e) => e.file.size);
          const progress = createProgressThrottle((loaded, total) => {
            if (!live()) return;
            const distributed = distributeBatchLoaded(sizes, loaded, total);
            const updates: Array<{ key: string; loaded: number }> = [];
            for (let i = 0; i < active.length; i++) {
              const key = active[i].key;
              if (liveKeys.has(key)) updates.push({ key, loaded: distributed[i] });
            }
            if (updates.length) dispatch({ type: "progress", updates });
          });

          const done = new Set<string>();
          const failByName = (skipped: SkippedUpload[]) => {
            for (const s of skipped) {
              const match = active.find((e) => liveKeys.has(e.key) && !done.has(e.key) && e.file.name === s.name);
              if (!match) continue;
              done.add(match.key);
              markUploadFailed(match.key, s.reason);
              result.failed++;
            }
          };

          let createdInBatch = 0;
          try {
            const res = await bulkUpload(
              active.map((e) => e.file),
              active.map((e) => e.path),
              folderId,
              {
                signal: controller.signal,
                onProgress: (loaded, total) => progress.push(loaded, total),
              },
            );
            progress.cancel();
            if (!live()) break;
            for (const c of res.created) {
              const entry = active[c.index];
              if (!entry || !liveKeys.has(entry.key)) continue;
              done.add(entry.key);
              markSent(entry.key, c.id, c.folder);
              result.created++;
              createdInBatch++;
            }
            failByName(res.skipped);
            allSkipped.push(...res.skipped);
            for (const entry of active) {
              if (!liveKeys.has(entry.key) || done.has(entry.key)) continue;
              markUploadFailed(entry.key, UPLOAD_FAILED);
              result.failed++;
            }
          } catch (error) {
            progress.cancel();
            if (!live() || isAbort(error)) {
              // Cancelled by user or user switched: items already removed.
            } else {
              const skipped = skippedOf(error);
              failByName(skipped);
              allSkipped.push(...skipped);
              const message = apiErrorMessage(error, UPLOAD_FAILED);
              for (const entry of active) {
                if (!liveKeys.has(entry.key) || done.has(entry.key)) continue;
                markUploadFailed(entry.key, message);
                result.failed++;
              }
            }
          } finally {
            progress.cancel();
            activeBatchesRef.current.delete(handle);
          }

          if (createdInBatch > 0) void refreshUsageRef.current();
        }

        if (live() && allSkipped.length > 0) {
          toast.warning(describeSkippedUploads(allSkipped), { duration: 7000 });
        }
        return result;
      };

      const chained = folderChainRef.current.then(run, run);
      folderChainRef.current = chained.then(
        () => undefined,
        () => undefined,
      );
      return chained;
    },
    [markSent, markUploadFailed],
  );

  const enqueue = useCallback(
    async (files: File[], folderId: number | null, options?: EnqueueOptions): Promise<UploadBatchResult> => {
      const { pendingDocs, pendingBytes } = pendingTotals(itemsRef.current);
      const { admitted, refused } = checkFilesBeforeUpload(
        files.map((file) => ({ file })),
        { usage: usageRef.current, isDemo: isDemoRef.current, pendingDocs, pendingBytes },
      );
      if (refused.length > 0) {
        toast.warning(describeSkippedUploads(refused), { duration: 7000 });
      }
      if (!admitted.length) return { created: 0, failed: refused.length };

      options?.onAccepted?.();
      const session = sessionRef.current;
      const now = new Date().toISOString();
      const createdItems: UploadItem[] = admitted.map(({ file }) => {
        const item = newItem(
          {
            key: newKey(),
            fileName: file.name,
            title: file.name,
            size: file.size,
            folderId,
            phase: "queued",
          },
          now,
        );
        filesRef.current.set(item.key, { file, path: null });
        return item;
      });
      dispatch({ type: "add", items: createdItems });

      const outcomes = await Promise.all(
        createdItems.map((item, i) => queueSingleTask(item.key, admitted[i].file, folderId, session)),
      );
      let created = 0;
      let failed = refused.length;
      for (const outcome of outcomes) {
        if (outcome === "created") created += 1;
        else if (outcome === "failed") failed += 1;
      }
      return { created, failed };
    },
    [queueSingleTask],
  );

  const enqueueFolder = useCallback(
    async (
      files: File[],
      paths: string[],
      folderId: number | null,
      options?: EnqueueOptions,
    ): Promise<UploadBatchResult> => {
      const { pendingDocs, pendingBytes } = pendingTotals(itemsRef.current);
      const { admitted, refused } = checkFilesBeforeUpload(
        files.map((file, i) => ({ file, path: paths[i] ?? file.name })),
        { usage: usageRef.current, isDemo: isDemoRef.current, pendingDocs, pendingBytes },
      );
      if (refused.length > 0) {
        toast.warning(describeSkippedUploads(refused), { duration: 7000 });
      }
      if (!admitted.length) return { created: 0, failed: refused.length };

      options?.onAccepted?.();
      const session = sessionRef.current;
      const now = new Date().toISOString();
      const entries: FolderEntry[] = [];
      const createdItems: UploadItem[] = admitted.map(({ file, path }) => {
        const item = newItem(
          {
            key: newKey(),
            fileName: file.name,
            title: file.name,
            size: file.size,
            folderId,
            phase: "queued",
          },
          now,
        );
        filesRef.current.set(item.key, { file, path });
        entries.push({ key: item.key, file, path });
        return item;
      });
      dispatch({ type: "add", items: createdItems });

      const batchResult = await runFolderBatches(entries, folderId, session);
      return { created: batchResult.created, failed: batchResult.failed + refused.length };
    },
    [runFolderBatches],
  );

  /* ---------------- Retry, cancel, remove ---------------- */

  const remove = useCallback((key: string) => {
    filesRef.current.delete(key);
    dispatch({ type: "remove", key });
  }, []);

  const cancel = useCallback(
    async (key: string) => {
      const item = itemsRef.current.find((i) => i.key === key);
      if (!item) return;

      if (item.phase === "queued") {
        cancelledKeysRef.current.add(key);
        const idx = singleQueueRef.current.findIndex((t) => t.key === key);
        if (idx !== -1) {
          const [task] = singleQueueRef.current.splice(idx, 1);
          task.resolve("cancelled");
        }
        remove(key);
        return;
      }

      if (item.phase === "uploading") {
        cancelledKeysRef.current.add(key);
        const controller = singleControllersRef.current.get(key);
        if (controller) {
          singleControllersRef.current.delete(key);
          controller.abort();
        }
        for (const batch of activeBatchesRef.current) {
          if (batch.liveKeys.delete(key) && batch.liveKeys.size === 0) {
            batch.controller.abort();
          }
        }
        remove(key);
        return;
      }

      if (item.phase !== "processing" || item.docId === null) return;
      const docId = item.docId;
      try {
        await cancelDocumentProcessing(docId);
        if (userId !== null) removeCachedLibraryItems(userId, { docIds: [docId] });
        remove(key);
        void refreshUsageRef.current();
      } catch (error) {
        if (errorStatus(error) === 404) {
          if (userId !== null) removeCachedLibraryItems(userId, { docIds: [docId] });
          remove(key);
          return;
        }
        toast.error(apiErrorMessage(error, "Couldn't cancel processing."));
        wakeRef.current(); // it may have just finished: the next poll says so
      }
    },
    [remove, userId],
  );

  const retry = useCallback(
    async (key: string) => {
      const item = itemsRef.current.find((i) => i.key === key);
      if (!item || item.phase !== "failed") return;
      if (item.failedAt === "processing" && item.docId !== null) {
        try {
          await retryDocumentProcessing(item.docId);
          dispatch({
            type: "track",
            docId: item.docId,
            key: newKey(),
            info: { title: item.title },
            now: new Date().toISOString(),
          });
        } catch (error) {
          if (errorStatus(error) === 404) {
            remove(key);
            return;
          }
          toast.error(apiErrorMessage(error, "Couldn't retry processing."));
        }
        return;
      }
      const saved = filesRef.current.get(key);
      if (!saved) return;
      cancelledKeysRef.current.delete(key);
      const session = sessionRef.current;
      dispatch({
        type: "patch",
        key,
        patch: {
          phase: "queued",
          loaded: 0,
          failedAt: null,
          error: null,
          finishedAt: null,
          startedAt: new Date().toISOString(),
        },
      });
      if (saved.path !== null) {
        await runFolderBatches([{ key, file: saved.file, path: saved.path }], item.folderId, session);
      } else {
        await queueSingleTask(key, saved.file, item.folderId, session);
      }
    },
    [queueSingleTask, remove, runFolderBatches],
  );

  const deleteFailed = useCallback(
    async (key: string) => {
      const item = itemsRef.current.find((i) => i.key === key);
      if (!item || item.docId === null) return;
      const docId = item.docId;
      try {
        await deleteDocument(docId);
        if (userId !== null) removeCachedLibraryItems(userId, { docIds: [docId] });
        remove(key);
        void refreshUsageRef.current();
      } catch (error) {
        if (errorStatus(error) === 404) {
          if (userId !== null) removeCachedLibraryItems(userId, { docIds: [docId] });
          remove(key);
          return;
        }
        toast.error(apiErrorMessage(error, "Couldn't delete the paper."));
      }
    },
    [remove, userId],
  );

  const clearFinished = useCallback(() => {
    for (const item of itemsRef.current) {
      if (item.phase === "ready" || (item.phase === "failed" && item.failedAt === "upload")) {
        filesRef.current.delete(item.key);
      }
    }
    dispatch({ type: "clearFinished" });
  }, []);

  const track = useCallback((docId: number, info: TrackInfo) => {
    dispatch({ type: "track", docId, key: newKey(), info, now: new Date().toISOString() });
  }, []);

  const forget = useCallback((docId: number) => {
    dispatch({ type: "forget", docId });
  }, []);

  const onReady = useCallback((listener: (item: UploadItem) => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const registerTray = useCallback(() => {
    traysRef.current += 1;
    return () => {
      traysRef.current -= 1;
    };
  }, []);

  const canResend = useCallback((key: string) => filesRef.current.has(key), []);

  const value = useMemo<UploadQueueValue>(
    () => ({
      items: state.items,
      enqueue,
      enqueueFolder,
      cancel,
      retry,
      remove,
      deleteFailed,
      clearFinished,
      track,
      forget,
      onReady,
      registerTray,
      canResend,
    }),
    [
      state.items,
      enqueue,
      enqueueFolder,
      cancel,
      retry,
      remove,
      deleteFailed,
      clearFinished,
      track,
      forget,
      onReady,
      registerTray,
      canResend,
    ],
  );

  return <UploadQueueContext.Provider value={value}>{children}</UploadQueueContext.Provider>;
}
