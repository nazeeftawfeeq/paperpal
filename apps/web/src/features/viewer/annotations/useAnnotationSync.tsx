/**
 * Keeps the engine's annotations and our API rows in step (specs/viewer.md §5):
 * - on open, imports our rows into the engine with their real authors, outside undo history
 *   (others' come in locked: the owner's delete unlocks one first);
 * - sends the user's own (`local`) creates, edits and deletes to the API, and undoes
 *   them in the engine with a toast if the API refuses;
 * - polls every 15 s while the tab is visible and applies others' changes;
 * - after an undo or redo, compares the engine with our rows and sends the difference
 *   (a redo of a create fires no `onCreated`, so events alone would miss it). Only `import`
 *   can stay out of undo history, so after this hook removes or replaces an annotation in the
 *   engine (someone else's change, a rollback) it clears the history: undo must never bring
 *   back what the server no longer has. (Viewers without the history plugin skip all this.)
 *
 * Changes this hook makes itself are tagged by client id in `applying`, so their
 * engine events aren't sent back to the API.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useOptionalCapability, usePageList } from "@embedpdf/react/runtime";
import {
  useAnnotation,
  useAnnotationEvent,
  useAnnotationState,
  type Annotation as EngineAnnotation,
  type AnnotationRef,
} from "@embedpdf/react/annotation";
import { useSelectionEvent, useSelection } from "@embedpdf/react/selection";
import { useInteraction } from "@embedpdf/react/interaction";
import { HistoryToken } from "@embedpdf/react/history";
import { useStage } from "@embedpdf/react/stage";
import { ThumbsToken } from "../engine/engine";
import { useSearch } from "@embedpdf/react/search";

import {
  createAnnotation,
  createAnnotationComment,
  deleteAnnotation,
  deleteAnnotationComment,
  listAnnotations,
  resolveAnnotation,
  updateAnnotation,
  updateAnnotationComment,
  type AnnotationComment,
} from "../../../lib/api";
import { useViewer } from "../store";
import { emitGuideEvent } from "../../guide/GuideContext";
import { patchCachedLibraryDocument } from "../../library/libraryCache";
import {
  computeUnreadThreadIds,
  readSeenMap,
  writeSeenMap,
  type SeenMap,
} from "../panels/comments/model";
import {
  bundleFromRows,
  canAnnotate,
  canDeleteRow,
  canEditRow,
  changedFields,
  createFromEngine,
  diffRows,
  filterPollDiff,
  isNotFoundError,
  isPollStale,
  isTextMarkup,
  kindOf,
  kindOfSubtype,
  newClientId,
  patchFromEngine,
  type AnnotationRow,
} from "./sync";

const POLL_MS = 15000;

const refKey = (ref: AnnotationRef) =>
  `${ref.page.objectNumber}:${ref.kind === "objectNumber" ? `o${ref.objectNumber}` : `b${ref.baseIndex}`}`;

function apiError(e: unknown): string {
  const data = (e as { response?: { data?: { detail?: string; error?: string } } })?.response?.data;
  return data?.detail || data?.error || "Check your connection and try again.";
}

interface AnnotationSyncApi {
  /** Every synced annotation on this document, in reading order. */
  rows: readonly AnnotationRow[];
  /** True once the initial list of annotations has finished loading. */
  loaded: boolean;
  /** Non-null if the initial load of annotations failed. */
  loadError: string | null;
  /** Retry loading the document's annotations after an initial load error. */
  retryLoad: () => void;
  /** Our row for an engine annotation, when it's one of ours. */
  rowFor: (a: EngineAnnotation | null | undefined) => AnnotationRow | undefined;
  /** The engine's live annotation for one of our rows, if present. */
  engineFor: (clientId: string) => EngineAnnotation | null;
  canEdit: (a: EngineAnnotation | null | undefined) => boolean;
  canDelete: (a: EngineAnnotation | null | undefined) => boolean;
  canEditRow: (row: AnnotationRow) => boolean;
  canDeleteRow: (row: AnnotationRow) => boolean;
  /** Delete an annotation, unlocking it first when the document owner removes someone else's. */
  remove: (a: EngineAnnotation) => Promise<void>;
  /** Delete an annotation by its stored row (used by the Annotations log). */
  removeRow: (row: AnnotationRow) => Promise<void>;
  /** Change an annotation's comment (or a text box's text) through the engine so it syncs and supports undo. */
  setComment: (row: AnnotationRow, comment: string) => Promise<void>;
  /** Recolour an annotation through the engine so it syncs and supports undo. */
  setColor: (row: AnnotationRow, color: string) => Promise<void>;
  /** Replace the tags on one of the user's annotations (tags live only in our API, not the engine). */
  setTags: (a: EngineAnnotation, tags: string[]) => Promise<void>;
  /** Replace the tags on one of the user's annotations by its stored row. */
  setTagsForRow: (row: AnnotationRow, tags: string[]) => Promise<void>;
  /** Post a reply in an annotation's comment thread. */
  addCommentReply: (row: AnnotationRow, body: string) => Promise<AnnotationComment | null>;
  /** Edit one of the user's replies in an annotation's comment thread. */
  editCommentReply: (row: AnnotationRow, commentId: number, body: string) => Promise<AnnotationComment | null>;
  /** Delete a reply in an annotation's comment thread (author or document owner). */
  deleteCommentReply: (row: AnnotationRow, commentId: number) => Promise<boolean>;
  /** Resolve or reopen an annotation's comment thread. */
  setResolved: (row: AnnotationRow, resolved: boolean) => Promise<AnnotationRow | null>;
  /** Annotation IDs with unread comment activity from other collaborators. */
  unreadThreadIds: ReadonlySet<number>;
  /** Count of open comment threads with unread activity from others. */
  unreadCount: number;
  /** Mark a single thread as seen up to now (clears its unread dot). */
  markThreadRead: (row: AnnotationRow) => void;
  /** Mark every current thread on this document as read. */
  markAllThreadsRead: () => void;
  /** Bumps whenever rows change, for components that show row data. */
  version: number;
}

