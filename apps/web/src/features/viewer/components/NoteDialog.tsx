import { useState } from "react";
import { X, Check } from "lucide-react";
import { useMobile } from "../../../hooks/useMobile";

interface NoteDialogProps {
  selectedText: string;
  onSave: (note: string) => void;
  onClose: () => void;
}

export function NoteDialog({ selectedText, onSave, onClose }: NoteDialogProps) {
  const { isMobile } = useMobile();
  const [note, setNote] = useState("");

  const handleSave = () => {
    if (note.trim()) {
      onSave(note);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSave();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  // Mobile: Full-screen modal
  if (isMobile) {
    return (
      <>
        {/* Backdrop */}
        <div
          className="position-fixed top-0 start-0 w-100 h-100"
          style={{
            backgroundColor: "rgba(0,0,0,0.5)",
            zIndex: 9999,
          }}
          onClick={onClose}
        />

        {/* Full-screen modal */}
        <div
          className="position-fixed top-0 start-0 w-100 h-100 bg-white d-flex flex-column"
          style={{
            zIndex: 10000,
            paddingTop: "env(safe-area-inset-top)",
            paddingBottom: "env(safe-area-inset-bottom)",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div
            className="d-flex align-items-center justify-content-between px-3 py-3"
            style={{ borderBottom: "1px solid #e9ecef" }}
          >
            <button
              className="btn btn-sm p-0"
              onClick={onClose}
              style={{
                background: "none",
                border: "none",
                color: "#6c757d",
                width: "32px",
                height: "32px",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <X size={20} />
            </button>
            <h6 className="mb-0" style={{ fontSize: "1rem", fontWeight: 600 }}>
              Add Note
            </h6>
            <button
              className="btn btn-primary btn-sm d-flex align-items-center gap-1"
              onClick={handleSave}
              disabled={!note.trim()}
              style={{
                fontSize: "0.875rem",
                padding: "6px 16px",
                borderRadius: "8px",
              }}
            >
              <Check size={16} />
              Save
            </button>
          </div>

          {/* Content */}
          <div className="flex-fill p-3 overflow-auto">
            <div className="mb-3">
              <label className="form-label text-muted" style={{ fontSize: "0.8125rem", fontWeight: 500 }}>
                Selected text
              </label>
              <div
                className="p-2 rounded"
                style={{
                  fontSize: "0.875rem",
                  fontStyle: "italic",
                  color: "#6c757d",
                  backgroundColor: "#f8f9fa",
                  border: "1px solid #e9ecef",
                }}
              >
                "{selectedText.substring(0, 150)}
                {selectedText.length > 150 ? "..." : ""}"
              </div>
            </div>

            <div>
              <label className="form-label" style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                Your note
              </label>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Write your note here..."
                className="form-control"
                rows={8}
                autoFocus
                style={{
                  fontSize: "0.9375rem",
                  border: "2px solid #e9ecef",
                  borderRadius: "12px",
                  resize: "none",
                  padding: "12px",
                }}
              />
            </div>
          </div>
        </div>
      </>
    );
  }

  // Desktop: Centered modal
  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
      style={{ backgroundColor: "rgba(0,0,0,0.3)", zIndex: 9999 }}
      onClick={onClose}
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
            onClick={onClose}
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
              "{selectedText.substring(0, 80)}
              {selectedText.length > 80 ? "..." : ""}"
            </div>
          </div>

          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Your note..."
            className="form-control"
            rows={3}
            autoFocus
            style={{
              fontSize: "0.875rem",
              border: "1px solid #dee2e6",
              resize: "none",
            }}
          />
        </div>

        {/* Footer */}
        <div
          className="d-flex justify-content-end px-3 py-2"
          style={{ borderTop: "1px solid #e9ecef" }}
        >
          <button
            className="btn btn-primary btn-sm d-flex align-items-center gap-1"
            onClick={handleSave}
            disabled={!note.trim()}
            style={{
              fontSize: "0.8125rem",
              padding: "6px 14px",
            }}
          >
            <Check size={14} />
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
