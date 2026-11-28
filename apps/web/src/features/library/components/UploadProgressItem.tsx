import { formatDistanceToNow } from "date-fns";
import { FileText, RotateCw, X } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import type { UploadItem } from "../types/upload";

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

function getStatusText(status: UploadItem["status"]): string {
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
      return "Ready";
    case "failed":
      return "Failed";
  }
}

export function UploadProgressItem({
  upload,
  onRemove,
  onRetry,
  onCancel,
}: UploadProgressItemProps) {
  const isActive = upload.status !== "completed" && upload.status !== "failed";
  const isFailed = upload.status === "failed";
  const statusText = getStatusText(upload.status);

  return (
    <div className="flex items-start gap-2.5 border-b border-border px-3.5 py-2.5 last:border-b-0">
      <div
        aria-hidden
        className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
      >
        <FileText className="size-4" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium text-foreground">
            {upload.filename}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => (isActive ? onCancel(upload.id) : onRemove(upload.id))}
            aria-label={isActive ? `Cancel ${upload.filename}` : `Dismiss ${upload.filename}`}
            title={isActive ? "Cancel" : "Remove"}
            className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden />
          </Button>
        </div>

        <div className="mt-0.5 flex items-center justify-between gap-2 text-xs">
          <span className={cn(isFailed ? "text-destructive" : "text-muted-foreground")}>
            {isActive ? `${statusText}…` : statusText}
          </span>
          <span className="tabular-nums text-muted-foreground">{upload.progress}%</span>
        </div>

        <div
          role="progressbar"
          aria-valuenow={upload.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            style={{ width: `${upload.progress}%` }}
            className={cn(
              "h-full rounded-full transition-[width] duration-300 ease-out",
              isFailed ? "bg-destructive" : "bg-primary",
            )}
          />
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="truncate tabular-nums">
            {formatFileSize(upload.fileSize)} · {formatDistanceToNow(upload.startedAt, { addSuffix: true })}
          </span>
          {isFailed && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onRetry(upload.id)}
              className="h-6 px-2 text-xs text-primary"
            >
              <RotateCw className="size-3" aria-hidden />
              Retry
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
