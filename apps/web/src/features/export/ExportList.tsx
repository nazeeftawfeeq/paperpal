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
  if (!exports.length) return <p className="p-2 text-sm text-muted-foreground">No exports yet.</p>;
  return (
    <ul className="max-h-80 space-y-1 overflow-y-auto">
      {exports.map((e) => (
        <li key={e.id} className="flex items-center gap-2 rounded-md p-2 hover:bg-accent/50">
          <span className="shrink-0">
            {e.status === "completed" ? (
              <CheckCircle2 className="size-4 text-green-600" />
            ) : e.status === "failed" ? (
              <XCircle className="size-4 text-destructive" />
            ) : (
              <Loader2 className="size-4 animate-spin text-primary" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{e.documentTitle}</div>
            <div className="text-xs text-muted-foreground">
              {e.status === "completed"
                ? `${size(e.file_size)}${e.annotation_count != null ? ` · ${e.annotation_count} annotations` : ""}`
                : e.status === "failed"
                  ? e.error || "Failed"
                  : `${e.current_step || "Working"}… ${e.progress ? `${e.progress}%` : ""}`}
              {" · "}
              {formatDistanceToNow(new Date(e.startedAt), { addSuffix: true })}
            </div>
            {isActive(e) && (
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
                <div className="h-full bg-primary transition-all" style={{ width: `${Math.max(5, e.progress)}%` }} />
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
