/**
 * Native HTML5 drag-and-drop for the library (specs/library-revamp.md §5.8, D7), with no DnD
 * library: owned rows are drag sources, owned folders (sidebar tree, the My Library header,
 * folder rows, breadcrumbs) are drop targets, and OS files dropped on a sidebar folder upload
 * into it. Desktop only (`pointer: fine`); touch keeps the Move dialog.
 *
 * A browser only exposes a drag's data on `drop`, so the payload of a drag that started here is
 * also kept in a ref, which lets targets accept or refuse it while it hovers.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";

import {
  DRAG_AUTO_EXPAND_MS,
  LIBRARY_DRAG_MIME,
  decodeDragPayload,
  dragBadgeLabel,
  dropRejection,
  encodeDragPayload,
  isFileDrag,
  isLibraryDrag,
  type DragPayload,
  type DropContext,
  type DropRejection,
} from "./libraryDnd";

export interface LibraryDndValue {
  /** Rows may start drags (fine pointer, not the demo account). */
  enabled: boolean;
  /** The items being dragged right now (set just after the drag starts), for visual cues. */
  active: DragPayload | null;
  startRowDrag: (key: string, e: DragEvent) => void;
  endDrag: () => void;
  /** Why the current drag can't land on `dest`, or null when it can. */
  rejectionFor: (dest: number | null) => DropRejection | null;
  dropOn: (dest: number | null, e: DragEvent) => void;
  /** Whether OS files may be uploaded into `dest` (owned folder or root, uploads open). */
  canUploadInto: (dest: number | null) => boolean;
  uploadInto: (files: File[], dest: number | null) => void;
}

/** Provided by `LibraryPage`; rows, folders and breadcrumbs read it. */
export const LibraryDndContext = createContext<LibraryDndValue | null>(null);

/** The library's drag-and-drop controller, or null outside `LibraryDndContext`. */
export function useLibraryDnd(): LibraryDndValue | null {
  return useContext(LibraryDndContext);
}

/** Draws "Moving 3 items" as the drag image, from an off-screen element removed right after. */
function setDragBadge(dataTransfer: DataTransfer, label: string): void {
  if (typeof document === "undefined" || typeof dataTransfer.setDragImage !== "function") return;
  const badge = document.createElement("div");
  badge.textContent = label;
  badge.setAttribute("aria-hidden", "true");
  badge.className =
    "pointer-events-none fixed -top-96 left-0 whitespace-nowrap rounded-full border border-border bg-popover px-3 py-1.5 text-xs font-medium text-foreground shadow-lg";
  document.body.appendChild(badge);
  dataTransfer.setDragImage(badge, 14, 14);
  window.setTimeout(() => badge.remove(), 0);
}

export interface LibraryDndControllerOptions {
  enabled: boolean;
  uploadsBlocked: boolean;
  /** The payload a drag starting on `key` carries (selection-aware), or null if nothing movable. */
  payloadForRow: (key: string) => DragPayload | null;
  dropContext: () => DropContext;
  onMove: (payload: DragPayload, dest: number | null) => void;
  onUpload: (files: File[], dest: number | null) => void;
}

/**
 * Builds the `LibraryDndValue` for `LibraryDndContext`. Every callback reads its inputs from
 * refs, so the value only changes when a drag starts or ends (not on every selection change).
 */
export function useLibraryDndController(options: LibraryDndControllerOptions): LibraryDndValue {
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const payloadRef = useRef<DragPayload | null>(null);
  const [active, setActive] = useState<DragPayload | null>(null);

  const endDrag = useCallback(() => {
    payloadRef.current = null;
    setActive(null);
  }, []);

  const startRowDrag = useCallback((key: string, e: DragEvent) => {
    const opts = optionsRef.current;
    const payload = opts.enabled ? opts.payloadForRow(key) : null;
    if (!payload) {
      e.preventDefault();
      return;
    }
    payloadRef.current = payload;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData(LIBRARY_DRAG_MIME, encodeDragPayload(payload));
    setDragBadge(e.dataTransfer, dragBadgeLabel(payload));
    // Changing the source's DOM during `dragstart` can cancel the drag in Chromium, so the
    // visual state follows on the next task.
    window.setTimeout(() => {
      if (payloadRef.current === payload) setActive(payload);
    }, 0);
  }, []);

  const rejectionFor = useCallback(
    (dest: number | null) => dropRejection(payloadRef.current, dest, optionsRef.current.dropContext()),
    [],
  );

  const dropOn = useCallback(
    (dest: number | null, e: DragEvent) => {
      const payload =
        payloadRef.current ?? decodeDragPayload(e.dataTransfer.getData(LIBRARY_DRAG_MIME));
      endDrag();
      if (!payload) return;
      if (dropRejection(payload, dest, optionsRef.current.dropContext()) !== null) return;
      optionsRef.current.onMove(payload, dest);
    },
    [endDrag],
  );

  const canUploadInto = useCallback((dest: number | null) => {
    const opts = optionsRef.current;
    if (opts.uploadsBlocked) return false;
    if (dest === null) return true;
    return opts.dropContext().foldersById.get(dest)?.my_role === "owner";
  }, []);

  const uploadInto = useCallback((files: File[], dest: number | null) => {
    if (files.length === 0) return;
    optionsRef.current.onUpload(files, dest);
  }, []);

  // A drag that ends anywhere (drop elsewhere, Escape, dropped on another window) clears state,
  // even when the source row was removed from the DOM by a move before its own `dragend`.
  useEffect(() => {
    if (!active) return;
    const clear = () => endDrag();
    window.addEventListener("dragend", clear, true);
    window.addEventListener("drop", clear);
    return () => {
      window.removeEventListener("dragend", clear, true);
      window.removeEventListener("drop", clear);
    };
  }, [active, endDrag]);

  // Files dropped outside a target must not make the browser open the PDF and leave the app.
  useEffect(() => {
    const guardOver = (e: globalThis.DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer || !isFileDrag(e.dataTransfer.types)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    const guardDrop = (e: globalThis.DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer || !isFileDrag(e.dataTransfer.types)) return;
      e.preventDefault();
    };
    window.addEventListener("dragover", guardOver);
    window.addEventListener("drop", guardDrop);
    return () => {
      window.removeEventListener("dragover", guardOver);
      window.removeEventListener("drop", guardDrop);
    };
  }, []);

  return useMemo(
    () => ({
      enabled: options.enabled,
      active,
      startRowDrag,
      endDrag,
      rejectionFor,
      dropOn,
      canUploadInto,
      uploadInto,
    }),
    [active, canUploadInto, dropOn, endDrag, options.enabled, rejectionFor, startRowDrag, uploadInto],
  );
}

