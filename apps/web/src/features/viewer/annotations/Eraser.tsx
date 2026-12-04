/**
 * The eraser tool: press and drag across your own drawings and text markup. EmbedPDF has none,
 * so this registers a tool of our own with the interaction plugin. It enables none of the engine's
 * behaviours, so while it's on a drag never selects text or annotations, and one finger erases on
 * touch screens (two still scroll and zoom).
 *
 * Two modes + 4 sizes (ToolOptions; both remembered in localStorage):
 * - **whole**: every drawing or text markup the eraser circle touches is removed immediately;
 * - **part**: ink drawings erase instantaneously in real time through `<InkLayer />`'s live
 *   override channel as the pointer moves, then commit once on pointer-up (one `annotation.update`
 *   or `sync.remove` per modified drawing = 1 undo step and 1 API request, with 0-frame flicker
 *   and full pinch-zoom cancel protection). Text markup is removed whole as touched.
 *
 * Notes, areas, text boxes, the PDF's own annotations and other people's are left alone (the
 * document owner deletes those from their card).
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useAnnotation, useAnnotationEvent, type Annotation as EngineAnnotation } from "@embedpdf/react/annotation";
import { useInteraction, useInteractionEvent, type ToolPointerEvent } from "@embedpdf/react/interaction";
import { usePage } from "@embedpdf/react/runtime";
import { useStage } from "@embedpdf/react/stage";
import { toast } from "sonner";

import { useViewer } from "../store";
import {
  aabbOfStrokes,
  aabbOverlapsSegment,
  cutInk,
  ERASABLE_SUBTYPES,
  ERASER_TOOL,
  eraserHits,
  QUAD_SUBTYPES,
  type AABB,
  type Erasable,
  type Pt,
} from "./eraserGeometry";
import {
  beginEraseCommit,
  endEraseCommit,
  getEffectiveInkStrokes,
  inkKey,
  setErasePreview,
} from "./inkStore";
import { eraserRadiusPx } from "./palette";
import { createMouseDragGuard } from "./pointerGuard";
import { canAnnotate, kindOf } from "./sync";
import { useAnnotationRows } from "./useAnnotationSync";

type PageRef = EngineAnnotation["page"];
type InkAnnotation = Extract<EngineAnnotation, { subtype: "ink" }>;

/** Skip micro-jitter smaller than this (in PDF points) during drag moves. */
const MIN_ERASE_STEP_PT = 0.5;

interface PartSessionEntry {
  annotation: InkAnnotation;
  strokes: readonly (readonly Pt[])[];
  aabb: AABB | null;
  changed: boolean;
}

interface PendingCommit {
  token: number;
  entries: Map<string, PartSessionEntry>;
}

// Touch-only live cursor ring while a finger drags with the eraser (desktop uses the 0-lag SVG cursor).
type TouchRing = { pageObj: number; point: Pt; radiusPx: number } | null;
let touchRing: TouchRing = null;
const ringListeners = new Set<() => void>();
function setTouchRing(next: TouchRing) {
  if (touchRing === next) return;
  touchRing = next;
  ringListeners.forEach((l) => l());
}
const subscribeRing = (l: () => void) => {
  ringListeners.add(l);
  return () => ringListeners.delete(l);
};

