/**
 * The upload queue (specs/uploads.md §2): sends uploads, polls their processing with one batch
 * request at a time, and handles retry, cancel and delete. Mounted in `App.tsx` (inside
 * `UserProvider`), so it keeps running while the user is in the viewer. The pure parts are in
 * `features/library/uploads/queue.ts`.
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
import {
  chunk,
  isServerStatus,
  loadSaved,
  newItem,
  pollIds,
  queueReducer,
  readyTransitions,
  saveItems,
  titleFromFileName,
  type QueueAction,
  type TrackInfo,
  type UploadItem,
} from "../features/library/uploads/queue";
import { describeSkippedUploads, type SkippedUpload } from "../features/library/uploadMessages";
import { useUsage } from "./UsageContext";
import { UploadQueueContext, type UploadBatchResult, type UploadQueueValue } from "./useUploadQueue";
import { useUser } from "./useUser";

const POLL_MS = 2_000;
const HIDDEN_POLL_MS = 10_000;
/** The server's cap on ids per processing_statuses request. */
const MAX_IDS_PER_POLL = 50;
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

interface Pending {
  item: UploadItem;
  file: File;
  /** The relative path inside a picked folder (bulk_upload recreates its folders), else null. */
  path: string | null;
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

export function UploadQueueProvider({ children }: { children: ReactNode }) {
  const { currentUser } = useUser();
  const { refreshUsage } = useUsage();
  const navigate = useNavigate();
  const userId = currentUser?.id ?? null;

  const [state, dispatch] = useReducer(stateReducer, { owner: null, items: [] });

  // Read by callbacks and the poll loop, so a re-render never restarts or aborts anything.
  const itemsRef = useRef(state.items);
  useLayoutEffect(() => {
    itemsRef.current = state.items;
  }, [state.items]);

  /** Bumped when the user changes: answers for the previous user's requests are dropped. */
  const sessionRef = useRef(0);
  /** Files of items not yet created on the server (for Retry). */
  const filesRef = useRef(new Map<string, { file: File; path: string | null }>());
  const listenersRef = useRef(new Set<(item: UploadItem) => void>());
  const traysRef = useRef(0);
  const wakeRef = useRef<() => void>(() => undefined);
  const navigateRef = useRef(navigate);
  const refreshUsageRef = useRef(refreshUsage);
  useLayoutEffect(() => {
    navigateRef.current = navigate;
    refreshUsageRef.current = refreshUsage;
  }, [navigate, refreshUsage]);

  // Load the user's saved list (and drop the previous user's).
  useEffect(() => {
    sessionRef.current += 1;
    filesRef.current.clear();
    dispatch({
      type: "load",
      owner: userId,
      items: userId === null ? [] : loadSaved(window.localStorage, userId, Date.now()),
    });
  }, [userId]);

  // Save it under its owner's key.
  useEffect(() => {
    if (state.owner !== null) saveItems(window.localStorage, state.owner, state.items);
  }, [state]);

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

  /**
   * Send a batch the way the library always has: one file → POST documents/, several or a
   * folder → one bulk_upload. (Specs/uploads.md Phase 2 moves to one request per file.)
   */
  const send = useCallback(
    async (batch: Pending[], asFolder: boolean, folderId: number | null): Promise<UploadBatchResult> => {
      const session = sessionRef.current;
      const live = () => session === sessionRef.current;
      const result = { created: 0, failed: 0 };
      if (!batch.length) return result;

      if (!asFolder && batch.length === 1) {
        const [{ item, file }] = batch;
        try {
          const doc = await uploadDocumentToFolder(titleFromFileName(file.name), file, folderId);
          if (!live()) return result;
          markSent(item.key, doc.id, doc.folder ?? folderId, doc.processing_status);
          result.created = 1;
        } catch (error) {
          if (!live()) return result;
          markUploadFailed(item.key, apiErrorMessage(error, UPLOAD_FAILED));
          result.failed = 1;
        }
      } else {
        const done = new Set<string>();
        const failByName = (skipped: SkippedUpload[]) => {
          for (const s of skipped) {
            const match = batch.find((b) => !done.has(b.item.key) && b.file.name === s.name);
            if (!match) continue;
            done.add(match.item.key);
            markUploadFailed(match.item.key, s.reason);
            result.failed++;
          }
        };
        try {
          const res = await bulkUpload(
            batch.map((b) => b.file),
            batch.map((b) => b.path ?? b.file.name),
            folderId,
          );
          if (!live()) return result;
          for (const c of res.created) {
            const b = batch[c.index];
            if (!b) continue;
            done.add(b.item.key);
            markSent(b.item.key, c.id, c.folder);
            result.created++;
          }
          failByName(res.skipped);
          if (res.skipped.length) toast.warning(describeSkippedUploads(res.skipped), { duration: 7000 });
          for (const b of batch) {
            if (done.has(b.item.key)) continue;
            markUploadFailed(b.item.key, UPLOAD_FAILED);
            result.failed++;
          }
        } catch (error) {
          if (!live()) return result;
          const skipped = skippedOf(error);
          failByName(skipped);
          if (skipped.length) toast.warning(describeSkippedUploads(skipped), { duration: 7000 });
          const message = apiErrorMessage(error, UPLOAD_FAILED);
          for (const b of batch) {
            if (done.has(b.item.key)) continue;
            markUploadFailed(b.item.key, message);
            result.failed++;
          }
        }
      }
      if (result.created > 0) void refreshUsageRef.current();
      return result;
    },
    [markSent, markUploadFailed],
  );

  const prepare = useCallback((files: File[], paths: (string | null)[], folderId: number | null): Pending[] => {
    const now = new Date().toISOString();
    return files.map((file, i) => {
      const item = newItem(
        {
          key: newKey(),
          fileName: file.name,
          title: file.name,
          size: file.size,
          folderId,
          phase: "uploading",
        },
        now,
      );
      filesRef.current.set(item.key, { file, path: paths[i] ?? null });
      return { item, file, path: paths[i] ?? null };
    });
  }, []);

  const enqueue = useCallback(
    async (files: File[], folderId: number | null) => {
      const batch = prepare(files, [], folderId);
      dispatch({ type: "add", items: batch.map((b) => b.item) });
      return send(batch, false, folderId);
    },
    [prepare, send],
  );

  const enqueueFolder = useCallback(
    async (files: File[], paths: string[], folderId: number | null) => {
      const batch = prepare(files, paths, folderId);
      dispatch({ type: "add", items: batch.map((b) => b.item) });
      return send(batch, true, folderId);
    },
    [prepare, send],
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
      if (item.phase === "queued" || item.docId === null) {
        // Phase 1 sends can't be stopped once started; a queued one simply leaves.
        if (item.phase !== "uploading") remove(key);
        return;
      }
      if (item.phase !== "processing") return;
      try {
        await cancelDocumentProcessing(item.docId);
        remove(key);
        void refreshUsageRef.current();
      } catch (error) {
        if (errorStatus(error) === 404) {
          remove(key);
          return;
        }
        toast.error(apiErrorMessage(error, "Couldn't cancel processing."));
        wakeRef.current(); // it may have just finished: the next poll says so
      }
    },
    [remove],
  );