export type DropMode = "move" | "upload";

export interface FolderDropTargetOptions {
  /** Also accept OS files and upload them into `dest` (sidebar folders and My Library). */
  acceptFiles?: boolean;
  /** Called once a drag has hovered for 600 ms (expands a collapsed folder). */
  onAutoExpand?: () => void;
}

export interface FolderDropTarget {
  /** What a drop here would do right now, or null when nothing acceptable is hovering. */
  dropMode: DropMode | null;
  handlers: {
    onDragEnter: (e: DragEvent) => void;
    onDragOver: (e: DragEvent) => void;
    onDragLeave: (e: DragEvent) => void;
    onDrop: (e: DragEvent) => void;
  } | null;
}

/**
 * Makes an element a drop target for folder `dest` (null = My Library root; undefined = not a
 * target). Refused drags are left alone (no `preventDefault`), so the browser shows "no drop".
 */
export function useFolderDropTarget(
  dest: number | null | undefined,
  { acceptFiles = false, onAutoExpand }: FolderDropTargetOptions = {},
): FolderDropTarget {
  const dnd = useLibraryDnd();
  const [dropMode, setDropMode] = useState<DropMode | null>(null);
  const timerRef = useRef<number | null>(null);
  const autoExpandRef = useRef(onAutoExpand);
  useEffect(() => {
    autoExpandRef.current = onAutoExpand;
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  // Reset when the drag ends without a drop here (Escape, drop elsewhere).
  const dragging = Boolean(dnd?.active);
  useEffect(() => {
    if (dragging) return;
    setDropMode(null);
    clearTimer();
  }, [clearTimer, dragging]);

  const isTarget = dnd !== null && dest !== undefined;

  const handlers = useMemo(() => {
    if (!isTarget || !dnd) return null;
    const target = dest as number | null;

    const evaluate = (e: DragEvent): { mode: DropMode | null; expandable: boolean } => {
      const types = e.dataTransfer.types;
      if (isLibraryDrag(types)) {
        const reason = dnd.rejectionFor(target);
        return { mode: reason === null ? "move" : null, expandable: reason !== "into-self" };
      }
      if (acceptFiles && isFileDrag(types)) {
        const ok = dnd.canUploadInto(target);
        return { mode: ok ? "upload" : null, expandable: ok };
      }
      return { mode: null, expandable: false };
    };

    const hover = (e: DragEvent) => {
      const { mode, expandable } = evaluate(e);
      if (expandable && autoExpandRef.current && timerRef.current === null) {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          autoExpandRef.current?.();
        }, DRAG_AUTO_EXPAND_MS);
      }
      if (!mode) {
        setDropMode(null);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = mode === "move" ? "move" : "copy";
      setDropMode((prev) => (prev === mode ? prev : mode));
    };

    return {
      onDragEnter: hover,
      onDragOver: hover,
      onDragLeave: (e: DragEvent) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDropMode(null);
        clearTimer();
      },
      onDrop: (e: DragEvent) => {
        const { mode } = evaluate(e);
        setDropMode(null);
        clearTimer();
        if (!mode) return;
        e.preventDefault();
        e.stopPropagation();
        if (mode === "move") dnd.dropOn(target, e);
        else dnd.uploadInto(Array.from(e.dataTransfer.files ?? []), target);
      },
    };
  }, [acceptFiles, clearTimer, dest, dnd, isTarget]);

  return { dropMode: handlers ? dropMode : null, handlers };
}

/** Ring and tint shown on a drop target while an acceptable drag hovers it. */
export const DROP_TARGET_CLASS = "ring-2 ring-inset ring-primary bg-primary/10";
