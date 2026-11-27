/** The list of recent exports: progress, download, cancel and remove. Used in a popover. */
import { formatDistanceToNow } from "date-fns";
import { CheckCircle2, Download, Loader2, Trash2, X, XCircle } from "lucide-react";

import { Button } from "../../components/ui/button";
import { Tip } from "../../components/ui/tooltip";
import { isActive, type ExportItem } from "./useExports";

function size(n?: number) {
  if (!n) return "";
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

export function ExportList({
  exports,
  onDownload,
  onCancel,
  onRemove,
}: {
  exports: ExportItem[];
  onDownload: (e: ExportItem) => void;
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  if (!exports.length) return <p className="tw:p-2 tw:text-sm tw:text-muted-foreground">No exports yet.</p>;
  return (
    <ul className="tw:max-h-80 tw:space-y-1 tw:overflow-y-auto">
      {exports.map((e) => (
        <li key={e.id} className="tw:flex tw:items-center tw:gap-2 tw:rounded-md tw:p-2 tw:hover:bg-accent/50">
          <span className="tw:shrink-0">
            {e.status === "completed" ? (
              <CheckCircle2 className="tw:size-4 tw:text-green-600" />
            ) : e.status === "failed" ? (
              <XCircle className="tw:size-4 tw:text-destructive" />
            ) : (
              <Loader2 className="tw:size-4 tw:animate-spin tw:text-primary" />
            )}
          </span>
          <div className="tw:min-w-0 tw:flex-1">
            <div className="tw:truncate tw:text-sm tw:font-medium">{e.documentTitle}</div>
            <div className="tw:text-xs tw:text-muted-foreground">
              {e.status === "completed"
                ? `${size(e.file_size)}${e.annotation_count != null ? ` · ${e.annotation_count} annotations` : ""}`
                : e.status === "failed"
                  ? e.error || "Failed"
                  : `${e.current_step || "Working"}… ${e.progress ? `${e.progress}%` : ""}`}
              {" · "}
              {formatDistanceToNow(new Date(e.startedAt), { addSuffix: true })}
            </div>
            {isActive(e) && (
              <div className="tw:mt-1 tw:h-1 tw:overflow-hidden tw:rounded-full tw:bg-muted">
                <div className="tw:h-full tw:bg-primary tw:transition-all" style={{ width: `${Math.max(5, e.progress)}%` }} />
              </div>
            )}
          </div>
          {e.status === "completed" && (
            <Tip label="Download">
              <Button variant="ghost" size="icon-sm" aria-label="Download" onClick={() => onDownload(e)}>
                <Download />
              </Button>
            </Tip>
          )}
          {isActive(e) ? (
            <Tip label="Cancel">
              <Button variant="ghost" size="icon-sm" aria-label="Cancel export" onClick={() => onCancel(e.id)}>
                <X />
              </Button>
            </Tip>
          ) : (
            <Tip label="Remove">
              <Button variant="ghost" size="icon-sm" aria-label="Remove export" onClick={() => onRemove(e.id)}>
                <Trash2 />
              </Button>
            </Tip>
          )}
        </li>
      ))}
    </ul>
  );
}
