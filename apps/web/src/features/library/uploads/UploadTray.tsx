/**
 * The upload tray (specs/uploads.md §2.4): a card floating in the bottom-right of the library on
 * desktop and tablet, a pill that opens a bottom sheet on phones. Shown whenever the queue isn't
 * empty, whatever state the sidebar is in.
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, ExternalLink, FileText, Loader2, RotateCw, Trash2, Upload, X } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../../components/ui/sheet";
import { useUploadQueue } from "../../../contexts/useUploadQueue";
import { cn } from "../../../lib/utils";
import {
  STEP_COUNT,
  countItems,
  isFinished,
  isReadable,
  stepOf,
  stepValueText,
  summaryText,
  uploadPercent,
  type UploadItem,
} from "./queue";

/** The newest item's key when the user collapsed the tray: it opens again when a newer upload starts. */
const COLLAPSED_KEY = "pp.uploads.trayCollapsedAt";

function readCollapsedAt(): string | null {
  try {
    return window.sessionStorage.getItem(COLLAPSED_KEY);
  } catch {
    return null;
  }
}

export function StepBar({ item, className }: { item: UploadItem; className?: string }) {
  const step = stepOf(item);
  const failed = item.phase === "failed";
  const active = item.phase !== "ready" && !failed;
  const pct = item.phase === "uploading" ? uploadPercent(item) : null;
  return (
    <div
      role="progressbar"
      aria-label={`${item.title} progress`}
      aria-valuemin={0}
      aria-valuemax={STEP_COUNT}
      aria-valuenow={Math.min(step.index, STEP_COUNT)}
      aria-valuetext={stepValueText(item)}
      className={cn("mt-1.5 flex gap-1", className)}
    >
      {Array.from({ length: STEP_COUNT }, (_, i) => {
        if (i === 0 && item.phase === "uploading" && pct !== null && item.loaded > 0) {
          return (
            <span
              key={i}
              aria-hidden
              className="relative h-1 flex-1 overflow-hidden rounded-full bg-muted"
            >
              <span
                className="block h-full rounded-full bg-primary transition-[width] duration-150 motion-reduce:transition-none"
                style={{ width: `${pct}%` }}
              />
            </span>
          );
        }
        return (
          <span
            key={i}
            aria-hidden
            className={cn(
              "h-1 flex-1 rounded-full bg-muted",
              i < step.index && "bg-primary",
              i === step.index && active && "animate-pulse bg-primary/45 motion-reduce:animate-none",
              i === step.index && failed && "bg-destructive",
            )}
          />
        );
      })}
    </div>
  );
}

function TrayItem({
  item,
  canResend,
  onCancel,
  onRetry,
  onRemove,
  onDelete,
  onOpen,
}: {
  item: UploadItem;
  canResend: boolean;
  onCancel: () => void;
  onRetry: () => void;
  onRemove: () => void;
  onDelete: () => void;
  onOpen: () => void;
}) {
  const step = stepOf(item);
  const failedProcessing = item.phase === "failed" && item.failedAt === "processing";
  const failedUpload = item.phase === "failed" && item.failedAt === "upload";
  const readable = isReadable(item);
  const [busy, setBusy] = useState(false);

  const run = (fn: () => void | Promise<void>) => async () => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  // Queued, uploading and processing items cancel; finished ones dismiss.
  const isDismiss = item.phase === "ready" || failedUpload;
  const showX =
    item.phase === "queued" ||
    item.phase === "uploading" ||
    item.phase === "processing" ||
    isDismiss;
  const xLabel = isDismiss ? `Dismiss ${item.title}` : `Cancel ${item.title}`;

  const statusText =
    item.phase === "failed"
      ? `Failed: ${item.error ?? "Unknown error"}`
      : item.phase === "ready"
        ? step.label
        : item.phase === "uploading"
          ? item.size > 0
            ? step.label
            : `${step.label}…`
          : `${step.label}…`;

  return (
    <li
      data-testid="upload-item"
      data-phase={item.phase}
      className="flex items-start gap-2.5 border-b border-border px-3.5 py-2.5 last:border-b-0"
    >
      <span
        aria-hidden
        className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
      >
        <FileText className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={item.fileName}>
            {item.title}
          </span>
          {showX && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              onClick={isDismiss ? onRemove : run(onCancel)}
              aria-label={xLabel}
              title={isDismiss ? "Dismiss" : "Cancel"}
              className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
            >
              {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <X className="size-3.5" aria-hidden />}
            </Button>
          )}
        </div>

        <StepBar item={item} />

        <div className="mt-1.5 flex min-h-6 items-center justify-between gap-2 text-xs">
          <span
            className={cn(
              "min-w-0 tabular-nums",
              item.phase === "failed" ? "line-clamp-2 break-words text-destructive" : "truncate text-muted-foreground",
            )}
            title={item.error ?? item.note ?? undefined}
          >
            {statusText}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {readable && (
              <Button type="button" variant="ghost" size="sm" onClick={onOpen} className="h-6 px-2 text-xs text-primary">
                <ExternalLink className="size-3" aria-hidden />
                Open
              </Button>
            )}
            {(failedProcessing || (failedUpload && canResend)) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={run(onRetry)}
                className="h-6 px-2 text-xs text-primary"
                aria-label={`Retry ${item.title}`}
              >
                <RotateCw className="size-3" aria-hidden />
                Retry
              </Button>
            )}
            {failedProcessing && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={onDelete}
                className="h-6 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                aria-label={`Delete ${item.title}`}
              >
                <Trash2 className="size-3" aria-hidden />
                Delete
              </Button>
            )}
          </span>
        </div>
        {item.phase === "processing" && readable && (
          <p className="mt-0.5 text-[11px] text-primary/85">Ready to read · AI in a moment</p>
        )}
      </div>
    </li>
  );
}

