/**
 * Keeps the engine's annotations and our API rows in step (specs/viewer.md §5):
 * - on open, loads our rows into the engine (others' come in locked);
 * - sends the user's own (`local`) creates, edits and deletes to the API, and undoes
 *   them in the engine with a toast if the API refuses;
 * - polls every 15 s while the tab is visible and applies others' changes.
 *
 * Changes this hook makes itself are tagged by client id in `applying`, so their
 * engine events aren't sent back to the API.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { usePageList } from "@embedpdf/react/runtime";
import {
  useAnnotation,
  useAnnotationEvent,
  useAnnotationState,
  type Annotation as EngineAnnotation,
  type AnnotationRef,
} from "@embedpdf/react/annotation";
import { useSelectionEvent, useSelection } from "@embedpdf/react/selection";

import { createAnnotation, deleteAnnotation, listAnnotations, updateAnnotation } from "../../../lib/api";
import { useViewer } from "../store";
import {
  canDeleteRow,
  canEditRow,
  changedFields,
  createFromEngine,
  diffRows,
  draftFromRow,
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
  /** Our row for an engine annotation, when it's one of ours. */
  rowFor: (a: EngineAnnotation | null | undefined) => AnnotationRow | undefined;
  canEdit: (a: EngineAnnotation | null | undefined) => boolean;
  canDelete: (a: EngineAnnotation | null | undefined) => boolean;
  /** Delete an annotation, unlocking it first when the document owner removes someone else's. */
  remove: (a: EngineAnnotation) => Promise<void>;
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