const SyncContext = createContext<AnnotationSyncApi | null>(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useAnnotationRows(): AnnotationSyncApi {
  const ctx = useContext(SyncContext);
  if (!ctx) throw new Error("useAnnotationRows() outside <AnnotationSync>");
  return ctx;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useOptionalAnnotationRows(): AnnotationSyncApi | null {
  return useContext(SyncContext);
}

export function AnnotationSync({
  initialLoad,
  children,
}: {
  initialLoad?: Promise<AnnotationRow[]>;
  children: ReactNode;
}) {
  const { doc, me, role } = useViewer();
  const annotation = useAnnotation();
  const selection = useSelection();
  const interaction = useInteraction();
  const status = useAnnotationState((s) => s.status);
  const pages = usePageList();
  const history = useOptionalCapability(HistoryToken);
  // Only for the e2e tests' handle below.
  const stage = useStage();
  const thumbs = useStage(ThumbsToken);
  const search = useSearch();
  const [version, setVersion] = useState(0);
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [seenMap, setSeenMap] = useState<SeenMap>(() => readSeenMap(me.id, doc.id));

  useEffect(() => {
    setSeenMap(readSeenMap(me.id, doc.id));
  }, [me.id, doc.id]);

  const markSeenIds = useCallback(
    (ids: readonly number[]) => {
      if (!ids.length) return;
      const now = new Date().toISOString();
      setSeenMap((prev) => {
        const next = { ...prev };
        for (const id of ids) next[String(id)] = now;
        writeSeenMap(me.id, doc.id, next);
        return next;
      });
    },
    [me.id, doc.id],
  );

  const markThreadRead = useCallback(
    (row: AnnotationRow) => {
      markSeenIds([row.id]);
    },
    [markSeenIds],
  );

  const markAllThreadsRead = useCallback(() => {
    markSeenIds([...rows.current.values()].map((r) => r.id));
  }, [markSeenIds]);

  const rows = useRef(new Map<string, AnnotationRow>()); // client_id → the server's row
  const nmByRef = useRef(new Map<string, string>()); // engine ref → client_id
  const refByNm = useRef(new Map<string, AnnotationRef>());
  const applying = useRef(new Set<string>()); // client ids this hook is changing in the engine
  const creating = useRef(new Map<string, Promise<AnnotationRow | null>>());
  const updating = useRef(new Set<string>());
  const deleting = useRef(new Set<string>());
  // Monotonic counter bumped on every local write so overlapping poll responses are discarded.
  const mutationGen = useRef(0);
  const loadErrorRef = useRef<string | null>(null);
  loadErrorRef.current = loadError;
  // Rows the user deleted, so an undo that brings one back keeps its quote.
  const deleted = useRef(new Map<string, AnnotationRow>());
  const quote = useRef<Promise<string> | null>(null);
  const loaded = useRef(false);

  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const markLocalMutation = useCallback(() => {
    mutationGen.current += 1;
  }, []);

  const retryLoad = useCallback(() => {
    loaded.current = false;
    setLoadError(null);
    setIsLoaded(false);
    setLoadAttempt((n) => n + 1);
  }, []);

  const track = useCallback((a: EngineAnnotation, clientId: string) => {
    nmByRef.current.set(refKey(a.ref), clientId);
    refByNm.current.set(clientId, a.ref);
  }, []);

  const pageIndexOf = useCallback(
    (a: EngineAnnotation) => pages.findIndex((p) => p.ref.objectNumber === a.page.objectNumber),
    [pages],
  );

  /** Run an engine change without sending its events to the API. */
  const quietly = useCallback(async <T,>(clientId: string, change: () => Promise<T>): Promise<T> => {
    applying.current.add(clientId);
    try {
      return await change();
    } finally {
      // Events can arrive just after the promise settles.
      window.setTimeout(() => applying.current.delete(clientId), 0);
    }
  }, []);

  /** Put rows into the engine as one import, kept out of undo, with their authors. */
  const addToEngine = useCallback(
    async (batch: readonly AnnotationRow[]) => {
      const bundle = bundleFromRows(batch, pages, (row) => !canEditRow(row, me.id, role));
      if (!bundle.items.length) return;
      for (const row of batch) applying.current.add(row.client_id);
      try {
        const result = await annotation.import(bundle, { history: false, attribution: "restore" });
        for (const a of result.annotations) if (a.nm) track(a, a.nm);
        if (result.dropped.length) console.warn("Annotations not shown", result.dropped);
      } finally {
        window.setTimeout(() => batch.forEach((row) => applying.current.delete(row.client_id)), 0);
      }
    },
    [pages, me.id, role, annotation, track],
  );

  const removeFromEngine = useCallback(
    async (clientId: string) => {
      const ref = refByNm.current.get(clientId);
      if (!ref) return;
      await quietly(clientId, async () => {
        await annotation.update(ref, { locked: false }).catch(() => undefined);
        await annotation.delete(ref);
      });
      refByNm.current.delete(clientId);
      nmByRef.current.delete(refKey(ref));
      history?.clear();
    },
    [quietly, annotation, history],
  );

  const replaceInEngine = useCallback(
    async (row: AnnotationRow) => {
      await removeFromEngine(row.client_id).catch(() => undefined);
      await addToEngine([row]);
    },
    [removeFromEngine, addToEngine],
  );

  // 1. Load our rows once the engine has read the file's own annotations.
  useEffect(() => {
    if (status !== "ready" || loaded.current || pages.length === 0) return;
    loaded.current = true;
    (async () => {
      // The file's own annotations can't be saved back, so they can't be edited either.
      // (Their update events find no row of ours, so nothing is sent.)
      for (const a of annotation.list()) {
        if (kindOfSubtype(a.subtype) && !a.locked) {
          await annotation.update(a.ref, { locked: true }).catch(() => undefined);
        }
      }
      // Locking them was a change of ours: it must not be an undo step.
      history?.clear();
      const fresh = await (loadAttempt === 0 && initialLoad ? initialLoad : listAnnotations(doc.id));
      for (const row of fresh) rows.current.set(row.client_id, row);
      await addToEngine(fresh);
      setLoadError(null);
      setIsLoaded(true);
      bump();
    })().catch((e) => {
      const msg = apiError(e);
      setLoadError(msg);
      setIsLoaded(true);
      toast.error("Couldn't load annotations", { description: msg });
    });
  }, [status, pages, annotation, doc.id, addToEngine, history, bump, loadAttempt, initialLoad]);

  // 2. Poll for others' changes while the tab is visible.
  const pollNow = useCallback(async () => {
    if (!loaded.current || loadErrorRef.current || document.visibilityState !== "visible") return;
    const inFlightCount = () => creating.current.size + deleting.current.size + updating.current.size;
    if (inFlightCount() > 0) return;
    const startGen = mutationGen.current;
    const fresh = await listAnnotations(doc.id);
    // Discard stale snapshots that overlapped a local create, edit, or delete (prevents ghost resurrections).
    if (isPollStale(startGen, mutationGen.current, inFlightCount())) return;
    const diff = filterPollDiff(diffRows(rows.current, fresh), {
      creating: new Set(creating.current.keys()),
      deleting: deleting.current,
      updating: updating.current,
    });
    let changed = false;
    for (const row of diff.added) rows.current.set(row.client_id, row);
    if (diff.added.length) {
      await addToEngine(diff.added).catch(() => undefined);
      changed = true;
    }
    for (const row of diff.changed) {
      if (isPollStale(startGen, mutationGen.current, inFlightCount())) break;
      rows.current.set(row.client_id, row);
      await replaceInEngine(row).catch(() => undefined);
      changed = true;
    }
    for (const row of diff.metaChanged) {
      if (isPollStale(startGen, mutationGen.current, inFlightCount())) break;
      rows.current.set(row.client_id, row);
      changed = true;
    }
    for (const clientId of diff.removed) {
      if (isPollStale(startGen, mutationGen.current, inFlightCount())) break;
      rows.current.delete(clientId);
      await removeFromEngine(clientId).catch(() => undefined);
      changed = true;
    }
    if (changed) bump();
  }, [doc.id, addToEngine, replaceInEngine, removeFromEngine, bump]);

  useEffect(() => {
    const timer = window.setInterval(() => void pollNow().catch(() => undefined), POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && void pollNow().catch(() => undefined);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pollNow]);

  // The text under a highlight: read when the selection gesture ends, used when the highlight arrives.
  useSelectionEvent(
    (s) => s.onCommitted,
    ({ range }) => {
      quote.current = selection.readTextInRange(range).catch(() => "");
    },
  );

  // 3. The user's own changes → API.
  const createRemote = useCallback(
    (a: EngineAnnotation, clientId: string, pendingQuote: Promise<string> | null) => {
      track(a, clientId);
      markLocalMutation();
      const save = (async () => {
        const text = pendingQuote ? await pendingQuote : (deleted.current.get(clientId)?.text ?? "");
        const body = createFromEngine(a, { documentId: doc.id, pageIndex: pageIndexOf(a), clientId, quote: text });
        if (!body) return null;
        try {
          const saved = await createAnnotation(body);
          if (!deleting.current.has(clientId)) {
            rows.current.set(clientId, saved);
            bump();
          }
          return saved;
        } catch (e) {
          toast.error("Couldn't save the annotation", { description: apiError(e) });
          await quietly(clientId, () => annotation.delete(a.ref)).catch(() => undefined);
          history?.clear();
          return null;
        } finally {
          creating.current.delete(clientId);
          markLocalMutation();
        }
      })();
      creating.current.set(clientId, save);
    },
    [track, markLocalMutation, doc.id, pageIndexOf, bump, quietly, annotation, history],
  );

  useAnnotationEvent(
    (a) => a.onCreated,
    async ({ annotation: a, origin }) => {
      if (origin.kind !== "local" || (a.nm && applying.current.has(a.nm))) return;
      if (!kindOf(a)) return;
      if (a.nm && (rows.current.has(a.nm) || creating.current.has(a.nm))) return;
      let clientId = a.nm ?? "";
      if (!clientId) {
        clientId = newClientId();
        await quietly(clientId, () => annotation.update(a.ref, { nm: clientId }));
      }
      const pendingQuote = isTextMarkup(kindOf(a)) ? quote.current : null;
      quote.current = null;
      emitGuideEvent("annotation-created", { kind: kindOf(a) ?? undefined });
      createRemote(a, clientId, pendingQuote);
    },
  );

  const serverRow = useCallback(async (clientId: string) => {
    return rows.current.get(clientId) ?? (await creating.current.get(clientId)) ?? null;
  }, []);

  const updateRemote = useCallback(
    async (a: EngineAnnotation, clientId: string) => {
      track(a, clientId);
      const row = await serverRow(clientId);
      if (deleting.current.has(clientId)) return;
      // Read the latest engine state in case rapid edits queued while the initial create was in flight.
      const latest = annotation.get(a.ref) ?? a;
      const patch = patchFromEngine(latest);
      if (!row || !patch || !canEditRow(row, me.id, role)) return;
      const changed = changedFields(row, patch);
      if (!changed) return;
      updating.current.add(clientId);
      markLocalMutation();
      try {
        rows.current.set(clientId, await updateAnnotation(row.id, changed));
        bump();
      } catch (e) {
        toast.error("Couldn't save the change", { description: apiError(e) });
        await replaceInEngine(row).catch(() => undefined);
      } finally {
        updating.current.delete(clientId);
        markLocalMutation();
      }
    },
    [track, serverRow, annotation, me.id, role, markLocalMutation, bump, replaceInEngine],
  );

  const deleteRemote = useCallback(
    async (clientId: string) => {
      if (deleting.current.has(clientId)) return;
      deleting.current.add(clientId);
      markLocalMutation();
      const ref = refByNm.current.get(clientId);
      if (ref) nmByRef.current.delete(refKey(ref));
      refByNm.current.delete(clientId);
      const row = await serverRow(clientId);
      if (!row) {
        deleting.current.delete(clientId);
        markLocalMutation();
        return;
      }
      try {
        await deleteAnnotation(row.id);
        rows.current.delete(clientId);
        deleted.current.set(clientId, row);
        bump();
      } catch (e) {
        if (isNotFoundError(e)) {
          // Already deleted on the server (e.g. another tab/device or earlier poll race): drop locally cleanly.
          rows.current.delete(clientId);
          deleted.current.set(clientId, row);
          bump();
        } else {
          toast.error("Couldn't delete the annotation", { description: apiError(e) });
          await addToEngine([row]).catch(() => undefined);
          // An undo of the delete would now add it a second time.
          history?.clear();
        }
      } finally {
        deleting.current.delete(clientId);
        markLocalMutation();
      }
    },
    [markLocalMutation, serverRow, bump, addToEngine, history],
  );

  useAnnotationEvent(
    (a) => a.onUpdated,
    async ({ annotation: a, origin }) => {
      if (origin.kind !== "local") return;
      const clientId = a.nm ?? nmByRef.current.get(refKey(a.ref));
      if (!clientId || applying.current.has(clientId)) return;
      await updateRemote(a, clientId);
    },
  );

  useAnnotationEvent(
    (a) => a.onDeleted,
    async ({ refs, origin }) => {
      if (origin.kind !== "local") return;
      for (const ref of refs) {
        const clientId = nmByRef.current.get(refKey(ref));
        if (!clientId || applying.current.has(clientId)) continue;
        await deleteRemote(clientId);
      }
    },
  );

  /**
   * Undo and redo: the engine is the truth for what the user may change. Send what differs
   * from our rows: their own annotations that aren't stored yet, rows the engine no longer
   * has, and changed fields.
   */
  const reconcile = useCallback(async () => {
    if (!loaded.current) return;
    const inEngine = new Map<string, EngineAnnotation>();
    for (const a of annotation.list()) if (a.nm && kindOf(a)) inEngine.set(a.nm, a);
    for (const [clientId, a] of inEngine) {
      if (applying.current.has(clientId)) continue;
      if (rows.current.has(clientId)) await updateRemote(a, clientId);
      else if (!creating.current.has(clientId) && a.userId === String(me.id)) createRemote(a, clientId, null);
    }
    for (const row of [...rows.current.values()]) {
      if (!inEngine.has(row.client_id) && canDeleteRow(row, me.id, role)) await deleteRemote(row.client_id);
    }
  }, [annotation, updateRemote, createRemote, deleteRemote, me.id, role]);

  // `onUndone` can come before a redone annotation is back in the list: look again a little later.
  useEffect(() => {
    if (!history) return;
    const offUndone = history.onUndone(() => {
      for (const ms of [150, 1000]) window.setTimeout(() => void reconcile().catch(() => undefined), ms);
    });
    const offFailed = history.onUndoFailed(({ redo, reason }) =>
      toast.error(redo ? "Couldn't redo that." : "Couldn't undo that.", {
        description: reason === "unavailable" ? "It can't be undone any more." : undefined,
      }),
    );
    return () => {
      offUndone();
      offFailed();
    };
  }, [history, reconcile]);

  useAnnotationEvent(
    (a) => a.onWriteFailed,
    () => toast.error("That change couldn't be made to the PDF."),
  );

  // A text box left empty when typing ends is removed, as in Acrobat: it would only be an
  // invisible box. (Undo brings it back, empty.)
  const editingRef = useRef<AnnotationRef | null>(null);
  useAnnotationEvent(
    (a) => a.onEditingChanged,
    ({ ref }) => {
      const before = editingRef.current;
      editingRef.current = ref;
      if (ref || !before) return;
      window.setTimeout(() => {
        const a = annotation.get(before);
        if (a && a.subtype === "free-text" && !(a.contents ?? "").trim() && !a.locked) {
          annotation.delete(a.ref).catch(() => undefined);
        }
      }, 0);
    },
  );

  const rowFor = useCallback(
    (a: EngineAnnotation | null | undefined) => {
      if (!a) return undefined;
      const clientId = a.nm ?? nmByRef.current.get(refKey(a.ref));
      return clientId ? rows.current.get(clientId) : undefined;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version],
  );

  const engineFor = useCallback(
    (clientId: string): EngineAnnotation | null => {
      const ref = refByNm.current.get(clientId);
      if (ref) {
        const hit = annotation.get(ref);
        if (hit) return hit;
      }
      const found = annotation.list().find((a) => a.nm === clientId) ?? null;
      if (found) track(found, clientId);
      return found;
    },
    [annotation, track],
  );

  const remove = useCallback(
    async (a: EngineAnnotation) => {
      const row = rowFor(a);
      const othersByOwner = !!row && !canEditRow(row, me.id, role) && canDeleteRow(row, me.id, role);
      // Someone else's annotation, removed by the document owner: it is locked in the engine.
      if (othersByOwner) await quietly(row.client_id, () => annotation.update(a.ref, { locked: false }));
      await annotation.delete(a.ref);
      // An undo couldn't bring it back as theirs: our API only creates the user's own.
      if (othersByOwner) history?.clear();
    },
    [rowFor, me.id, role, quietly, annotation, history],
  );

  const removeRow = useCallback(
    async (row: AnnotationRow) => {
      if (!canDeleteRow(row, me.id, role)) return;
      const eng = engineFor(row.client_id);
      if (eng) {
        await remove(eng);
        return;
      }
      await deleteRemote(row.client_id);
    },
    [me.id, role, engineFor, remove, deleteRemote],
  );

  const setComment = useCallback(
    async (row: AnnotationRow, comment: string) => {
      if (!canEditRow(row, me.id, role)) return;
      const eng = engineFor(row.client_id);
      if (eng) {
        await annotation.update(eng.ref, { contents: comment });
        return;
      }
      markLocalMutation();
      try {
        rows.current.set(row.client_id, await updateAnnotation(row.id, { comment }));
        bump();
      } catch (e) {
        toast.error("Couldn't save the comment", { description: apiError(e) });
      } finally {
        markLocalMutation();
      }
    },
    [me.id, role, engineFor, annotation, markLocalMutation, bump],
  );

  const setColor = useCallback(
    async (row: AnnotationRow, color: string) => {
      if (!canEditRow(row, me.id, role)) return;
      const eng = engineFor(row.client_id);
      if (eng) {
        await annotation.update(eng.ref, row.kind === "freetext" ? { fontColor: color } : { color });
        return;
      }
      markLocalMutation();
      try {
        rows.current.set(row.client_id, await updateAnnotation(row.id, { color }));
        bump();
      } catch (e) {
        toast.error("Couldn't save the colour", { description: apiError(e) });
      } finally {
        markLocalMutation();
      }
    },
    [me.id, role, engineFor, annotation, markLocalMutation, bump],
  );

  // Tag saves go one after another, so quick edits arrive in the order they were made.
  const tagQueue = useRef<Promise<void>>(Promise.resolve());
  const enqueueTags = useCallback(
    (clientId: string | undefined, tags: string[]) => {
      const save = async () => {
        const row = clientId ? await serverRow(clientId) : null;
        if (!row || !canEditRow(row, me.id, role)) return;
        markLocalMutation();
        try {
          rows.current.set(row.client_id, await updateAnnotation(row.id, { tags }));
          bump();
        } catch (e) {
          toast.error("Couldn't save the tags", { description: apiError(e) });
        } finally {
          markLocalMutation();
        }
      };
      tagQueue.current = tagQueue.current.then(save, save);
      return tagQueue.current;
    },
    [serverRow, me.id, role, markLocalMutation, bump],
  );

  const setTags = useCallback(
    (a: EngineAnnotation, tags: string[]) => enqueueTags(a.nm ?? nmByRef.current.get(refKey(a.ref)), tags),
    [enqueueTags],
  );

  const setTagsForRow = useCallback((row: AnnotationRow, tags: string[]) => enqueueTags(row.client_id, tags), [enqueueTags]);

  const addCommentReply = useCallback(
    async (row: AnnotationRow, body: string): Promise<AnnotationComment | null> => {
      markLocalMutation();
      try {
        const created = await createAnnotationComment(row.id, body);
        const current = rows.current.get(row.client_id) ?? row;
        const comments = current.comments.some((c) => c.id === created.id)
          ? current.comments
          : [...current.comments, created];
        rows.current.set(row.client_id, { ...current, comments });
        markSeenIds([row.id]);
        bump();
        return created;
      } catch (e) {
        toast.error("Couldn't post the reply", { description: apiError(e) });
        return null;
      } finally {
        markLocalMutation();
      }
    },
    [markLocalMutation, bump, markSeenIds],
  );

  const editCommentReply = useCallback(
    async (row: AnnotationRow, commentId: number, body: string): Promise<AnnotationComment | null> => {
      markLocalMutation();
      try {
        const updated = await updateAnnotationComment(row.id, commentId, body);
        const current = rows.current.get(row.client_id) ?? row;
        const comments = current.comments.map((c) => (c.id === commentId ? updated : c));
        rows.current.set(row.client_id, { ...current, comments });
        bump();
        return updated;
      } catch (e) {
        toast.error("Couldn't save the reply", { description: apiError(e) });
        return null;
      } finally {
        markLocalMutation();
      }
    },
    [markLocalMutation, bump],
  );

  const deleteCommentReply = useCallback(
    async (row: AnnotationRow, commentId: number): Promise<boolean> => {
      markLocalMutation();
      try {
        await deleteAnnotationComment(row.id, commentId);
        const current = rows.current.get(row.client_id) ?? row;
        const comments = current.comments.filter((c) => c.id !== commentId);
        rows.current.set(row.client_id, { ...current, comments });
        bump();
        return true;
      } catch (e) {
        toast.error("Couldn't delete the reply", { description: apiError(e) });
        return false;
      } finally {
        markLocalMutation();
      }
    },
    [markLocalMutation, bump],
  );

  const setResolved = useCallback(
    async (row: AnnotationRow, resolved: boolean): Promise<AnnotationRow | null> => {
      markLocalMutation();
      try {
        const updated = await resolveAnnotation(row.id, resolved);
        rows.current.set(row.client_id, updated);
        if (resolved) markSeenIds([row.id]);
        bump();
        return updated;
      } catch (e) {
        toast.error(resolved ? "Couldn't resolve the thread" : "Couldn't reopen the thread", { description: apiError(e) });
        return null;
      } finally {
        markLocalMutation();
      }
    },
    [markLocalMutation, bump, markSeenIds],
  );

  // Sync settled annotation count into the cached library index so returning shows fresh badges.
  useEffect(() => {
    if (!isLoaded || loadError) return;
    patchCachedLibraryDocument(me.id, doc.id, { annotation_count: rows.current.size });
  }, [doc.id, isLoaded, loadError, me.id, version]);

  // Development / E2E only: the end-to-end tests (apps/web/e2e) drive the engine through this.
  useEffect(() => {
    if (!import.meta.env.DEV && import.meta.env.VITE_E2E !== "1") return;
    const w = window as unknown as { __ppTest?: unknown };
    w.__ppTest = {
      annotation,
      history,
      interaction,
      selection,
      pages,
      stage,
      thumbs,
      search,
      poll: pollNow,
      loaded: () => loaded.current && version > 0,
      rows: () => [...rows.current.values()],
    };
    return () => {
      delete w.__ppTest;
    };
  }, [annotation, history, interaction, selection, pages, stage, thumbs, search, pollNow, version]);

  const rowList = useMemo(
    () =>
      [...rows.current.values()].sort(
        (a, b) => a.page_index - b.page_index || a.sort_key.localeCompare(b.sort_key) || a.created_at.localeCompare(b.created_at),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version],
  );

  const unreadThreadIds = useMemo(() => computeUnreadThreadIds(rowList, me.id, seenMap), [rowList, me.id, seenMap]);
  const unreadCount = unreadThreadIds.size;

  const value = useMemo<AnnotationSyncApi>(
    () => ({
      rows: rowList,
      loaded: isLoaded,
      loadError,
      retryLoad,
      rowFor,
      engineFor,
      canEdit: (a) => {
        const row = rowFor(a);
        if (row) return canEditRow(row, me.id, role);
        // A freshly drawn annotation whose POST is still in flight belongs to this user;
        // `updateRemote` / `deleteRemote` already await `serverRow(clientId)`.
        if (!a || !canAnnotate(role)) return false;
        const clientId = a.nm ?? nmByRef.current.get(refKey(a.ref));
        return Boolean(clientId && creating.current.has(clientId));
      },
      canDelete: (a) => {
        const row = rowFor(a);
        if (row) return canDeleteRow(row, me.id, role);
        if (!a || !canAnnotate(role)) return false;
        const clientId = a.nm ?? nmByRef.current.get(refKey(a.ref));
        return Boolean(clientId && creating.current.has(clientId));
      },
      canEditRow: (row) => canEditRow(row, me.id, role),
      canDeleteRow: (row) => canDeleteRow(row, me.id, role),
      remove,
      removeRow,
      setComment,
      setColor,
      setTags,
      setTagsForRow,
      addCommentReply,
      editCommentReply,
      deleteCommentReply,
      setResolved,
      unreadThreadIds,
      unreadCount,
      markThreadRead,
      markAllThreadsRead,
      version,
    }),
    [
      rowList, isLoaded, loadError, retryLoad, rowFor, engineFor, remove, removeRow, setComment, setColor, setTags, setTagsForRow,
      addCommentReply, editCommentReply, deleteCommentReply, setResolved, unreadThreadIds, unreadCount,
      markThreadRead, markAllThreadsRead, version, me.id, role,
    ],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}
