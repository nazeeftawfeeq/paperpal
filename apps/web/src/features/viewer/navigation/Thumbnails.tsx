/**
 * Page thumbnails: a second view of the document (engine.ts `ThumbsToken`) that mounts only the
 * thumbnails on screen. It follows the page you're reading, turns with the main view, and a
 * click goes to the page. Pages with search hits show how many.
 */
import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { Stage, useStage, useStageState } from "@embedpdf/react/stage";
import { RenderLayer } from "@embedpdf/react/render";
import { useSearchHits } from "@embedpdf/react/search";
import { usePageList, type PageContextValue } from "@embedpdf/react/runtime";

import { cn } from "../../../lib/utils";
import { ThumbsToken } from "../engine/engine";
import { PageSkeleton, PageTint } from "./PageLayers";

function ThumbChrome({ page, current, onPick }: { page: PageContextValue; current: boolean; onPick: (pageIndex: number) => void }) {
  const hits = useSearchHits(page.pageIndex).length;
  const label = page.pageIndex + 1;
  return (
    <>
      <button
        type="button"
        aria-label={`Page ${label}${hits ? `, ${hits} matches` : ""}`}
        aria-current={current ? "page" : undefined}
        data-page-index={page.pageIndex}
        className={cn(
          "tw:absolute tw:inset-x-0 tw:top-0 tw:rounded-[3px] tw:outline-offset-2 tw:transition-shadow",
          current ? "tw:ring-[3px] tw:ring-primary" : "tw:ring-1 tw:ring-black/10 tw:hover:ring-2 tw:hover:ring-primary/50",
        )}
        style={{ bottom: page.frame.bottom }}
        onClick={() => onPick(page.pageIndex)}
      />
      {hits > 0 && (
        <span className="tw:pointer-events-none tw:absolute tw:top-1 tw:right-1 tw:rounded-full tw:bg-[#FF9632] tw:px-1.5 tw:text-[10px] tw:leading-4 tw:font-semibold tw:text-black/80 tw:shadow-sm">
          {hits}
        </span>
      )}
      <span
        className={cn(
          "tw:pointer-events-none tw:absolute tw:inset-x-0 tw:bottom-0 tw:flex tw:items-end tw:justify-center tw:text-xs tw:tabular-nums",
          current ? "tw:font-semibold tw:text-primary" : "tw:text-muted-foreground",
        )}
        style={{ height: page.frame.bottom }}
      >
        {label}
      </span>
    </>
  );
}

export function Thumbnails() {
  const main = useStage();
  const thumbs = useStage(ThumbsToken);
  const current = useStageState((s) => s.currentPageIndex);
  const rotation = useStageState((s) => s.viewRotation);
  const pageCount = useStageState((s) => s.pageCount, ThumbsToken);
  const pages = usePageList();

  // Keep the current page's whole thumbnail in view, scrolling only as far as needed (a bare
  // reveal stops once any part of it shows). Instant: a glide was cut short by the strip's own
  // motion after a click on it, and the main view's scroll already moves smoothly.
  useEffect(() => {
    const size = pages[current]?.size;
    if (pageCount === 0 || !size) return;
    thumbs.reveal(current, { rect: { x: 0, y: 0, width: size.width, height: size.height }, zoom: "keep", align: {}, behavior: "instant" });
  }, [thumbs, current, pageCount, pages]);
  useEffect(() => {
    if (pageCount > 0 && thumbs.getViewRotation() !== rotation) thumbs.setViewRotation(rotation);
  }, [thumbs, rotation, pageCount]);

  return (
    <div className="tw:relative tw:min-h-0 tw:flex-1" data-testid="thumbnails">
      {pages.length === 0 ? (
        <div
          role="status"
          aria-label="Loading page thumbnails"
          className="tw:flex tw:h-full tw:items-center tw:justify-center tw:gap-2 tw:p-4 tw:text-xs tw:text-muted-foreground"
        >
          <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden /> Loading pages…
        </div>
      ) : (
        <Stage
          token={ThumbsToken}
          style={{ position: "absolute", inset: 0 }}
          pageChrome={(page) => <ThumbChrome page={page} current={page.pageIndex === current} onPick={(i) => main.goToPage(i)} />}
        >
          {() => (
            <>
              <RenderLayer thumbnail />
              <PageTint />
              <PageSkeleton lines={10} />
            </>
          )}
        </Stage>
      )}
    </div>
  );
}
