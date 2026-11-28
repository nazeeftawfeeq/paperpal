/**
 * Zero-shift freehand ink authoring and rendering (`ink` pen and `ink-highlight` marker):
 *
 * EmbedPDF renders live ink as a raw polyline, then on pen-up switches to Acrobat/PDFium
 * Schneider cubic Bézier fitting (tolerance √2 pt), which visibly shifts strokes and rounds
 * sharp corners. Because EmbedPDF keeps the exact pointer samples in `annotation.inkList`, we:
 * 1. Override the `"ink"` and `"ink-highlight"` tools via `interaction.registerTool` (`InkTool`),
 *    keeping Pen's 800 ms multi-stroke grouping, Highlighter's immediate commit, 1-finger touch
 *    draw + 2-finger pinch-zoom cancel, ToolOptions defaults, and Undo/Redo;
 * 2. Suppress EmbedPDF's baked PDFium ink raster via `InkRenderer` (returning `null` at rest,
 *    and a live SVG preview only during active drag/resize of a selected ink annotation);
 * 3. Render both live/waiting drafts and committed ink annotations in `<InkLayer />` using the
 *    exact same `page.transform.toPixels` + local quadratic midpoint path (`inkPath.ts`), so
 *    literally 0 px move when the pen lifts, on commit, on zoom, or after reload.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  useAnnotation,
  useAnnotationEvent,
  useAnnotationState,
  type Annotation as EngineAnnotation,
  type AnnotationDraft,
  type AnnotationRendererProps,
} from "@embedpdf/react/annotation";
import { useInteraction, useInteractionEvent } from "@embedpdf/react/interaction";
import { usePage } from "@embedpdf/react/runtime";

import { useViewer } from "../store";
import { appendInkSample, finishInkStroke, inkStrokesToSvgPath, type InkPoint } from "./inkPath";
import { canAnnotate, INK_HIGHLIGHT_INTENT, newClientId } from "./sync";

type InkToolId = "ink" | "ink-highlight";
type PageRef = EngineAnnotation["page"];
type InkAnnotation = Extract<EngineAnnotation, { subtype: "ink" }>;

const PEN_GROUP_MS = 800;
const DEFAULT_STYLE: Record<InkToolId, { color: string; strokeWidth: number }> = {
  ink: { color: "#E03131", strokeWidth: 2 },
  "ink-highlight": { color: "#FFD54F", strokeWidth: 12 },
};

interface ActiveDraft {
  toolId: InkToolId;
  page: PageRef;
  color: string;
  strokeWidth: number;
  strokes: InkPoint[][];
  drawing: boolean;
}

interface CommittingDraft {
  nm: string;
  toolId: InkToolId;
  pageObj: number;
  color: string;
  strokeWidth: number;
  strokes: InkPoint[][];
}

interface InkStoreSnapshot {
  draft: ActiveDraft | null;
  committing: readonly CommittingDraft[];
  transforming: ReadonlySet<string>;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

let snapshot: InkStoreSnapshot = {
  draft: null,
  committing: [],
  transforming: EMPTY_SET,
};
const listeners = new Set<() => void>();

function emit(patch: Partial<InkStoreSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function inkKey(a: Pick<EngineAnnotation, "ref" | "nm">): string {
  if (a.nm) return a.nm;
  return a.ref.kind === "objectNumber"
    ? `${a.ref.page.objectNumber}:o${a.ref.objectNumber}`
    : `${a.ref.page.objectNumber}:b${a.ref.baseIndex}`;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function isMarkerAnnotation(a: InkAnnotation): boolean {
  return a.blendMode === "multiply" || (a as { intent?: string | null }).intent === INK_HIGHLIGHT_INTENT;
}

/** Mounted once per viewer inside `<DocumentGate>`: registers `"ink"` and `"ink-highlight"`. */
export function InkTool() {
  const { role } = useViewer();
  const interaction = useInteraction();
  const annotation = useAnnotation();
  const selected = useAnnotationState((s) => s.selected);

  const live = useRef({ role, annotation, selected });
  live.current = { role, annotation, selected };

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
    const current = snapshot.draft;
    if (!current || current.strokes.length === 0) {
      if (current) emit({ draft: null });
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

    emit({
      draft: null,
      committing: [...snapshot.committing, entry],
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
        emit({ committing: snapshot.committing.filter((c) => c.nm !== nm) });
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

  // Register custom `"ink"` and `"ink-highlight"` tools, keeping EmbedPDF's defaults & dot cursors.
  useEffect(() => {
    const makeTool = (toolId: InkToolId) => ({
      id: toolId,
      cursor: "crosshair" as const,
      touch: "draw" as const,
      canUse: () => canAnnotate(live.current.role),
      onPointerDown: (e: { page: PageRef; point: InkPoint }) => {
        if (!canAnnotate(live.current.role)) return false;
        const { color, strokeWidth } = readStyle(toolId);
        const existing = snapshot.draft;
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
          emit({
            draft: {
              ...existing,
              strokes: [...existing.strokes, [e.point]],
              drawing: true,
            },
          });
        } else {
          if (existing) commitRef.current();
          emit({
            draft: {
              toolId,
              page: e.page,
              color,
              strokeWidth,
              strokes: [[e.point]],
              drawing: true,
            },
          });
        }
        return true;
      },
      onPointerMove: (e: { point: InkPoint }) => {
        const current = snapshot.draft;
        if (!current || !current.drawing || current.toolId !== toolId) return;
        const lastIdx = current.strokes.length - 1;
        const prevStroke = current.strokes[lastIdx];
        const nextStroke = appendInkSample(prevStroke, e.point);
        if (nextStroke === prevStroke) return;
        const strokes = current.strokes.slice();
        strokes[lastIdx] = [...nextStroke];
        emit({ draft: { ...current, strokes } });
      },
      onPointerUp: (e: { point: InkPoint }) => {
        const current = snapshot.draft;
        if (!current || !current.drawing || current.toolId !== toolId) return;
        const lastIdx = current.strokes.length - 1;
        const strokes = current.strokes.slice();
        strokes[lastIdx] = finishInkStroke(strokes[lastIdx], e.point);
        emit({ draft: { ...current, strokes, drawing: false } });
        scheduleCommit(toolId);
      },
    });

    const unregisterInk = interaction.registerTool(makeTool("ink"), { replace: true });
    const unregisterMarker = interaction.registerTool(makeTool("ink-highlight"), { replace: true });

    return () => {
      if (snapshot.draft && !snapshot.draft.drawing) {
        commitRef.current();
      } else {
        clearSchedule();
        emit({ draft: null });
      }
      if (snapshot.transforming.size > 0) emit({ transforming: EMPTY_SET });
      unregisterInk();
      unregisterMarker();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interaction]);

  // Track active drag/resize gestures on selected ink annotations so InkRenderer animates them live.
  useInteractionEvent(
    (i) => i.onGestureStarted,
    ({ toolId }) => {
      if (toolId !== "pointer" && toolId !== "pan") return;
      const keys = live.current.selected.filter((a) => a.subtype === "ink").map(inkKey);
      if (keys.length > 0) emit({ transforming: new Set(keys) });
    },
  );

  useInteractionEvent(
    (i) => i.onGestureEnded,
    () => {
      if (snapshot.transforming.size > 0) emit({ transforming: EMPTY_SET });
    },
  );

  // Touch pinch-zoom cancel: discard the cancelled stroke before its microtask / 800 ms timer fires.
  useInteractionEvent(
    (i) => i.onGestureCancelled,
    ({ toolId }) => {
      if (snapshot.transforming.size > 0) emit({ transforming: EMPTY_SET });
      if (toolId !== "ink" && toolId !== "ink-highlight") return;
      const current = snapshot.draft;
      if (!current || current.toolId !== toolId) return;
      clearSchedule();
      const remaining = current.strokes.slice(0, -1);
      if (remaining.length === 0) {
        emit({ draft: null });
      } else {
        emit({ draft: { ...current, strokes: remaining, drawing: false } });
        scheduleCommit(toolId);
      }
    },
  );

  // Flush any waiting pen group immediately when switching away to another tool.
  useInteractionEvent(
    (i) => i.onToolChanged,
    ({ toolId, previousToolId }) => {
      if (toolId === previousToolId) return;
      if (snapshot.draft && !snapshot.draft.drawing) commitRef.current();
    },
  );

  // Pressing Undo while a waiting pen stroke hasn't committed yet removes that last uncommitted stroke.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const current = snapshot.draft;
      if (!current || current.drawing) return;
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      clearSchedule();
      const remaining = current.strokes.slice(0, -1);
      if (remaining.length === 0) {
        emit({ draft: null });
      } else {
        emit({ draft: { ...current, strokes: remaining, drawing: false } });
        scheduleCommit(current.toolId);
      }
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
 * paints both committed ink annotations and live/waiting drafts through the exact same
 * `page.transform.toPixels` + `inkStrokesToSvgPath` pipeline, guaranteeing 0 px shift.
 */
export function InkLayer() {
  const page = usePage();
  const annotation = useAnnotation();
  const status = useAnnotationState((s) => s.status);
  const store = useSyncExternalStore(subscribe, () => snapshot);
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

  const committedNms = new Set<string>();
  const multiplyItems: PaintItem[] = [];
  const normalItems: PaintItem[] = [];

  for (const a of committed) {
    if (a.nm) committedNms.add(a.nm);
    if (store.transforming.has(inkKey(a))) continue;
    const item: PaintItem = {
      key: inkKey(a),
      strokes: a.inkList,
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
  const pxPerPt = Math.hypot(unitX.x - origin.x, unitX.y - origin.y) || 1;

  const renderPaths = (items: PaintItem[]) =>
    items.map((item) => {
      const pixelStrokes = item.strokes.map((s) => s.map((p) => page.transform.toPixels(p)));
      const d = inkStrokesToSvgPath(pixelStrokes);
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
          className="pointer-events-none absolute inset-0 size-full overflow-visible"
          style={{ mixBlendMode: "multiply" }}
        >
          {renderPaths(multiplyItems)}
        </svg>
      )}
      {normalItems.length > 0 && (
        <svg
          aria-hidden
          data-testid="pp-ink-normal"
          className="pointer-events-none absolute inset-0 size-full overflow-visible"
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
  const store = useSyncExternalStore(subscribe, () => snapshot);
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
