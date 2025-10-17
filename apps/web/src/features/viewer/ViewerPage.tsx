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

    // Debounced render function
    const debouncedRender = () => {
      if (renderTimerRef.current) {
        clearTimeout(renderTimerRef.current);
      }
      renderTimerRef.current = setTimeout(() => {
        renderAllAnnotations();
      }, 150);
    };

    // MutationObserver to detect when text layers are added/modified
    const observer = new MutationObserver(() => {
      debouncedRender();
    });

    observer.observe(viewer, {
      childList: true,
      subtree: true,
    });

    // Also listen to scroll and resize
    const handleScroll = debouncedRender;
    const handleResize = debouncedRender;

    viewer.addEventListener("scroll", handleScroll);
    window.addEventListener("resize", handleResize);

    // Initial render
    debouncedRender();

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
        `[data-testid="core__page-layer-${annotation.page_index}"] .rpv-core__text-layer` // Changed from pageIndex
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
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.style.position = "absolute";
      svg.style.left = "0";
      svg.style.top = "0";
      svg.style.width = "100%";
      svg.style.height = "100%";
      svg.style.pointerEvents = "auto";
      svg.style.zIndex = "2";
      svg.style.cursor = selectedTool === "eraser" ? "pointer" : "default";
      svg.setAttribute("data-annotation-id", annotation.id);

      const scaleX = pageWidth / annotation.position.pageWidth;
      const scaleY = pageHeight / annotation.position.pageHeight;

      const path = document.createElementNS(
        "http://www.w3.org/2000/svg",
        "path"
      );
      const pathData = annotation.drawing_path
        .map((point, index) => {
          const x = point.x * scaleX;
          const y = point.y * scaleY;
          return `${index === 0 ? "M" : "L"} ${x} ${y}`;
        })
        .join(" ");

      path.setAttribute("d", pathData);
      path.setAttribute("stroke", annotation.color || "#DC2626");
      path.setAttribute("stroke-width", "4");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");

      svg.appendChild(path);

      if (selectedTool === "eraser") {
        svg.onclick = (e) => {
          e.stopPropagation();
          deleteAnnotation(annotation.id);
        };
      }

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

      const preview = drawingTextLayer.querySelector("#drawing-preview");
      if (preview) preview.remove();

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

      addAnnotation({
        document: Number(id),
        page_index: drawingPageIndex,
        type: "draw",
        text: "Drawing",
        position,
        color: "#DC2626",
        drawing_path: currentDrawingPath,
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
            defaultScale={SpecialZoomLevel.PageWidth}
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
