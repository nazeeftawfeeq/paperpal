import type { RefObject, MutableRefObject } from "react";
import type { Annotation } from "../types/annotations";
import { createDynamicTooltip } from "./AnnotationTooltip";

interface DrawingAnnotationProps {
  annotation: Annotation;
  textLayer: HTMLElement;
  pageWidth: number;
  pageHeight: number;
  selectedToolRef: RefObject<string | null>;
  hoveringOverlayRef: MutableRefObject<boolean>;
  getUserInfo: (annotation: Annotation) => {
    name: string;
    initials: string;
    color: string;
    isCurrentUser: boolean;
  };
  formatTimeAgo: (timestamp?: string) => string;
  removeOverlaysInstant: (annotationId: string) => void;
  deleteAnnotation: (annotationId: string) => Promise<void>;
  scheduleRender: () => void;
  canDelete: boolean;
}

export function renderDrawingAnnotation({
  annotation,
  textLayer,
  pageWidth,
  pageHeight,
  selectedToolRef,
  hoveringOverlayRef,
  getUserInfo,
  formatTimeAgo,
  removeOverlaysInstant,
  deleteAnnotation,
  scheduleRender,
  canDelete,
}: DrawingAnnotationProps): void {
  if (!annotation.drawing_path) return;

  const scaleX = pageWidth / annotation.position.pageWidth;
  const scaleY = pageHeight / annotation.position.pageHeight;

  const scaledPath = annotation.drawing_path.map((point) => ({
    x: point.x * scaleX,
    y: point.y * scaleY,
  }));

  const xs = scaledPath.map((p) => p.x);
  const ys = scaledPath.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);

  const padding = 20;
  const left = Math.max(0, minX - padding);
  const top = Math.max(0, minY - padding);
  const width = Math.min(pageWidth - left, maxX - minX + padding * 2);
  const height = Math.min(pageHeight - top, maxY - minY + padding * 2);

  const pageContainer = textLayer.parentElement;
  if (!pageContainer) return;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  // Always on top of highlight/note overlays
  svg.classList.add("sk-layer-drawing", "sk-tip");
  svg.style.position = "absolute";
  svg.style.left = `${left}px`;
  svg.style.top = `${top}px`;
  svg.style.width = `${width}px`;
  svg.style.height = `${height}px`;
  svg.style.pointerEvents = "none"; // let hit-path handle events
  svg.style.zIndex = "30";
  svg.setAttribute("data-annotation-id", annotation.id);
  svg.setAttribute("data-drawing-svg", "true");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.style.touchAction = "none";

  const relPath = scaledPath.map((p) => ({ x: p.x - left, y: p.y - top }));

  // visible stroke
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute(
    "d",
    relPath.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ")
  );
  path.setAttribute("pointer-events", "none");
  path.setAttribute("stroke", annotation.color || "#DC2626");
  path.setAttribute("stroke-opacity", "1");
  path.setAttribute("stroke-width", String(annotation.stroke_width || 4));
  path.setAttribute("fill", "none");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");

  // wide transparent hit path for erasing/hover
  const hit = path.cloneNode() as SVGPathElement;
  hit.setAttribute("stroke", "transparent");
  hit.setAttribute("stroke-opacity", "1");
  hit.setAttribute("stroke-width", "20");
  hit.setAttribute("fill", "none");
  hit.setAttribute("stroke-linecap", "round");
  hit.setAttribute("stroke-linejoin", "round");
  hit.setAttribute("data-drawing-hit", "true");

  // tool-aware pointer events
  if (selectedToolRef.current === "draw") {
    hit.setAttribute("pointer-events", "none");
    hit.style.cursor = "crosshair";
  } else if (selectedToolRef.current === "eraser" && !canDelete) {
    // Show not-allowed cursor for annotations user cannot delete
    hit.setAttribute("pointer-events", "stroke");
    hit.style.cursor = "not-allowed";
  } else {
    hit.setAttribute("pointer-events", "stroke");
    hit.style.cursor = "pointer";
  }

  // instant delete on eraser click (prevents underlying highlight blink)
  hit.addEventListener("pointerdown", (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (selectedToolRef.current === "eraser") {
      // Only allow deletion if user has permission
      if (!canDelete) {
        // Show a brief visual feedback that deletion is not allowed
        console.log("You can only delete your own annotations");
        return;
      }
      removeOverlaysInstant(annotation.id);
      hoveringOverlayRef.current = false;
      deleteAnnotation(annotation.id).finally(() => {
        scheduleRender();
      });
    }
  });

  svg.appendChild(path);
  svg.appendChild(hit);
  pageContainer.appendChild(svg);

  // hover guards (skip when eraser)
  const onEnter = () => {
    if (selectedToolRef.current !== "eraser") hoveringOverlayRef.current = true;
  };
  const onLeave = () => {
    if (selectedToolRef.current !== "eraser")
      hoveringOverlayRef.current = false;
  };
  hit.addEventListener("mouseenter", onEnter);
  hit.addEventListener("mouseleave", onLeave);
  svg.addEventListener("mouseenter", onEnter);
  svg.addEventListener("mouseleave", onLeave);

  // --- tiny tooltip (same size as note button) with 1s delay, placed near visible stroke
  const userInfo = getUserInfo(annotation);
  const timeAgo = formatTimeAgo(annotation.created_at);
  const viewerEl =
    (document.querySelector(".rpv-core__inner-pages") as HTMLElement) ||
    (document.querySelector(".rpv-core__viewer") as HTMLElement);

  createDynamicTooltip(pageContainer, {
    content: `${userInfo.name} • ${timeAgo}`,
    delay: 1000, // show after 1s for drawings
    positioning: "dynamic",
    selectedToolRef,
    hoveringOverlayRef,
    hitElement: hit,
    svg,
    viewerEl,
    // choose an anchor point that is in-view (or closest to viewport) and clamp the tip
    positionCalculator: () => {
      const pcRect = pageContainer.getBoundingClientRect();
      const viewerRect = viewerEl!.getBoundingClientRect();

      const inView = (x: number, y: number) =>
        x >= viewerRect.left &&
        x <= viewerRect.right &&
        y >= viewerRect.top &&
        y <= viewerRect.bottom;

      const distToRect = (x: number, y: number, r: DOMRect) => {
        const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
        const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
        return Math.hypot(dx, dy);
      };

      // stroke points in viewport coordinates
      const pointsVp = relPath.map((p) => {
        const pageX = left + p.x;
        const pageY = top + p.y;
        return { x: pcRect.left + pageX, y: pcRect.top + pageY };
      });

      // sample up to ~200 points for perf
      const step = Math.max(1, Math.floor(pointsVp.length / 200));
      let anchor = pointsVp[0];
      let found = false;
      for (let i = 0; i < pointsVp.length; i += step) {
        const pt = pointsVp[i];
        if (inView(pt.x, pt.y)) {
          anchor = pt;
          found = true;
          break;
        }
      }
      if (!found) {
        let bestD = distToRect(anchor.x, anchor.y, viewerRect);
        for (let i = step; i < pointsVp.length; i += step) {
          const d = distToRect(pointsVp[i].x, pointsVp[i].y, viewerRect);
          if (d < bestD) {
            anchor = pointsVp[i];
            bestD = d;
          }
        }
      }

      // convert anchor back to page-container coords
      const ax = anchor.x - pcRect.left;
      const ay = anchor.y - pcRect.top;

      const pad = 8;
      // measure current tooltip if mounted; fall back to small defaults
      const tipEl =
        (pageContainer.querySelector(
          '.sk-mini-tip, .drawing-mini-tip, [data-sk-tip="1"]'
        ) as HTMLElement) || null;
      const tbW = tipEl?.offsetWidth || 140;
      const tbH = tipEl?.offsetHeight || 22;

      let leftPx = Math.round(ax - tbW / 2);
      leftPx = Math.max(0, Math.min(leftPx, pageWidth - tbW));

      let topPx = Math.round(ay - tbH - pad);
      if (topPx < 0) topPx = Math.min(ay + pad, pageHeight - tbH);

      return { left: leftPx, top: topPx };
    },
  });
}
