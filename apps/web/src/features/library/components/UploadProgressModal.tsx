import { X, Minimize2, Maximize2 } from "lucide-react";
import { useState } from "react";
import { UploadProgressItem } from "./UploadProgressItem";

export interface UploadItem {
  id: number;
  filename: string;
  status: "pending" | "extracting" | "ocr" | "summarizing" | "completed" | "failed";
  progress: number; // 0-100
  error?: string;
  startedAt: Date;
  fileSize: number;
  folderId: number | null;
}

interface UploadProgressModalProps {
  uploads: UploadItem[];
  onRemove: (id: number) => void;
  onRetry: (id: number) => void;
  onCancel: (id: number) => void;
}

export function UploadProgressModal({
  uploads,
  onRemove,
  onRetry,
  onCancel,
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
    <div className="fixed bottom-4 right-4 w-96 max-h-[500px] bg-white dark:bg-gray-800 rounded-lg shadow-2xl border border-gray-200 dark:border-gray-700 overflow-hidden z-50">
      {/* Header */}
      <div className="px-4 py-3 bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold text-sm text-gray-900 dark:text-gray-100">
            Uploads
          </h3>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            ({activeUploads.length} active, {completedUploads.length} completed
            {failedUploads.length > 0 && `, ${failedUploads.length} failed`})
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setIsMinimized(!isMinimized)}
            className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded"
            title={isMinimized ? "Maximize" : "Minimize"}
          >
            {isMinimized ? (
              <Maximize2 className="w-4 h-4 text-gray-600 dark:text-gray-400" />
            ) : (
              <Minimize2 className="w-4 h-4 text-gray-600 dark:text-gray-400" />
            )}
          </button>
        </div>
      </div>

      {/* Upload list - scrollable */}
      {!isMinimized && (
        <div className="overflow-y-auto max-h-[400px] p-2 space-y-2">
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
