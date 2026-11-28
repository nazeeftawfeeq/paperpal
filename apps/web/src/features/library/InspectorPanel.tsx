import { useEffect, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  ExternalLink,
  FileDown,
  FileText,
  Folder as FolderIcon,
  Globe,
  Loader2,
  RotateCw,
  Share2,
  TextQuote,
  Trash2,
  Users,
  X,
} from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Separator } from "../../components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../components/ui/sheet";
import { Skeleton } from "../../components/ui/skeleton";
import { useUser } from "../../contexts/useUser";
import {
  listDocumentShares,
  type Document,
  type ShareRecord,
  type WebClip,
} from "../../lib/api";
import { userInitials } from "../../lib/auth";
import { ProcessingNote } from "./components/ProcessingNote";
import {
  formatDateTime,
  formatFileSize,
  isItemOwner,
  ownerDisplayName,
  processingStatusLabel,
} from "./libraryUtils";

export interface InspectorPanelProps {
  open: boolean;
  isOverlay: boolean;
  isPhone: boolean;
  onOpenChange: (open: boolean) => void;
  doc: Document | null;
  webclip: WebClip | null;
  onOpenDocument: (docId: number) => void;
  onCite: (doc: Document) => void;
  onExport: (doc: Document) => void;
  onShare: (target: { kind: "document"; id: number; name: string; readOnly: boolean }) => void;
  onDeleteDoc: (doc: Document) => void;
  onRemoveSharedDoc: (doc: Document) => void;
  onDeleteWebClip: (clip: WebClip) => void;
  onRetriedDocument: (doc: Document) => void;
  onRetryProcessing: (docId: number) => void;
  onCancelProcessing: (docId: number) => void;
  sharesVersion: number;
}

function personName(s: ShareRecord): string {
  const full = [s.user.first_name, s.user.last_name].filter(Boolean).join(" ").trim();
  return full || s.user.username;
}