export function AnnotationSync({ children }: { children: ReactNode }) {
  const { doc, me, role } = useViewer();
  const annotation = useAnnotation();
  const selection = useSelection();
  const status = useAnnotationState((s) => s.status);
  const pages = usePageList();
  const [version, setVersion] = useState(0);

  const rows = useRef(new Map<string, AnnotationRow>()); // client_id → the server's row
  const nmByRef = useRef(new Map<string, string>()); // engine ref → client_id
  const refByNm = useRef(new Map<string, AnnotationRef>());
  const applying = useRef(new Set<string>()); // client ids this hook is changing in the engine
  const creating = useRef(new Map<string, Promise<AnnotationRow | null>>());
  const quote = useRef<Promise<string> | null>(null);
  const loaded = useRef(false);

  const bump = useCallback(() => setVersion((v) => v + 1), []);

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

  const addToEngine = useCallback(
    async (row: AnnotationRow) => {
      const page = pages[row.page_index];
      const draft = draftFromRow(row, { editable: canEditRow(row, me.id, role) });
      if (!page || !draft) return;
      const { annotation: a } = await quietly(row.client_id, () => annotation.create(page.ref, draft));
      track(a, row.client_id);
    },
    [pages, me.id, role, quietly, annotation, track],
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
    },
    [quietly, annotation],
  );

  const replaceInEngine = useCallback(
    async (row: AnnotationRow) => {
      await removeFromEngine(row.client_id).catch(() => undefined);
      await addToEngine(row);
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
      const fresh = await listAnnotations(doc.id);
      for (const row of fresh) rows.current.set(row.client_id, row);
      await Promise.all(fresh.map((row) => addToEngine(row).catch((e) => console.warn("Annotation not shown", row.id, e))));
      bump();
    })().catch((e) => toast.error("Couldn't load annotations", { description: apiError(e) }));
  }, [status, pages, annotation, doc.id, addToEngine, quietly, bump]);

  // 2. Poll for others' changes while the tab is visible.
  useEffect(() => {
    const poll = async () => {
      if (!loaded.current || document.visibilityState !== "visible") return;
      const diff = diffRows(rows.current, await listAnnotations(doc.id));
      const pending = new Set(creating.current.keys());
      let changed = false;
      for (const row of diff.added) {
        if (pending.has(row.client_id)) continue;
        rows.current.set(row.client_id, row);
        await addToEngine(row).catch(() => undefined);
        changed = true;
      }
      for (const row of diff.changed) {
        rows.current.set(row.client_id, row);
        await replaceInEngine(row).catch(() => undefined);
        changed = true;
      }
      for (const clientId of diff.removed) {
        if (pending.has(clientId)) continue;
        rows.current.delete(clientId);
        await removeFromEngine(clientId).catch(() => undefined);
        changed = true;
      }
      if (changed) bump();
    };
    const timer = window.setInterval(() => void poll().catch(() => undefined), POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && void poll().catch(() => undefined);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [doc.id, addToEngine, replaceInEngine, removeFromEngine, bump]);

  // The text under a highlight: read when the selection gesture ends, used when the highlight arrives.
  useSelectionEvent(
    (s) => s.onCommitted,
    ({ range }) => {
      quote.current = selection.readTextInRange(range).catch(() => "");
    },
  );

  // 3. The user's own changes → API.
  useAnnotationEvent(
    (a) => a.onCreated,
    async ({ annotation: a, origin }) => {
      if (origin.kind !== "local" || (a.nm && applying.current.has(a.nm))) return;
      if (!kindOfSubtype(a.subtype)) return;
      let clientId = a.nm ?? "";
      if (!clientId) {
        clientId = newClientId();
        await quietly(clientId, () => annotation.update(a.ref, { nm: clientId }));
      }
      track(a, clientId);
      const pendingQuote = a.subtype === "highlight" ? quote.current : null;
      quote.current = null;
      const save = (async () => {
        const text = pendingQuote ? await pendingQuote : "";
        const body = createFromEngine(a, { documentId: doc.id, pageIndex: pageIndexOf(a), clientId, quote: text });
        if (!body) return null;
        try {
          const saved = await createAnnotation(body);
          rows.current.set(clientId, saved);
          bump();
          return saved;
        } catch (e) {
          toast.error("Couldn't save the annotation", { description: apiError(e) });
          await quietly(clientId, () => annotation.delete(a.ref)).catch(() => undefined);
          return null;
        } finally {
          creating.current.delete(clientId);
        }
      })();
      creating.current.set(clientId, save);
    },
  );

  const serverRow = useCallback(async (clientId: string) => {
    return rows.current.get(clientId) ?? (await creating.current.get(clientId)) ?? null;
  }, []);

  useAnnotationEvent(
    (a) => a.onUpdated,
    async ({ annotation: a, origin }) => {
      if (origin.kind !== "local") return;
      const clientId = a.nm ?? nmByRef.current.get(refKey(a.ref));
      if (!clientId || applying.current.has(clientId)) return;
      track(a, clientId);
      const row = await serverRow(clientId);
      const patch = patchFromEngine(a);
      if (!row || !patch || !canEditRow(row, me.id, role)) return;
      const changed = changedFields(row, patch);
      if (!changed) return;
      try {
        rows.current.set(clientId, await updateAnnotation(row.id, changed));
        bump();
      } catch (e) {
        toast.error("Couldn't save the change", { description: apiError(e) });
        await replaceInEngine(row).catch(() => undefined);
      }
    },
  );

  useAnnotationEvent(
    (a) => a.onDeleted,
    async ({ refs, origin }) => {
      if (origin.kind !== "local") return;
      for (const ref of refs) {
        const clientId = nmByRef.current.get(refKey(ref));
        if (!clientId || applying.current.has(clientId)) continue;
        nmByRef.current.delete(refKey(ref));
        refByNm.current.delete(clientId);
        const row = await serverRow(clientId);
        if (!row) continue;
        try {
          await deleteAnnotation(row.id);
          rows.current.delete(clientId);
          bump();
        } catch (e) {
          toast.error("Couldn't delete the annotation", { description: apiError(e) });
          await addToEngine(row).catch(() => undefined);
        }
      }
    },
  );

  useAnnotationEvent(
    (a) => a.onWriteFailed,
    () => toast.error("That change couldn't be made to the PDF."),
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

  const remove = useCallback(
    async (a: EngineAnnotation) => {
      const row = rowFor(a);
      if (row && !canEditRow(row, me.id, role) && canDeleteRow(row, me.id, role)) {
        // Someone else's annotation, removed by the document owner: it is locked in the engine.
        await quietly(row.client_id, () => annotation.update(a.ref, { locked: false }));
      }
      await annotation.delete(a.ref);
    },
    [rowFor, me.id, role, quietly, annotation],
  );

  const value = useMemo<AnnotationSyncApi>(
    () => ({
      rowFor,
      canEdit: (a) => {
        const row = rowFor(a);
        return !!row && canEditRow(row, me.id, role);
      },
      canDelete: (a) => {
        const row = rowFor(a);
        return !!row && canDeleteRow(row, me.id, role);
      },
      remove,
      version,
    }),
    [rowFor, remove, version, me.id, role],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}
