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
    <div className="tw:flex tw:items-start tw:gap-2.5 tw:border-b tw:border-border tw:px-3.5 tw:py-2.5 last:tw:border-b-0">
      <div
        aria-hidden
        className="tw:mt-0.5 tw:flex tw:size-8 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-md tw:bg-muted tw:text-muted-foreground"
      >
        <FileText className="tw:size-4" />
      </div>

      <div className="tw:min-w-0 tw:flex-1">
        <div className="tw:flex tw:items-center tw:justify-between tw:gap-2">
          <span className="tw:truncate tw:text-sm tw:font-medium tw:text-foreground">
            {upload.filename}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => (isActive ? onCancel(upload.id) : onRemove(upload.id))}
            aria-label={isActive ? `Cancel ${upload.filename}` : `Dismiss ${upload.filename}`}
            title={isActive ? "Cancel" : "Remove"}
            className="pp-compact-icon tw:size-6 tw:shrink-0 tw:text-muted-foreground tw:hover:text-foreground"
          >
            <X className="tw:size-3.5" aria-hidden />
          </Button>
        </div>

        <div className="tw:mt-0.5 tw:flex tw:items-center tw:justify-between tw:gap-2 tw:text-xs">
          <span className={cn(isFailed ? "tw:text-destructive" : "tw:text-muted-foreground")}>
            {isActive ? `${statusText}…` : statusText}
          </span>
          <span className="tw:tabular-nums tw:text-muted-foreground">{upload.progress}%</span>
        </div>

        <div
          role="progressbar"
          aria-valuenow={upload.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          className="tw:mt-1.5 tw:h-1 tw:w-full tw:overflow-hidden tw:rounded-full tw:bg-muted"
        >
          <div
            style={{ width: `${upload.progress}%` }}
            className={cn(
              "tw:h-full tw:rounded-full tw:transition-[width] tw:duration-300 tw:ease-out",
              isFailed ? "tw:bg-destructive" : "tw:bg-primary",
            )}
          />
        </div>

        <div className="tw:mt-1.5 tw:flex tw:items-center tw:justify-between tw:gap-2 tw:text-[11px] tw:text-muted-foreground">
          <span className="tw:truncate tw:tabular-nums">
            {formatFileSize(upload.fileSize)} · {formatDistanceToNow(upload.startedAt, { addSuffix: true })}
          </span>
          {isFailed && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onRetry(upload.id)}
              className="pp-compact tw:h-6 tw:px-2 tw:text-xs tw:text-primary"
            >
              <RotateCw className="tw:size-3" aria-hidden />
              Retry
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
