import { X, Minimize2, Maximize2 } from "lucide-react";
import { useState } from "react";
import type { UploadItem } from "../types/upload";
import { UploadProgressItem } from "./UploadProgressItem";

export type { UploadItem };

interface UploadProgressModalProps {
  uploads: UploadItem[];
  onRemove: (id: number) => void;
  onRetry: (id: number) => void;
  onCancel: (id: number) => void;
  onClose: () => void;
}

export function UploadProgressModal({
  uploads,
  onRemove,
  onRetry,
  onCancel,
  onClose,
}: UploadProgressModalProps) {
  const [isMinimized, setIsMinimized] = useState(false);

  if (uploads.length === 0) {
    return null;
  }

  const activeUploads = uploads.filter(
    (u) => u.status !== "completed" && u.status !== "failed"
  );
  const completedUploads = uploads.filter((u) => u.status === "completed");
  const failedUploads = uploads.filter((u) => u.status === "failed");

  return (
    <div
      className="position-absolute bg-white border rounded shadow-lg"
      style={{
        top: 110,
        right: 16,
        width: 384,
        maxHeight: 500,
        zIndex: 1050,
        overflow: "hidden",
      }}
    >
      {/* Header */}
      <div className="px-3 py-2 bg-light border-bottom d-flex justify-content-between align-items-center">
        <div className="d-flex align-items-center gap-2">
          <h6 className="mb-0 fw-semibold" style={{ fontSize: "0.875rem" }}>
            Uploads
          </h6>
          <span style={{ fontSize: "0.75rem", color: "#6c757d" }}>
            ({activeUploads.length} active, {completedUploads.length} completed
            {failedUploads.length > 0 && `, ${failedUploads.length} failed`})
          </span>
        </div>
        <div className="d-flex align-items-center gap-1">
          <button
            onClick={() => setIsMinimized(!isMinimized)}
            className="btn btn-sm btn-light border-0 p-1"
            title={isMinimized ? "Maximize" : "Minimize"}
            style={{ width: 24, height: 24 }}
          >
            {isMinimized ? <Maximize2 size={14} /> : <Minimize2 size={14} />}
          </button>
          <button
            onClick={onClose}
            className="btn btn-sm btn-light border-0 p-1"
            title="Close"
            style={{ width: 24, height: 24 }}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Upload list - scrollable */}
      {!isMinimized && (
        <div className="overflow-auto" style={{ maxHeight: 400 }}>
          {uploads.map((upload) => (
            <UploadProgressItem
              key={upload.id}
              upload={upload}
              onRemove={onRemove}
              onRetry={onRetry}
              onCancel={onCancel}
            />
          ))}
        </div>
      )}
    </div>
  );
}