  const retry = useCallback(
    async (key: string) => {
      const item = itemsRef.current.find((i) => i.key === key);
      if (!item || item.phase !== "failed") return;
      if (item.failedAt === "processing" && item.docId !== null) {
        try {
          await retryDocumentProcessing(item.docId);
          dispatch({ type: "track", docId: item.docId, key: newKey(), info: { title: item.title }, now: new Date().toISOString() });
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
      dispatch({
        type: "patch",
        key,
        patch: { phase: "uploading", failedAt: null, error: null, finishedAt: null, startedAt: new Date().toISOString() },
      });
      await send([{ item, file: saved.file, path: saved.path }], saved.path !== null, item.folderId);
    },
    [remove, send],
  );

  const deleteFailed = useCallback(
    async (key: string) => {
      const item = itemsRef.current.find((i) => i.key === key);
      if (!item || item.docId === null) return;
      try {
        await deleteDocument(item.docId);
        remove(key);
        void refreshUsageRef.current();
      } catch (error) {
        if (errorStatus(error) === 404) {
          remove(key);
          return;
        }
        toast.error(apiErrorMessage(error, "Couldn't delete the paper."));
      }
    },
    [remove],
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
    [state.items, enqueue, enqueueFolder, cancel, retry, remove, deleteFailed, clearFinished, track, forget, onReady, registerTray, canResend],
  );

  return <UploadQueueContext.Provider value={value}>{children}</UploadQueueContext.Provider>;
}
