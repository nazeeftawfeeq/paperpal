import { useEffect, useState, useRef } from "react";
import type { Document as DocType } from "../../lib/api";
import { getDocument } from "../../lib/api";

import { Worker, Viewer, SpecialZoomLevel } from "@react-pdf-viewer/core";
import { defaultLayoutPlugin } from "@react-pdf-viewer/default-layout";
import "@react-pdf-viewer/core/lib/styles/index.css";
import "@react-pdf-viewer/default-layout/lib/styles/index.css";

import { useAnnotations } from "./hooks/useAnnotations";
import { NoteDialog } from "./components/NoteDialog";
import { DrawingPicker } from "./components/DrawingPicker";
import type { SelectionData, Annotation } from "./types/annotations";
// Icons used in renderToolbar callback
import {
  MessageSquare,
  Highlighter,
  Pencil,
  Eraser,
  ChevronDown,
  X,
  Trash2,
  Check,
} from "lucide-react";
import { useParams, useLocation, useNavigate } from "react-router-dom";

// Mock user data and colors (TODO: Replace with actual user data from backend)
const USER_COLORS = [
  "#E74C3C", // Red
  "#3498DB", // Blue
  "#2ECC71", // Green
  "#F39C12", // Orange
  "#9B59B6", // Purple
  "#1ABC9C", // Teal
  "#E91E63", // Pink
  "#FF5722", // Deep Orange
];

const YOUR_COLOR = "#FFD700"; // Gold for current user

const MOCK_USERS: Record<
  string,
  { name: string; initials: string; color: string }
> = {
  current: { name: "You", initials: "YO", color: YOUR_COLOR },
  user1: { name: "Sarah Kim", initials: "SK", color: USER_COLORS[0] },
  user2: { name: "Mike Jones", initials: "MJ", color: USER_COLORS[1] },
  user3: { name: "Jane Doe", initials: "JD", color: USER_COLORS[2] },
};

const getUserInfo = (annotationId: string) => {
  // TODO: Get actual user from annotation.user_id
  // For now, assign users based on annotation ID modulo
  const userId = parseInt(annotationId) % 4;
  const userKeys = Object.keys(MOCK_USERS);
  return MOCK_USERS[userKeys[userId]] || MOCK_USERS["current"];
};

const formatTimeAgo = (timestamp?: string) => {
  if (!timestamp) return "just now";
  const now = new Date();
  const created = new Date(timestamp);
  const diffMs = now.getTime() - created.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 7) return `${diffDays}d ago`;
  return created.toLocaleDateString();
};

