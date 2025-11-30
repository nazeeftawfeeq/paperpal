import type { RefObject, MutableRefObject } from "react";
import type { Annotation } from "../types/annotations";
import { createDynamicTooltip } from "./AnnotationTooltip";

// Eraser cursor constant (must match ViewerPage.tsx)
const ERASER_CURSOR =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none'%3E%3Cpath d='M16 3l5 5-9 9H7l-5-5 9-9h5z' stroke='black' stroke-width='2' fill='white' /%3E%3C/svg%3E";
const ERASER_CURSOR_STYLE = `url("${ERASER_CURSOR}") 8 8, auto`;

interface DrawingAnnotationProps {
  annotation: Annotation;
  textLayer: HTMLElement;
  pageWidth: number;
  pageHeight: number;
  selectedToolRef: RefObject<string | null>;
  hoveringOverlayRef: MutableRefObject<boolean>;
  suppressRenderUntil: MutableRefObject<number>;
  getUserInfo: (annotation: Annotation) => {
    name: string;
    initials: string;
    color: string;
    isCurrentUser: boolean;
  };
  formatTimeAgo: (timestamp?: string) => string;
  removeOverlaysInstant: (annId: string) => void;
  deleteAnnotation: (annId: string) => Promise<void>;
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
  suppressRenderUntil,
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

  const pts = annotation.drawing_path.map((p) => ({
    x: p.x * scaleX,
    y: p.y * scaleY,
  }));

  const pageContainer = textLayer.parentElement!;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("data-annotation-id", annotation.id);
  svg.style.position = "absolute";
  svg.style.left = "0";
  svg.style.top = "0";
  svg.style.width = "100%";
  svg.style.height = "100%";
  svg.style.pointerEvents = "none"; // container never blocks
  svg.style.zIndex = "30";

  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const hit = document.createElementNS("http://www.w3.org/2000/svg", "path");

  // Visible stroke
  const d = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
  path.setAttribute("d", d);
  path.setAttribute("stroke", annotation.color || "#000");
  path.setAttribute("stroke-width", String(annotation.stroke_width || 6));
  path.setAttribute("fill", "none");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("pointer-events", "none"); // never directly interactive
  svg.appendChild(path);

  // Wider transparent hit path (for hover/erase)
  hit.setAttribute("d", d);
  hit.setAttribute(
    "stroke-width",
    String(Math.max(12, (annotation.stroke_width || 6) + 8))
  );
  hit.setAttribute("stroke", "transparent");
  hit.setAttribute("fill", "none");
  hit.setAttribute("stroke-linecap", "round");
  hit.setAttribute("stroke-linejoin", "round");
  hit.setAttribute("data-drawing-hit", "true");

  // tool-aware pointer events
  if (selectedToolRef.current && selectedToolRef.current !== "eraser") {
    // Any non-eraser tool active → pretend drawings aren't there
    hit.setAttribute("pointer-events", "none");
    hit.style.cursor = "inherit";
  } else if (selectedToolRef.current === "eraser" && !canDelete) {
    // Show not-allowed cursor for annotations user cannot delete
    hit.setAttribute("pointer-events", "stroke");
    hit.style.cursor = "not-allowed";
  } else if (selectedToolRef.current === "eraser") {
    // In eraser mode - explicitly set eraser cursor
    hit.setAttribute("pointer-events", "stroke");
    hit.style.cursor = ERASER_CURSOR_STYLE;
  } else {
    hit.setAttribute("pointer-events", "stroke");
    hit.style.cursor = "pointer";
  }

  // Hover guard (only when not erasing)
  const onEnter = () => {
    if (selectedToolRef.current !== "eraser") hoveringOverlayRef.current = true;
  };
  const onLeave = () => {
    if (selectedToolRef.current !== "eraser")
      hoveringOverlayRef.current = false;
  };
  hit.addEventListener("mouseenter", onEnter);
  hit.addEventListener("mouseleave", onLeave);

  // Delete on click (eraser only, with permission check)
  hit.addEventListener("pointerdown", (e) => {
    if (selectedToolRef.current !== "eraser") return;
    if (e.button !== 0) return;

    // Check permission before attempting deletion
    if (!canDelete) {
      e.stopPropagation();
      e.preventDefault();
      return; // Don't attempt to delete if user lacks permission
    }

    e.stopPropagation();
    e.preventDefault();
    removeOverlaysInstant(annotation.id);
    hoveringOverlayRef.current = false;

    // ✅ FIX: Suppress re-renders during deletion to prevent ghost annotations
    suppressRenderUntil.current = Date.now() + 150;

    deleteAnnotation(annotation.id).finally(() => {
      // Allow renders again after deletion completes
      suppressRenderUntil.current = 0;
      scheduleRender();
    });
  });

  svg.appendChild(hit);
  pageContainer.appendChild(svg);

  // === Dynamic tooltip (skip when any non-eraser tool is active) ===
  if (!selectedToolRef.current || selectedToolRef.current === "eraser") {
    const info = getUserInfo(annotation);
    const timeAgo = formatTimeAgo(annotation.created_at);
    const viewerEl =
      (document.querySelector(".rpv-core__viewer") as HTMLElement) || null;

    // Track mouse position relative to the page container
    let lastMouseX = 0;
    let lastMouseY = 0;
    const updateMouse = (e: MouseEvent) => {
      const rect = pageContainer.getBoundingClientRect();
      lastMouseX = e.clientX - rect.left;
      lastMouseY = e.clientY - rect.top;
    };
    hit.addEventListener("mouseenter", updateMouse);
    hit.addEventListener("mousemove", updateMouse);

    createDynamicTooltip(pageContainer, {
      content: `${info.name} • ${timeAgo}`,
      delay: 1000,
      positioning: "dynamic",
      selectedToolRef,
      hoveringOverlayRef,
      hitElement: hit,
      svg,
      viewerEl,
      positionCalculator: () => {
        const pad = 8;

        // Size guess (first render) or measured (subsequent)
        const tipEl =
          (pageContainer.querySelector(".drawing-mini-tip") as HTMLElement) ||
          null;
        const tbW = tipEl?.offsetWidth || 140;
        const tbH = tipEl?.offsetHeight || 22;

        // Center tooltip horizontally on mouse position
        let leftPx = Math.round(lastMouseX - tbW / 2);
        leftPx = Math.max(0, Math.min(leftPx, pageWidth - tbW));

        // Position tooltip above mouse position
        let topPx = Math.round(lastMouseY - tbH - pad);
        if (topPx < 0) topPx = Math.min(lastMouseY + pad, pageHeight - tbH);

        return { left: leftPx, top: topPx };
      },
    });
  }
}
