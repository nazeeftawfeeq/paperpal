import { useState, useEffect } from "react";
import { MessageSquare, Bookmark, X } from "lucide-react";
import type { Annotation, ToolType } from "../types/annotations";

interface AnnotationLayerProps {
  annotations: Annotation[];
  onDeleteAnnotation: (id: string) => void;
  // Pass selected tool from parent (useAnnotations requires a documentId)
  selectedTool?: ToolType | null;
}

export function AnnotationLayer({
  annotations,
  onDeleteAnnotation,
  selectedTool,
}: AnnotationLayerProps) {
  const [activeNote, setActiveNote] = useState<Annotation | null>(null);
  const [, forceUpdate] = useState({});

  // Force re-render on scroll/zoom to update annotation positions
  useEffect(() => {
    const handleUpdate = () => forceUpdate({});
    const viewerContainer =
      (document.querySelector(".rpv-core__inner-pages") as HTMLElement) ||
      (document.querySelector(".rpv-core__viewer") as HTMLElement);

    if (viewerContainer) {
      viewerContainer.addEventListener("scroll", handleUpdate);
      window.addEventListener("resize", handleUpdate);
      return () => {
        viewerContainer.removeEventListener("scroll", handleUpdate);
        window.removeEventListener("resize", handleUpdate);
      };
    }
  }, []);

  // Apply page-wide classes during draw/erase to prevent text-selection flash
  // and to keep pointer events off underlying PDF text.
  useEffect(() => {
    const viewerRoot =
      (document.querySelector(".rpv-core__inner-pages") as HTMLElement) ||
      (document.querySelector(".rpv-core__viewer") as HTMLElement);
    if (!viewerRoot) return;

    viewerRoot.classList.remove("sk-no-select", "sk-erasing", "sk-drawing");

    if (selectedTool === "eraser") {
      viewerRoot.classList.add("sk-no-select", "sk-erasing");
    } else if (selectedTool === "draw") {
      viewerRoot.classList.add("sk-no-select", "sk-drawing");
    }
  }, [selectedTool]);

  return (
    <>
      {/* Render annotations on each page */}
      {annotations.map((annotation) => {
        // Find the page using react-pdf-viewer's structure
        const pageElement = document.querySelector(
          `[data-testid="core__page-layer-${annotation.page_index}"]`
        );

        if (!pageElement) return null;

        // Find the text layer within this page to position relative to it
        const textLayer = pageElement.querySelector(
          ".rpv-core__text-layer"
        ) as HTMLElement;
        if (!textLayer) return null;

        // Calculate scaled position
        const pageRect = textLayer.getBoundingClientRect();
        const currentPageWidth = pageRect.width;
        const currentPageHeight = pageRect.height;

        const scaleX = currentPageWidth / annotation.position.pageWidth;
        const scaleY = currentPageHeight / annotation.position.pageHeight;

        const left = annotation.position.x * scaleX;
        const top = annotation.position.y * scaleY;
        const width = annotation.position.width * scaleX;
        const height = annotation.position.height * scaleY;

        return (
          <div
            key={annotation.id}
            // Base overlay container sits on the "highlight" layer (z:20).
            // Drawing overlays (if you render them here) should use z:30, and UI pills/buttons z:40.
            style={{
              position: "absolute",
              left: `${left}px`,
              top: `${top}px`,
              width: `${width}px`,
              height: `${height}px`,
              pointerEvents: "none",
              zIndex: 20, // highlight/note layer
            }}
          >
            {/* Highlight overlay */}
            {annotation.type === "highlight" && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  backgroundColor: annotation.color || "#FFEB3B",
                  opacity: 0.4,
                  pointerEvents: "none",
                  borderRadius: 2,
                }}
              />
            )}

            {/* Note with icon */}
            {annotation.type === "note" && (
              <>
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    backgroundColor: annotation.color || "#2196F3",
                    opacity: 0.3,
                    pointerEvents: "none",
                    borderRadius: 2,
                  }}
                />
                <button
                  onClick={() => setActiveNote(annotation)}
                  className="btn btn-primary btn-sm rounded-circle p-1 shadow sk-tip" // sk-tip = tiny tooltip style
                  data-tooltip="View note"
                  style={{
                    position: "absolute",
                    right: "-32px",
                    top: "0",
                    pointerEvents: "auto",
                    width: "28px",
                    height: "28px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    zIndex: 40, // UI layer above overlays
                  }}
                  title="" // use our custom tooltip instead of native title
                >
                  <MessageSquare size={14} />
                </button>
              </>
            )}

            {/* Append marker */}
            {annotation.type === "append" && (
              <>
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    backgroundColor: annotation.color || "#4CAF50",
                    opacity: 0.3,
                    pointerEvents: "none",
                    borderRadius: 2,
                  }}
                />
                <div
                  className="badge bg-success shadow sk-tip"
                  data-tooltip="Append marker"
                  style={{
                    position: "absolute",
                    right: "-36px",
                    top: "0",
                    pointerEvents: "auto",
                    zIndex: 40, // UI layer
                  }}
                  title=""
                >
                  <Bookmark size={12} />
                </div>
              </>
            )}
          </div>
        );
      })}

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
                className="btn btn-sm btn-link text-secondary"
                onClick={() => setActiveNote(null)}
              >
                <X size={20} />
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
                  onDeleteAnnotation(activeNote.id);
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
    </>
  );
}
