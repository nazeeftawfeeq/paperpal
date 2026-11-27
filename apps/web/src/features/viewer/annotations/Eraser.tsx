/**
 * The eraser tool, as Chrome's, Edge's and Acrobat's: press and drag across your own drawings
 * and text markup. EmbedPDF has none, so this registers a tool of our own with the interaction
 * plugin. It enables none of the engine's behaviours, so while it's on a drag never selects text
 * or annotations, and one finger erases on touch screens (two still scroll and zoom).
 *
 * Two modes (the tool options row; remembered):
 * - **whole**: every drawing or text markup the path touches is removed as it is touched;
 * - **part**: the path cuts what it passes over out of drawings (a stroke it crosses becomes the
 *   pieces either side), applied when the pointer lifts so the gesture is one undo step per
 *   drawing; until then a trail shows where it went (`EraserTrail`). Text markup is still
 *   removed whole, as it is touched.
 *
 * Each annotation removed or cut is one undo step. Notes, areas, text boxes, the PDF's own
 * annotations and other people's are left alone (the document owner deletes those from their card).
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useAnnotation, type Annotation as EngineAnnotation } from "@embedpdf/react/annotation";
import { svgCursor, useInteraction } from "@embedpdf/react/interaction";
import { usePage } from "@embedpdf/react/runtime";
import { useStageState } from "@embedpdf/react/stage";
import { toast } from "sonner";

import { useViewer } from "../store";
import { canAnnotate, kindOf } from "./sync";
import { useAnnotationRows } from "./useAnnotationSync";
import { cutInk, ERASABLE_SUBTYPES, ERASER_TOOL, eraserHits, QUAD_SUBTYPES, type Erasable, type Pt } from "./eraserGeometry";

/** How far from the pointer the eraser reaches, in screen pixels (the cursor's ring). */
const ERASER_RADIUS_PX = 7;

const CURSOR = svgCursor({
  svg:
    '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18">' +
    '<circle cx="9" cy="9" r="7" fill="rgba(255,255,255,0.6)" stroke="#1f2937" stroke-width="1.5"/></svg>',
  hotspot: { x: 9, y: 9 },
  fallback: "crosshair",
});

type PageRef = EngineAnnotation["page"];

// The path of a partial erase in progress, for the trail layer: one page's points (page space).
type Trail = { page: number; points: Pt[] } | null;
let trail: Trail = null;
const listeners = new Set<() => void>();
function setTrail(next: Trail) {
  trail = next;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function Eraser() {
  const { role, eraserMode } = useViewer();
  const interaction = useInteraction();
  const annotation = useAnnotation();
  const sync = useAnnotationRows();
  const zoom = useStageState((s) => s.zoomLevel);

  // The tool is registered once; it reads what changes through this ref.
  const live = useRef({ role, annotation, sync, zoom, eraserMode });
  live.current = { role, annotation, sync, zoom, eraserMode };

  useEffect(() => {
    let page: PageRef | null = null;
    let path: Pt[] = [];
    const erased = new Set<string>();
    // Page points: at 100% one point is 4/3 CSS pixels.
    const radius = () => ERASER_RADIUS_PX / ((live.current.zoom || 1) * (4 / 3));
    const mine = (a: EngineAnnotation) => ERASABLE_SUBTYPES.has(a.subtype) && !!kindOf(a) && live.current.sync.canEdit(a);

    /** Remove whole what the stretch from → to touches (in part mode, only text markup). */
    const sweep = (on: PageRef, from: Pt, to: Pt) => {
      const { annotation, sync, eraserMode } = live.current;
      for (const a of annotation.list({ pages: [on] })) {
        const key = a.nm ?? JSON.stringify(a.ref);
        if (erased.has(key) || !mine(a) || (eraserMode === "part" && !QUAD_SUBTYPES.has(a.subtype))) continue;
        if (!eraserHits(a as unknown as Erasable, from, to, radius())) continue;
        erased.add(key);
        sync.remove(a).catch(() => toast.error("Couldn't erase that annotation."));
      }
    };

    /** Part mode, when the pointer lifts: cut the whole path out of each drawing it crossed. */
    const cut = (on: PageRef, points: Pt[]) => {
      const { annotation, sync } = live.current;
      const r = radius();
      for (const a of annotation.list({ pages: [on] })) {
        if (a.subtype !== "ink" || !mine(a)) continue;
        let strokes: Pt[][] = a.inkList.map((s) => [...s]);
        let changed = false;
        for (let i = 0; i < points.length; i++) {
          const next = cutInk(strokes, a.strokeWidth ?? 1, points[Math.max(0, i - 1)], points[i], r);
          if (next) {
            strokes = next;
            changed = true;
          }
          if (!strokes.length) break;
        }
        if (!changed) continue;
        const done = strokes.length ? annotation.update(a.ref, { inkList: strokes }) : sync.remove(a);
        Promise.resolve(done).catch(() => toast.error("Couldn't erase that part."));
      }
    };

    const pageIndexOf = (on: PageRef) => on.objectNumber;

    return interaction.registerTool(
      {
        id: ERASER_TOOL,
        cursor: CURSOR,
        touch: "draw",
        canUse: () => canAnnotate(live.current.role),
        onPointerDown: (e) => {
          if (!canAnnotate(live.current.role)) return false;
          erased.clear();
          page = e.page;
          path = [e.point];
          sweep(e.page, e.point, e.point);
          if (live.current.eraserMode === "part") setTrail({ page: pageIndexOf(e.page), points: path });
          return true;
        },
        onPointerMove: (e) => {
          if (!page) return;
          sweep(page, path[path.length - 1], e.point);
          path = [...path, e.point];
          if (live.current.eraserMode === "part") setTrail({ page: pageIndexOf(page), points: path });
        },
        onPointerUp: (e) => {
          if (!page) return;
          sweep(page, path[path.length - 1], e.point);
          path = [...path, e.point];
          if (live.current.eraserMode === "part") cut(page, path);
          setTrail(null);
          page = null;
          path = [];
        },
      },
      { replace: true },
    );
  }, [interaction]);

  return null;
}

/** Per page: where a partial erase has gone so far, as a soft band the eraser's width. */
export function EraserTrail() {
  const page = usePage();
  const current = useSyncExternalStore(subscribe, () => trail);
  if (!current || current.page !== page.ref.objectNumber || !current.points.length) return null;
  const pts = current.points.map((p) => page.transform.toPixels(p));
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ") + (pts.length === 1 ? " l0.01 0" : "");
  return (
    <svg aria-hidden data-testid="eraser-trail" className="tw:pointer-events-none tw:absolute tw:inset-0 tw:size-full tw:overflow-visible">
      <path d={d} fill="none" stroke="rgb(120 120 130 / 0.35)" strokeWidth={ERASER_RADIUS_PX * 2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
