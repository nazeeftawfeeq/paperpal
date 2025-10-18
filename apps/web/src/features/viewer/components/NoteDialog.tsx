import { useState } from "react";
import { X, Save } from "lucide-react";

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

  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
      style={{ backgroundColor: "rgba(0,0,0,0.5)", zIndex: 9999 }}
      onClick={onClose}
    >
      <div
        className="bg-white rounded shadow-lg p-4"
        style={{ width: "400px", maxWidth: "90vw" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="d-flex justify-content-between align-items-center mb-3">
          <h5 className="mb-0">Add Note</h5>
          <button
            className="btn btn-sm btn-link text-secondary"
            onClick={onClose}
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
            "{selectedText.substring(0, 100)}
            {selectedText.length > 100 ? "..." : ""}"
          </p>
        </div>

        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Enter your note..."
          className="form-control mb-3"
          rows={4}
          autoFocus
        />

        <div className="d-flex justify-content-end gap-2">
          <button className="btn btn-sm btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-sm btn-primary d-flex align-items-center gap-2"
            onClick={handleSave}
            disabled={!note.trim()}
          >
            <Save size={16} />
            Save Note
          </button>
        </div>
      </div>
    </div>
  );
}
