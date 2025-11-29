import { X, Pencil, Check, Trash2 } from "lucide-react";
import type { Annotation } from "../types/annotations";
import { useMobile } from "../../../hooks/useMobile";

interface ActiveNoteModalProps {
  activeNote: Annotation;
  isEditingNote: boolean;
  editedNoteText: string;
  onClose: () => void;
  onEditTextChange: (text: string) => void;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onUpdate: () => void;
  onDelete: () => void;
}

export function ActiveNoteModal({
  activeNote,
  isEditingNote,
  editedNoteText,
  onClose,
  onEditTextChange,
  onStartEdit,
  onCancelEdit,
  onUpdate,
  onDelete,
}: ActiveNoteModalProps) {
  const { isMobile } = useMobile();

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
              onClick={isEditingNote ? onCancelEdit : onClose}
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
              {isEditingNote ? "Edit Note" : "View Note"}
            </h6>
            <div style={{ width: "32px" }} /> {/* Spacer for alignment */}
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
                "{activeNote.text.substring(0, 150)}
                {activeNote.text.length > 150 ? "..." : ""}"
              </div>
            </div>

            <div>
              <div className="d-flex align-items-center justify-content-between mb-2">
                <label className="form-label mb-0" style={{ fontSize: "0.875rem", fontWeight: 500 }}>
                  Note
                </label>
                {!isEditingNote && (
                  <button
                    className="btn btn-sm btn-light d-flex align-items-center gap-1"
                    onClick={onStartEdit}
                    style={{
                      fontSize: "0.8125rem",
                      padding: "4px 12px",
                      borderRadius: "8px",
                    }}
                  >
                    <Pencil size={14} />
                    Edit
                  </button>
                )}
              </div>

              {isEditingNote ? (
                <textarea
                  value={editedNoteText}
                  onChange={(e) => onEditTextChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      onUpdate();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      onCancelEdit();
                    }
                  }}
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
              ) : (
                <div
                  className="p-3 rounded"
                  style={{
                    backgroundColor: "#E3F2FD",
                    borderLeft: "3px solid #2196F3",
                    fontSize: "0.9375rem",
                    lineHeight: "1.6",
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {activeNote.note}
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div
            className="d-flex gap-2 px-3 py-3"
            style={{ borderTop: "1px solid #e9ecef" }}
          >
            {isEditingNote ? (
              <button
                className="btn btn-primary w-100 d-flex align-items-center justify-content-center gap-2"
                onClick={onUpdate}
                style={{
                  fontSize: "0.9375rem",
                  padding: "12px",
                  borderRadius: "12px",
                  fontWeight: 600,
                }}
              >
                <Check size={18} />
                Save Changes
              </button>
            ) : (
              <button
                className="btn btn-outline-danger w-100 d-flex align-items-center justify-content-center gap-2"
                onClick={onDelete}
                style={{
                  fontSize: "0.9375rem",
                  padding: "12px",
                  borderRadius: "12px",
                  fontWeight: 600,
                }}
              >
                <Trash2 size={18} />
                Delete Note
              </button>
            )}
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
              "{activeNote.text.substring(0, 80)}
              {activeNote.text.length > 80 ? "..." : ""}"
            </div>
          </div>

          {isEditingNote ? (
            <textarea
              value={editedNoteText}
              onChange={(e) => onEditTextChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  onUpdate();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  onCancelEdit();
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
                onClick={onStartEdit}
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
              onClick={onUpdate}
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
              onClick={onDelete}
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
  );
}
