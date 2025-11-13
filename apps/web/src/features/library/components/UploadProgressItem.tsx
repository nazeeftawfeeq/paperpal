import { X, FileText, RotateCw } from "lucide-react";
import type { UploadItem } from "../types/upload";
import { formatDistanceToNow } from "date-fns";

interface UploadProgressItemProps {
  upload: UploadItem;
  onRemove: (id: number) => void;
  onRetry: (id: number) => void;
  onCancel: (id: number) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getStatusText(status: UploadItem["status"]) {
  switch (status) {
    case "pending":
    case "extracting":
      return "Extracting text";
    case "ocr":
      return "Running OCR";
    case "metadata":
      return "Extracting metadata";
    case "summarizing":
      return "Generating summary";
    case "embeddings":
      return "Generating embeddings";
    case "completed":
      return "Done";
    case "failed":
      return "Failed";
  }
}

function getProgressColor(status: UploadItem["status"]) {
  switch (status) {
    case "completed":
      return "#0d6efd"; // Bootstrap primary blue
    case "failed":
      return "#dc3545"; // Bootstrap danger red
    default:
      return "#0d6efd"; // Bootstrap primary blue
  }
}

export function UploadProgressItem({
  upload,
  onRemove,
  onRetry,
  onCancel,
}: UploadProgressItemProps) {
  const isActive = upload.status !== "completed" && upload.status !== "failed";
  const statusText = getStatusText(upload.status);
  const progressColor = getProgressColor(upload.status);

  return (
    <div
      className="d-flex align-items-start gap-3 py-2 px-2"
      style={{ borderBottom: "1px solid #e9ecef" }}
    >
      {/* File Icon */}
      <div
        className="d-flex align-items-center justify-content-center flex-shrink-0"
        style={{
          width: 32,
          height: 32,
          backgroundColor: "#f8f9fa",
          borderRadius: 4,
        }}
      >
        <FileText size={18} color="#6c757d" />
      </div>

      {/* Content */}
      <div className="flex-grow-1" style={{ minWidth: 0 }}>
        {/* Filename and Cancel */}
        <div className="d-flex align-items-center justify-content-between gap-2 mb-1">
          <span
            className="text-truncate"
            style={{ fontSize: "0.875rem", fontWeight: 500, color: "#212529" }}
          >
            {upload.filename}
          </span>
          <button
            onClick={() =>
              isActive ? onCancel(upload.id) : onRemove(upload.id)
            }
            className="btn btn-sm p-0 border-0 bg-transparent flex-shrink-0"
            title={isActive ? "Cancel" : "Remove"}
            style={{ width: 20, height: 20 }}
          >
            <X size={16} color="#6c757d" />
          </button>
        </div>

        {/* Status and Progress */}
        <div className="d-flex align-items-center gap-2 mb-1">
          <span style={{ fontSize: "0.75rem", color: "#6c757d" }}>
            {statusText}...{upload.progress}%
          </span>
        </div>

        {/* Progress Bar */}
        <div
          className="position-relative mb-1"
          style={{
            width: "100%",
            height: 3,
            backgroundColor: "#e9ecef",
            borderRadius: 2,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              height: "100%",
              width: `${upload.progress}%`,
              backgroundColor: progressColor,
              transition: "width 0.3s ease-out",
            }}
          />
        </div>

        {/* File Size and Time */}
        <div className="d-flex align-items-center justify-content-between">
          <span style={{ fontSize: "0.75rem", color: "#6c757d" }}>
            {formatFileSize(upload.fileSize)} • Started{" "}
            {formatDistanceToNow(upload.startedAt, { addSuffix: true })}
          </span>

          {upload.status === "failed" && (
            <button
              onClick={() => onRetry(upload.id)}
              className="btn btn-link p-0 text-decoration-none d-flex align-items-center gap-1"
              style={{ fontSize: "0.75rem" }}
            >
              <RotateCw size={12} />
              Retry
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
