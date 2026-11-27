/**
 * Visual previews inside annotation log cards:
 * - `AreaThumbnail`: lazily renders the boxed region of the PDF page via EmbedPDF's render
 *   plugin (only when the card scrolls into view), revoking its blob URL on unmount or resize.
 * - `InkPreview`: lightweight inline SVG preview of a drawing or freehand highlighter stroke.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRender } from "@embedpdf/react/render";
import { usePageList } from "@embedpdf/react/runtime";

import type { AnnotationRow } from "../../annotations/sync";

export function AreaThumbnail({ row }: { row: AnnotationRow }) {
  const render = useRender();
  const pages = usePageList();
  const hostRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const rawRect = row.rects[0];
  const pageSize = pages[row.page_index]?.size;

  const clamped = useMemo(() => {
    if (!rawRect || !pageSize) return null;
    const x0 = Math.max(0, Math.min(pageSize.width, rawRect[0]));
    const y0 = Math.max(0, Math.min(pageSize.height, rawRect[1]));
    const x1 = Math.max(0, Math.min(pageSize.width, rawRect[2]));
    const y1 = Math.max(0, Math.min(pageSize.height, rawRect[3]));
    const width = x1 - x0;
    const height = y1 - y0;
    if (width < 2 || height < 2) return null;
    return { x: x0, y: y0, width, height };
  }, [rawRect, pageSize]);

  // Only ask the worker to rasterise once the card nears the scroll viewport.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const rectKey = clamped ? `${row.page_index}:${clamped.x}:${clamped.y}:${clamped.width}:${clamped.height}` : "";

  useEffect(() => {
    if (!visible || !clamped || !render.canRender()) return;
    const controller = new AbortController();
    let revoke: (() => void) | null = null;
    setFailed(false);

    const targetWidth = Math.min(560, Math.max(200, Math.round(clamped.width * 2)));
    (async () => {
      const img = await render.renderPage(row.page_index, {
        rect: clamped,
        width: targetWidth,
        includeAnnotations: false,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const obj = await img.objectUrl().abortWith(controller.signal);
      if (controller.signal.aborted) {
        obj.revoke();
        return;
      }
      revoke = obj.revoke;
      setUrl(obj.url);
    })().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });

    return () => {
      controller.abort();
      revoke?.();
      setUrl(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by rounded rect values
  }, [visible, rectKey, render]);

  if (!clamped) return null;
  const aspect = Math.max(0.5, Math.min(4, clamped.width / clamped.height));

  return (
    <div ref={hostRef} className="tw:overflow-hidden tw:rounded-md tw:border tw:border-border tw:bg-white" data-testid="area-thumbnail">
      {url ? (
        <img
          src={url}
          alt={`Area snapshot from page ${row.page_index + 1}`}
          className="tw:block tw:max-h-40 tw:w-full tw:object-contain"
        />
      ) : failed ? (
        <div className="tw:flex tw:h-16 tw:items-center tw:justify-center tw:bg-muted/40 tw:text-xs tw:text-muted-foreground">
          Area preview unavailable
        </div>
      ) : (
        <div className="pp-shimmer tw:max-h-40 tw:w-full" style={{ aspectRatio: String(aspect) }} aria-label="Loading area preview" />
      )}
    </div>
  );
}

/** Compact inline SVG preview of an ink drawing or freehand highlighter stroke. */
export function InkPreview({ row }: { row: AnnotationRow }) {
  const view = useMemo(() => {
    if (!row.ink.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxW = 2;
    for (const s of row.ink) {
      maxW = Math.max(maxW, s.width || 2);
      for (const [x, y] of s.points) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
    if (!Number.isFinite(minX)) return null;
    const pad = maxW + 6;
    const w = Math.max(20, maxX - minX + pad * 2);
    const h = Math.max(12, maxY - minY + pad * 2);
    return {
      viewBox: `${minX - pad} ${minY - pad} ${w} ${h}`,
      paths: row.ink.map((s) => ({
        d: s.points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join(" "),
        width: Math.max(2, s.width || 2),
      })),
    };
  }, [row.ink]);

  if (!view) return null;
  return (
    <div className="tw:flex tw:h-11 tw:items-center tw:justify-center tw:overflow-hidden tw:rounded-md tw:border tw:border-border/70 tw:bg-muted/30 tw:px-2">
      <svg
        viewBox={view.viewBox}
        preserveAspectRatio="xMidYMid meet"
        className="tw:h-full tw:w-full"
        aria-hidden
      >
        {view.paths.map((p, i) => (
          <path
            key={i}
            d={p.d}
            fill="none"
            stroke={row.color}
            strokeWidth={p.width}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={row.kind === "ink_highlight" ? 0.55 : 0.9}
          />
        ))}
      </svg>
    </div>
  );
}
