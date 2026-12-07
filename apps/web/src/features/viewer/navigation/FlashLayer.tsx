/**
 * Per-page ephemeral highlight layer for citation jumps and annotation jumps:
 * - Citation passages (`flash.rects`): exact per-visual-line soft highlighter strips multiplied
 *   with the page so PDF ink stays crisp, holding briefly (~1.7 s) before gently fading out.
 * - Annotation/area jumps (`flash.rect` only): a clean soft wash + subtle rounded ring.
 * - Page fallback (no geometry): a quiet full-page wash + inset ring.
 */
import { useEffect, useMemo, useRef } from "react";
import { usePage } from "@embedpdf/react/runtime";
import { useViewer, type FlashRect } from "../store";

/** Matches `.pp-flash` animation duration in `src/styles/app.css` (fade-in -> hold -> ease-out). */
const FLASH_MS = 3200;
/** Subtle screen-pixel padding around each per-line highlighter strip. */
const STRIP_PAD_X = 2.5;
const STRIP_PAD_Y = 1.5;

function toPixelBox(
  toPixels: (pt: { x: number; y: number }) => { x: number; y: number },
  rect: FlashRect,
  padX = 0,
  padY = 0,
): React.CSSProperties {
  const a = toPixels({ x: rect.x, y: rect.y });
  const b = toPixels({ x: rect.x + rect.width, y: rect.y + rect.height });
  return {
    left: Math.min(a.x, b.x) - padX,
    top: Math.min(a.y, b.y) - padY,
    width: Math.abs(b.x - a.x) + padX * 2,
    height: Math.abs(b.y - a.y) + padY * 2,
  };
}

export function FlashLayer() {
  const page = usePage();
  const { flash, setFlash } = useViewer();
  const mine = flash && flash.pageIndex === page.pageIndex;
  // A new key for every flash, so a second click on the same citation replays the animation cleanly.
  const count = useRef(0);
  const key = useMemo(() => (flash ? ++count.current : 0), [flash]);

  useEffect(() => {
    if (!mine) return;
    const t = window.setTimeout(() => setFlash(null), FLASH_MS);
    return () => window.clearTimeout(t);
  }, [mine, flash, setFlash]);

  if (!mine) return null;

  const toPixels = (pt: { x: number; y: number }) => page.transform.toPixels(pt);

  // 1. Per-line soft highlighter wash (AI citation jumps).
  if (flash.rects && flash.rects.length > 0) {
    return (
      <div
        key={key}
        aria-hidden
        data-testid="flash"
        data-kind="passage"
        className="pp-flash pointer-events-none absolute inset-0"
        style={{ mixBlendMode: "multiply" }}
      >
        {flash.rects.map((r, idx) => (
          <div
            key={idx}
            data-flash-strip="true"
            className="pp-flash-strip absolute rounded-[3px]"
            style={toPixelBox(toPixels, r, STRIP_PAD_X, STRIP_PAD_Y)}
          />
        ))}
      </div>
    );
  }

  // 2. Single-rect soft wash (annotation / area / note jumps).
  if (flash.rect) {
    return (
      <div
        key={key}
        aria-hidden
        data-testid="flash"
        data-kind="passage"
        className="pp-flash pointer-events-none absolute rounded-md bg-primary/14 ring-1 ring-primary/45"
        style={toPixelBox(toPixels, flash.rect)}
      />
    );
  }

  // 3. Page-level fallback (un-OCR'd scan or text not in text layer).
  return (
    <div
      key={key}
      aria-hidden
      data-testid="flash"
      data-kind="page"
      className="pp-flash pointer-events-none absolute inset-0 bg-primary/8 ring-2 ring-inset ring-primary/35"
    />
  );
}
