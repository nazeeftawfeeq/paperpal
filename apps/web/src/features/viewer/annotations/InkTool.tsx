/**
 * Zero-shift, page-bounded freehand ink authoring and rendering (`ink` pen and `ink-highlight` marker):
 *
 * EmbedPDF renders live ink as a raw polyline, then on pen-up switches to Acrobat/PDFium
 * Schneider cubic Bézier fitting (tolerance √2 pt), which visibly shifts strokes and rounds
 * sharp corners. Because EmbedPDF keeps the exact pointer samples in `annotation.inkList`, we:
 * 1. Override the `"ink"` and `"ink-highlight"` tools via `interaction.registerTool` (`InkTool`),
 *    clipping segments to `[0, page.width] × [0, page.height]` via Liang–Barsky so dragging past
 *    a page edge ends cleanly on the margin and re-entering continues as a sub-stroke of the same
 *    annotation (keeping Pen's 800 ms grouping, Highlighter's immediate commit, 1-finger touch
 *    draw + 2-finger pinch-zoom cancel, ToolOptions defaults, and Undo/Redo);
 * 2. Suppress EmbedPDF's baked PDFium ink raster via `InkRenderer` (returning `null` at rest,
 *    and a live SVG preview only during active drag/resize of a selected ink annotation);
 * 3. Render drafts, live part-eraser previews, and committed ink annotations in `<InkLayer />`
 *    using the exact same `page.transform.toPixels` + local quadratic midpoint path (`inkPath.ts`)
 *    with `overflow-hidden`, so literally 0 px move on pen-up, zoom, or reload and caps clip flush
 *    to the white paper edge.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  useAnnotation,
  useAnnotationEvent,
  useAnnotationState,
  type AnnotationDraft,
  type AnnotationRendererProps,
} from "@embedpdf/react/annotation";
import { useInteraction, useInteractionEvent, type ToolPointerEvent } from "@embedpdf/react/interaction";
import { usePage, usePageList } from "@embedpdf/react/runtime";

import { useViewer } from "../store";
import {
  appendInkSample,
  clampPointToPage,
  clipSegmentToPage,
  finishInkStroke,
  inkStrokesToSvgPath,
  isInsidePage,
  type InkPoint,
  type PageBounds,
} from "./inkPath";
import {
  emitInkStore,
  EMPTY_INK_SET,
  getInkSnapshot,
  inkKey,
  subscribeInkStore,
  type ActiveDraft,
  type CommittingDraft,
  type InkAnnotation,
  type InkToolId,
} from "./inkStore";
import { createMouseDragGuard } from "./pointerGuard";
import { canAnnotate, INK_HIGHLIGHT_INTENT, newClientId } from "./sync";

const PEN_GROUP_MS = 800;
const DEFAULT_STYLE: Record<InkToolId, { color: string; strokeWidth: number }> = {
  ink: { color: "#E03131", strokeWidth: 2 },
  "ink-highlight": { color: "#FFD54F", strokeWidth: 12 },
};

// Per-strokes-array SVG path cache so untouched ink annotations skip `toPixels` + string formatting at 60 fps.
const pathCache = new WeakMap<readonly (readonly InkPoint[])[], { transformKey: string; d: string }>();

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function isMarkerAnnotation(a: InkAnnotation): boolean {
  return a.blendMode === "multiply" || (a as { intent?: string | null }).intent === INK_HIGHLIGHT_INTENT;
}

function pointsSame(a: InkPoint, b: InkPoint): boolean {
  return Math.hypot(b.x - a.x, b.y - a.y) < 0.05;
}

/** Mounted once per viewer inside `<DocumentGate>`: registers `"ink"` and `"ink-highlight"`. */
export function InkTool() {
  const { role } = useViewer();
  const interaction = useInteraction();
  const annotation = useAnnotation();
  const pages = usePageList();
  const selected = useAnnotationState((s) => s.selected);

  const pageBoundsByObj = useMemo(() => {
    const map = new Map<number, PageBounds>();
    for (const p of pages) map.set(p.ref.objectNumber, p.size);
    return map;
  }, [pages]);

  const live = useRef({ role, annotation, selected, pageBoundsByObj });
  live.current = { role, annotation, selected, pageBoundsByObj };

  const timerRef = useRef<number | null>(null);
  const microtaskTokenRef = useRef(0);

  const clearSchedule = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    microtaskTokenRef.current += 1;
  };

  const commitDraft = () => {
    clearSchedule();
    const current = getInkSnapshot().draft;
    if (!current || current.strokes.length === 0) {
      if (current) emitInkStore({ draft: null });
      return;
    }

    const nm = newClientId();
    const isMarker = current.toolId === "ink-highlight";
    const entry: CommittingDraft = {
      nm,
      toolId: current.toolId,
      pageObj: current.page.objectNumber,
      color: current.color,
      strokeWidth: current.strokeWidth,
      strokes: current.strokes,
    };

    emitInkStore({
      draft: null,
      committing: [...getInkSnapshot().committing, entry],
    });

    const payload: AnnotationDraft = {
      subtype: "ink",
      nm,
      inkList: current.strokes.map((stroke) => stroke.map((p) => ({ x: p.x, y: p.y }))),
      color: current.color,
      strokeWidth: current.strokeWidth,
      blendMode: isMarker ? "multiply" : "normal",
      ...(isMarker ? { intent: INK_HIGHLIGHT_INTENT } : {}),
    };

    void live.current.annotation
      .create(current.page, payload, undefined, { tool: current.toolId, select: false })
      .catch(() => undefined)
      .finally(() => {
        emitInkStore({ committing: getInkSnapshot().committing.filter((c) => c.nm !== nm) });
      });
  };

  const commitRef = useRef(commitDraft);
  commitRef.current = commitDraft;

  const scheduleCommit = (toolId: InkToolId) => {
    clearSchedule();
    if (toolId === "ink-highlight") {
      // Microtask commit lets synchronous `onGestureCancelled` abort a cancelled touch gesture first.
      const token = microtaskTokenRef.current;
      queueMicrotask(() => {
        if (microtaskTokenRef.current === token) commitRef.current();
      });
    } else {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        commitRef.current();
      }, PEN_GROUP_MS);
    }
  };

  const readStyle = (toolId: InkToolId) => {
    const raw = live.current.annotation.tools.getDefaults(toolId) as { color?: string; strokeWidth?: number } | undefined;
    const fallback = DEFAULT_STYLE[toolId];
    return {
      color: raw?.color ?? fallback.color,
      strokeWidth: raw?.strokeWidth ?? fallback.strokeWidth,
    };
  };

  const dragGuardRef = useRef<ReturnType<typeof createMouseDragGuard> | null>(null);
  const dragStateRef = useRef<{ lastRaw: InkPoint | null; inside: boolean }>({ lastRaw: null, inside: false });

  // Register custom `"ink"` and `"ink-highlight"` tools, keeping EmbedPDF's defaults & dot cursors.
  useEffect(() => {
    const dragGuard = createMouseDragGuard();
    dragGuardRef.current = dragGuard;

    const advancePoint = (current: ActiveDraft, raw: InkPoint, isEnd: boolean): InkPoint[][] | null => {
      const bounds = live.current.pageBoundsByObj.get(current.page.objectNumber);
      const drag = dragStateRef.current;

      if (!bounds) {
        drag.lastRaw = raw;
        const lastIdx = current.strokes.length - 1;
        const prevStroke = current.strokes[lastIdx];
        const nextStroke = isEnd ? finishInkStroke(prevStroke, raw) : appendInkSample(prevStroke, raw);
        if (!isEnd && nextStroke === prevStroke) return null;
        const strokes = current.strokes.slice();
        strokes[lastIdx] = [...nextStroke];
        return strokes;
      }

      // Fast path: stayed inside the page (99.9% of moves).
      if (drag.inside && isInsidePage(raw, bounds)) {
        drag.lastRaw = raw;
        const lastIdx = current.strokes.length - 1;
        const prevStroke = current.strokes[lastIdx];
        const nextStroke = isEnd ? finishInkStroke(prevStroke, raw) : appendInkSample(prevStroke, raw);
        if (!isEnd && nextStroke === prevStroke) return null;
        const strokes = current.strokes.slice();
        strokes[lastIdx] = [...nextStroke];
        return strokes;
      }

      const prev = drag.lastRaw ?? current.strokes[current.strokes.length - 1]?.slice(-1)[0] ?? raw;
      drag.lastRaw = raw;

      const clipped = clipSegmentToPage(prev, raw, bounds);
      if (!clipped) {
        drag.inside = false;
        return null;
      }

      const strokes = current.strokes.slice();
      if (drag.inside) {
        // Exited the page: end the active sub-stroke cleanly on the exact paper edge.
        const lastIdx = strokes.length - 1;
        strokes[lastIdx] = finishInkStroke(strokes[lastIdx], clipped.end);
        drag.inside = !clipped.clippedEnd;
        return strokes;
      }

      // Re-entered from outside (or swiped straight across a corner): add a new sub-stroke inside the same draft.
      const subStroke = pointsSame(clipped.start, clipped.end) ? [clipped.start] : [clipped.start, clipped.end];
      strokes.push(subStroke);
      drag.inside = !clipped.clippedEnd;
      return strokes;
    };

    const makeTool = (toolId: InkToolId) => ({
      id: toolId,
      cursor: "crosshair" as const,
      touch: "draw" as const,
      canUse: () => canAnnotate(live.current.role),
      onPointerDown: (e: ToolPointerEvent) => {
        if (!canAnnotate(live.current.role)) return false;
        const { color, strokeWidth } = readStyle(toolId);
        const bounds = live.current.pageBoundsByObj.get(e.page.objectNumber);
        const start = bounds ? clampPointToPage(e.point, bounds) : e.point;
        dragStateRef.current = { lastRaw: start, inside: true };
        if (e.pointerType === "mouse") dragGuard.arm();

        const existing = getInkSnapshot().draft;
        const canGroup =
          toolId === "ink" &&
          existing !== null &&
          !existing.drawing &&
          existing.toolId === "ink" &&
          existing.page.objectNumber === e.page.objectNumber &&
          existing.color === color &&
          existing.strokeWidth === strokeWidth;

        if (canGroup) {
          clearSchedule();
          emitInkStore({
            draft: {
              ...existing,
              strokes: [...existing.strokes, [start]],
              gestureStarts: [...existing.gestureStarts, existing.strokes.length],
              drawing: true,
            },
          });
        } else {
          if (existing) commitRef.current();
          emitInkStore({
            draft: {
              toolId,
              page: e.page,
              color,
              strokeWidth,
              strokes: [[start]],
              gestureStarts: [0],
              drawing: true,
            },
          });
        }
        return true;
      },
      onPointerMove: (e: ToolPointerEvent) => {
        const current = getInkSnapshot().draft;
        if (!current || !current.drawing || current.toolId !== toolId) return;
        const strokes = advancePoint(current, e.point, false);
        if (!strokes) return;
        emitInkStore({ draft: { ...current, strokes } });
      },
      onPointerUp: (e: ToolPointerEvent) => {
        dragGuard.disarm();
        const current = getInkSnapshot().draft;
        if (!current || !current.drawing || current.toolId !== toolId) {
          dragStateRef.current = { lastRaw: null, inside: false };
          return;
        }
        const strokes = advancePoint(current, e.point, true) ?? current.strokes;
        dragStateRef.current = { lastRaw: null, inside: false };
        emitInkStore({ draft: { ...current, strokes, drawing: false } });
        scheduleCommit(toolId);
      },
    });

    const unregisterInk = interaction.registerTool(makeTool("ink"), { replace: true });
    const unregisterMarker = interaction.registerTool(makeTool("ink-highlight"), { replace: true });

    return () => {
      dragGuard.destroy();
      dragGuardRef.current = null;
      dragStateRef.current = { lastRaw: null, inside: false };
      const snap = getInkSnapshot();
      if (snap.draft && !snap.draft.drawing) {
        commitRef.current();
      } else {
        clearSchedule();
        emitInkStore({ draft: null });
      }
      if (snap.transforming.size > 0) emitInkStore({ transforming: EMPTY_INK_SET });
      unregisterInk();
      unregisterMarker();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interaction]);

  const dropLastGestureFromDraft = (current: ActiveDraft) => {
    clearSchedule();
    const starts = current.gestureStarts;
    const cutAt = starts.length > 0 ? starts[starts.length - 1] : Math.max(0, current.strokes.length - 1);
    const remaining = current.strokes.slice(0, cutAt);
    const nextStarts = starts.slice(0, -1);
    if (remaining.length === 0) {
      emitInkStore({ draft: null });
    } else {
      emitInkStore({ draft: { ...current, strokes: remaining, gestureStarts: nextStarts, drawing: false } });
      scheduleCommit(current.toolId);
    }
  };

  // Track active drag/resize gestures on selected ink annotations so InkRenderer animates them live.
  useInteractionEvent(
    (i) => i.onGestureStarted,
    ({ toolId }) => {
      if (toolId !== "pointer" && toolId !== "pan") return;
      const keys = live.current.selected.filter((a) => a.subtype === "ink").map(inkKey);
      if (keys.length > 0) emitInkStore({ transforming: new Set(keys) });
    },
  );

  useInteractionEvent(
    (i) => i.onGestureEnded,
    () => {
      if (getInkSnapshot().transforming.size > 0) emitInkStore({ transforming: EMPTY_INK_SET });
    },
  );

  // Touch pinch-zoom cancel: discard the cancelled drag (including any re-entry sub-strokes).
  useInteractionEvent(
    (i) => i.onGestureCancelled,
    ({ toolId }) => {
      dragGuardRef.current?.disarm();
      dragStateRef.current = { lastRaw: null, inside: false };
      const snap = getInkSnapshot();
      if (snap.transforming.size > 0) emitInkStore({ transforming: EMPTY_INK_SET });
      if (toolId !== "ink" && toolId !== "ink-highlight") return;
      const current = snap.draft;
      if (!current || current.toolId !== toolId) return;
      dropLastGestureFromDraft(current);
    },
  );

  // Flush any waiting pen group immediately when switching away to another tool.
  useInteractionEvent(
    (i) => i.onToolChanged,
    ({ toolId, previousToolId }) => {
      if (toolId === previousToolId) return;
      dragGuardRef.current?.disarm();
      dragStateRef.current = { lastRaw: null, inside: false };
      const draft = getInkSnapshot().draft;
      if (draft && !draft.drawing) commitRef.current();
    },
  );

  // Pressing Undo while a waiting pen stroke hasn't committed yet removes that last uncommitted drag.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const current = getInkSnapshot().draft;
      if (!current || current.drawing) return;
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      dropLastGestureFromDraft(current);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}

