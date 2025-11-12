import { X, Upload, FileText, Search, Bot, CheckCircle, XCircle, RotateCw } from "lucide-react";
import { UploadItem } from "./UploadProgressModal";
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

function getStatusConfig(status: UploadItem["status"]) {
  switch (status) {
    case "pending":
      return {
        icon: Upload,
        text: "Uploading...",
        color: "bg-blue-500",
        iconColor: "text-blue-600",
      };
    case "extracting":
      return {
        icon: FileText,
        text: "Extracting text...",
        color: "bg-blue-500",
        iconColor: "text-blue-600",
      };
    case "ocr":
      return {
        icon: Search,
        text: "Running OCR... (this may take a while)",
        color: "bg-orange-500",
        iconColor: "text-orange-600",
      };
    case "summarizing":
      return {
        icon: Bot,
        text: "Generating summary...",
        color: "bg-purple-500",
        iconColor: "text-purple-600",
      };
    case "completed":
      return {
        icon: CheckCircle,
        text: "Processing complete",
        color: "bg-green-500",
        iconColor: "text-green-600",
      };
    case "failed":
      return {
        icon: XCircle,
        text: "Processing failed",
        color: "bg-red-500",
        iconColor: "text-red-600",
      };
  }
}

export function UploadProgressItem({
  upload,
  onRemove,
  onRetry,
  onCancel,
}: UploadProgressItemProps) {
  const config = getStatusConfig(upload.status);
  const Icon = config.icon;
  const isActive = upload.status !== "completed" && upload.status !== "failed";

  return (
    <div className="bg-gray-50 dark:bg-gray-900 rounded-lg p-3 border border-gray-200 dark:border-gray-700">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <Icon className={`w-4 h-4 flex-shrink-0 ${config.iconColor}`} />
          <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
            {upload.filename}
          </span>
        </div>
        <button
          onClick={() => isActive ? onCancel(upload.id) : onRemove(upload.id)}
          className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded flex-shrink-0"
          title={isActive ? "Cancel" : "Remove"}
        >
          <X className="w-4 h-4 text-gray-500 dark:text-gray-400" />
        </button>
      </div>

      {/* Progress bar */}
      <div className="relative h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden mb-2">
        <div
          className={`absolute h-full ${config.color} transition-all duration-500 ease-out`}
          style={{ width: `${upload.progress}%` }}
        />
      </div>

      {/* Status text */}
      <div className="flex items-center justify-between text-xs">
        <span className={`${upload.status === "failed" ? "text-red-600 dark:text-red-400" : "text-gray-600 dark:text-gray-400"}`}>
          {upload.status === "failed" && upload.error ? upload.error : config.text}
        </span>
        <span className="text-gray-500 dark:text-gray-500">
          {upload.progress}%
        </span>
      </div>

      {/* File info */}
      <div className="mt-2 text-xs text-gray-500 dark:text-gray-500 flex items-center justify-between">
        <span>
          {formatFileSize(upload.fileSize)} • Started {formatDistanceToNow(upload.startedAt, { addSuffix: true })}
        </span>
        {upload.status === "failed" && (
          <button
            onClick={() => onRetry(upload.id)}
            className="flex items-center gap-1 px-2 py-1 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded"
          >
            <RotateCw className="w-3 h-3" />
            Retry
          </button>
        )}
      </div>
    </div>
  );
}
