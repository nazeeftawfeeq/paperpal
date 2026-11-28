/**
 * Layers drawn on every page, in the main view and in the thumbnails: a skeleton while the
 * page's picture is on its way, and the sepia theme's paper tint.
 */
import { usePictureState } from "@embedpdf/react/render";
import { cn } from "../../../lib/utils";
import { useViewer } from "../store";

/**
 * Grey lines where the text will be, until the page's picture is on screen. It fades in after a
 * short delay (in CSS), so a page that renders at once never flashes it.
 */
export function PageSkeleton({ lines = 14 }: { lines?: number }) {
  const { status } = usePictureState();
  if (status === "error") {
    return (
      <div
        role="alert"
        className="tw:pointer-events-none tw:absolute tw:inset-0 tw:flex tw:items-center tw:justify-center tw:bg-muted/40 tw:p-4 tw:text-center tw:text-xs tw:text-muted-foreground"
      >
        This page couldn't be rendered.
      </div>
    );
  }
  if (status !== "loading") return null;
  return <SkeletonLines lines={lines} className="pp-page-skeleton" />;
}

/** A title and lines of text in grey, filling the box it's in (a page, or a page-shaped card). */
export function SkeletonLines({ lines = 14, className }: { lines?: number; className?: string }) {
  return (
    <div aria-hidden className={cn("tw:pointer-events-none tw:absolute tw:inset-0 tw:flex tw:flex-col tw:gap-[3%] tw:px-[10%] tw:py-[10%]", className)}>
      <div className="tw:mb-[3%] tw:h-[2.4%] tw:w-1/2 tw:rounded-sm tw:bg-black/10" />
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="tw:h-[1.4%] tw:rounded-sm tw:bg-black/[0.07]" style={{ width: `${[100, 96, 100, 88, 100, 93, 70][i % 7]}%` }} />
      ))}
    </div>
  );
}

/**
 * The sepia theme tints the paper: a warm colour multiplied with the page, so white becomes cream
 * and the text stays black. Under the annotations, so their colours stay as chosen.
 */
export function PageTint() {
  const { theme } = useViewer();
  if (theme !== "sepia") return null;
  return <div aria-hidden className="tw:pointer-events-none tw:absolute tw:inset-0" style={{ background: "var(--page-tint)", mixBlendMode: "multiply" }} />;
}
