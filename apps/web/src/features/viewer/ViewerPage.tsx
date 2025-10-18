import { useEffect, useState, useRef } from "react";
import { useParams, Link } from "react-router-dom";
import type { Document as DocType } from "../../lib/api";
import { getDocument } from "../../lib/api";

import { Worker, Viewer, SpecialZoomLevel } from "@react-pdf-viewer/core";
import { defaultLayoutPlugin } from "@react-pdf-viewer/default-layout";
import "@react-pdf-viewer/core/lib/styles/index.css";
import "@react-pdf-viewer/default-layout/lib/styles/index.css";

import { useAnnotations } from "./hooks/useAnnotations";
import { AnnotationToolbar } from "./components/AnnotationToolbar";
import { NoteDialog } from "./components/NoteDialog";
import type { SelectionData, Annotation } from "./types/annotations";
import { MessageSquare } from "lucide-react";

export default function ViewerPage() {
  const { id } = useParams();
  const [doc, setDoc] = useState<DocType | null>(null);
  const [selectionData, setSelectionData] = useState<SelectionData | null>(
    null
  );
  const [showNoteDialog, setShowNoteDialog] = useState(false);
  const [activeNote, setActiveNote] = useState<Annotation | null>(null);
  const [pdfLoaded, setPdfLoaded] = useState(false);
  const renderTimerRef = useRef<number | null>(null);

  // Drawing state
  const [isDrawing, setIsDrawing] = useState(false);
  const [currentDrawingPath, setCurrentDrawingPath] = useState<
    { x: number; y: number }[]
  >([]);
  const [drawingPageIndex, setDrawingPageIndex] = useState<number | null>(null);
  const [drawingTextLayer, setDrawingTextLayer] = useState<HTMLElement | null>(
    null
  );

  const {
    annotations,
    selectedTool,
    setSelectedTool,
    loadAnnotations,
    addAnnotation,
    deleteAnnotation,
  } = useAnnotations(Number(id));

  const layoutPluginInstance = defaultLayoutPlugin();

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

  // Monitor DOM for text layer changes (zoom, scroll, page changes)
  useEffect(() => {
    if (!pdfLoaded) return;

    const viewer = document.querySelector(".rpv-core__viewer");
    if (!viewer) return;

    // Track if we're currently rendering to prevent duplicate renders
    let isRendering = false;

    // Immediate render function
    const renderImmediately = () => {
      if (isRendering) return;
      isRendering = true;
      renderAllAnnotations();
      // Reset after render completes
      requestAnimationFrame(() => {
        isRendering = false;
      });
    };

    // Debounced render function (for scroll only)
    const debouncedRender = () => {
      if (renderTimerRef.current) {
        clearTimeout(renderTimerRef.current);
      }
      renderTimerRef.current = setTimeout(() => {
        renderAllAnnotations();
      }, 100);
    };

    // MutationObserver - smart detection
    const observer = new MutationObserver((mutations) => {
      // Check if text layers are being added/removed (zoom event)
      const hasTextLayerChange = mutations.some((mutation) =>
        Array.from(mutation.addedNodes).some(
          (node) =>
            node instanceof HTMLElement &&
            (node.classList?.contains("rpv-core__text-layer") ||
              node.querySelector(".rpv-core__text-layer"))
        )
      );

      if (hasTextLayerChange) {
        // Zoom detected - render immediately
        console.log("🔍 Zoom detected - immediate render");
        renderImmediately();
        return;
      }

      // Check if it's our own annotation being added
      const isOwnAnnotation = mutations.some((mutation) =>
        Array.from(mutation.addedNodes).some(
          (node) =>
            node instanceof HTMLElement &&
            node.hasAttribute("data-annotation-id")
        )
      );

      if (isOwnAnnotation) {
        // Our annotation - don't re-render
        return;
      }

      // Everything else gets debounced
      debouncedRender();
    });

    observer.observe(viewer, {
      childList: true,
      subtree: true,
    });

    // Debounced scroll (can stay debounced)
    const handleScroll = debouncedRender;

    // Immediate resize (user expects instant feedback)
    const handleResize = renderImmediately;

    viewer.addEventListener("scroll", handleScroll);
    window.addEventListener("resize", handleResize);

    // Initial render
    renderImmediately();

    return () => {
      observer.disconnect();
      viewer.removeEventListener("scroll", handleScroll);
      window.removeEventListener("resize", handleResize);
      if (renderTimerRef.current) {
        window.clearTimeout(renderTimerRef.current);
      }
    };
  }, [pdfLoaded, annotations, selectedTool]);

  // Prevent text selection when drawing
  useEffect(() => {
    const viewerContainer = document.querySelector(".rpv-core__viewer");
    if (selectedTool === "draw" && viewerContainer) {
      (viewerContainer as HTMLElement).style.userSelect = "none";
      (viewerContainer as HTMLElement).style.webkitUserSelect = "none";
    } else if (viewerContainer) {
      (viewerContainer as HTMLElement).style.userSelect = "auto";
      (viewerContainer as HTMLElement).style.webkitUserSelect = "auto";
    }
  }, [selectedTool]);

  // Render all annotations
  const renderAllAnnotations = () => {
    // Clear existing annotations first
    document
      .querySelectorAll("[data-annotation-id]")
      .forEach((el) => el.remove());

    if (annotations.length === 0) return;

    let renderedCount = 0;

    annotations.forEach((annotation) => {
      const textLayer = document.querySelector(
        `[data-testid="core__page-layer-${annotation.page_index}"] .rpv-core__text-layer`
      ) as HTMLElement;

      if (textLayer) {
        renderAnnotation(textLayer, annotation);
        renderedCount++;
      }
    });

    if (renderedCount > 0) {
      console.log(
        `✅ Rendered ${renderedCount}/${annotations.length} annotations`
      );
    }
  };

  // Render single annotation
  const renderAnnotation = (textLayer: HTMLElement, annotation: Annotation) => {
    if (!textLayer) return;

    const pageWidth = textLayer.offsetWidth;
    const pageHeight = textLayer.offsetHeight;

    if (!pageWidth || !pageHeight) return;

    // Handle drawing annotations
    if (annotation.type === "draw" && annotation.drawing_path) {
      const scaleX = pageWidth / annotation.position.pageWidth;
      const scaleY = pageHeight / annotation.position.pageHeight;

      // Calculate the actual bounding box of the drawing (in page coords)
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

      // Add padding for stroke width and click area
      const padding = 20;
      const left = Math.max(0, minX - padding);
      const top = Math.max(0, minY - padding);
      const width = Math.min(pageWidth - left, maxX - minX + padding * 2);
      const height = Math.min(pageHeight - top, maxY - minY + padding * 2);

      // Create SVG bounded to the drawing area only. Use a 0-origin viewBox
      // and convert path coordinates to be relative to that box so hit-testing
      // is deterministic.
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.style.position = "absolute";
      svg.style.left = `${left}px`;
      svg.style.top = `${top}px`;
      svg.style.width = `${width}px`;
      svg.style.height = `${height}px`;
      // Allow pointer events on the SVG only when the eraser is active so
      // it doesn't block selection/notes/highlight interactions otherwise.
      svg.style.pointerEvents = selectedTool === "eraser" ? "auto" : "none";
      // Raise z-index to ensure drawing overlays sit above text layers and
      // other annotations for reliable hit-testing when enabled.
      svg.style.zIndex = "1000";
      svg.style.cursor = selectedTool === "eraser" ? "default" : "auto";
      svg.setAttribute("data-annotation-id", annotation.id);
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

      // Create the visible path using coordinates relative to the svg box
      const relPath = scaledPath.map((p) => ({ x: p.x - left, y: p.y - top }));
      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path"
      );
      const pathData = relPath
        .map(
          (point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`
        )
        .join(" ");

      path.setAttribute("d", pathData);
      // Ensure the visible path does not capture pointer events so the
      // invisible (wider) path can reliably receive hits.
      path.setAttribute("pointer-events", "none");
      path.setAttribute("stroke", annotation.color || "#DC2626");
      path.setAttribute("stroke-width", "4");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");

      // Invisible wider path for better click detection. Use SVG attribute
      // for pointer-events which is more reliable than CSS on SVG children.
      const invisiblePath = path.cloneNode() as SVGPathElement;
      // Use an actual stroke color with zero opacity instead of 'transparent'.
      // Some browsers ignore pointer-events on elements with 'transparent'
      // color. Using stroke-opacity=0 keeps the stroke visually invisible but
      // still hittable by pointer-events='stroke'.
      invisiblePath.setAttribute("stroke", "black");
      invisiblePath.setAttribute("stroke-opacity", "0");
      invisiblePath.setAttribute("stroke-width", "16");
      // Use 'stroke' pointer-events to hit the stroke area. 'visibleStroke'
      // can be flaky with fully-transparent colors in some browsers.
      invisiblePath.setAttribute(
        "pointer-events",
        selectedTool === "eraser" ? "stroke" : "none"
      );
      invisiblePath.setAttribute("fill", "none");
      invisiblePath.style.cursor =
        selectedTool === "eraser" ? "pointer" : "default";

      // Make pointer interactions more reliable across browsers/devtools by
      // listening to pointerdown and guarding for the primary button.
      // Also ensure the svg doesn't block touch/pointer handling.
      svg.style.touchAction = "none";
      invisiblePath.addEventListener("pointerdown", (e: PointerEvent) => {
        // Only handle primary (usually left) button
        if ((e as PointerEvent).button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        if (selectedTool === "eraser") {
          console.log("🗑️ Deleting drawing annotation:", annotation.id);
          deleteAnnotation(annotation.id);
        }
      });

      // Append the visible path first, then the invisible hit-target so the
      // invisible path sits above it and receives pointer events.
      svg.appendChild(path);
      svg.appendChild(invisiblePath);
      textLayer.appendChild(svg);
      return;
    }

    // Handle highlight and note annotations
    const scaleX = pageWidth / annotation.position.pageWidth;
    const scaleY = pageHeight / annotation.position.pageHeight;

    const left = annotation.position.x * scaleX;
    const top = annotation.position.y * scaleY;
    const width = annotation.position.width * scaleX;
    const height = annotation.position.height * scaleY;

    const annotationEl = document.createElement("div");
    annotationEl.style.position = "absolute";
    annotationEl.style.left = `${left}px`;
    annotationEl.style.top = `${top}px`;
    annotationEl.style.width = `${width}px`;
    annotationEl.style.height = `${height}px`;
    annotationEl.style.pointerEvents = "auto";
    annotationEl.style.zIndex = "1";
    annotationEl.style.cursor =
      selectedTool === "eraser" ? "pointer" : "default";
    annotationEl.setAttribute("data-annotation-id", annotation.id);

    if (selectedTool === "eraser") {
      annotationEl.onclick = (e) => {
        e.stopPropagation();
        e.preventDefault();
        console.log("🗑️ Deleting annotation:", annotation.id);
        deleteAnnotation(annotation.id);
      };
    }

    if (annotation.type === "highlight") {
      const highlight = document.createElement("div");
      highlight.style.position = "absolute";
      highlight.style.inset = "0";
      highlight.style.backgroundColor = annotation.color || "#FFD700";
      highlight.style.opacity = "0.8";
      highlight.style.pointerEvents = "none";
      annotationEl.appendChild(highlight);
    }

    if (annotation.type === "note") {
      const noteOverlay = document.createElement("div");
      noteOverlay.style.position = "absolute";
      noteOverlay.style.inset = "0";
      noteOverlay.style.backgroundColor = annotation.color || "#1E88E5";
      noteOverlay.style.opacity = "0.75";
      noteOverlay.style.pointerEvents = "none";
      annotationEl.appendChild(noteOverlay);

      const noteBtn = document.createElement("button");
      noteBtn.className = "btn btn-primary btn-sm rounded-circle p-1 shadow";
      noteBtn.style.position = "absolute";
      noteBtn.style.right = "-32px";
      noteBtn.style.top = "0";
      noteBtn.style.pointerEvents = "auto";
      noteBtn.style.width = "28px";
      noteBtn.style.height = "28px";
      noteBtn.style.display = "flex";
      noteBtn.style.alignItems = "center";
      noteBtn.style.justifyContent = "center";
      noteBtn.innerHTML =
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';
      noteBtn.onclick = (e) => {
        e.stopPropagation();
        setActiveNote(annotation);
      };
      annotationEl.appendChild(noteBtn);
    }

    textLayer.appendChild(annotationEl);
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

        if (!element || !element.classList.contains("rpv-core__text-layer")) {
          return;
        }

        let pageContainer = element.parentElement;
        while (pageContainer && !pageContainer.hasAttribute("data-testid")) {
          pageContainer = pageContainer.parentElement;
        }

        let pageIndex = 0;
        if (pageContainer) {
          const testId = pageContainer.getAttribute("data-testid") || "";
          const match = testId.match(/core__page-layer-(\d+)/);
          if (match) {
            pageIndex = parseInt(match[1]);
          }
        }

        const pageRect = element.getBoundingClientRect();
        const rangeRect = range.getBoundingClientRect();

        const position = {
          x: rangeRect.left - pageRect.left,
          y: rangeRect.top - pageRect.top,
          width: rangeRect.width,
          height: rangeRect.height,
          pageWidth: pageRect.width,
          pageHeight: pageRect.height,
        };

        const selData: SelectionData = {
          text: selectedText,
          pageIndex,
          rects: [rangeRect],
          boundingRect: rangeRect,
        };

        setSelectionData(selData);

        if (selectedTool === "highlight") {
          addAnnotation({
            document: Number(id),
            page_index: pageIndex,
            type: "highlight",
            text: selectedText,
            position,
            color: "#FFD700",
          });

          selection.removeAllRanges();
          setSelectedTool(null);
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
        if (match) {
          pageIndex = parseInt(match[1]);
        }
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

      const existingPreview =
        drawingTextLayer.querySelector("#drawing-preview");
      if (existingPreview) {
        existingPreview.remove();
      }

      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.id = "drawing-preview";
      svg.style.position = "absolute";
      svg.style.left = "0";
      svg.style.top = "0";
      svg.style.width = "100%";
      svg.style.height = "100%";
      svg.style.pointerEvents = "none";
      svg.style.zIndex = "999";

      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path"
      );
      const pathData = [...currentDrawingPath, { x, y }]
        .map(
          (point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`
        )
        .join(" ");

      path.setAttribute("d", pathData);
      path.setAttribute("stroke", "#DC2626");
      path.setAttribute("stroke-width", "3");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");

      svg.appendChild(path);
      drawingTextLayer.appendChild(svg);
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
        setDrawingTextLayer(null);

        if (drawingTextLayer) {
          const preview = drawingTextLayer.querySelector("#drawing-preview");
          if (preview) preview.remove();
        }
        return;
      }

      // DON'T remove preview immediately - keep it visible

      const xs = currentDrawingPath.map((p) => p.x);
      const ys = currentDrawingPath.map((p) => p.y);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);

      const position = {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
        pageWidth: drawingTextLayer.offsetWidth,
        pageHeight: drawingTextLayer.offsetHeight,
      };

      const textLayerRef = drawingTextLayer;

      addAnnotation({
        document: Number(id),
        page_index: drawingPageIndex,
        type: "draw",
        text: "Drawing",
        position,
        color: "#DC2626",
        drawing_path: currentDrawingPath,
      }).then(() => {
        // Remove preview AFTER annotation is added
        setTimeout(() => {
          const preview = textLayerRef?.querySelector("#drawing-preview");
          if (preview) preview.remove();
        }, 50);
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
    id,
    addAnnotation,
  ]);

  // Robust eraser hit-testing: when eraser is selected, listen for pointer
  // events on the viewer and perform geometric hit-testing against stored
  // drawing paths. This avoids relying on SVG hit-testing which can be
  // flaky across browsers / devtools modes.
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
      // compute squared distance from point to segment
      const dx = x2 - x1;
      const dy = y2 - y1;
      if (dx === 0 && dy === 0) {
        const vx = px - x1;
        const vy = py - y1;
        return Math.hypot(vx, vy);
      }
      const t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
      const tt = Math.max(0, Math.min(1, t));
      const cx = x1 + dx * tt;
      const cy = y1 + dy * tt;
      return Math.hypot(px - cx, py - cy);
    };

    const handler = (evt: Event) => {
      const e = evt as PointerEvent;
      // Only handle primary button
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

      // find page index
      let pageContainer = textLayer.parentElement;
      while (pageContainer && !pageContainer.hasAttribute("data-testid")) {
        pageContainer = pageContainer.parentElement;
      }
      if (!pageContainer) return;
      const testId = pageContainer.getAttribute("data-testid") || "";
      const match = testId.match(/core__page-layer-(\d+)/);
      if (!match) return;
      const pageIndex = parseInt(match[1]);

      // coords relative to text layer
      const rect = textLayer.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      // check all draw annotations on this page
      const pageDraws = annotations.filter(
        (a) => a.type === "draw" && a.page_index === pageIndex && a.drawing_path
      );

      for (const ann of pageDraws) {
        const scaleX = textLayer.offsetWidth / ann.position.pageWidth;
        const scaleY = textLayer.offsetHeight / ann.position.pageHeight;
        const pts = ann.drawing_path!.map((p) => ({
          x: p.x * scaleX,
          y: p.y * scaleY,
        }));

        // compute min distance to any segment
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

        const THRESHOLD = 12; // pixels
        if (minDist <= THRESHOLD) {
          e.stopPropagation();
          e.preventDefault();
          console.log(
            "🗑️ Eraser hit-test deleting drawing annotation:",
            ann.id,
            "dist=",
            minDist
          );
          deleteAnnotation(ann.id);
          return;
        }
      }
    };

    viewer.addEventListener("pointerdown", handler);
    return () => viewer.removeEventListener("pointerdown", handler);
  }, [selectedTool, annotations, deleteAnnotation]);

  const handleSaveNote = (note: string) => {
    if (!selectionData) return;

    const textLayer = document.querySelector(
      `[data-testid="core__page-layer-${selectionData.pageIndex}"] .rpv-core__text-layer`
    ) as HTMLElement;
    if (!textLayer) return;

    const pageRect = textLayer.getBoundingClientRect();
    const rangeRect = selectionData.boundingRect;

    const position = {
      x: rangeRect.left - pageRect.left,
      y: rangeRect.top - pageRect.top,
      width: rangeRect.width,
      height: rangeRect.height,
      pageWidth: pageRect.width,
      pageHeight: pageRect.height,
    };

    addAnnotation({
      document: Number(id),
      page_index: selectionData.pageIndex,
      type: "note",
      text: selectionData.text,
      note,
      position,
      color: "#1E88E5",
    });

    setShowNoteDialog(false);
    setSelectionData(null);
    setSelectedTool(null);
    window.getSelection()?.removeAllRanges();
  };

  if (!doc) return <div className="p-3">Loading…</div>;

  return (
    <div className="d-flex flex-column h-100">
      <div className="border-bottom d-flex align-items-center justify-content-between p-2">
        <div>
          <Link to="/library" className="btn btn-sm btn-outline-secondary me-2">
            ← Back
          </Link>
          <strong>{doc.title}</strong>
        </div>
        <div className="small text-muted">{doc.mime}</div>
      </div>

      <AnnotationToolbar
        selectedTool={selectedTool}
        onToolSelect={setSelectedTool}
      />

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
              console.log("📄 PDF loaded");
              setPdfLoaded(true);
            }}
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
          style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 9999 }}
          onClick={() => setActiveNote(null)}
        >
          <div
            className="bg-white rounded shadow-lg p-4"
            style={{ width: "400px", maxWidth: "90vw" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h5 className="mb-0 d-flex align-items-center gap-2">
                <MessageSquare size={20} className="text-primary" />
                Note
              </h5>
              <button
                className="btn btn-sm btn-link text-secondary p-0"
                onClick={() => setActiveNote(null)}
              >
                ×
              </button>
            </div>

            <div className="mb-3">
              <small className="text-muted">Selected text:</small>
              <p
                className="small bg-light p-2 rounded mt-1"
                style={{ fontStyle: "italic" }}
              >
                "{activeNote.text.substring(0, 100)}
                {activeNote.text.length > 100 ? "..." : ""}"
              </p>

              <small className="text-muted">Your note:</small>
              <div
                className="p-3 mt-1 rounded"
                style={{
                  backgroundColor: "#E3F2FD",
                  borderLeft: "4px solid #2196F3",
                }}
              >
                {activeNote.note}
              </div>
            </div>

            <div className="d-flex justify-content-between gap-2">
              <button
                className="btn btn-sm btn-danger"
                onClick={() => {
                  deleteAnnotation(activeNote.id);
                  setActiveNote(null);
                }}
              >
                Delete
              </button>
              <button
                className="btn btn-sm btn-secondary"
                onClick={() => setActiveNote(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
