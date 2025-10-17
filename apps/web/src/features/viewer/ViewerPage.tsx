import { useEffect, useState, useRef } from "react";
import { useParams, Link } from "react-router-dom";
import type { Document as DocType } from "../../lib/api";
import { getDocument } from "../../lib/api";

import { Worker, Viewer, SpecialZoomLevel } from "@react-pdf-viewer/core";
import type { Plugin, PluginOnTextLayerRender } from "@react-pdf-viewer/core";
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
  const [renderKey, setRenderKey] = useState(0); // Force re-render

  const {
    annotations,
    selectedTool,
    setSelectedTool,
    loadAnnotations,
    addAnnotation,
    deleteAnnotation,
  } = useAnnotations(Number(id));

  // Store annotations in ref so plugin can access latest value
  const annotationsRef = useRef<Annotation[]>([]);

  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  // Custom plugin to render annotations on text layer
  const annotationPlugin = (): Plugin => {
    const onTextLayerRender = (e: PluginOnTextLayerRender) => {
      const ele = e as any; // Type workaround
      const container = ele.container;

      // Add null check
      if (!container) {
        console.warn("Container not found in text layer render");
        return;
      }

      const pageAnnotations = annotationsRef.current.filter(
        (ann) => ann.pageIndex === ele.pageIndex
      );

      if (pageAnnotations.length === 0) return;

      // Clear existing annotation elements first
      try {
        const existingAnnotations = container.querySelectorAll(
          "[data-annotation-id]"
        );
        existingAnnotations.forEach((el: HTMLElement) => el.remove());
      } catch (error) {
        console.error("Error clearing annotations:", error);
        return;
      }

      pageAnnotations.forEach((annotation) => {
        try {
          const pageWidth = container.offsetWidth;
          const pageHeight = container.offsetHeight;

          if (!pageWidth || !pageHeight) {
            console.warn("Invalid page dimensions");
            return;
          }

          const scaleX = pageWidth / annotation.position.pageWidth;
          const scaleY = pageHeight / annotation.position.pageHeight;

          const left = annotation.position.x * scaleX;
          const top = annotation.position.y * scaleY;
          const width = annotation.position.width * scaleX;
          const height = annotation.position.height * scaleY;

          // Create annotation element
          const annotationEl = document.createElement("div");
          annotationEl.style.position = "absolute";
          annotationEl.style.left = `${left}px`;
          annotationEl.style.top = `${top}px`;
          annotationEl.style.width = `${width}px`;
          annotationEl.style.height = `${height}px`;
          annotationEl.style.pointerEvents = "none";
          annotationEl.style.zIndex = "1";
          annotationEl.setAttribute("data-annotation-id", annotation.id);

          // Highlight overlay
          if (annotation.type === "highlight") {
            const highlight = document.createElement("div");
            highlight.style.position = "absolute";
            highlight.style.inset = "0";
            highlight.style.backgroundColor = annotation.color || "#FFEB3B";
            highlight.style.opacity = "0.4";
            annotationEl.appendChild(highlight);
          }

          // Note with icon
          if (annotation.type === "note") {
            const noteOverlay = document.createElement("div");
            noteOverlay.style.position = "absolute";
            noteOverlay.style.inset = "0";
            noteOverlay.style.backgroundColor = annotation.color || "#2196F3";
            noteOverlay.style.opacity = "0.3";
            annotationEl.appendChild(noteOverlay);

            const noteBtn = document.createElement("button");
            noteBtn.className =
              "btn btn-primary btn-sm rounded-circle p-1 shadow";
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
            noteBtn.onclick = () => setActiveNote(annotation);
            annotationEl.appendChild(noteBtn);
          }

          // Append marker
          if (annotation.type === "append") {
            const appendOverlay = document.createElement("div");
            appendOverlay.style.position = "absolute";
            appendOverlay.style.inset = "0";
            appendOverlay.style.backgroundColor = annotation.color || "#4CAF50";
            appendOverlay.style.opacity = "0.3";
            annotationEl.appendChild(appendOverlay);

            const appendBadge = document.createElement("div");
            appendBadge.className = "badge bg-success shadow";
            appendBadge.style.position = "absolute";
            appendBadge.style.right = "-36px";
            appendBadge.style.top = "0";
            appendBadge.style.pointerEvents = "auto";
            appendBadge.innerHTML =
              '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>';
            annotationEl.appendChild(appendBadge);
          }

          container.appendChild(annotationEl);
        } catch (error) {
          console.error("Error rendering annotation:", error);
        }
      });
    };

    return {
      onTextLayerRender,
    };
  };

  const layoutPluginInstance = defaultLayoutPlugin();
  const annotationPluginInstance = annotationPlugin();

  useEffect(() => {
    (async () => {
      const document = await getDocument(Number(id));
      setDoc(document);
    })();
  }, [id]);

  useEffect(() => {
    if (doc) {
      loadAnnotations();
    }
  }, [doc, loadAnnotations]);

  // Force viewer to re-render text layers when annotations change
  useEffect(() => {
    if (annotations.length > 0) {
      // Trigger re-render of all text layers
      const textLayers = document.querySelectorAll(".rpv-core__text-layer");
      textLayers.forEach((layer) => {
        const event = new CustomEvent("annotationsChanged");
        layer.dispatchEvent(event);
      });

      // Force plugin to re-run by triggering scroll event
      const viewer = document.querySelector(".rpv-core__viewer");
      if (viewer) {
        viewer.dispatchEvent(new Event("scroll"));
      }
    }
  }, [annotations]);

  // Handle text selection
  useEffect(() => {
    if (!selectedTool) return;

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

        const pageWrapper = element.closest(".rpv-core__page-layer");
        if (!pageWrapper) {
          return;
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
          const newAnnotation = addAnnotation({
            documentId: Number(id),
            pageIndex,
            type: "highlight",
            text: selectedText,
            position,
            color: "#FFEB3B",
          });

          // Manually render this annotation immediately
          setTimeout(() => {
            const textLayer = element;
            if (textLayer) {
              renderAnnotationOnLayer(textLayer, newAnnotation);
            }
          }, 50);

          selection.removeAllRanges();
          setSelectedTool(null);
        } else if (selectedTool === "note") {
          setShowNoteDialog(true);
        } else if (selectedTool === "append") {
          const newAnnotation = addAnnotation({
            documentId: Number(id),
            pageIndex,
            type: "append",
            text: selectedText,
            position,
            color: "#4CAF50",
          });

          // Manually render this annotation immediately
          setTimeout(() => {
            const textLayer = element;
            if (textLayer) {
              renderAnnotationOnLayer(textLayer, newAnnotation);
            }
          }, 50);

          selection.removeAllRanges();
          setSelectedTool(null);
        }
      }, 10);
    };

    document.addEventListener("mouseup", handleMouseUp);
    return () => document.removeEventListener("mouseup", handleMouseUp);
  }, [selectedTool, id, addAnnotation, setSelectedTool]);

  // Helper function to render annotation on a specific layer
  const renderAnnotationOnLayer = (
    textLayer: HTMLElement | null,
    annotation: Annotation
  ) => {
    if (!textLayer) {
      console.warn("Text layer not found for annotation");
      return;
    }

    try {
      const pageWidth = textLayer.offsetWidth;
      const pageHeight = textLayer.offsetHeight;

      if (!pageWidth || !pageHeight) {
        console.warn("Invalid text layer dimensions");
        return;
      }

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
      annotationEl.style.pointerEvents = "none";
      annotationEl.style.zIndex = "1";
      annotationEl.setAttribute("data-annotation-id", annotation.id);

      if (annotation.type === "highlight") {
        const highlight = document.createElement("div");
        highlight.style.position = "absolute";
        highlight.style.inset = "0";
        highlight.style.backgroundColor = annotation.color || "#FFEB3B";
        highlight.style.opacity = "0.4";
        annotationEl.appendChild(highlight);
      } else if (annotation.type === "note") {
        const noteOverlay = document.createElement("div");
        noteOverlay.style.position = "absolute";
        noteOverlay.style.inset = "0";
        noteOverlay.style.backgroundColor = annotation.color || "#2196F3";
        noteOverlay.style.opacity = "0.3";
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
        noteBtn.onclick = () => setActiveNote(annotation);
        annotationEl.appendChild(noteBtn);
      } else if (annotation.type === "append") {
        const appendOverlay = document.createElement("div");
        appendOverlay.style.position = "absolute";
        appendOverlay.style.inset = "0";
        appendOverlay.style.backgroundColor = annotation.color || "#4CAF50";
        appendOverlay.style.opacity = "0.3";
        annotationEl.appendChild(appendOverlay);

        const appendBadge = document.createElement("div");
        appendBadge.className = "badge bg-success shadow";
        appendBadge.style.position = "absolute";
        appendBadge.style.right = "-36px";
        appendBadge.style.top = "0";
        appendBadge.style.pointerEvents = "auto";
        appendBadge.innerHTML =
          '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>';
        annotationEl.appendChild(appendBadge);
      }

      textLayer.appendChild(annotationEl);
    } catch (error) {
      console.error("Error in renderAnnotationOnLayer:", error);
    }
  };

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

    const newAnnotation = addAnnotation({
      documentId: Number(id),
      pageIndex: selectionData.pageIndex,
      type: "note",
      text: selectionData.text,
      note,
      position,
      color: "#2196F3",
    });

    // Manually render this annotation immediately
    setTimeout(() => {
      renderAnnotationOnLayer(textLayer, newAnnotation);
    }, 50);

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

      <div className="flex-fill" style={{ minHeight: 0 }}>
        <Worker workerUrl="https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js">
          <Viewer
            key={renderKey}
            fileUrl={doc.file}
            plugins={[layoutPluginInstance, annotationPluginInstance]}
            defaultScale={SpecialZoomLevel.PageWidth}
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

      {/* Note Popup */}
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