function InspectorBody(props: InspectorPanelProps) {
  const { isDemo } = useUser();
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [shares, setShares] = useState<ShareRecord[]>([]);
  const [sharesLoading, setSharesLoading] = useState(false);

  const doc = props.doc;
  const clip = props.webclip;

  useEffect(() => {
    setSummaryExpanded(false);
  }, [doc?.id, clip?.id]);

  useEffect(() => {
    if (!doc || !props.open) {
      setShares([]);
      return;
    }
    let alive = true;
    setSharesLoading(true);
    listDocumentShares(doc.id)
      .then((list) => {
        if (alive) setShares(list);
      })
      .catch(() => {
        if (alive) setShares([]);
      })
      .finally(() => {
        if (alive) setSharesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [doc, props.open, props.sharesVersion]);

  if (!doc && !clip) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
          <span className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
            Details
          </span>
          {!props.isOverlay && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close inspector"
              onClick={() => props.onOpenChange(false)}
              className="size-7 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" aria-hidden />
            </Button>
          )}
        </div>
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <BookOpen className="size-6 text-muted-foreground/50" aria-hidden />
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Select a paper or web clip to inspect its summary, metadata, and collaborators.
          </p>
        </div>
      </div>
    );
  }

  if (clip) {
    return (
      <div className="flex h-full flex-col overflow-hidden">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
            <Globe className="size-3.5" aria-hidden />
            Web Clip
          </span>
          {!props.isOverlay && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close inspector"
              onClick={() => props.onOpenChange(false)}
              className="size-7 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" aria-hidden />
            </Button>
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div>
            <h2 className="font-serif text-lg font-normal leading-snug text-foreground">
              {clip.title || clip.domain}
            </h2>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {clip.domain}
              {clip.author ? ` · ${clip.author}` : ""}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => window.open(clip.url, "_blank", "noopener,noreferrer")}
              className="flex-1"
            >
              <ExternalLink className="size-3.5" aria-hidden />
              Open URL
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isDemo}
              onClick={() => props.onDeleteWebClip(clip)}
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" aria-hidden />
              Delete
            </Button>
          </div>

          <Separator />

          <div>
            <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Summary
            </h3>
            {clip.summary ? (
              <p className="mt-1.5 text-xs leading-relaxed text-foreground/90 whitespace-pre-line">
                {clip.summary}
              </p>
            ) : (
              <p className="mt-1.5 text-xs text-muted-foreground">
                No summary available yet.
              </p>
            )}
          </div>

          {clip.extracted_text && (
            <>
              <Separator />
              <div>
                <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Excerpt
                </h3>
                <p className="mt-1.5 line-clamp-6 text-xs leading-relaxed text-muted-foreground">
                  {clip.extracted_text}
                </p>
              </div>
            </>
          )}

          <Separator />
          <dl className="space-y-1.5 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Saved</dt>
              <dd className="m-0 tabular-nums text-foreground">
                {formatDateTime(clip.created_at)}
              </dd>
            </div>
          </dl>
        </div>
      </div>
    );
  }

  // Document inspector
  const activeDoc = doc!;
  const owned = isItemOwner(activeDoc);
  const title = activeDoc.extracted_title || activeDoc.title;
  const isProcessing = Boolean(
    activeDoc.processing_status &&
      activeDoc.processing_status !== "completed" &&
      activeDoc.processing_status !== "failed",
  );
  const isFailed = activeDoc.processing_status === "failed";
  const summary = activeDoc.summary?.trim() || "";
  const isLongSummary = summary.length > 340;
  const shownSummary = isLongSummary && !summaryExpanded ? `${summary.slice(0, 340)}…` : summary;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          <FileText className="size-3.5" aria-hidden />
          Details
        </span>
        {!props.isOverlay && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close inspector"
            onClick={() => props.onOpenChange(false)}
            className="size-7 text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </Button>
        )}
      </div>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {/* Title & core citation line */}
        <div>
          <h2 className="font-serif text-[1.125rem] font-normal leading-snug text-foreground">
            {title}
          </h2>
          {activeDoc.extracted_title && activeDoc.extracted_title !== activeDoc.title && (
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {activeDoc.title}
            </p>
          )}
          {activeDoc.author && (
            <p className="mt-1.5 text-xs leading-snug text-foreground/85">
              {activeDoc.author}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums text-muted-foreground">
            {activeDoc.publication_year && <span>{activeDoc.publication_year}</span>}
            {activeDoc.page_count > 0 && (
              <span>
                {activeDoc.page_count} {activeDoc.page_count === 1 ? "page" : "pages"}
              </span>
            )}
            {activeDoc.size_bytes > 0 && <span>{formatFileSize(activeDoc.size_bytes)}</span>}
            {activeDoc.was_ocr_processed && (
              <Badge variant="outline" className="h-4.5 px-1.5 text-[10px]">
                OCR
              </Badge>
            )}
          </div>
        </div>

        {/* Primary & secondary quick actions */}
        <div className="space-y-2">
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => props.onOpenDocument(activeDoc.id)}
              className="flex-1"
            >
              <BookOpen className="size-3.5" aria-hidden />
              Open PDF
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => props.onCite(activeDoc)}
            >
              <TextQuote className="size-3.5" aria-hidden />
              Cite
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => props.onExport(activeDoc)}
              className="h-7 flex-1 px-2 text-xs"
            >
              <FileDown className="size-3.5" aria-hidden />
              Export
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={owned && isDemo}
              onClick={() =>
                props.onShare({
                  kind: "document",
                  id: activeDoc.id,
                  name: title,
                  readOnly: !owned,
                })
              }
              className="h-7 flex-1 px-2 text-xs"
            >
              <Share2 className="size-3.5" aria-hidden />
              {owned ? "Share" : "Access"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isDemo}
              aria-label={owned ? "Delete document" : "Remove from shared"}
              onClick={() =>
                owned ? props.onDeleteDoc(activeDoc) : props.onRemoveSharedDoc(activeDoc)
              }
              className="h-7 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" aria-hidden />
            </Button>
          </div>
        </div>

        {/* Processing status banner (only when not completed) */}
        {(isProcessing || isFailed) && (
          <div
            role="status"
            className={
              isFailed
                ? "rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs"
                : "rounded-lg border border-primary/25 bg-primary/5 p-3 text-xs"
            }
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium">
                {isFailed ? (
                  <AlertCircle className="size-3.5 text-destructive" aria-hidden />
                ) : (
                  <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden />
                )}
                {processingStatusLabel(activeDoc.processing_status)}
              </span>
              {isProcessing && activeDoc.processing_progress !== undefined && (
                <span className="tabular-nums text-muted-foreground">
                  {activeDoc.processing_progress}%
                </span>
              )}
            </div>

            {isProcessing && activeDoc.processing_progress !== undefined && (
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-[width]"
                  style={{ width: `${activeDoc.processing_progress}%` }}
                />
              </div>
            )}

            {activeDoc.processing_error && (
              <p className="mt-1.5 text-destructive">{activeDoc.processing_error}</p>
            )}

            {owned && !isDemo && (
              <div className="mt-2.5 flex gap-2">
                {isFailed ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => props.onRetryProcessing(activeDoc.id)}
                    className="h-7 px-2.5 text-xs"
                  >
                    <RotateCw className="size-3" aria-hidden />
                    Retry processing
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => props.onCancelProcessing(activeDoc.id)}
                    className="h-7 px-2.5 text-xs"
                  >
                    Cancel
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        <ProcessingNote doc={activeDoc} onRetried={props.onRetriedDocument} />

        <Separator />

        {/* AI Summary */}
        <div>
          <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            AI Summary
          </h3>
          {summary ? (
            <div className="mt-1.5">
              <p className="text-xs leading-relaxed text-foreground/90 whitespace-pre-line">
                {shownSummary}
              </p>
              {isLongSummary && (
                <button
                  type="button"
                  onClick={() => setSummaryExpanded((v) => !v)}
                  className="mt-1 text-xs font-medium text-primary hover:underline"
                >
                  {summaryExpanded ? "Show less" : "Show more"}
                </button>
              )}
            </div>
          ) : (
            <p className="mt-1.5 text-xs text-muted-foreground">
              {isProcessing
                ? "Summary will appear once processing finishes."
                : "No summary available for this paper."}
            </p>
          )}
        </div>

        <Separator />

        {/* Shared with */}
        <div>
          <div className="flex items-center justify-between">
            <h3 className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              <Users className="size-3" aria-hidden />
              Shared with {shares.length > 0 ? `(${shares.length})` : ""}
            </h3>
            {owned && !isDemo && (
              <button
                type="button"
                onClick={() =>
                  props.onShare({
                    kind: "document",
                    id: activeDoc.id,
                    name: title,
                    readOnly: false,
                  })
                }
                className="text-xs font-medium text-primary hover:underline"
              >
                Manage
              </button>
            )}
          </div>

          {sharesLoading ? (
            <div className="mt-2 space-y-2">
              <Skeleton className="h-6 w-40" />
            </div>
          ) : shares.length === 0 ? (
            <p className="mt-1.5 text-xs text-muted-foreground">
              Private — only {owned ? "you have" : `${ownerDisplayName(activeDoc)} has`} access.
            </p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {shares.map((share) => {
                const name = personName(share);
                return (
                  <li key={share.id} className="flex items-center gap-2 text-xs">
                    <span
                      aria-hidden
                      className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-foreground/80"
                    >
                      {userInitials(name)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-foreground">
                      {name}
                    </span>
                    <Badge variant="outline" className="h-4.5 px-1.5 text-[10px] capitalize">
                      {share.role}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <Separator />

        {/* Bibliographic & file details */}
        <dl className="space-y-1.5 text-xs">
          <div className="flex justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">Owner</dt>
            <dd className="m-0 truncate text-foreground">{ownerDisplayName(activeDoc)}</dd>
          </div>
          {activeDoc.folder_path && (
            <div className="flex justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">Folder</dt>
              <dd className="m-0 inline-flex min-w-0 items-center gap-1 truncate text-foreground">
                <FolderIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">{activeDoc.folder_path}</span>
              </dd>
            </div>
          )}
          {activeDoc.journal && (
            <div className="flex justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">Venue</dt>
              <dd className="m-0 truncate text-right text-foreground">
                {activeDoc.journal}
              </dd>
            </div>
          )}
          {activeDoc.doi && (
            <div className="flex justify-between gap-3">
              <dt className="shrink-0 text-muted-foreground">DOI</dt>
              <dd className="m-0 truncate font-mono text-[11px] text-foreground">
                {activeDoc.doi}
              </dd>
            </div>
          )}
          <div className="flex justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">Added</dt>
            <dd className="m-0 tabular-nums text-foreground">
              {formatDateTime(activeDoc.created_at)}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

export function InspectorPanel(props: InspectorPanelProps) {
  if (props.isPhone) {
    return (
      <Sheet open={props.open} onOpenChange={props.onOpenChange}>
        <SheetContent
          side="bottom"
          className="h-[82dvh] gap-0 overflow-hidden p-0"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Item details</SheetTitle>
            <SheetDescription>Summary, metadata, and sharing</SheetDescription>
          </SheetHeader>
          <InspectorBody {...props} />
        </SheetContent>
      </Sheet>
    );
  }

  if (props.isOverlay) {
    return (
      <Sheet open={props.open} onOpenChange={props.onOpenChange}>
        <SheetContent
          side="right"
          className="w-[340px] gap-0 overflow-hidden p-0 sm:max-w-[340px]"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Item details</SheetTitle>
            <SheetDescription>Summary, metadata, and sharing</SheetDescription>
          </SheetHeader>
          <InspectorBody {...props} />
        </SheetContent>
      </Sheet>
    );
  }

  if (!props.open) return null;

  return (
    <aside
      aria-label="Details inspector"
      className="h-full w-80 shrink-0 border-l border-border bg-background"
    >
      <InspectorBody {...props} />
    </aside>
  );
}
