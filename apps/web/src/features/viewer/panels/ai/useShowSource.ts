import { useCallback } from "react";
import { useStage } from "@embedpdf/react/stage";
import { useSearch } from "@embedpdf/react/search";

import { stageScrollBehavior } from "../../shell/a11y";
import { OVERLAY_QUERY } from "../../shell/layout";
import { useViewer } from "../../store";
import { passageEnd, passageQueries, type Source } from "./citations";

type Rect = { x: number; y: number; width: number; height: number };
type Search = ReturnType<typeof useSearch>;

/** How long a jump waits for the passage before going to the page and flashing it instead. */
const QUICK_MS = 300;
/** The jump under way; a click on another citation cancels it. */
let running: AbortController | null = null;

/** Where `text` is on the page at `pageIndex`, through the engine's search (no session state). */
async function find(search: Search, text: string, pageIndex: number, signal: AbortSignal): Promise<Rect | null> {
  const hits = await search.findAll({ text, ignoreWhitespace: true }, { snippets: false, signal });
  return hits.find((h) => h.pageIndex === pageIndex && h.bounds)?.bounds ?? null;
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/**
 * Where a source's excerpt is on its page: its opening words (or a run further in), widened to
 * its closing words when they are below them in the same column. Null when the text layer
 * doesn't have it (a scan without OCR, or words spelled differently).
 */
async function findPassage(search: Search, source: Source, signal: AbortSignal): Promise<Rect | null> {
  const pageIndex = source.page - 1;
  for (const query of passageQueries(source.text)) {
    const start = await find(search, query, pageIndex, signal);
    if (!start) continue;
    const endQuery = passageEnd(source.text);
    const end = endQuery ? await find(search, endQuery, pageIndex, signal) : null;
    const sameColumn = end && end.y >= start.y && end.x < start.x + start.width && start.x < end.x + end.width;
    return sameColumn ? union(start, end) : start;
  }
  return null;
}

/**
 * Show the passage a citation points at: find it on its page with the engine's search (no AI
 * call), scroll it to the middle of the view and flash it. If it can't be found quickly the view
 * goes to the page first; if it can't be found at all the page flashes. On phones the panel closes.
 */
export function useShowSource() {
  const stage = useStage();
  const search = useSearch();
  const { setFlash, setPanelOpen } = useViewer();

  return useCallback(
    async (source: Source) => {
      const pageIndex = source.page - 1;
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= stage.getPageCount()) return;
      if (window.matchMedia(OVERLAY_QUERY).matches) setPanelOpen(false);
      running?.abort();
      const controller = new AbortController();
      running = controller;

      const goToPage = () => {
        stage.goToPage(pageIndex, { arrivalAlign: { y: "start" } });
        setFlash({ pageIndex });
      };
      const showRect = (rect: Rect) => {
        // A little room around the words.
        const padded = { x: rect.x - 4, y: rect.y - 3, width: rect.width + 8, height: rect.height + 6 };
        stage.reveal(pageIndex, { rect: padded, align: { x: "center", y: "center" }, zoom: "keep", behavior: stageScrollBehavior() });
        setFlash({ pageIndex, rect: padded });
      };

      const found = findPassage(search, source, controller.signal).catch(() => null);
      const quick = await Promise.race([found, new Promise<undefined>((r) => window.setTimeout(r, QUICK_MS))]);
      if (controller.signal.aborted) return;
      if (quick) return showRect(quick);
      if (quick === null) return goToPage();
      goToPage();
      const rect = await found;
      if (rect && !controller.signal.aborted) showRect(rect);
    },
    [stage, search, setFlash, setPanelOpen],
  );
}
