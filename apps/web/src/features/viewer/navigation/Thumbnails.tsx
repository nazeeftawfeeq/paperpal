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
          "absolute inset-x-0 top-0 rounded-[3px] outline-offset-2 transition-shadow",
          current ? "ring-[3px] ring-primary" : "ring-1 ring-black/10 hover:ring-2 hover:ring-primary/50",
        )}
        style={{ bottom: page.frame.bottom }}
        onClick={() => onPick(page.pageIndex)}
      />
      {hits > 0 && (
        <span className="pointer-events-none absolute top-1 right-1 rounded-full bg-[#FF9632] px-1.5 text-[10px] leading-4 font-semibold text-black/80 shadow-sm">
          {hits}
        </span>
      )}
      <span
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-center text-xs tabular-nums",
          current ? "font-semibold text-primary" : "text-muted-foreground",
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
    <div className="relative min-h-0 flex-1" data-testid="thumbnails">
      {pages.length === 0 ? (
        <div
          role="status"
          aria-label="Loading page thumbnails"
          className="flex h-full items-center justify-center gap-2 p-4 text-xs text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin" aria-hidden /> Loading pages…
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