export default function ViewerPage() {
  const { id } = useParams();
  const [doc, setDoc] = useState<DocType | null>(null);
  const [selectionData, setSelectionData] = useState<SelectionData | null>(
    null
  );
  const [showNoteDialog, setShowNoteDialog] = useState(false);
  const [activeNote, setActiveNote] = useState<Annotation | null>(null);
  const [isEditingNote, setIsEditingNote] = useState(false);
  const [editedNoteText, setEditedNoteText] = useState("");
  const [pdfLoaded, setPdfLoaded] = useState(false);
  const renderTimerRef = useRef<number | null>(null);

  // Block renders for a short window to avoid tearing UI during clicks
  const suppressRenderUntil = useRef<number>(0);

  // ✨ While hovering overlays, avoid repaint churn
  const hoveringOverlayRef = useRef(false); // ✨

  // Drawing state
  const [isDrawing, setIsDrawing] = useState(false);
  const [currentDrawingPath, setCurrentDrawingPath] = useState<
    { x: number; y: number }[]
  >([]);
  const [drawingPageIndex, setDrawingPageIndex] = useState<number | null>(null);
  const [drawingTextLayer, setDrawingTextLayer] = useState<HTMLElement | null>(
    null
  );
  const [drawingColor, setDrawingColor] = useState("#000000");
  const [drawingThickness, setDrawingThickness] = useState(6);
  const [showDrawingPicker, setShowDrawingPicker] = useState(false);
  const drawButtonRef = useRef<HTMLButtonElement | null>(null);

  const nav = useNavigate();
  const location = useLocation() as {
    state?: {
      folderId?: number | null;
      viewMode?: string; // ADD THIS
    };
  };
  const fromFolderId = location.state?.folderId;
  const fromViewMode = location.state?.viewMode || "home"; // ADD THIS - default to "home"

  const removeOverlaysInstant = (annId: string) => {
    document
      .querySelectorAll<HTMLElement>(`[data-annotation-id="${annId}"]`)
      .forEach((el) => el.remove());
  };

  const {
    annotations,
    selectedTool,
    setSelectedTool,
    loadAnnotations,
    addAnnotation,
    updateAnnotation,
    deleteAnnotation,
  } = useAnnotations(Number(id));

  // Keep latest annotations for renderer (avoid stale closure)
  const annRef = useRef<Annotation[]>([]);
  useEffect(() => {
    annRef.current = annotations;
  }, [annotations]);

  // Keep latest selectedTool for event handlers
  const selectedToolRef = useRef<string | null>(null);
  useEffect(() => {
    selectedToolRef.current = selectedTool;
  }, [selectedTool]);

  const layoutPluginInstance = defaultLayoutPlugin({
    renderToolbar: (Toolbar: any) => (
      <Toolbar>
        {(slots: any) => {
          const {
            CurrentPageInput,
            Download,
            EnterFullScreen,
            GoToNextPage,
            GoToPreviousPage,
            NumberOfPages,
            Print,
            ShowSearchPopover,
            Zoom,
            ZoomIn,
            ZoomOut,
          } = slots;
          return (
            <div
              style={{
                alignItems: "center",
                display: "flex",
                width: "100%",
              }}
            >
              <div style={{ padding: "0px 2px" }}>
                <ShowSearchPopover />
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "4px",
                  marginLeft: "8px",
                }}
              >
                <div style={{ padding: "0px 2px" }}>
                  <GoToPreviousPage />
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "4px",
                  }}
                >
                  <div style={{ width: "3rem" }}>
                    <CurrentPageInput />
                  </div>
                  <span style={{ color: "#666", fontSize: "13px" }}>/</span>
                  <div style={{ minWidth: "24px", textAlign: "center" }}>
                    <NumberOfPages />
                  </div>
                </div>
                <div style={{ padding: "0px 2px" }}>
                  <GoToNextPage />
                </div>
              </div>
              {/* Annotation Tools */}
              <div
                style={{
                  borderLeft: "1px solid rgba(0, 0, 0, 0.15)",
                  borderRight: "1px solid rgba(0, 0, 0, 0.15)",
                  marginLeft: "12px",
                  marginRight: "auto",
                  paddingLeft: "12px",
                  paddingRight: "12px",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                }}
              >
                {[
                  {
                    id: "highlight" as const,
                    Icon: Highlighter,
                    label: "Highlight",
                  },
                  {
                    id: "note" as const,
                    Icon: MessageSquare,
                    label: "Note",
                  },
                  { id: "draw" as const, Icon: Pencil, label: "Draw" },
                  { id: "eraser" as const, Icon: Eraser, label: "Eraser" },
                ].map(({ id, Icon, label }) => {
                  if (id === "draw") {
                    return (
                      <div
                        key={id}
                        style={{
                          display: "flex",
                          alignItems: "stretch",
                          gap: "0",
                          height: "32px",
                        }}
                      >
                        <button
                          ref={drawButtonRef}
                          onClick={() =>
                            setSelectedTool(selectedTool === id ? null : id)
                          }
                          className={`btn btn-sm ${
                            selectedTool === id
                              ? "btn-primary"
                              : "btn-light border-0"
                          }`}
                          title={label}
                          style={{
                            padding: "0 10px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            transition: "all 0.15s ease",
                            minWidth: "32px",
                            borderRadius: "6px 0 0 6px",
                            height: "100%",
                          }}
                        >
                          <Icon
                            size={17}
                            strokeWidth={selectedTool === id ? 2.5 : 2}
                          />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowDrawingPicker(!showDrawingPicker);
                          }}
                          className={`btn btn-sm ${
                            selectedTool === id
                              ? "btn-primary"
                              : "btn-light border-0"
                          }`}
                          title="Drawing options"
                          style={{
                            padding: "0 6px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            transition: "all 0.15s ease",
                            borderRadius: "0 6px 6px 0",
                            borderLeft:
                              selectedTool === id
                                ? "1px solid rgba(255,255,255,0.25)"
                                : "1px solid rgba(0,0,0,0.08)",
                            height: "100%",
                            minWidth: "24px",
                          }}
                        >
                          <ChevronDown size={12} strokeWidth={2.5} />
                        </button>
                      </div>
                    );
                  }
                  return (
                    <button
                      key={id}
                      onClick={() =>
                        setSelectedTool(selectedTool === id ? null : id)
                      }
                      className={`btn btn-sm ${
                        selectedTool === id
                          ? "btn-primary"
                          : "btn-light border-0"
                      }`}
                      title={label}
                      style={{
                        padding: "0 10px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        transition: "all 0.15s ease",
                        minWidth: "32px",
                        height: "32px",
                        borderRadius: "6px",
                      }}
                    >
                      <Icon
                        size={17}
                        strokeWidth={selectedTool === id ? 2.5 : 2}
                      />
                    </button>
                  );
                })}
              </div>
              <div
                style={{
                  position: "absolute",
                  left: "50%",
                  transform: "translateX(-50%)",
                  display: "flex",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                <div style={{ padding: "0px 2px" }}>
                  <ZoomOut />
                </div>
                <div style={{ padding: "0px 2px" }}>
                  <Zoom />
                </div>
                <div style={{ padding: "0px 2px" }}>
                  <ZoomIn />
                </div>
              </div>
              <div
                style={{
                  padding: "0px 2px",
                  marginLeft: "auto",
                  marginRight: "8px",
                }}
              >
                <EnterFullScreen />
              </div>
              <div style={{ padding: "0px 2px" }}>
                <Download />
              </div>
              <div style={{ padding: "0px 2px" }}>
                <Print />
              </div>
            </div>
          );
        }}
      </Toolbar>
    ),
  });

  useEffect(() => {
    (async () => {
      const document = await getDocument(Number(id));
      setDoc(document);
    })();
  }, [id]);

  useEffect(() => {
    if (doc) {
      loadAnnotations();
      setPdfLoaded(false);
    }
  }, [doc, loadAnnotations]);

  // Handle Esc key to deactivate any active tool
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selectedTool) {
        setSelectedTool(null);
        window.getSelection()?.removeAllRanges();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [selectedTool, setSelectedTool]);

  // ---------- Duplicate detection helper ----------
  const findDuplicateAnnotation = (
    pageIndex: number,
    text: string,
    type: "highlight" | "note"
  ): Annotation | null => {
    const anns = annRef.current;
    return (
      anns.find(
        (a) =>
          a.page_index === pageIndex &&
          a.type === type &&
          a.text.trim() === text.trim()
      ) || null
    );
  };

  // ---------- Rectangle merging helper ----------
  const mergeRectsOnSameLine = (
    rects: Array<{ x: number; y: number; width: number; height: number }>
  ) => {
    if (rects.length === 0) return [];

    // Sort by y position, then by x
    const sorted = [...rects].sort((a, b) => {
      const yDiff = a.y - b.y;
      return Math.abs(yDiff) < 5 ? a.x - b.x : yDiff;
    });

    const merged: typeof rects = [];
    let current = { ...sorted[0] };

    for (let i = 1; i < sorted.length; i++) {
      const rect = sorted[i];
      // Check if on same line (y and height within 5px tolerance for better merging)
      const sameLine =
        Math.abs(rect.y - current.y) < 5 &&
        Math.abs(rect.height - current.height) < 5;

      if (sameLine) {
        // Merge by extending the current rectangle
        const newRight = Math.max(
          current.x + current.width,
          rect.x + rect.width
        );
        current.x = Math.min(current.x, rect.x);
        current.width = newRight - current.x;
        // Use average y and height for more accurate positioning
        current.y = (current.y + rect.y) / 2;
        current.height = (current.height + rect.height) / 2;
      } else {
        // Different line, push current and start new
        merged.push(current);
        current = { ...rect };
      }
    }
    merged.push(current);
    return merged;
  };

  // ---------- Subset detection helper ----------
  const isSubsetOfExistingHighlight = (
    pageIndex: number,
    newRects: Array<{ x: number; y: number; width: number; height: number }>
  ): boolean => {
    const anns = annRef.current;
    const existingHighlights = anns.filter(
      (a) => a.page_index === pageIndex && a.type === "highlight"
    );

    // Helper to check if rect1 is completely inside rect2
    const rectIsInside = (
      rect1: { x: number; y: number; width: number; height: number },
      rect2: { x: number; y: number; width: number; height: number }
    ): boolean => {
      return (
        rect1.x >= rect2.x &&
        rect1.y >= rect2.y &&
        rect1.x + rect1.width <= rect2.x + rect2.width &&
        rect1.y + rect1.height <= rect2.y + rect2.height
      );
    };

    // Check if ALL new rectangles are completely inside ANY single existing highlight
    for (const existing of existingHighlights) {
      // Get existing rects (multi-line) or fallback to single rect
      const existingRects = existing.position.rects || [
        {
          x: existing.position.x,
          y: existing.position.y,
          width: existing.position.width,
          height: existing.position.height,
        },
      ];

      // Check if all newRects are inside this existing highlight
      const allInside = newRects.every((newRect) =>
        existingRects.some((existingRect) =>
          rectIsInside(newRect, existingRect)
        )
      );

      if (allInside) {
        return true; // New selection is a subset
      }
    }

    return false; // Not a subset
  };

  // ---------- Rendering helpers (no blanket clear) ----------
  const renderAllAnnotations = () => {
    // Respect the suppression window
    if (
      Date.now() < suppressRenderUntil.current ||
      hoveringOverlayRef.current
    ) {
      // reschedule just after the window
      const delay = Math.max(1, suppressRenderUntil.current - Date.now() + 1);
      window.setTimeout(scheduleRender, delay);
      return;
    }

    const anyTextLayer = document.querySelector(".rpv-core__text-layer");
    if (!anyTextLayer) {
      setTimeout(() => scheduleRender(), 60);
      return;
    }

    const anns = annRef.current;
    if (!anns || anns.length === 0) {
      // Remove any leftover overlays
      document
        .querySelectorAll("[data-annotation-id]")
        .forEach((el) => el.remove());
      return;
    }

    // Build lookup of what we want rendered
    const wantedIds = new Set(anns.map((a) => a.id));

    // Gather existing overlays by id (any element that carries the id)
    const existingById = new Map<string, HTMLElement[]>();
    document
      .querySelectorAll<HTMLElement>("[data-annotation-id]")
      .forEach((el) => {
        const id = el.getAttribute("data-annotation-id")!;
        const list = existingById.get(id) || [];
        list.push(el);
        existingById.set(id, list);
      });

    // Create any missing overlays (id not present at all)
    let renderedCount = 0;
    anns.forEach((annotation) => {
      if (existingById.has(annotation.id)) return; // already present; don't re-create
      const textLayer = document.querySelector(
        `[data-testid="core__page-layer-${annotation.page_index}"] .rpv-core__text-layer`
      ) as HTMLElement | null;
      if (textLayer) {
        renderAnnotation(textLayer, annotation);
        renderedCount++;
      }
    });

    // Remove stale overlays (ids we no longer want); keep anything currently hovered to avoid flicker
    existingById.forEach((els, id) => {
      if (!wantedIds.has(id)) {
        els.forEach((el) => {
          if (!el.matches(":hover")) el.remove();
        });
      }
    });

    if (renderedCount > 0) {
      console.log(
        `✅ Rendered ${renderedCount}/${anns.length} annotations (delta)`
      );
    }
  };

  const scheduleRender = () =>
    requestAnimationFrame(() => renderAllAnnotations());

  // Wait a bit after zoom/page changes so pdf.js finishes layout
  const scheduleAfterLayout = (passes = 3, delay = 100) => {
    for (let i = 1; i <= passes; i++) setTimeout(scheduleRender, i * delay);
  };

  // Rebuild overlays when tool changes (so handlers attach)
  useEffect(() => {
    requestAnimationFrame(() => renderAllAnnotations());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTool]);

  // Also repaint when data changes
  useEffect(() => {
    scheduleRender();
  }, [annotations]);

  // Monitor DOM for text layer changes (zoom, scroll, page changes)
  useEffect(() => {
    if (!pdfLoaded) return;

    const viewer =
      (document.querySelector(".rpv-core__inner-pages") as HTMLElement) ||
      (document.querySelector(".rpv-core__viewer") as HTMLElement);
    if (!viewer) return;

    let rafId: number | null = null;
    const timerRef = renderTimerRef;

    const schedule = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        renderAllAnnotations();
        rafId = null;
      });
    };

    const debounceTo = (fn: () => void, delay = 80) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(fn, delay) as unknown as number;
    };

    // ✨ Only react to childList (structure) changes, not attribute/style churn
    const observer = new MutationObserver((mutations) => {
      if (mutations.some((m) => m.type === "childList")) {
        debounceTo(() => scheduleAfterLayout(1, 0), 80);
      }
    });

    observer.observe(viewer, {
      childList: true,
      subtree: true,
      // attributes: true,                 // ✨ removed
      // attributeFilter: ["style","class"]// ✨ removed
    });

    const handleScroll = () => debounceTo(() => scheduleAfterLayout(1, 0), 80);
    const handleResize = () => scheduleAfterLayout(2, 80);

    viewer.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("resize", handleResize);

    setTimeout(schedule, 0);

    return () => {
      observer.disconnect();
      viewer.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleResize);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null as unknown as number;
      }
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [pdfLoaded]);

  // Prevent text selection when drawing or erasing and set cursor
  useEffect(() => {
    const viewerContainer = document.querySelector(".rpv-core__viewer");
    if (!viewerContainer) return;

    const applyCursorToTextLayers = () => {
      const textLayers = document.querySelectorAll(".rpv-core__text-layer");
      textLayers.forEach((layer) => {
        if (selectedTool === "eraser") {
          (layer as HTMLElement).style.cursor = "pointer";
          (layer as HTMLElement).style.setProperty(
            "cursor",
            "pointer",
            "important"
          );
          // Also apply to all child elements (spans, divs, svgs)
          layer.querySelectorAll("*").forEach((child) => {
            (child as HTMLElement).style.cursor = "pointer";
            (child as HTMLElement).style.setProperty(
              "cursor",
              "pointer",
              "important"
            );
          });
        } else if (selectedTool === "draw") {
          (layer as HTMLElement).style.cursor = "crosshair";
          (layer as HTMLElement).style.setProperty(
            "cursor",
            "crosshair",
            "important"
          );
          // Also apply to all child elements (spans, divs, svgs)
          layer.querySelectorAll("*").forEach((child) => {
            (child as HTMLElement).style.cursor = "crosshair";
            (child as HTMLElement).style.setProperty(
              "cursor",
              "crosshair",
              "important"
            );
          });
        } else {
          (layer as HTMLElement).style.cursor = "";
          (layer as HTMLElement).style.removeProperty("cursor");
          // Reset all child elements
          layer.querySelectorAll("*").forEach((child) => {
            (child as HTMLElement).style.cursor = "";
            (child as HTMLElement).style.removeProperty("cursor");
          });
        }
      });
    };

    if (selectedTool === "draw" || selectedTool === "eraser") {
      (viewerContainer as HTMLElement).style.userSelect = "none";
      (viewerContainer as HTMLElement).style.webkitUserSelect = "none";

      // Apply cursor initially
      applyCursorToTextLayers();

      // Watch for new text layers being added
      const observer = new MutationObserver(() => {
        applyCursorToTextLayers();
      });

      observer.observe(viewerContainer, {
        childList: true,
        subtree: true,
      });

      return () => {
        observer.disconnect();
      };
    } else {
      (viewerContainer as HTMLElement).style.userSelect = "auto";
      (viewerContainer as HTMLElement).style.webkitUserSelect = "auto";
      applyCursorToTextLayers();
    }
  }, [selectedTool]);

  // ---------- Render single annotation ----------
  const renderAnnotation = (textLayer: HTMLElement, annotation: Annotation) => {
    if (!textLayer) return;

    const pageRect = textLayer.getBoundingClientRect();
    const pageWidth = pageRect.width;
    const pageHeight = pageRect.height;
    if (!pageWidth || !pageHeight) return;

    // === DRAWING ================================================================
    if (annotation.type === "draw" && annotation.drawing_path) {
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

      // parent of text layer (page container)
      const pageContainer = textLayer.parentElement;
      if (!pageContainer) return;

      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.style.position = "absolute";
      svg.style.left = `${left}px`;
      svg.style.top = `${top}px`;
      svg.style.width = `${width}px`;
      svg.style.height = `${height}px`;
      svg.style.pointerEvents = "auto";
      svg.style.zIndex = "10";
      svg.style.cursor = selectedTool === "eraser" ? "default" : "auto";
      svg.setAttribute("data-annotation-id", annotation.id);
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      svg.style.touchAction = "none";

      const relPath = scaledPath.map((p) => ({ x: p.x - left, y: p.y - top }));
      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path"
      );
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

      const hit = path.cloneNode() as SVGPathElement;
      hit.setAttribute("stroke", "transparent");
      hit.setAttribute("stroke-opacity", "1");
      hit.setAttribute("stroke-width", "20");
      hit.setAttribute("pointer-events", "stroke");
      hit.setAttribute("fill", "none");
      hit.setAttribute("stroke-linecap", "round");
      hit.setAttribute("stroke-linejoin", "round");
      hit.style.cursor = "pointer";

      // instant delete on eraser click
      hit.addEventListener("pointerdown", (e: PointerEvent) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        if (selectedToolRef.current === "eraser") {
          removeOverlaysInstant(annotation.id);
          hoveringOverlayRef.current = false;
          deleteAnnotation(annotation.id).finally(() => scheduleRender());
        }
      });

      svg.appendChild(path);
      svg.appendChild(hit);
      pageContainer.appendChild(svg);

      // hover guards (skip when eraser)
      const onEnter = () => {
        if (selectedToolRef.current !== "eraser")
          hoveringOverlayRef.current = true;
      };
      const onLeave = () => {
        if (selectedToolRef.current !== "eraser")
          hoveringOverlayRef.current = false;
      };
      hit.addEventListener("mouseenter", onEnter);
      hit.addEventListener("mouseleave", onLeave);
      svg.addEventListener("mouseenter", onEnter);
      svg.addEventListener("mouseleave", onLeave);

      // Floating toolbar (will be placed near the visible portion)
      const userInfo = getUserInfo(annotation.id);
      const timeAgo = formatTimeAgo(annotation.created_at);

      const toolbar = document.createElement("div");
      toolbar.className = "drawing-toolbar";
      toolbar.setAttribute("data-annotation-id", annotation.id);
      toolbar.style.position = "absolute";
      toolbar.style.opacity = "0";
      toolbar.style.pointerEvents = "none";
      toolbar.style.transition = "opacity 0.2s ease";
      toolbar.style.zIndex = "9999";
      toolbar.innerHTML = `
      <div style="
        display:flex;align-items:center;gap:8px;
        background-color: rgba(0,0,0,0.9); color:white;
        padding:6px 10px; border-radius:6px;
        font-size:12px; font-weight:500; white-space:nowrap;
        box-shadow:0 2px 8px rgba(0,0,0,0.3);
      ">
        <div style="
          width:20px;height:20px;border-radius:50%;
          background-color:${userInfo.color};color:white;
          font-size:10px;font-weight:700;display:flex;
          align-items:center;justify-content:center;border:2px solid white;
        ">${userInfo.initials}</div>
        <span>${userInfo.name} • ${timeAgo}</span>
      </div>
    `;
      pageContainer.appendChild(toolbar);

      // --- smart placement: keep toolbar near the visible part of the stroke
      const viewerEl =
        (document.querySelector(".rpv-core__inner-pages") as HTMLElement) ||
        (document.querySelector(".rpv-core__viewer") as HTMLElement);

      // ---- replace this function inside the DRAWING branch ----
      const positionToolbarNearVisible = () => {
        if (!viewerEl || !toolbar.isConnected) return;

        const pcRect = pageContainer.getBoundingClientRect();
        const viewerRect = viewerEl.getBoundingClientRect();

        // helper: is a viewport-space point inside the viewer?
        const inView = (x: number, y: number) =>
          x >= viewerRect.left &&
          x <= viewerRect.right &&
          y >= viewerRect.top &&
          y <= viewerRect.bottom;

        // helper: distance from point to a rect (0 if inside)
        const distToRect = (x: number, y: number, r: DOMRect) => {
          const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
          const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
          return Math.hypot(dx, dy);
        };

        // Build stroke points in *viewport* coordinates so we can test visibility.
        // relPath are SVG-local; convert to page coords -> viewport coords.
        // We already have `relPath` and the absolute svg top-left (left, top).
        const pointsVp = relPath.map((p) => {
          const pageX = left + p.x; // pageContainer local X
          const pageY = top + p.y; // pageContainer local Y
          const vpX = pcRect.left + pageX;
          const vpY = pcRect.top + pageY;
          return { x: vpX, y: vpY };
        });

        // 1) Try to pick the first point that is actually visible
        // (sample every Nth point for speed on long strokes)
        const step = Math.max(1, Math.floor(pointsVp.length / 200)); // cap ~200 checks
        let anchorVp: { x: number; y: number } | null = null;
        for (let i = 0; i < pointsVp.length; i += step) {
          const pt = pointsVp[i];
          if (inView(pt.x, pt.y)) {
            anchorVp = pt;
            break;
          }
        }

        // 2) If no point is inside, use the closest point to the viewer rect
        if (!anchorVp) {
          let best = { x: pointsVp[0].x, y: pointsVp[0].y };
          let bestD = distToRect(best.x, best.y, viewerRect);
          for (let i = step; i < pointsVp.length; i += step) {
            const pt = pointsVp[i];
            const d = distToRect(pt.x, pt.y, viewerRect);
            if (d < bestD) {
              best = pt;
              bestD = d;
            }
          }
          anchorVp = best;
        }

        // Convert chosen anchor from viewport -> pageContainer coordinates
        const anchorXpc = anchorVp.x - pcRect.left;
        const anchorYpc = anchorVp.y - pcRect.top;

        const pad = 8;
        const tbWidth = toolbar.offsetWidth || 160;
        const tbHeight = toolbar.offsetHeight || 28;

        // Try above the anchor; if clipped, flip below
        let leftPx = Math.round(anchorXpc - tbWidth / 2);
        let topPx = Math.round(anchorYpc - tbHeight - pad);

        // clamp horizontally
        leftPx = Math.max(0, Math.min(leftPx, pageRect.width - tbWidth));

        // vertical flip if not enough room
        if (topPx < 0) {
          topPx = Math.min(anchorYpc + pad, pageRect.height - tbHeight);
        }

        toolbar.style.left = `${leftPx}px`;
        toolbar.style.top = `${topPx}px`;
      };

      // initial placement
      positionToolbarNearVisible();

      // keep it glued as the page/viewport changes without global listeners
      const io =
        viewerEl &&
        new IntersectionObserver(() => positionToolbarNearVisible(), {
          root: viewerEl,
          threshold: [0, 1],
        });
      io && io.observe(svg);

      const ro =
        viewerEl && new ResizeObserver(() => positionToolbarNearVisible());
      ro && ro.observe(viewerEl);

      // show/hide with delay (recompute right before showing)
      let showTimeout: number | null = null;
      const showToolbar = () => {
        if (selectedToolRef.current !== "eraser") {
          positionToolbarNearVisible();
          showTimeout = window.setTimeout(() => {
            toolbar.style.opacity = "1";
          }, 1000);
        }
      };
      const hideToolbar = () => {
        if (showTimeout) {
          clearTimeout(showTimeout);
          showTimeout = null;
        }
        toolbar.style.opacity = "0";
      };

      hit.addEventListener("mouseenter", showToolbar);
      hit.addEventListener("mouseleave", hideToolbar);
      svg.addEventListener("mouseenter", showToolbar);
      svg.addEventListener("mouseleave", hideToolbar);

      // mild cleanup when the node is removed
      const mo = new MutationObserver(() => {
        if (!svg.isConnected) {
          io && io.disconnect();
          ro && ro.disconnect();
          mo.disconnect();
        }
      });
      mo.observe(pageContainer, { childList: true });

      return;
    }
    // === END DRAWING ============================================================

    // === HIGHLIGHT / NOTE =======================================================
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

    rectsToRender.forEach((rect) => {
      const left = rect.x * scaleX;
      const top = rect.y * scaleY;
      const width = rect.width * scaleX;
      const height = rect.height * scaleY;

      const el = document.createElement("div");
      el.style.position = "absolute";
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      el.style.pointerEvents = selectedTool === "eraser" ? "auto" : "none";
      el.style.cursor = "inherit";
      el.style.zIndex = "10";
      el.setAttribute("data-annotation-id", annotation.id);

      if (selectedTool === "eraser") {
        el.onpointerdown = (e) => {
          if ((e as PointerEvent).button !== 0) return;
          e.stopPropagation();
          e.preventDefault();
          if (selectedToolRef.current === "eraser") {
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

    const userInfo = getUserInfo(annotation.id);
    const timeAgo = formatTimeAgo(annotation.created_at);

    const leftHL = annotation.position.x * scaleX;
    const topHL = annotation.position.y * scaleY;
    const widthHL = annotation.position.width * scaleX;

    if (annotation.type === "highlight") {
      const lastRect = rectsToRender[rectsToRender.length - 1];
      const badgeLeft = lastRect.x * scaleX + lastRect.width * scaleX - 12;
      const badgeTop = lastRect.y * scaleY + lastRect.height * scaleY - 12;

      const badge = document.createElement("div");
      badge.className = "annotation-badge";
      badge.style.left = `${badgeLeft}px`;
      badge.style.top = `${badgeTop}px`;
      badge.style.backgroundColor = userInfo.color;
      badge.textContent = userInfo.initials;
      badge.setAttribute("data-annotation-id", annotation.id);
      badge.setAttribute("data-tooltip", `${userInfo.name} • ${timeAgo}`);

      const onBadgeEnter = () => {
        if (selectedToolRef.current !== "eraser")
          hoveringOverlayRef.current = true;
      };
      const onBadgeLeave = () => {
        if (selectedToolRef.current !== "eraser")
          hoveringOverlayRef.current = false;
      };
      badge.addEventListener("mouseenter", onBadgeEnter);
      badge.addEventListener("mouseleave", onBadgeLeave);

      pageContainer.appendChild(badge);
    }

    if (annotation.type === "note") {
      const noteBtn = document.createElement("button");
      noteBtn.type = "button";
      noteBtn.className = "pdf-note-btn";
      noteBtn.style.position = "absolute";
      noteBtn.style.left = `${leftHL + widthHL - 16}px`;
      noteBtn.style.top = `${topHL - 18}px`;
      noteBtn.style.pointerEvents = "auto";
      noteBtn.style.width = "36px";
      noteBtn.style.height = "36px";
      noteBtn.style.display = "flex";
      noteBtn.style.alignItems = "center";
      noteBtn.style.justifyContent = "center";
      noteBtn.style.zIndex = "9999";
      noteBtn.style.border = "none";
      noteBtn.style.borderRadius = "50%";
      noteBtn.style.backgroundColor = "#2196F3";
      noteBtn.style.color = "white";
      noteBtn.style.opacity = "0.85";
      noteBtn.style.boxShadow = "0 3px 8px rgba(0,0,0,0.3)";
      noteBtn.style.cursor = selectedTool === "eraser" ? "inherit" : "pointer";
      noteBtn.style.padding = "0";
      noteBtn.style.outline = "none";
      noteBtn.style.transition = "opacity 0.2s ease, box-shadow 0.2s ease";
      noteBtn.setAttribute("data-annotation-id", annotation.id);
      noteBtn.setAttribute("data-tooltip", `${userInfo.name} • ${timeAgo}`);
      noteBtn.innerHTML =
        '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';

      const noteBadge = document.createElement("div");
      noteBadge.className = "note-btn-badge";
      noteBadge.style.backgroundColor = userInfo.color;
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

      noteBtn.addEventListener(
        "pointerdown",
        (e) => {
          e.stopPropagation();
          e.preventDefault();
          suppressRenderUntil.current = Date.now() + 250;
          setActiveNote(annotation);
        },
        { capture: true }
      );

      pageContainer.appendChild(noteBtn);
    }
  };

  // Handle text selection for highlight and note
  useEffect(() => {
    if (selectedTool !== "highlight" && selectedTool !== "note") return;

    const handleMouseUp = () => {
      setTimeout(() => {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed) return;

        const selectedText = selection.toString().trim();
        if (!selectedText) return;

        const range = selection.getRangeAt(0);
        let element = range.commonAncestorContainer as HTMLElement;

        while (element && element !== document.body) {
          if (
            element.classList &&
            element.classList.contains("rpv-core__text-layer")
          ) {
            break;
          }
          element = element.parentElement as HTMLElement;
        }
        if (!element || !element.classList.contains("rpv-core__text-layer"))
          return;

        let pageContainer = element.parentElement;
        while (pageContainer && !pageContainer.hasAttribute("data-testid")) {
          pageContainer = pageContainer.parentElement;
        }

        let pageIndex = 0;
        if (pageContainer) {
          const testId = pageContainer.getAttribute("data-testid") || "";
          const match = testId.match(/core__page-layer-(\d+)/);
          if (match) pageIndex = parseInt(match[1]);
        }

        const pageRect = element.getBoundingClientRect();
        const rangeRect = range.getBoundingClientRect();

        // Get all client rects for multi-line selections
        const clientRects = Array.from(range.getClientRects());

        // Convert DOMRects to relative positions
        const rawRects = clientRects.map((rect) => ({
          x: rect.left - pageRect.left,
          y: rect.top - pageRect.top,
          width: rect.width,
          height: rect.height,
        }));

        // Merge rectangles on the same line
        const rects = mergeRectsOnSameLine(rawRects);

        const selData: SelectionData = {
          text: selectedText,
          pageIndex,
          rects: clientRects,
          boundingRect: rangeRect,
        };

        setSelectionData(selData);

        if (selectedTool === "highlight") {
          // Check if selection is a subset of existing highlight
          const isSubset = isSubsetOfExistingHighlight(pageIndex, rects);

          if (isSubset) {
            console.log("Selection is already highlighted (subset), skipping");
          } else {
            // Create new highlight (allows partial overlaps)
            const position = {
              x: rangeRect.left - pageRect.left,
              y: rangeRect.top - pageRect.top,
              width: rangeRect.width,
              height: rangeRect.height,
              pageWidth: pageRect.width,
              pageHeight: pageRect.height,
              rects,
            };

            addAnnotation({
              document: Number(id),
              page_index: pageIndex,
              type: "highlight",
              text: selectedText,
              position,
              color: "#FFD700",
            }).then(() => scheduleRender());
          }

          selection.removeAllRanges();
          // Don't deactivate highlight tool - keep it active for multiple highlights
        } else if (selectedTool === "note") {
          setShowNoteDialog(true);
        }
      }, 10);
    };

    document.addEventListener("mouseup", handleMouseUp);
    return () => document.removeEventListener("mouseup", handleMouseUp);
  }, [selectedTool, id, addAnnotation, setSelectedTool]);

  // Handle drawing
  useEffect(() => {
    if (selectedTool !== "draw") return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const textLayer = target.closest(".rpv-core__text-layer") as HTMLElement;
      if (!textLayer) return;

      e.preventDefault();

      let pageContainer = textLayer.parentElement;
      while (pageContainer && !pageContainer.hasAttribute("data-testid")) {
        pageContainer = pageContainer.parentElement;
      }

      let pageIndex = 0;
      if (pageContainer) {
        const testId = pageContainer.getAttribute("data-testid") || "";
        const match = testId.match(/core__page-layer-(\d+)/);
        if (match) pageIndex = parseInt(match[1]);
      }

      const rect = textLayer.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      setIsDrawing(true);
      setDrawingPageIndex(pageIndex);
      setDrawingTextLayer(textLayer);
      setCurrentDrawingPath([{ x, y }]);
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!isDrawing || !drawingTextLayer) return;
      e.preventDefault();

      const rect = drawingTextLayer.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      setCurrentDrawingPath((prev) => [...prev, { x, y }]);

      // Get page container to render preview above text
      const pageContainer = drawingTextLayer.parentElement;
      if (!pageContainer) return;

      const existingPreview = pageContainer.querySelector("#drawing-preview");
      if (existingPreview) existingPreview.remove();

      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.id = "drawing-preview";
      svg.style.position = "absolute";
      svg.style.left = "0";
      svg.style.top = "0";
      svg.style.width = "100%";
      svg.style.height = "100%";
      svg.style.pointerEvents = "none";
      svg.style.zIndex = "10";

      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path"
      );
      const pathData = [...currentDrawingPath, { x, y }]
        .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`)
        .join(" ");
      path.setAttribute("d", pathData);
      path.setAttribute("stroke", drawingColor);
      path.setAttribute("stroke-opacity", "1");
      path.setAttribute("stroke-width", String(drawingThickness));
      path.setAttribute("fill", "none");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");

      svg.appendChild(path);
      pageContainer.appendChild(svg);
    };

    const handleMouseUp = () => {
      if (
        !isDrawing ||
        currentDrawingPath.length < 2 ||
        drawingPageIndex === null ||
        !drawingTextLayer
      ) {
        setIsDrawing(false);
        setCurrentDrawingPath([]);
        setDrawingPageIndex(null);
        const pageContainer = drawingTextLayer?.parentElement;
        const preview = pageContainer?.querySelector("#drawing-preview");
        if (preview) preview.remove();
        setDrawingTextLayer(null);
        return;
      }

      const xs = currentDrawingPath.map((p) => p.x);
      const ys = currentDrawingPath.map((p) => p.y);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);

      const layerRect = drawingTextLayer.getBoundingClientRect();
      const position = {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
        pageWidth: layerRect.width,
        pageHeight: layerRect.height,
      };

      const pageContainerRef = drawingTextLayer.parentElement;

      // Remove preview immediately to prevent visual mismatch
      const preview = pageContainerRef?.querySelector("#drawing-preview");
      if (preview) preview.remove();

      addAnnotation({
        document: Number(id),
        page_index: drawingPageIndex,
        type: "draw",
        text: "Drawing",
        position,
        color: drawingColor,
        stroke_width: drawingThickness,
        drawing_path: currentDrawingPath,
      }).then(() => {
        scheduleRender();
      });

      setIsDrawing(false);
      setCurrentDrawingPath([]);
      setDrawingPageIndex(null);
      setDrawingTextLayer(null);
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);

    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [
    selectedTool,
    isDrawing,
    currentDrawingPath,
    drawingPageIndex,
    drawingTextLayer,
    drawingColor,
    drawingThickness,
    id,
    addAnnotation,
  ]);

  // Robust eraser hit-testing (draw paths + highlight/note rectangles)
  useEffect(() => {
    if (selectedTool !== "eraser") return;
    const viewer = document.querySelector(".rpv-core__viewer");
    if (!viewer) return;

    const pointToSegmentDist = (
      px: number,
      py: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number
    ) => {
      const dx = x2 - x1;
      const dy = y2 - y1;
      if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1);
      const t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
      const tt = Math.max(0, Math.min(1, t));
      const cx = x1 + dx * tt;
      const cy = y1 + dy * tt;
      return Math.hypot(px - cx, py - cy);
    };

    const handler = (evt: Event) => {
      const e = evt as PointerEvent;
      if (e.button !== 0) return;

      const el = document.elementFromPoint(
        e.clientX,
        e.clientY
      ) as HTMLElement | null;
      if (!el) return;

      const textLayer = el.closest(
        ".rpv-core__text-layer"
      ) as HTMLElement | null;
      if (!textLayer) return;

      let pageContainer = textLayer.parentElement;
      while (pageContainer && !pageContainer.hasAttribute("data-testid")) {
        pageContainer = pageContainer.parentElement;
      }
      if (!pageContainer) return;
      const testId = pageContainer.getAttribute("data-testid") || "";
      const match = testId.match(/core__page-layer-(\d+)/);
      if (!match) return;
      const pageIndex = parseInt(match[1]);

      const layerRect = textLayer.getBoundingClientRect();
      const px = e.clientX - layerRect.left;
      const py = e.clientY - layerRect.top;

      const anns = annRef.current;

      // 1) drawings
      const pageDraws = anns.filter(
        (a) => a.type === "draw" && a.page_index === pageIndex && a.drawing_path
      );
      for (const ann of pageDraws) {
        const scaleX = layerRect.width / ann.position.pageWidth;
        const scaleY = layerRect.height / ann.position.pageHeight;
        const pts = ann.drawing_path!.map((p) => ({
          x: p.x * scaleX,
          y: p.y * scaleY,
        }));

        let minDist = Infinity;
        for (let i = 0; i < pts.length - 1; i++) {
          const d = pointToSegmentDist(
            px,
            py,
            pts[i].x,
            pts[i].y,
            pts[i + 1].x,
            pts[i + 1].y
          );
          if (d < minDist) minDist = d;
        }

        const THRESHOLD = 12; // px
        if (minDist <= THRESHOLD) {
          // 🔧 PATCH START — instant erase feedback
          e.stopPropagation();
          e.preventDefault();
          removeOverlaysInstant(ann.id);
          hoveringOverlayRef.current = false;
          deleteAnnotation(ann.id).finally(() => scheduleRender());
          return;
          // 🔧 PATCH END
        }
      }

      // 2) rectangle (highlight/note)
      const pageRects = anns.filter(
        (a) =>
          (a.type === "highlight" || a.type === "note") &&
          a.page_index === pageIndex
      );
      for (const ann of pageRects) {
        const scaleX = layerRect.width / ann.position.pageWidth;
        const scaleY = layerRect.height / ann.position.pageHeight;
        const left = ann.position.x * scaleX;
        const top = ann.position.y * scaleY;
        const width = ann.position.width * scaleX;
        const height = ann.position.height * scaleY;

        const MARGIN = 3;
        const inside =
          px >= left - MARGIN &&
          px <= left + width + MARGIN &&
          py >= top - MARGIN &&
          py <= top + height + MARGIN;

        if (inside) {
          e.stopPropagation();
          e.preventDefault();
          deleteAnnotation(ann.id).then(() => scheduleRender());
          return;
        }
      }
    };

    viewer.addEventListener("pointerdown", handler, { capture: true });
    return () =>
      viewer.removeEventListener("pointerdown", handler, {
        capture: true,
      } as any);
  }, [selectedTool, deleteAnnotation]);

  const handleSaveNote = (note: string) => {
    if (!selectionData) return;

    const textLayer = document.querySelector(
      `[data-testid="core__page-layer-${selectionData.pageIndex}"] .rpv-core__text-layer`
    ) as HTMLElement;
    if (!textLayer) return;

    const pageRect = textLayer.getBoundingClientRect();
    const rangeRect = selectionData.boundingRect;

    // Convert DOMRects to relative positions for multi-line support
    const rawRects = Array.from(selectionData.rects).map((rect) => ({
      x: rect.left - pageRect.left,
      y: rect.top - pageRect.top,
      width: rect.width,
      height: rect.height,
    }));

    // Merge rectangles on the same line
    const rects = mergeRectsOnSameLine(rawRects);

    const position = {
      x: rangeRect.left - pageRect.left,
      y: rangeRect.top - pageRect.top,
      width: rangeRect.width,
      height: rangeRect.height,
      pageWidth: pageRect.width,
      pageHeight: pageRect.height,
      rects, // Include multi-line rectangles for notes too
    };

    // Check for duplicate note
    const duplicate = findDuplicateAnnotation(
      selectionData.pageIndex,
      selectionData.text,
      "note"
    );

    if (duplicate) {
      // Update existing note
      updateAnnotation(duplicate.id, { note }).then(() => scheduleRender());
      console.log("Updated existing note for the same text");
    } else {
      // Create new note
      addAnnotation({
        document: Number(id),
        page_index: selectionData.pageIndex,
        type: "note",
        text: selectionData.text,
        note,
        position,
        color: "#4A90E2",
      }).then(() => scheduleRender());
    }

    setShowNoteDialog(false);
    setSelectionData(null);
    setSelectedTool(null);
    window.getSelection()?.removeAllRanges();
  };

  if (!doc) return <div className="p-3">Loading…</div>;

  return (
    <div className="d-flex flex-column h-100">
      <style>{`
        .pdf-note-btn {
          transition: opacity 0.2s ease, box-shadow 0.2s ease;
        }
        .pdf-note-btn:hover {
          opacity: 1 !important;
          box-shadow: 0 4px 12px rgba(33, 150, 243, 0.5);
        }
        .pdf-note-btn:active {
          box-shadow: 0 2px 6px rgba(33, 150, 243, 0.4);
        }

        /* Annotation badge styles */
        .annotation-badge {
          position: absolute;
          width: 24px;
          height: 24px;
          border-radius: 50%;
          color: white;
          font-size: 10px;
          font-weight: 700;
          display: flex;
          align-items: center;
          justify-content: center;
          border: 2px solid white;
          box-shadow: 0 2px 6px rgba(0,0,0,0.2);
          cursor: pointer;
          z-index: 20;
          transition: transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
          user-select: none;
          opacity: 0.75;
        }

        .annotation-badge:hover {
          transform: scale(1.2);
          box-shadow: 0 3px 10px rgba(0,0,0,0.3);
          opacity: 1;
        }

        .annotation-badge:active {
          transform: scale(1.1);
        }

        /* Tooltip using pseudo-elements (no DOM changes on hover) */
        .annotation-badge::before,
        .pdf-note-btn::before {
          content: attr(data-tooltip);
          position: absolute;
          bottom: calc(100% + 4px);
          left: 50%;
          transform: translateX(-50%);
          background-color: rgba(0,0,0,0.9);
          color: white;
          padding: 4px 8px;
          border-radius: 4px;
          font-size: 11px;
          font-weight: 500;
          white-space: nowrap;
          box-shadow: 0 2px 8px rgba(0,0,0,0.2);
          pointer-events: none;
          opacity: 0;
          transition: opacity 0.15s ease 0.3s;
          z-index: 10000;
        }

        .annotation-badge:hover::before,
        .pdf-note-btn:hover::before {
          opacity: 1;
        }

        /* Note button badge (smaller, corner overlay) */
        .note-btn-badge {
          position: absolute;
          top: -6px;
          right: -6px;
          width: 20px;
          height: 20px;
          border-radius: 50%;
          color: white;
          font-size: 9px;
          font-weight: bold;
          display: flex;
          align-items: center;
          justify-content: center;
          border: 2px solid white;
          box-shadow: 0 2px 4px rgba(0,0,0,0.2);
          z-index: 1;
          pointer-events: none;
        }
      `}</style>
      <div className="border-bottom d-flex align-items-center justify-content-between p-2">
        <div>
          <button
            className="btn btn-sm btn-outline-secondary me-2"
            onClick={() => {
              console.log(
                "[ViewerPage] Back button clicked. fromFolderId:",
                fromFolderId,
                "fromViewMode:",
                fromViewMode
              );

              const fallback = (doc as any)?.folder ?? null;
              const folderId =
                typeof fromFolderId !== "undefined" ? fromFolderId : fallback;

              const to =
                folderId === null || typeof folderId === "undefined"
                  ? "/library"
                  : `/library/f/${folderId}`;

              // CRITICAL FIX: Pass viewMode in navigation state
              nav(to, { state: { viewMode: fromViewMode } });
            }}
          >
            ← Back
          </button>
          <strong>{doc.title}</strong>
        </div>
        <div className="small text-muted">{doc.mime}</div>
      </div>

      <div
        className="flex-fill position-relative"
        style={{
          minHeight: 0,
          cursor:
            selectedTool === "draw"
              ? "crosshair"
              : selectedTool === "eraser"
              ? "pointer"
              : "default",
        }}
      >
        <Worker workerUrl="https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js">
          <Viewer
            fileUrl={doc.file}
            plugins={[layoutPluginInstance]}
            defaultScale={SpecialZoomLevel.ActualSize}
            onDocumentLoad={() => {
              setPdfLoaded(true);
              setTimeout(scheduleRender, 0);
            }}
            onZoom={() => scheduleAfterLayout(3, 100)}
            onPageChange={() => scheduleAfterLayout(2, 80)}
          />
        </Worker>
      </div>

      {showNoteDialog && selectionData && (
        <NoteDialog
          selectedText={selectionData.text}
          onSave={handleSaveNote}
          onClose={() => {
            setShowNoteDialog(false);
            setSelectionData(null);
            setSelectedTool(null);
            window.getSelection()?.removeAllRanges();
          }}
        />
      )}

      {activeNote && (
        <div
          className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
          style={{ backgroundColor: "rgba(0,0,0,0.3)", zIndex: 9999 }}
          onClick={() => {
            setActiveNote(null);
            setIsEditingNote(false);
          }}
        >
          <div
            className="bg-white rounded-3 shadow"
            style={{ width: "360px", maxWidth: "90vw" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div
              className="d-flex justify-content-between align-items-center px-3 py-2"
              style={{ borderBottom: "1px solid #e9ecef" }}
            >
              <span style={{ fontSize: "0.9rem", fontWeight: 500 }}>Note</span>
              <button
                className="btn btn-sm p-0"
                onClick={() => {
                  setActiveNote(null);
                  setIsEditingNote(false);
                }}
                style={{
                  background: "none",
                  border: "none",
                  color: "#6c757d",
                  width: "24px",
                  height: "24px",
                  borderRadius: "50%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Content */}
            <div className="p-3">
              <div className="mb-2">
                <div
                  style={{
                    fontSize: "0.8125rem",
                    fontStyle: "italic",
                    color: "#6c757d",
                  }}
                >
                  "{activeNote.text.substring(0, 80)}
                  {activeNote.text.length > 80 ? "..." : ""}"
                </div>
              </div>

              {isEditingNote ? (
                <textarea
                  value={editedNoteText}
                  onChange={(e) => setEditedNoteText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      updateAnnotation(activeNote.id, {
                        note: editedNoteText,
                      }).then(() => {
                        scheduleRender();
                        setIsEditingNote(false);
                        setActiveNote(null);
                      });
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setIsEditingNote(false);
                    }
                  }}
                  className="form-control"
                  rows={3}
                  autoFocus
                  style={{
                    fontSize: "0.875rem",
                    border: "1px solid #dee2e6",
                    resize: "none",
                  }}
                />
              ) : (
                <div
                  className="p-2 rounded"
                  style={{
                    backgroundColor: "#E3F2FD",
                    borderLeft: "3px solid #2196F3",
                    fontSize: "0.875rem",
                    lineHeight: "1.5",
                    whiteSpace: "pre-wrap",
                    position: "relative",
                  }}
                >
                  {activeNote.note}
                  <button
                    className="btn btn-sm p-0"
                    onClick={() => {
                      setEditedNoteText(activeNote.note || "");
                      setIsEditingNote(true);
                    }}
                    style={{
                      position: "absolute",
                      top: "6px",
                      right: "6px",
                      background: "white",
                      border: "1px solid #dee2e6",
                      borderRadius: "4px",
                      width: "24px",
                      height: "24px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "#6c757d",
                    }}
                  >
                    <Pencil size={12} />
                  </button>
                </div>
              )}
            </div>

            {/* Footer */}
            <div
              className="d-flex justify-content-end gap-2 px-3 py-2"
              style={{ borderTop: "1px solid #e9ecef" }}
            >
              {isEditingNote ? (
                <button
                  className="btn btn-primary btn-sm d-flex align-items-center gap-1"
                  onClick={() => {
                    updateAnnotation(activeNote.id, {
                      note: editedNoteText,
                    }).then(() => {
                      scheduleRender();
                      setIsEditingNote(false);
                      setActiveNote(null);
                    });
                  }}
                  style={{
                    fontSize: "0.8125rem",
                    padding: "6px 14px",
                  }}
                >
                  <Check size={14} />
                  Update
                </button>
              ) : (
                <button
                  className="btn btn-outline-danger btn-sm d-flex align-items-center gap-1"
                  onClick={() => {
                    deleteAnnotation(activeNote.id).then(() =>
                      scheduleRender()
                    );
                    setActiveNote(null);
                  }}
                  style={{
                    fontSize: "0.8125rem",
                    padding: "6px 12px",
                  }}
                >
                  <Trash2 size={14} />
                  Delete
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showDrawingPicker && (
        <DrawingPicker
          color={drawingColor}
          thickness={drawingThickness}
          onColorChange={setDrawingColor}
          onThicknessChange={setDrawingThickness}
          onClose={() => setShowDrawingPicker(false)}
          anchorEl={drawButtonRef.current}
        />
      )}
    </div>
  );
}
