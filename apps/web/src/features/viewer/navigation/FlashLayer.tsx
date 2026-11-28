/**
 * Our own per-page layer: a short-lived highlight over the spot a citation points at
 * (the whole page when there's no rect). Placed in PDF points via the page transform.
 */
import { useEffect, useMemo, useRef } from "react";
import { usePage } from "@embedpdf/react/runtime";
import { useViewer } from "../store";

const FLASH_MS = 2000;

export function FlashLayer() {
  const page = usePage();
  const { flash, setFlash } = useViewer();
  const mine = flash && flash.pageIndex === page.pageIndex;
  // A new key for every flash, so a second click on the same citation plays it again.
  const count = useRef(0);
  const key = useMemo(() => (flash ? ++count.current : 0), [flash]);

  useEffect(() => {
    if (!mine) return;
    const t = window.setTimeout(() => setFlash(null), FLASH_MS);
    return () => window.clearTimeout(t);
  }, [mine, flash, setFlash]);

  if (!mine) return null;
  const rect = flash.rect;
  const style: React.CSSProperties = rect
    ? (() => {
        const a = page.transform.toPixels({ x: rect.x, y: rect.y });
        const b = page.transform.toPixels({ x: rect.x + rect.width, y: rect.y + rect.height });
        return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
      })()
    : { inset: 0 };
  return (
    <div
      key={key}
      aria-hidden
      data-testid="flash"
      data-kind={rect ? "passage" : "page"}
      className="pp-flash tw:pointer-events-none tw:absolute tw:rounded-sm tw:bg-primary/15 tw:outline-2 tw:outline-primary tw:animate-out tw:fade-out-0 tw:duration-[2000ms] tw:ease-in tw:fill-mode-forwards"
      style={style}
    />
  );
}
