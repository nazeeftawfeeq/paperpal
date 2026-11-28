/**
 * Scroll the PDF stage to an annotation, flash its bounding box, and mark it active in the
 * Annotations log. Used when clicking a card in the log and when stepping with `[` / `]`.
 */
import { useCallback } from "react";
import { useStage } from "@embedpdf/react/stage";
import { useAnnotation } from "@embedpdf/react/annotation";

import { boundsOf, type AnnotationRow } from "../../annotations/sync";
import { stageScrollBehavior } from "../../shell/a11y";
import { OVERLAY_QUERY } from "../../shell/layout";
import { useViewer } from "../../store";

const FLASH_PAD = 6;

export function useJumpToAnnotation() {
  const stage = useStage();
  const annotation = useAnnotation();
  const { setFlash, setPanelOpen, setActiveAnnotationId } = useViewer();

  return useCallback(
    (row: AnnotationRow, opts: { closeOnPhone?: boolean } = {}) => {
      if (row.page_index < 0 || row.page_index >= stage.getPageCount()) return;
      // Clear a stale selection on another annotation so its popover doesn't stay open elsewhere.
      const selected = annotation.selection.getSelected();
      if (selected.length && !selected.some((a) => a.nm === row.client_id)) {
        annotation.selection.clear();
      }
      setActiveAnnotationId(row.client_id);

      const bounds = boundsOf(row);
      if (bounds.width > 0 || bounds.height > 0) {
        const rect = {
          x: Math.max(0, bounds.x - FLASH_PAD),
          y: Math.max(0, bounds.y - FLASH_PAD),
          width: bounds.width + FLASH_PAD * 2,
          height: bounds.height + FLASH_PAD * 2,
        };
        stage.reveal(row.page_index, {
          rect,
          align: { x: "center", y: "center" },
          zoom: "keep",
          behavior: stageScrollBehavior(),
        });
        setFlash({ pageIndex: row.page_index, rect });
      } else {
        stage.goToPage(row.page_index, { arrivalAlign: { y: "start" } });
        setFlash({ pageIndex: row.page_index });
      }

      if (opts.closeOnPhone !== false && window.matchMedia(OVERLAY_QUERY).matches) {
        setPanelOpen(false);
      }
    },
    [stage, annotation, setFlash, setPanelOpen, setActiveAnnotationId],
  );
}
