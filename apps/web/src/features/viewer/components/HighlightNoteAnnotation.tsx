import type { RefObject, MutableRefObject } from "react";
import type { Annotation } from "../types/annotations";

// Eraser cursor constant (must match ViewerPage.tsx)
const ERASER_CURSOR =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none'%3E%3Cpath d='M16 3l5 5-9 9H7l-5-5 9-9h5z' stroke='black' stroke-width='2' fill='white' /%3E%3C/svg%3E";
const ERASER_CURSOR_STYLE = `url("${ERASER_CURSOR}") 8 8, auto`;

interface HighlightNoteAnnotationProps {
  annotation: Annotation;
  textLayer: HTMLElement;
  pageWidth: number;
  pageHeight: number;
  selectedTool: string | null;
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
  deleteAnnotation: (annotationId: string) => Promise<void>;
  scheduleRender: () => void;
  setActiveNote: (annotation: Annotation) => void;
  canDelete: boolean;
}

export function renderHighlightNoteAnnotation({
  annotation,
  textLayer,
  pageWidth,
  pageHeight,
  selectedTool,
  selectedToolRef,
  hoveringOverlayRef,
  suppressRenderUntil,
  getUserInfo,
  formatTimeAgo,
  deleteAnnotation,
  scheduleRender,
  setActiveNote,
  canDelete,
}: HighlightNoteAnnotationProps): void {
  const scaleX = pageWidth / annotation.position.pageWidth;
  const scaleY = pageHeight / annotation.position.pageHeight;

  const pageContainer = textLayer.parentElement;
  if (!pageContainer) return;

  const rectsToRender = annotation.position.rects || [
    {
      x: annotation.position.x,
      y: annotation.position.y,
      width: annotation.position.width,
      height: annotation.position.height,
    },
  ];

  // --- Render highlight/note rectangles (overlay layer: below drawings) ----
  rectsToRender.forEach((rect) => {
    const left = rect.x * scaleX;
    const top = rect.y * scaleY;
    const width = rect.width * scaleX;
    const height = rect.height * scaleY;

    const el = document.createElement("div");
    el.className = "sk-layer-highlight"; // z-index handled by CSS
    el.style.position = "absolute";
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    el.style.pointerEvents = selectedTool === "eraser" ? "auto" : "none";
    // In eraser mode: show not-allowed if user can't delete, otherwise use explicit eraser cursor
    el.style.cursor = selectedTool === "eraser" && !canDelete ? "not-allowed" : selectedTool === "eraser" ? ERASER_CURSOR_STYLE : "auto";
    el.setAttribute("data-annotation-id", annotation.id);

    if (selectedTool === "eraser") {
      el.onpointerdown = (e) => {
        if ((e as PointerEvent).button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        if (selectedToolRef.current === "eraser") {
          // Only allow deletion if user has permission
          if (!canDelete) {
            console.log("You can only delete your own annotations");
            return;
          }
          deleteAnnotation(annotation.id).then(() => scheduleRender());
        }
      };
    } else {
      el.onpointerdown = null;
    }

    if (annotation.type === "highlight") {
      const hl = document.createElement("div");
      hl.style.position = "absolute";
      hl.style.inset = "0";
      hl.style.backgroundColor = annotation.color || "#FFD700";
      hl.style.opacity = "0.4";
      hl.style.mixBlendMode = "normal";
      hl.style.pointerEvents = "none";
      hl.style.borderRadius = "2px";
      el.appendChild(hl);
    }

    if (annotation.type === "note") {
      const overlay = document.createElement("div");
      overlay.style.position = "absolute";
      overlay.style.inset = "0";
      overlay.style.backgroundColor = annotation.color || "#4A90E2";
      overlay.style.opacity = "0.35";
      overlay.style.mixBlendMode = "normal";
      overlay.style.pointerEvents = "none";
      overlay.style.borderRadius = "2px";
      el.appendChild(overlay);
    }

    // Hover guards to suppress re-renders while hovering
    const onEnter = () => {
      if (selectedToolRef.current !== "eraser")
        hoveringOverlayRef.current = true;
    };
    const onLeave = () => {
      if (selectedToolRef.current !== "eraser")
        hoveringOverlayRef.current = false;
    };
    el.addEventListener("mouseenter", onEnter);
    el.addEventListener("mouseleave", onLeave);

    pageContainer.appendChild(el);
  });

  // --- UI elements (badges / note button) use small tooltip + top UI layer ---
  const userInfo = getUserInfo(annotation);
  const timeAgo = formatTimeAgo(annotation.created_at);

  const leftHL = annotation.position.x * scaleX;
  const topHL = annotation.position.y * scaleY;
  const widthHL = annotation.position.width * scaleX;

  if (annotation.type === "highlight") {
    // Find the rightmost rectangle for badge positioning
    // This handles multi-line highlights correctly
    const rightmostRect = rectsToRender.reduce((rightmost, rect) => {
      const currentRight = rect.x + rect.width;
      const rightmostRight = rightmost.x + rightmost.width;
      return currentRight > rightmostRight ? rect : rightmost;
    }, rectsToRender[0]);

    // Smaller badge size (same as note badges)
    const baseSize = 18;
    const scaledSize = Math.max(16, Math.min(20, baseSize * Math.min(scaleX, scaleY)));
    const fontSize = Math.max(7, Math.min(9, scaledSize * 0.42));
    const borderWidth = Math.max(1, Math.min(1.5, scaledSize * 0.08));

    // Position badge exactly half-in, half-out at bottom-right corner
    const badgeLeft = rightmostRect.x * scaleX + rightmostRect.width * scaleX - scaledSize / 2;
    const badgeTop = rightmostRect.y * scaleY + rightmostRect.height * scaleY - scaledSize / 2;

    const badge = document.createElement("div");
    badge.className = "sk-layer-ui annotation-badge";
    if (!selectedTool) {
      badge.classList.add("sk-tip");
      badge.setAttribute("data-tooltip", `${userInfo.name} • ${timeAgo}`);
    }
    badge.style.position = "absolute";
    badge.style.left = `${badgeLeft}px`;
    badge.style.top = `${badgeTop}px`;
    badge.style.width = `${scaledSize}px`;
    badge.style.height = `${scaledSize}px`;
    badge.style.fontSize = `${fontSize}px`;
    badge.style.zIndex = "40";
    badge.style.pointerEvents = selectedTool ? "none" : "auto"; // Enable hover when no tool selected
    badge.style.backgroundColor = userInfo.color;
    badge.style.color = "#ffffff";
    badge.style.border = `${borderWidth}px solid #ffffff`;
    badge.style.borderRadius = "50%";
    badge.style.boxShadow = "0 1px 3px rgba(0, 0, 0, 0.2)";
    badge.style.display = "flex";
    badge.style.alignItems = "center";
    badge.style.justifyContent = "center";
    badge.style.fontWeight = "600";
    badge.style.lineHeight = "1";
    badge.textContent = userInfo.initials;
    badge.setAttribute("data-annotation-id", annotation.id);

    // Add hover guards to suppress re-renders while hovering
    const onBadgeEnter = () => {
      if (selectedToolRef.current !== "eraser" && !selectedTool)
        hoveringOverlayRef.current = true;
    };
    const onBadgeLeave = () => {
      if (selectedToolRef.current !== "eraser" && !selectedTool)
        hoveringOverlayRef.current = false;
    };
    badge.addEventListener("mouseenter", onBadgeEnter);
    badge.addEventListener("mouseleave", onBadgeLeave);

    pageContainer.appendChild(badge);
  }

  if (annotation.type === "note") {
    const noteBtn = document.createElement("button");
    noteBtn.type = "button";
    noteBtn.className = "sk-layer-ui pdf-note-btn";
    if (!selectedTool) {
      noteBtn.classList.add("sk-tip");
      noteBtn.setAttribute("data-tooltip", `${userInfo.name} • ${timeAgo}`);
    }
    noteBtn.style.position = "absolute";
    noteBtn.style.left = `${leftHL + widthHL - 12}px`;
    noteBtn.style.top = `${topHL - 14}px`;
    noteBtn.style.pointerEvents = selectedTool ? "none" : "auto"; // Disable when any tool is active
    noteBtn.style.zIndex = "40";
    noteBtn.style.width = "28px";
    noteBtn.style.height = "28px";
    noteBtn.style.display = "flex";
    noteBtn.style.alignItems = "center";
    noteBtn.style.justifyContent = "center";
    noteBtn.style.border = "none";
    noteBtn.style.borderRadius = "50%";
    noteBtn.style.backgroundColor = "#2196F3";
    noteBtn.style.color = "white";
    noteBtn.style.opacity = "0.85";
    noteBtn.style.boxShadow = "0 3px 8px rgba(0,0,0,0.3)";
    noteBtn.style.cursor = selectedTool ? "inherit" : "pointer";
    noteBtn.style.padding = "0";
    noteBtn.style.outline = "none";
    noteBtn.setAttribute("data-annotation-id", annotation.id);
    noteBtn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';

    // Add user badge on top-right corner (matching highlight badge styling)
    const badgeSize = 18; // Same as highlight badges
    const badgeFontSize = Math.max(7, Math.min(9, badgeSize * 0.42));
    const badgeBorderWidth = Math.max(1, Math.min(1.5, badgeSize * 0.08));

    const noteBadge = document.createElement("div");
    noteBadge.className = "note-btn-badge";
    noteBadge.style.position = "absolute";
    noteBadge.style.top = "-4px";
    noteBadge.style.right = "-4px";
    noteBadge.style.width = `${badgeSize}px`;
    noteBadge.style.height = `${badgeSize}px`;
    noteBadge.style.borderRadius = "50%";
    noteBadge.style.backgroundColor = userInfo.color;
    noteBadge.style.color = "#fff";
    noteBadge.style.fontSize = `${badgeFontSize}px`;
    noteBadge.style.fontWeight = "600";
    noteBadge.style.display = "flex";
    noteBadge.style.alignItems = "center";
    noteBadge.style.justifyContent = "center";
    noteBadge.style.border = `${badgeBorderWidth}px solid #fff`;
    noteBadge.style.boxShadow = "0 1px 3px rgba(0, 0, 0, 0.2)";
    noteBadge.style.pointerEvents = "none";
    noteBadge.style.zIndex = "1";
    noteBadge.style.lineHeight = "1";
    noteBadge.textContent = userInfo.initials;
    noteBtn.appendChild(noteBadge);

    const onBtnEnter = () => {
      if (selectedToolRef.current !== "eraser")
        hoveringOverlayRef.current = true;
    };
    const onBtnLeave = () => {
      if (selectedToolRef.current !== "eraser")
        hoveringOverlayRef.current = false;
    };
    noteBtn.addEventListener("mouseenter", onBtnEnter);
    noteBtn.addEventListener("mouseleave", onBtnLeave);

    // Open note ASAP; also support click as a fallback
    const openNote = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      if (selectedToolRef.current === "eraser") return; // don't open while erasing
      suppressRenderUntil.current = Date.now() + 250;
      setActiveNote(annotation);
    };

    noteBtn.addEventListener("pointerdown", openNote, { capture: true });
    noteBtn.addEventListener("click", openNote);

    pageContainer.appendChild(noteBtn);
  }
}
