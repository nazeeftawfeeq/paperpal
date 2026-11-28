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
  Quote,
  RotateCw,
  Share2,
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
      <div className="tw:flex tw:h-full tw:flex-col">
        <div className="tw:flex tw:h-11 tw:shrink-0 tw:items-center tw:justify-between tw:border-b tw:border-border tw:px-4">
          <span className="tw:text-xs tw:font-semibold tw:tracking-wider tw:text-muted-foreground tw:uppercase">
            Details
          </span>
          {!props.isOverlay && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close inspector"
              onClick={() => props.onOpenChange(false)}
              className="pp-compact-icon tw:size-7 tw:text-muted-foreground tw:hover:text-foreground"
            >
              <X className="tw:size-4" aria-hidden />
            </Button>
          )}
        </div>
        <div className="tw:flex tw:flex-1 tw:flex-col tw:items-center tw:justify-center tw:p-6 tw:text-center">
          <BookOpen className="tw:size-6 tw:text-muted-foreground/50" aria-hidden />
          <p className="tw:mt-2 tw:text-xs tw:leading-relaxed tw:text-muted-foreground">
            Select a paper or web clip to inspect its summary, metadata, and collaborators.
          </p>
        </div>
      </div>
    );
  }

  if (clip) {
    return (
      <div className="tw:flex tw:h-full tw:flex-col tw:overflow-hidden">
        <div className="tw:flex tw:h-11 tw:shrink-0 tw:items-center tw:justify-between tw:border-b tw:border-border tw:px-4">
          <span className="tw:inline-flex tw:items-center tw:gap-1.5 tw:text-xs tw:font-semibold tw:tracking-wider tw:text-muted-foreground tw:uppercase">
            <Globe className="tw:size-3.5" aria-hidden />
            Web Clip
          </span>
          {!props.isOverlay && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close inspector"
              onClick={() => props.onOpenChange(false)}
              className="pp-compact-icon tw:size-7 tw:text-muted-foreground tw:hover:text-foreground"
            >
              <X className="tw:size-4" aria-hidden />
            </Button>
          )}
        </div>

        <div className="tw:min-h-0 tw:flex-1 tw:space-y-4 tw:overflow-y-auto tw:p-4">
          <div>
            <h2 className="tw:font-serif tw:text-lg tw:font-normal tw:leading-snug tw:text-foreground">
              {clip.title || clip.domain}
            </h2>
            <p className="tw:mt-1 tw:truncate tw:text-xs tw:text-muted-foreground">
              {clip.domain}
              {clip.author ? ` · ${clip.author}` : ""}
            </p>
          </div>

          <div className="tw:flex tw:flex-wrap tw:gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => window.open(clip.url, "_blank", "noopener,noreferrer")}
              className="tw:flex-1"
            >
              <ExternalLink className="tw:size-3.5" aria-hidden />
              Open URL
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isDemo}
              onClick={() => props.onDeleteWebClip(clip)}
              className="tw:text-destructive tw:hover:bg-destructive/10 tw:hover:text-destructive"
            >
              <Trash2 className="tw:size-3.5" aria-hidden />
              Delete
            </Button>
          </div>

          <Separator />

          <div>
            <h3 className="tw:text-[11px] tw:font-semibold tw:tracking-wider tw:text-muted-foreground tw:uppercase">
              Summary
            </h3>
            {clip.summary ? (
              <p className="tw:mt-1.5 tw:text-xs tw:leading-relaxed tw:text-foreground/90 tw:whitespace-pre-line">
                {clip.summary}
              </p>
            ) : (
              <p className="tw:mt-1.5 tw:text-xs tw:text-muted-foreground">
                No summary available yet.
              </p>
            )}
          </div>

          {clip.extracted_text && (
            <>
              <Separator />
              <div>
                <h3 className="tw:text-[11px] tw:font-semibold tw:tracking-wider tw:text-muted-foreground tw:uppercase">
                  Excerpt
                </h3>
                <p className="tw:mt-1.5 tw:line-clamp-6 tw:text-xs tw:leading-relaxed tw:text-muted-foreground">
                  {clip.extracted_text}
                </p>
              </div>
            </>
          )}

          <Separator />
          <dl className="tw:space-y-1.5 tw:text-xs">
            <div className="tw:flex tw:justify-between tw:gap-2">
              <dt className="tw:text-muted-foreground">Saved</dt>
              <dd className="tw:m-0 tw:tabular-nums tw:text-foreground">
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
    <div className="tw:flex tw:h-full tw:flex-col tw:overflow-hidden">
      {/* Header */}
      <div className="tw:flex tw:h-11 tw:shrink-0 tw:items-center tw:justify-between tw:border-b tw:border-border tw:px-4">
        <span className="tw:inline-flex tw:items-center tw:gap-1.5 tw:text-xs tw:font-semibold tw:tracking-wider tw:text-muted-foreground tw:uppercase">
          <FileText className="tw:size-3.5" aria-hidden />
          Details
        </span>
        {!props.isOverlay && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close inspector"
            onClick={() => props.onOpenChange(false)}
            className="pp-compact-icon tw:size-7 tw:text-muted-foreground tw:hover:text-foreground"
          >
            <X className="tw:size-4" aria-hidden />
          </Button>
        )}
      </div>

      {/* Scrollable body */}
      <div className="tw:min-h-0 tw:flex-1 tw:space-y-4 tw:overflow-y-auto tw:p-4">
        {/* Title & core citation line */}
        <div>
          <h2 className="tw:font-serif tw:text-[1.125rem] tw:font-normal tw:leading-snug tw:text-foreground">
            {title}
          </h2>
          {activeDoc.extracted_title && activeDoc.extracted_title !== activeDoc.title && (
            <p className="tw:mt-1 tw:truncate tw:text-xs tw:text-muted-foreground">
              {activeDoc.title}
            </p>
          )}
          {activeDoc.author && (
            <p className="tw:mt-1.5 tw:text-xs tw:leading-snug tw:text-foreground/85">
              {activeDoc.author}
            </p>
          )}
          <div className="tw:mt-2 tw:flex tw:flex-wrap tw:items-center tw:gap-x-2 tw:gap-y-1 tw:text-xs tw:tabular-nums tw:text-muted-foreground">
            {activeDoc.publication_year && <span>{activeDoc.publication_year}</span>}
            {activeDoc.page_count > 0 && (
              <span>
                {activeDoc.page_count} {activeDoc.page_count === 1 ? "page" : "pages"}
              </span>
            )}
            {activeDoc.size_bytes > 0 && <span>{formatFileSize(activeDoc.size_bytes)}</span>}
            {activeDoc.was_ocr_processed && (
              <Badge variant="outline" className="tw:h-4.5 tw:px-1.5 tw:text-[10px]">
                OCR
              </Badge>
            )}
          </div>
        </div>

        {/* Primary & secondary quick actions */}
        <div className="tw:space-y-2">
          <div className="tw:flex tw:gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => props.onOpenDocument(activeDoc.id)}
              className="tw:flex-1"
            >
              <BookOpen className="tw:size-3.5" aria-hidden />
              Open PDF
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => props.onCite(activeDoc)}
            >
              <Quote className="tw:size-3.5" aria-hidden />
              Cite
            </Button>
          </div>
          <div className="tw:flex tw:flex-wrap tw:gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => props.onExport(activeDoc)}
              className="pp-compact tw:h-7 tw:flex-1 tw:px-2 tw:text-xs"
            >
              <FileDown className="tw:size-3.5" aria-hidden />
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
              className="pp-compact tw:h-7 tw:flex-1 tw:px-2 tw:text-xs"
            >
              <Share2 className="tw:size-3.5" aria-hidden />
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
              className="pp-compact tw:h-7 tw:px-2 tw:text-xs tw:text-destructive tw:hover:bg-destructive/10 tw:hover:text-destructive"
            >
              <Trash2 className="tw:size-3.5" aria-hidden />
            </Button>
          </div>
        </div>

        {/* Processing status banner (only when not completed) */}
        {(isProcessing || isFailed) && (
          <div
            role="status"
            className={
              isFailed
                ? "tw:rounded-lg tw:border tw:border-destructive/30 tw:bg-destructive/5 tw:p-3 tw:text-xs"
                : "tw:rounded-lg tw:border tw:border-primary/25 tw:bg-primary/5 tw:p-3 tw:text-xs"
            }
          >
            <div className="tw:flex tw:items-center tw:justify-between tw:gap-2">
              <span className="tw:inline-flex tw:items-center tw:gap-1.5 tw:font-medium">
                {isFailed ? (
                  <AlertCircle className="tw:size-3.5 tw:text-destructive" aria-hidden />
                ) : (
                  <Loader2 className="tw:size-3.5 tw:animate-spin tw:text-primary" aria-hidden />
                )}
                {processingStatusLabel(activeDoc.processing_status)}
              </span>
              {isProcessing && activeDoc.processing_progress !== undefined && (
                <span className="tw:tabular-nums tw:text-muted-foreground">
                  {activeDoc.processing_progress}%
                </span>
              )}
            </div>

            {isProcessing && activeDoc.processing_progress !== undefined && (
              <div className="tw:mt-2 tw:h-1 tw:overflow-hidden tw:rounded-full tw:bg-muted">
                <div
                  className="tw:h-full tw:bg-primary tw:transition-[width]"
                  style={{ width: `${activeDoc.processing_progress}%` }}
                />
              </div>
            )}

            {activeDoc.processing_error && (
              <p className="tw:mt-1.5 tw:text-destructive">{activeDoc.processing_error}</p>
            )}

            {owned && !isDemo && (
              <div className="tw:mt-2.5 tw:flex tw:gap-2">
                {isFailed ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => props.onRetryProcessing(activeDoc.id)}
                    className="pp-compact tw:h-7 tw:px-2.5 tw:text-xs"
                  >
                    <RotateCw className="tw:size-3" aria-hidden />
                    Retry processing
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => props.onCancelProcessing(activeDoc.id)}
                    className="pp-compact tw:h-7 tw:px-2.5 tw:text-xs"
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
          <h3 className="tw:text-[11px] tw:font-semibold tw:tracking-wider tw:text-muted-foreground tw:uppercase">
            AI Summary
          </h3>
          {summary ? (
            <div className="tw:mt-1.5">
              <p className="tw:text-xs tw:leading-relaxed tw:text-foreground/90 tw:whitespace-pre-line">
                {shownSummary}
              </p>
              {isLongSummary && (
                <button
                  type="button"
                  onClick={() => setSummaryExpanded((v) => !v)}
                  className="pp-compact tw:mt-1 tw:text-xs tw:font-medium tw:text-primary tw:hover:underline"
                >
                  {summaryExpanded ? "Show less" : "Show more"}
                </button>
              )}
            </div>
          ) : (
            <p className="tw:mt-1.5 tw:text-xs tw:text-muted-foreground">
              {isProcessing
                ? "Summary will appear once processing finishes."
                : "No summary available for this paper."}
            </p>
          )}
        </div>

        <Separator />

        {/* Shared with */}
        <div>
          <div className="tw:flex tw:items-center tw:justify-between">
            <h3 className="tw:inline-flex tw:items-center tw:gap-1.5 tw:text-[11px] tw:font-semibold tw:tracking-wider tw:text-muted-foreground tw:uppercase">
              <Users className="tw:size-3" aria-hidden />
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
                className="pp-compact tw:text-xs tw:font-medium tw:text-primary tw:hover:underline"
              >
                Manage
              </button>
            )}
          </div>

          {sharesLoading ? (
            <div className="tw:mt-2 tw:space-y-2">
              <Skeleton className="tw:h-6 tw:w-40" />
            </div>
          ) : shares.length === 0 ? (
            <p className="tw:mt-1.5 tw:text-xs tw:text-muted-foreground">
              Private — only {owned ? "you have" : `${ownerDisplayName(activeDoc)} has`} access.
            </p>
          ) : (
            <ul className="tw:mt-2 tw:space-y-1.5">
              {shares.map((share) => {
                const name = personName(share);
                return (
                  <li key={share.id} className="tw:flex tw:items-center tw:gap-2 tw:text-xs">
                    <span
                      aria-hidden
                      className="tw:flex tw:size-6 tw:shrink-0 tw:items-center tw:justify-center tw:rounded-full tw:bg-muted tw:text-[10px] tw:font-semibold tw:text-foreground/80"
                    >
                      {userInitials(name)}
                    </span>
                    <span className="tw:min-w-0 tw:flex-1 tw:truncate tw:text-foreground">
                      {name}
                    </span>
                    <Badge variant="outline" className="tw:h-4.5 tw:px-1.5 tw:text-[10px] tw:capitalize">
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
        <dl className="tw:space-y-1.5 tw:text-xs">
          <div className="tw:flex tw:justify-between tw:gap-3">
            <dt className="tw:shrink-0 tw:text-muted-foreground">Owner</dt>
            <dd className="tw:m-0 tw:truncate tw:text-foreground">{ownerDisplayName(activeDoc)}</dd>
          </div>
          {activeDoc.folder_path && (
            <div className="tw:flex tw:justify-between tw:gap-3">
              <dt className="tw:shrink-0 tw:text-muted-foreground">Folder</dt>
              <dd className="tw:m-0 tw:inline-flex tw:min-w-0 tw:items-center tw:gap-1 tw:truncate tw:text-foreground">
                <FolderIcon className="tw:size-3 tw:shrink-0 tw:text-muted-foreground" aria-hidden />
                <span className="tw:truncate">{activeDoc.folder_path}</span>
              </dd>
            </div>
          )}
          {activeDoc.journal && (
            <div className="tw:flex tw:justify-between tw:gap-3">
              <dt className="tw:shrink-0 tw:text-muted-foreground">Venue</dt>
              <dd className="tw:m-0 tw:truncate tw:text-right tw:text-foreground">
                {activeDoc.journal}
              </dd>
            </div>
          )}
          {activeDoc.doi && (
            <div className="tw:flex tw:justify-between tw:gap-3">
              <dt className="tw:shrink-0 tw:text-muted-foreground">DOI</dt>
              <dd className="tw:m-0 tw:truncate tw:font-mono tw:text-[11px] tw:text-foreground">
                {activeDoc.doi}
              </dd>
            </div>
          )}
          <div className="tw:flex tw:justify-between tw:gap-3">
            <dt className="tw:shrink-0 tw:text-muted-foreground">Added</dt>
            <dd className="tw:m-0 tw:tabular-nums tw:text-foreground">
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
          className="tw:h-[82dvh] tw:gap-0 tw:overflow-hidden tw:p-0"
        >
          <SheetHeader className="tw:sr-only">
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
          className="tw:w-[340px] tw:gap-0 tw:overflow-hidden tw:p-0 tw:sm:max-w-[340px]"
        >
          <SheetHeader className="tw:sr-only">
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
      className="tw:h-full tw:w-80 tw:shrink-0 tw:border-l tw:border-border tw:bg-background"
    >
      <InspectorBody {...props} />
    </aside>
  );
}
