import { useState } from "react";
import { X, Check } from "lucide-react";

interface NoteDialogProps {
  selectedText: string;
  onSave: (note: string) => void;
  onClose: () => void;
}

export function NoteDialog({ selectedText, onSave, onClose }: NoteDialogProps) {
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
