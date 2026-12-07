import { useCallback } from "react";
import { useStage } from "@embedpdf/react/stage";
import { useSearch, type SearchHit } from "@embedpdf/react/search";

import { stageScrollBehavior } from "../../shell/a11y";
import { OVERLAY_QUERY } from "../../shell/layout";
import { useViewer } from "../../store";
import {
  boundsOfRects,
  cleanExcerptForSearch,
  mergeLineRects,
  passageBridgePatterns,
  passageQueries,
  passageSentences,
  type PassageRect,
  type Source,
} from "./citations";

type Rect = PassageRect;
type Search = ReturnType<typeof useSearch>;

interface PassageMatch {
  /** Exact per-visual-line highlight strips in PDF page space. */
  rects: Rect[];
  /** Union bounding rect used purely to scroll the stage to the passage. */
  revealRect: Rect;
}

/** How long a jump waits for the passage before going to the page and flashing it instead. */
const QUICK_MS = 300;
/** The jump under way; a click on another citation cancels it. */
let running: AbortController | null = null;

function hitToRects(hit: SearchHit): Rect[] {
  const raw: Rect[] = hit.segments.length
    ? hit.segments.map((s) => s.rect)
    : hit.bounds
      ? [hit.bounds]
      : [];
  return mergeLineRects(raw);
}

/** Max vertical span (pt) to frame as one reveal box; taller (e.g. 2-column wrap) focuses the opening lines. */
const MAX_REVEAL_SPAN_PT = 420;

function makeMatch(rawRects: Rect[]): PassageMatch | null {
  const firstRaw = rawRects.find((r) => r.width > 0.5 && r.height > 0.5);
  const merged = mergeLineRects(rawRects);
  const fullBounds = boundsOfRects(merged);
  if (!fullBounds || !merged.length) return null;

  let revealRect = fullBounds;
  if (fullBounds.height > MAX_REVEAL_SPAN_PT && firstRaw) {
    // Passage wraps across columns: focus the camera on the opening column cluster.
    const openingLines = merged.filter(
      (r) => r.y >= firstRaw.y - 12 && r.y <= firstRaw.y + 300 && Math.abs(r.x - firstRaw.x) < 220,
    );
    revealRect = boundsOfRects(openingLines) ?? firstRaw;
  }
  return { rects: merged, revealRect };
}

/** All hits on `pageIndex` that carry drawable geometry. */
async function findPageHits(
  search: Search,
  query: Parameters<Search["findAll"]>[0],
  pageIndex: number,
  signal: AbortSignal,
): Promise<SearchHit[]> {
  const hits = await search.findAll(query, { snippets: false, signal });
  return hits.filter((h) => h.pageIndex === pageIndex && (h.segments.length > 0 || Boolean(h.bounds)));
}

/**
 * Locate a source's passage on its page and return exact per-visual-line highlight strips:
 * 1. Direct full-excerpt literal match (`ignoreWhitespace: true`) -> 1 call, exact lines.
 * 2. Start→end regex bridge (`regex: true`) -> spans de-hyphenated words, symbols, and 2-column wraps.
 * 3. Sentence-by-sentence literal fallback -> highlights all intact sentences even if one has OCR noise.
 * 4. Sliding 6-word anchor fallback -> lands cleanly on the right lines in noisy scans.
 * Returns null when the text layer doesn't contain the passage (un-OCR'd scan).
 */
async function findPassage(search: Search, source: Source, signal: AbortSignal): Promise<PassageMatch | null> {
  if (source.page == null) return null;
  const pageIndex = source.page - 1;
  const cleaned = cleanExcerptForSearch(source.text);
  if (!cleaned) return null;

  // 1. Direct full-excerpt match (fastest path when PDFium text matches cleaned excerpt).
  if (cleaned.length >= 4) {
    const directHits = await findPageHits(search, { text: cleaned, ignoreWhitespace: true }, pageIndex, signal);
    if (directHits.length) {
      const match = makeMatch(hitToRects(directHits[0]));
      if (match) return match;
    }
  }

  // 2. Start→end regex bridge (handles line-end hyphens, footnotes, math, and two-column wraps).
  for (const pattern of passageBridgePatterns(source.text)) {
    const bridgeHits = await findPageHits(search, { text: pattern, regex: true }, pageIndex, signal).catch(() => []);
    if (!bridgeHits.length) continue;
    // Prefer the hit whose character span is closest to the excerpt length (avoids stray long spans).
    const best = [...bridgeHits].sort(
      (a, b) => Math.abs(a.count - cleaned.length) - Math.abs(b.count - cleaned.length),
    )[0];
    const match = makeMatch(hitToRects(best));
    if (match) return match;
  }

  // 3. Sentence-by-sentence fallback: collect per-line segments of every intact sentence.
  const sentences = passageSentences(source.text).slice(0, 6);
  if (sentences.length > 1) {
    const collected: Rect[] = [];
    for (const sentence of sentences) {
      const hits = await findPageHits(search, { text: sentence, ignoreWhitespace: true }, pageIndex, signal);
      if (hits.length) collected.push(...hitToRects(hits[0]));
    }
    const match = makeMatch(collected);
    if (match) return match;
  }

  // 4. Sliding 6-word anchor fallback (still uses per-line hit segments).
  for (const query of passageQueries(source.text)) {
    const hits = await findPageHits(search, { text: query, ignoreWhitespace: true }, pageIndex, signal);
    if (hits.length) {
      const match = makeMatch(hitToRects(hits[0]));
      if (match) return match;
    }
  }

  return null;
}

/**
 * Show the passage a citation points at: find its per-line text segments on the page with
 * the engine's search (no AI call), scroll it into view, and apply a soft highlighter wash.
 * If it can't be found quickly the view goes to the page first; if it can't be found at all
 * the page flashes instead. On phones the panel closes.
 */
export function useShowSource() {
  const stage = useStage();
  const search = useSearch();
  const { setFlash, setPanelOpen } = useViewer();

  return useCallback(
    async (source: Source) => {
      if (source.page == null) return;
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
      const showPassage = (match: PassageMatch) => {
        const r = match.revealRect;
        // A little breathing room when framing the passage in the viewport.
        const padded = { x: r.x - 6, y: r.y - 6, width: r.width + 12, height: r.height + 12 };
        stage.reveal(pageIndex, { rect: padded, align: { x: "center", y: "center" }, zoom: "keep", behavior: stageScrollBehavior() });
        setFlash({ pageIndex, rects: match.rects, rect: padded });
      };

      const found = findPassage(search, source, controller.signal).catch(() => null);
      const quick = await Promise.race([found, new Promise<undefined>((r) => window.setTimeout(r, QUICK_MS))]);
      if (controller.signal.aborted) return;
      if (quick) return showPassage(quick);
      if (quick === null) return goToPage();
      goToPage();
      const match = await found;
      if (match && !controller.signal.aborted) showPassage(match);
    },
    [stage, search, setFlash, setPanelOpen],
  );
}
