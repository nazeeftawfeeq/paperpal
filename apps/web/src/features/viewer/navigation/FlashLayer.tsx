/**
 * Our own per-page layer: a short-lived highlight over the spot a citation points at
 * (the whole page when there's no rect). Placed in PDF points via the page transform.
 */
import { useEffect } from "react";
import { usePage } from "@embedpdf/react/runtime";
import { useViewer } from "../store";

export function FlashLayer() {
  const page = usePage();
  const { flash, setFlash } = useViewer();
  const mine = flash && flash.pageIndex === page.pageIndex;

  useEffect(() => {
    if (!mine) return;
    const t = window.setTimeout(() => setFlash(null), 1800);
    return () => window.clearTimeout(t);
  }, [mine, flash, setFlash]);

  if (!mine) return null;
  const rect = flash.rect;
  const style: React.CSSProperties = rect
    ? (() => {
        const a = page.transform.toPixels({ x: rect.x, y: rect.y });
        const b = page.transform.toPixels({ x: rect.x + rect.width, y: rect.y + rect.height });
        return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
      })()
    : { inset: 0 };
  return (
    <div
      aria-hidden
      className="tw:pointer-events-none tw:absolute tw:rounded-sm tw:bg-primary/15 tw:outline-2 tw:outline-primary tw:animate-out tw:fade-out-0 tw:duration-[1800ms] tw:ease-in tw:fill-mode-forwards"
      style={style}
    />
  );
}