export function Eraser() {
  const { role, eraserMode, eraserSize } = useViewer();
  const interaction = useInteraction();
  const annotation = useAnnotation();
  const sync = useAnnotationRows();
  const stage = useStage();

  // The tool is registered once; it reads what changes through this ref.
  const live = useRef({ role, annotation, sync, stage, eraserMode, eraserSize });
  live.current = { role, annotation, sync, stage, eraserMode, eraserSize };

  const dragGuardRef = useRef<ReturnType<typeof createMouseDragGuard> | null>(null);
  const cancelActiveRef = useRef<() => void>(() => {});
  const onCreatedMidDragRef = useRef<(pageObj: number) => void>(() => {});

  useEffect(() => {
    const dragGuard = createMouseDragGuard();
    dragGuardRef.current = dragGuard;

    let activePage: PageRef | null = null;
    let activeMode: "whole" | "part" = "whole";
    let activeRadiusPt = 7;
    let activeRadiusPx = 7;
    let isTouchDrag = false;
    let lastPt: Pt | null = null;
    const erased = new Set<string>();
    const partSession = new Map<string, PartSessionEntry>();
    let commitToken = 0;
    let pendingCommit: PendingCommit | null = null;

    // Page points: at 100% one point is 4/3 CSS pixels.
    const currentRadiusPx = () => eraserRadiusPx(live.current.eraserSize);
    const radiusPtFromPx = (px: number) => px / ((live.current.stage.getZoomLevel() || 1) * (4 / 3));
    const mine = (a: EngineAnnotation) => ERASABLE_SUBTYPES.has(a.subtype) && !!kindOf(a) && live.current.sync.canEdit(a);

    const resetDragState = () => {
      dragGuard.disarm();
      activePage = null;
      lastPt = null;
      isTouchDrag = false;
      erased.clear();
      partSession.clear();
      setTouchRing(null);
    };

    const abortAll = () => {
      commitToken += 1;
      pendingCommit = null;
      resetDragState();
      setErasePreview(null);
    };
    cancelActiveRef.current = abortAll;

    /** Remove whole what the stretch from → to touches (in part mode, only text markup). */
    const sweepWhole = (on: PageRef, from: Pt, to: Pt, rPt: number, quadsOnly: boolean) => {
      const { annotation: ann, sync: s } = live.current;
      for (const a of ann.list({ pages: [on] })) {
        if (quadsOnly && !QUAD_SUBTYPES.has(a.subtype)) continue;
        const key = inkKey(a);
        if (erased.has(key) || !mine(a)) continue;
        if (!eraserHits(a as unknown as Erasable, from, to, rPt)) continue;
        erased.add(key);
        s.remove(a).catch(() => toast.error("Couldn't erase that annotation."));
      }
    };

    /** Add any editable ink annotations on `on` not yet tracked in `partSession` (handles strokes
     *  whose WASM commit or initial create settled just after pointerdown). */
    const syncPartSession = (on: PageRef) => {
      for (const a of live.current.annotation.list({ pages: [on], subtype: "ink" })) {
        const ink = a as InkAnnotation;
        const key = inkKey(ink);
        if (partSession.has(key) || !mine(ink)) continue;
        const strokes = getEffectiveInkStrokes(ink);
        if (strokes.length === 0) continue;
        partSession.set(key, {
          annotation: ink,
          strokes,
          aabb: aabbOfStrokes(strokes, ink.strokeWidth ?? 1),
          changed: false,
        });
      }
    };

    /** Cut only the incremental segment `from → to` against overlapping ink annotations in the drag session. */
    const cutStep = (on: PageRef, from: Pt, to: Pt, rPt: number) => {
      syncPartSession(on);
      let dirty = false;
      for (const entry of partSession.values()) {
        if (!entry.aabb || entry.strokes.length === 0) continue;
        if (!aabbOverlapsSegment(entry.aabb, from, to, rPt)) continue;
        const next = cutInk(entry.strokes, entry.annotation.strokeWidth ?? 1, from, to, rPt);
        if (!next) continue;
        entry.strokes = next;
        entry.aabb = aabbOfStrokes(next, entry.annotation.strokeWidth ?? 1);
        entry.changed = true;
        dirty = true;
      }
      if (!dirty) return;
      const strokesByKey = new Map<string, readonly (readonly Pt[])[]>();
      for (const [key, entry] of partSession) {
        if (entry.changed) strokesByKey.set(key, entry.strokes);
      }
      setErasePreview({ pageObj: on.objectNumber, strokesByKey });
    };

    onCreatedMidDragRef.current = (pageObj: number) => {
      if (!activePage || !lastPt || activePage.objectNumber !== pageObj) return;
      if (activeMode === "part") {
        cutStep(activePage, lastPt, lastPt, activeRadiusPt);
      } else {
        sweepWhole(activePage, lastPt, lastPt, activeRadiusPt, false);
      }
    };

    const flushPendingCommit = (commit: PendingCommit) => {
      if (pendingCommit !== commit || commit.token !== commitToken) return;
      pendingCommit = null;

      const changed = new Map<string, readonly (readonly Pt[])[]>();
      const targets: { key: string; entry: PartSessionEntry }[] = [];
      for (const [key, entry] of commit.entries) {
        if (!entry.changed) continue;
        changed.set(key, entry.strokes);
        targets.push({ key, entry });
      }

      if (targets.length === 0) {
        setErasePreview(null);
        return;
      }

      const tokens = beginEraseCommit(changed);
      const { annotation: ann, sync: s } = live.current;
      for (const { key, entry } of targets) {
        const token = tokens.get(key);
        const done = entry.strokes.length
          ? ann.update(entry.annotation.ref, {
              inkList: entry.strokes.map((stroke) => stroke.map((p) => ({ x: p.x, y: p.y }))),
            })
          : s.remove(entry.annotation);
        Promise.resolve(done)
          .catch(() => toast.error("Couldn't erase that part."))
          .finally(() => {
            if (token !== undefined) endEraseCommit(key, token);
          });
      }
    };

    const unregister = interaction.registerTool(
      {
        id: ERASER_TOOL,
        cursor: "crosshair",
        touch: "draw",
        canUse: () => canAnnotate(live.current.role),
        onPointerDown: (e: ToolPointerEvent) => {
          if (!canAnnotate(live.current.role)) return false;
          // If a previous microtask commit hasn't flushed yet (rapid back-to-back tap), flush it first.
          if (pendingCommit) flushPendingCommit(pendingCommit);

          erased.clear();
          activePage = e.page;
          activeMode = live.current.eraserMode;
          activeRadiusPx = currentRadiusPx();
          activeRadiusPt = radiusPtFromPx(activeRadiusPx);
          isTouchDrag = e.pointerType === "touch";
          lastPt = e.point;
          if (e.pointerType === "mouse") dragGuard.arm();
          if (isTouchDrag) setTouchRing({ pageObj: e.page.objectNumber, point: e.point, radiusPx: activeRadiusPx });

          if (activeMode === "part") {
            partSession.clear();
            sweepWhole(e.page, e.point, e.point, activeRadiusPt, true);
            cutStep(e.page, e.point, e.point, activeRadiusPt);
          } else {
            sweepWhole(e.page, e.point, e.point, activeRadiusPt, false);
          }
          return true;
        },
        onPointerMove: (e: ToolPointerEvent) => {
          if (!activePage || !lastPt) return;
          if (Math.hypot(e.point.x - lastPt.x, e.point.y - lastPt.y) < MIN_ERASE_STEP_PT) return;
          const prev = lastPt;
          lastPt = e.point;
          if (isTouchDrag) setTouchRing({ pageObj: activePage.objectNumber, point: e.point, radiusPx: activeRadiusPx });

          if (activeMode === "part") {
            sweepWhole(activePage, prev, e.point, activeRadiusPt, true);
            cutStep(activePage, prev, e.point, activeRadiusPt);
          } else {
            sweepWhole(activePage, prev, e.point, activeRadiusPt, false);
          }
        },
        onPointerUp: (e: ToolPointerEvent) => {
          dragGuard.disarm();
          if (!activePage || !lastPt) {
            resetDragState();
            return;
          }
          const page = activePage;
          const mode = activeMode;
          const rPt = activeRadiusPt;
          const prev = lastPt;

          if (mode === "part") {
            sweepWhole(page, prev, e.point, rPt, true);
            cutStep(page, prev, e.point, rPt);
            const entries = new Map(partSession);
            const token = ++commitToken;
            const commit: PendingCommit = { token, entries };
            pendingCommit = commit;
            resetDragState();
            // Microtask commit lets EmbedPDF's synchronous `onGestureCancelled` (e.g. 2-finger pinch)
            // abort and restore the live preview before any engine mutation is dispatched.
            queueMicrotask(() => flushPendingCommit(commit));
          } else {
            sweepWhole(page, prev, e.point, rPt, false);
            resetDragState();
          }
        },
      },
      { replace: true },
    );

    return () => {
      onCreatedMidDragRef.current = () => {};
      abortAll();
      dragGuard.destroy();
      dragGuardRef.current = null;
      unregister();
    };
  }, [interaction]);

  // 2-finger touch pinch-zoom cancel: discard live part-erase preview before microtask commits.
  useInteractionEvent(
    (i) => i.onGestureCancelled,
    ({ toolId }) => {
      if (toolId === ERASER_TOOL) cancelActiveRef.current();
    },
  );

  // If a just-drawn ink finishes WASM creation while the eraser is already held down on that page,
  // pick it up right after AnnotationSync's own onCreated listener registers it in `creating`.
  useAnnotationEvent(
    (a) => a.onCreated,
    ({ annotation: a, origin }) => {
      if (origin.kind !== "local" || a.subtype !== "ink") return;
      const pageObj = a.page.objectNumber;
      queueMicrotask(() => onCreatedMidDragRef.current(pageObj));
    },
  );

  // Switching away from the eraser cleanly aborts any active drag preview.
  useInteractionEvent(
    (i) => i.onToolChanged,
    ({ toolId, previousToolId }) => {
      if (toolId !== previousToolId && previousToolId === ERASER_TOOL) {
        cancelActiveRef.current();
      }
    },
  );

  return null;
}

/**
 * Per-page live touch eraser indicator: renders a single dual-contrast ring at the active finger
 * position matching the selected eraser diameter. Renders `null` on desktop mouse/stylus (which
 * already uses the zero-lag hardware SVG cursor in `ToolSettings.tsx`).
 */
export function EraserRing() {
  const page = usePage();
  const ring = useSyncExternalStore(subscribeRing, () => touchRing);
  if (!ring || ring.pageObj !== page.ref.objectNumber) return null;
  const pt = page.transform.toPixels(ring.point);
  return (
    <svg aria-hidden data-testid="eraser-ring" className="pointer-events-none absolute inset-0 size-full overflow-hidden">
      <circle cx={pt.x} cy={pt.y} r={ring.radiusPx} fill="rgba(255,255,255,0.4)" stroke="#ffffff" strokeWidth={2.5} />
      <circle cx={pt.x} cy={pt.y} r={ring.radiusPx} fill="none" stroke="#1f2937" strokeWidth={1.25} />
    </svg>
  );
}
