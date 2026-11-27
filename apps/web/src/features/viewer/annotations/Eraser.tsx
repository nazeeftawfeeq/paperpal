/**
 * The eraser tool: press and drag across your own drawings and highlights to remove them,
 * as Chrome's and Edge's erasers do. EmbedPDF has none, so this registers a tool of our own
 * with the interaction plugin. It enables none of the engine's behaviours, so while it's on
 * a drag never selects text or annotations, and one finger erases on touch screens (two
 * still scroll and zoom).
 *
 * Each annotation removed is one undo step. Notes, the PDF's own annotations and other
 * people's are left alone (the document owner deletes those from their card).
 */
import { useEffect, useRef } from "react";
import { useAnnotation, type Annotation as EngineAnnotation } from "@embedpdf/react/annotation";
import { svgCursor, useInteraction } from "@embedpdf/react/interaction";
import { useStageState } from "@embedpdf/react/stage";
import { toast } from "sonner";

import { useViewer } from "../store";
import { canAnnotate, kindOf } from "./sync";
import { useAnnotationRows } from "./useAnnotationSync";
import { ERASABLE_SUBTYPES, ERASER_TOOL, eraserHits, type Erasable, type Pt } from "./eraserGeometry";

/** How far from the pointer the eraser reaches, in screen pixels (the cursor's ring). */
const ERASER_RADIUS_PX = 7;

const CURSOR = svgCursor({
  svg:
    '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 18 18">' +
    '<circle cx="9" cy="9" r="7" fill="rgba(255,255,255,0.6)" stroke="#1f2937" stroke-width="1.5"/></svg>',
  hotspot: { x: 9, y: 9 },
  fallback: "crosshair",
});

export function Eraser() {
  const { role } = useViewer();
  const interaction = useInteraction();
  const annotation = useAnnotation();
  const sync = useAnnotationRows();
  const zoom = useStageState((s) => s.zoomLevel);

  // The tool is registered once; it reads what changes through this ref.
  const live = useRef({ role, annotation, sync, zoom });
  live.current = { role, annotation, sync, zoom };

  useEffect(() => {
    let last: { page: EngineAnnotation["page"]; point: Pt } | null = null;
    const erased = new Set<string>();

    const sweep = (page: EngineAnnotation["page"], from: Pt, to: Pt) => {
      const { annotation, sync, zoom } = live.current;
      // Page points: at 100% one point is 4/3 CSS pixels.
      const radius = ERASER_RADIUS_PX / ((zoom || 1) * (4 / 3));
      for (const a of annotation.list({ pages: [page] })) {
        const key = a.nm ?? JSON.stringify(a.ref);
        if (erased.has(key) || !ERASABLE_SUBTYPES.has(a.subtype) || !kindOf(a) || !sync.canEdit(a)) continue;
        if (!eraserHits(a as unknown as Erasable, from, to, radius)) continue;
        erased.add(key);
        sync.remove(a).catch(() => toast.error("Couldn't erase that annotation."));
      }
    };

    return interaction.registerTool(
      {
        id: ERASER_TOOL,
        cursor: CURSOR,
        touch: "draw",
        canUse: () => canAnnotate(live.current.role),
        onPointerDown: (e) => {
          if (!canAnnotate(live.current.role)) return false;
          erased.clear();
          last = { page: e.page, point: e.point };
          sweep(e.page, e.point, e.point);
          return true;
        },
        onPointerMove: (e) => {
          if (!last) return;
          sweep(last.page, last.point, e.point);
          last = { page: last.page, point: e.point };
        },
        onPointerUp: (e) => {
          if (last) sweep(last.page, last.point, e.point);
          last = null;
        },
      },
      { replace: true },
    );
  }, [interaction]);

  return null;
}
