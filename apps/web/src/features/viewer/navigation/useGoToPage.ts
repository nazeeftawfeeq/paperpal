import { useCallback } from "react";
import { useStage } from "@embedpdf/react/stage";
import { useViewer } from "../store";

/**
 * Jump to a 1-based page (a citation in the AI or chat panel) and flash it, so the
 * reader sees where they landed. On phones the panel closes to show the page.
 */
export function useGoToPage() {
  const stage = useStage();
  const { setFlash, setPanelOpen } = useViewer();
  return useCallback(
    (pageNumber: number) => {
      const pageIndex = pageNumber - 1;
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= stage.getPageCount()) return;
      stage.goToPage(pageIndex, { arrivalAlign: { y: "start" } });
      setFlash({ pageIndex });
      if (window.matchMedia("(max-width: 767.98px)").matches) setPanelOpen(false);
    },
    [stage, setFlash, setPanelOpen],
  );
}
