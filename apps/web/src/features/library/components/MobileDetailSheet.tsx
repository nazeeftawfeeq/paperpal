import { useEffect, useRef } from "react";
import type { Document } from "../../../lib/api";
import { FileText } from "lucide-react";

interface MobileDetailSheetProps {
  isOpen: boolean;
  onClose: () => void;
  document: Document | null;
}

/**
 * Bottom sheet for displaying document details on mobile
 * Slides up from bottom with backdrop
 */
export function MobileDetailSheet({
  isOpen,
  onClose,
  document: doc,
}: MobileDetailSheetProps) {
  const contentRef = useRef<HTMLDivElement>(null);

  // Prevent body scroll when sheet is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isOpen]);

  // Reset scroll position when sheet opens
  useEffect(() => {
    if (isOpen && contentRef.current) {
      contentRef.current.scrollTop = 0;
    }
  }, [isOpen]);

  if (!doc) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        className={`position-fixed d-md-none ${isOpen ? "d-block" : "d-none"}`}
        style={{
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "rgba(0, 0, 0, 0.5)",
          zIndex: 1045,
        }}
        onClick={onClose}
      />

      {/* Bottom Sheet */}
      <div
        className={`position-fixed d-md-none ${
          isOpen ? "mobile-sheet-open" : ""
        }`}
        style={{
          left: 0,
          right: 0,
          bottom: 0,
          maxHeight: "85vh",
          backgroundColor: "#fff",
          borderRadius: "16px 16px 0 0",
          boxShadow: "0 -4px 24px rgba(0,0,0,0.15)",
          zIndex: 1046,
          transform: isOpen ? "translateY(0)" : "translateY(100%)",
          transition: "transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
          paddingBottom: "env(safe-area-inset-bottom)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Drag handle */}
        <div
          className="d-flex justify-content-center pt-2 pb-3"
          style={{ flexShrink: 0, cursor: "pointer" }}
          onClick={onClose}
        >
          <div
            style={{
              width: 36,
              height: 4,
              backgroundColor: "#d1d5db",
              borderRadius: 2,
            }}
          />
        </div>

        {/* Content - scrollable */}
        <div
          ref={contentRef}
          className="px-4 pb-4"
          style={{
            overflowY: "auto",
            maxHeight: "calc(85vh - 60px)",
            flexGrow: 1,
          }}
        >
          {/* Title with icon */}
          <div className="d-flex align-items-start gap-3 mb-4">
            <div
              className="d-flex align-items-center justify-content-center flex-shrink-0"
              style={{
                width: 48,
                height: 48,
                borderRadius: 12,
                backgroundColor: "#e3f2fd",
              }}
            >
              <FileText size={24} className="text-primary" />
            </div>
            <div className="flex-grow-1 min-width-0">
              <h5 className="mb-1 fw-bold" style={{ fontSize: "1.125rem", lineHeight: 1.3 }}>
                {doc.extracted_title || doc.title || "Untitled"}
              </h5>
            </div>
          </div>

          {/* Metadata */}
          <div className="d-flex flex-column gap-3">
            {doc.author && (
              <div className="p-3 rounded" style={{ backgroundColor: "#f8f9fa" }}>
                <div
                  className="text-muted fw-semibold mb-1"
                  style={{ fontSize: "0.75rem", letterSpacing: "0.3px" }}
                >
                  AUTHOR
                </div>
                <div className="fw-medium" style={{ fontSize: "0.9375rem", color: "#212529" }}>
                  {doc.author}
                </div>
              </div>
            )}

            <div className="d-flex gap-2">
              {doc.publication_year && (
                <div className="flex-fill p-3 rounded" style={{ backgroundColor: "#f8f9fa" }}>
                  <div
                    className="text-muted fw-semibold mb-1"
                    style={{ fontSize: "0.75rem", letterSpacing: "0.3px" }}
                  >
                    YEAR
                  </div>
                  <div className="fw-medium" style={{ fontSize: "0.9375rem", color: "#212529" }}>
                    {doc.publication_year}
                  </div>
                </div>
              )}

              {doc.size_bytes && (
                <div className="flex-fill p-3 rounded" style={{ backgroundColor: "#f8f9fa" }}>
                  <div
                    className="text-muted fw-semibold mb-1"
                    style={{ fontSize: "0.75rem", letterSpacing: "0.3px" }}
                  >
                    SIZE
                  </div>
                  <div className="fw-medium" style={{ fontSize: "0.9375rem", color: "#212529" }}>
                    {(doc.size_bytes / (1024 * 1024)).toFixed(2)} MB
                  </div>
                </div>
              )}
            </div>

            {doc.created_at && (
              <div className="p-3 rounded" style={{ backgroundColor: "#f8f9fa" }}>
                <div
                  className="text-muted fw-semibold mb-1"
                  style={{ fontSize: "0.75rem", letterSpacing: "0.3px" }}
                >
                  DATE ADDED
                </div>
                <div className="fw-medium" style={{ fontSize: "0.9375rem", color: "#212529" }}>
                  {new Date(doc.created_at).toLocaleDateString('en-US', {
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric'
                  })}
                </div>
              </div>
            )}

            {doc.summary && (
              <div className="p-3 rounded" style={{ backgroundColor: "#f0f7ff", border: "1px solid #e3f2fd" }}>
                <div
                  className="text-primary fw-semibold mb-2"
                  style={{ fontSize: "0.75rem", letterSpacing: "0.3px" }}
                >
                  SUMMARY
                </div>
                <div
                  style={{
                    fontSize: "0.9375rem",
                    lineHeight: "1.6",
                    color: "#374151",
                  }}
                >
                  {doc.summary}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