interface PaintItem {
  key: string;
  strokes: readonly (readonly InkPoint[])[];
  color: string;
  strokeWidth: number;
  opacity: number;
  multiply: boolean;
}

/**
 * Per-page vector ink layer mounted inside `<Stage>` (just below `<AnnotationLayer>`):
 * paints committed ink annotations, live part-eraser overrides, and live/waiting drafts through
 * the exact same `page.transform.toPixels` + `inkStrokesToSvgPath` pipeline, clipped flush to
 * the page box (`overflow-hidden`).
 */
export function InkLayer() {
  const page = usePage();
  const annotation = useAnnotation();
  const status = useAnnotationState((s) => s.status);
  const store = useSyncExternalStore(subscribeInkStore, getInkSnapshot);
  const [, setRev] = useState(0);
  const bump = () => setRev((n) => n + 1);

  useAnnotationEvent((a) => a.onCreated, bump);
  useAnnotationEvent((a) => a.onUpdated, bump);
  useAnnotationEvent((a) => a.onDeleted, bump);
  useAnnotationEvent((a) => a.onResynced, bump);
  useAnnotationEvent((a) => a.onWriteFailed, bump);

  const pageObj = page.ref.objectNumber;
  const committed =
    status === "ready"
      ? (annotation.list({ pages: [page.ref], subtype: "ink" }) as readonly InkAnnotation[])
      : [];

  const activeEraseMap = store.erasePreview?.pageObj === pageObj ? store.erasePreview.strokesByKey : null;
  const committedNms = new Set<string>();
  const multiplyItems: PaintItem[] = [];
  const normalItems: PaintItem[] = [];

  for (const a of committed) {
    if (a.nm) committedNms.add(a.nm);
    const key = inkKey(a);
    if (store.transforming.has(key)) continue;
    const strokes = activeEraseMap?.get(key) ?? store.committingErases.get(key)?.strokes ?? a.inkList;
    if (strokes.length === 0) continue;
    const item: PaintItem = {
      key,
      strokes,
      color: a.color ?? "#E03131",
      strokeWidth: a.strokeWidth || 1,
      opacity: a.opacity ?? 1,
      multiply: isMarkerAnnotation(a),
    };
    (item.multiply ? multiplyItems : normalItems).push(item);
  }

  for (const c of store.committing) {
    if (c.pageObj !== pageObj || committedNms.has(c.nm)) continue;
    const item: PaintItem = {
      key: `committing:${c.nm}`,
      strokes: c.strokes,
      color: c.color,
      strokeWidth: c.strokeWidth,
      opacity: 1,
      multiply: c.toolId === "ink-highlight",
    };
    (item.multiply ? multiplyItems : normalItems).push(item);
  }

  if (store.draft && store.draft.page.objectNumber === pageObj && store.draft.strokes.length > 0) {
    const d = store.draft;
    const item: PaintItem = {
      key: "draft",
      strokes: d.strokes,
      color: d.color,
      strokeWidth: d.strokeWidth,
      opacity: 1,
      multiply: d.toolId === "ink-highlight",
    };
    (item.multiply ? multiplyItems : normalItems).push(item);
  }

  if (multiplyItems.length === 0 && normalItems.length === 0) return null;

  const origin = page.transform.toPixels({ x: 0, y: 0 });
  const unitX = page.transform.toPixels({ x: 1, y: 0 });
  const unitY = page.transform.toPixels({ x: 0, y: 1 });
  const pxPerPt = Math.hypot(unitX.x - origin.x, unitX.y - origin.y) || 1;
  const transformKey = `${origin.x.toFixed(2)},${origin.y.toFixed(2)},${unitX.x.toFixed(4)},${unitX.y.toFixed(4)},${unitY.x.toFixed(4)},${unitY.y.toFixed(4)}`;

  const pathFor = (strokes: readonly (readonly InkPoint[])[]): string => {
    const cached = pathCache.get(strokes);
    if (cached && cached.transformKey === transformKey) return cached.d;
    const pixelStrokes = strokes.map((s) => s.map((p) => page.transform.toPixels(p)));
    const d = inkStrokesToSvgPath(pixelStrokes);
    pathCache.set(strokes, { transformKey, d });
    return d;
  };

  const renderPaths = (items: PaintItem[]) =>
    items.map((item) => {
      const d = pathFor(item.strokes);
      if (!d) return null;
      return (
        <path
          key={item.key}
          d={d}
          fill="none"
          stroke={item.color}
          strokeWidth={Math.max(0.5, item.strokeWidth * pxPerPt)}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeOpacity={item.opacity}
        />
      );
    });

  return (
    <>
      {multiplyItems.length > 0 && (
        <svg
          aria-hidden
          data-testid="pp-ink-multiply"
          className="pointer-events-none absolute inset-0 size-full overflow-hidden"
          style={{ mixBlendMode: "multiply" }}
        >
          {renderPaths(multiplyItems)}
        </svg>
      )}
      {normalItems.length > 0 && (
        <svg
          aria-hidden
          data-testid="pp-ink-normal"
          className="pointer-events-none absolute inset-0 size-full overflow-hidden"
        >
          {renderPaths(normalItems)}
        </svg>
      )}
    </>
  );
}

/**
 * Custom `<AnnotationLayer>` renderer for `subtype === "ink"`:
 * - returns `null` at rest so EmbedPDF never draws its Schneider-fitted PDFium raster over `<InkLayer />`;
 * - renders the vector path inside EmbedPDF's `AnnotationFrame` while a selected ink annotation is
 *   actively being dragged or resized, so moves and resizes animate smoothly at 60 fps.
 */
export function InkRenderer({ annotation }: AnnotationRendererProps) {
  const store = useSyncExternalStore(subscribeInkStore, getInkSnapshot);
  if (annotation.subtype !== "ink") return null;
  if (!store.transforming.has(inkKey(annotation))) return null;

  const { rect, inkList, color, strokeWidth, opacity } = annotation;
  const d = inkStrokesToSvgPath(inkList);
  if (!d) return null;

  return (
    <svg
      aria-hidden
      viewBox={`${rect.x} ${rect.y} ${Math.max(rect.width, 0.01)} ${Math.max(rect.height, 0.01)}`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 size-full overflow-visible"
    >
      <path
        d={d}
        fill="none"
        stroke={color ?? "#E03131"}
        strokeWidth={strokeWidth || 1}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity={opacity ?? 1}
      />
    </svg>
  );
}