export function UploadTray({ isPhone, lifted }: { isPhone: boolean; lifted: boolean }) {
  const queue = useUploadQueue();
  const navigate = useNavigate();
  const { items, registerTray } = queue;
  const [collapsedAt, setCollapsedAt] = useState<string | null>(readCollapsedAt);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<UploadItem | null>(null);

  // While the tray is on screen, finished uploads don't also toast.
  useEffect(() => registerTray(), [registerTray]);

  if (!items.length) return null;

  const counts = countItems(items);
  const summary = summaryText(items);
  const newestKey = items[0].key;
  const collapsed = collapsedAt === newestKey;
  const finished = items.filter(isFinished).length;
  const canClose = items.every(isFinished);

  const setCollapsed = (next: boolean) => {
    const value = next ? newestKey : null;
    setCollapsedAt(value);
    try {
      if (value) window.sessionStorage.setItem(COLLAPSED_KEY, value);
      else window.sessionStorage.removeItem(COLLAPSED_KEY);
    } catch {
      /* session storage unavailable: remembered for this page only */
    }
  };

  const open = (item: UploadItem) => {
    if (item.docId === null) return;
    const from = item.folderId !== null ? `/library/f/${item.folderId}` : "/library";
    navigate(`/doc/${item.docId}`, { state: { from } });
  };

  const list = (
    <ul aria-label="Upload list" className="max-h-[60dvh] overflow-y-auto sm:max-h-80">
      {items.map((item) => (
        <TrayItem
          key={item.key}
          item={item}
          canResend={queue.canResend(item.key)}
          onCancel={() => queue.cancel(item.key)}
          onRetry={() => queue.retry(item.key)}
          onRemove={() => queue.remove(item.key)}
          onDelete={() => setConfirmDelete(item)}
          onOpen={() => open(item)}
        />
      ))}
    </ul>
  );

  const footer = finished > 0 && (
    <div className="flex justify-end border-t border-border px-2 py-1.5">
      <Button type="button" variant="ghost" size="sm" onClick={queue.clearFinished} className="h-7 px-2.5 text-xs">
        Clear finished
      </Button>
    </div>
  );

  const confirm = (
    <ConfirmDialog
      open={confirmDelete !== null}
      onOpenChange={(next) => !next && setConfirmDelete(null)}
      title="Delete paper"
      description={`Delete "${confirmDelete?.title ?? ""}"? It failed to process, but it still counts against your library's limits until it's deleted.`}
      confirmLabel="Delete"
      variant="destructive"
      onConfirm={async () => {
        if (confirmDelete) await queue.deleteFailed(confirmDelete.key);
      }}
    />
  );

  const spinner =
    counts.active > 0 ? (
      <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
    ) : (
      <Upload className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    );

  if (isPhone) {
    return (
      <>
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          aria-haspopup="dialog"
          aria-label={`Show uploads: ${summary}`}
          data-testid="upload-pill"
          className={cn(
            "pp-sheet-btn fixed right-4 z-30 inline-flex min-h-11 items-center gap-2 rounded-full border border-border bg-popover px-4 text-sm font-medium text-foreground shadow-lg",
            lifted
              ? "bottom-[calc(env(safe-area-inset-bottom)+4.5rem)]"
              : "bottom-[calc(env(safe-area-inset-bottom)+1rem)]",
          )}
        >
          {spinner}
          <span role="status" aria-live="polite" className="tabular-nums">
            {summary}
          </span>
        </button>
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetContent side="bottom" className="gap-0 overflow-hidden p-0">
            <SheetHeader className="border-b border-border px-4 py-3">
              <SheetTitle className="text-sm">Uploads</SheetTitle>
              <SheetDescription className="text-xs tabular-nums">{summary}</SheetDescription>
            </SheetHeader>
            {list}
            {footer}
          </SheetContent>
        </Sheet>
        {confirm}
      </>
    );
  }

  return (
    <section
      aria-label="Uploads"
      data-testid="upload-tray"
      className={cn(
        "absolute right-4 z-30 w-[360px] max-w-[calc(100%-2rem)] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg transition-[bottom] duration-200 motion-reduce:transition-none",
        lifted ? "bottom-[4.5rem]" : "bottom-4",
      )}
    >
      <div className={cn("flex items-center gap-2 bg-muted/40 py-1.5 pr-1.5 pl-3.5", !collapsed && "border-b border-border")}>
        {spinner}
        <p role="status" aria-live="polite" className="min-w-0 flex-1 truncate text-sm font-semibold tabular-nums">
          {summary}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? "Expand uploads" : "Collapse uploads"}
          aria-expanded={!collapsed}
          className="size-7 text-muted-foreground hover:text-foreground"
        >
          <ChevronDown
            className={cn("size-4 transition-transform motion-reduce:transition-none", collapsed && "rotate-180")}
            aria-hidden
          />
        </Button>
        {canClose && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={queue.clearFinished}
            aria-label="Close uploads"
            className="size-7 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </Button>
        )}
      </div>
      {!collapsed && (
        <>
          {list}
          {footer}
        </>
      )}
      {confirm}
    </section>
  );
}
